import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import {
  claimSimulatorEpoch,
  createBallWithFencing,
} from '../src/services/ball.service.js';
import {
  getSimulatorState,
  startDemoSimulator,
  stopDemoSimulator,
  tickDemoSimulator,
} from '../src/engine/matchSimulator.js';
import {
  acquireSimulatorLock,
  closeRedisClients,
  initRedisHub,
  releaseSimulatorLock,
} from '../src/services/redis.service.js';
import { createMiniRedisServer } from './helpers/miniRedisServer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKER_PATH = path.resolve(__dirname, 'helpers/testBackendWorker.mjs');

const createdMatchIds = [];
const createdUserIds = [];

async function createMatch(prefix) {
  const id = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  createdMatchIds.push(id);
  await prisma.match.create({
    data: {
      id,
      title: `Test ${prefix}`,
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });
  return id;
}

function getUnusedPort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function spawnWorker(redisUrl, prefix) {
  return new Promise((resolve, reject) => {
    const child = fork(WORKER_PATH, [], {
      env: {
        ...process.env,
        REDIS_URL: redisUrl,
        REDIS_CHANNEL_PREFIX: prefix,
        GEMINI_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Worker startup timeout'));
    }, 15000);
    child.once('message', (msg) => {
      if (msg?.type === 'ready') {
        clearTimeout(timer);
        resolve({ child, port: msg.port });
      }
    });
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function sendWorkerCmd(child, payload, expectedType) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${expectedType}`)), 10000);
    const onMsg = (msg) => {
      if (msg?.type === expectedType) {
        clearTimeout(timer);
        child.off('message', onMsg);
        resolve(msg);
      }
    };
    child.on('message', onMsg);
    child.send(payload);
  });
}

async function stopWorker(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.send({ cmd: 'stop' });
    } catch {
      child.kill('SIGKILL');
    }
  });
}

function connectWs(port, matchId, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?matchId=${encodeURIComponent(matchId)}&since=0`,
      ['krikbuzz-ws', token]
    );
    const messages = [];
    ws.on('message', (raw) => {
      try {
        messages.push(JSON.parse(raw.toString()));
      } catch {
        // ignore
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

test.after(async () => {
  stopDemoSimulator();
  await closeRedisClients();
  if (createdMatchIds.length > 0) {
    await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
});

test('1. Stale owner ball insert is rejected at the DB transaction level after epoch takeover', async () => {
  const matchId = await createMatch('g1-fence-tx');

  const epoch1 = await claimSimulatorEpoch(matchId, 'owner-A');
  const b1 = await createBallWithFencing(
    {
      matchId,
      cycleNumber: 1,
      innings: 1,
      seq: 1,
      over: 0,
      ballNumber: 1,
      runs: 4,
      isWicket: false,
      isLegal: true,
    },
    { expectedEpoch: epoch1, ownerId: 'owner-A' }
  );
  assert.equal(b1.seq, 1);

  // Newer owner B takes over and increments epoch
  const epoch2 = await claimSimulatorEpoch(matchId, 'owner-B');
  assert.ok(epoch2 > epoch1);

  // Former owner A attempts to insert seq 2 with stale epoch1 -> rejected inside transaction
  await assert.rejects(
    () =>
      createBallWithFencing(
        {
          matchId,
          cycleNumber: 1,
          innings: 1,
          seq: 2,
          over: 0,
          ballNumber: 2,
          runs: 6,
          isWicket: false,
          isLegal: true,
        },
        { expectedEpoch: epoch1, ownerId: 'owner-A' }
      ),
    (err) => err?.code === 'STALE_SIMULATOR_LEASE'
  );

  const count = await prisma.ball.count({ where: { matchId } });
  assert.equal(count, 1);
});

test('2. In-flight simulator tick stops cleanly without persisting when ownership epoch changes', async () => {
  const matchId = await createMatch('g1-fence-tick');
  const simState = await startDemoSimulator({
    matchId,
    intervalMs: 60000,
    useDistributedLock: false,
  });
  assert.equal(simState.isRunning, true);
  assert.ok(simState.ownedEpoch >= 1);

  // Another instance claims authoritative DB epoch while local simulator is still running
  await claimSimulatorEpoch(matchId, 'remote-takeover-instance');

  // Local tick must fail fencing check, insert 0 balls, and stop local simulator
  const tickRes = await tickDemoSimulator();
  assert.equal(tickRes, null);
  assert.equal(getSimulatorState().isRunning, false);
  assert.equal(getSimulatorState().ownedEpoch, null);

  const count = await prisma.ball.count({ where: { matchId } });
  assert.equal(count, 0);
});

test('3. Failed initialization after acquiring Redis lock clears timers and releases owned lock', async () => {
  const redis = createMiniRedisServer();
  const redisPort = await redis.start();
  const prevRedisUrl = env.redisUrl;
  env.redisUrl = `redis://127.0.0.1:${redisPort}`;

  try {
    await initRedisHub();
    const missingMatchId = `missing-match-${Date.now()}`;

    const simState = await startDemoSimulator({
      matchId: missingMatchId,
      intervalMs: 60000,
      lockTtlMs: 5000,
      useDistributedLock: true,
    });
    assert.equal(simState.isRunning, false);
    assert.equal(simState.ownedEpoch, null);

    // Lock must have been released so re-acquiring succeeds immediately
    const reacquired = await acquireSimulatorLock(missingMatchId, 5000);
    assert.equal(reacquired.acquired, true);
    await releaseSimulatorLock(missingMatchId);
  } finally {
    stopDemoSimulator();
    await closeRedisClients();
    env.redisUrl = prevRedisUrl;
    await redis.stop();
  }
});

test('4. stopDemoSimulator cancels pending startup so unresolved startDemoSimulator cannot start later', async () => {
  const matchId = await createMatch('g1-stop-race');
  const startPromise = startDemoSimulator({
    matchId,
    intervalMs: 60000,
    useDistributedLock: false,
  });

  // Immediately stop while startup DB calls are still in flight
  stopDemoSimulator();

  const resolvedState = await startPromise;
  assert.equal(resolvedState.isRunning, false);
  assert.equal(resolvedState.ownedEpoch, null);
  assert.equal(getSimulatorState().isRunning, false);
});

test('5. Redis unavailable at startup reconnects when Redis comes up and restores cross-instance Pub/Sub', async () => {
  const redisPort = await getUnusedPort();
  const redisUrl = `redis://127.0.0.1:${redisPort}`;
  const prefix = `krikbuzz_reconn_${Date.now()}`;

  const matchId = await createMatch('g1-reconn');
  const user = await prisma.user.create({
    data: {
      name: 'G1 Reconnect Fan',
      email: `g1-reconn-${Date.now()}@krikbuzz.test`,
      passwordHash: 'not-used',
      role: 'USER',
    },
  });
  createdUserIds.push(user.id);
  const token = jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, { expiresIn: '1h' });

  // Start both workers BEFORE Redis is listening
  const instA = await spawnWorker(redisUrl, prefix);
  const instB = await spawnWorker(redisUrl, prefix);

  let redis = null;
  try {
    // Now start Redis on the target port AFTER workers started with Redis down
    redis = createMiniRedisServer();
    await redis.start(redisPort);

    // Wait for both workers' ioredis pub & sub clients to reconnect and subscribe
    const t0 = Date.now();
    let readyBoth = false;
    let lastStates = null;
    while (Date.now() - t0 < 15000) {
      const [stA, stB] = await Promise.all([
        sendWorkerCmd(instA.child, { cmd: 'get_sim_state' }, 'sim_state'),
        sendWorkerCmd(instB.child, { cmd: 'get_sim_state' }, 'sim_state'),
      ]);
      lastStates = { a: stA.redis, b: stB.redis };
      if (
        stA.redis.pubStatus === 'ready' &&
        stA.redis.subStatus === 'ready' &&
        stA.redis.subscribed &&
        stB.redis.pubStatus === 'ready' &&
        stB.redis.subStatus === 'ready' &&
        stB.redis.subscribed
      ) {
        readyBoth = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(readyBoth, true, `Redis clients did not reconnect & subscribe: ${JSON.stringify(lastStates)}`);

    const wsB = await connectWs(instB.port, matchId, token);
    const tSub = Date.now();
    while (Date.now() - tSub < 8000) {
      const sc = await sendWorkerCmd(instB.child, { cmd: 'get_sub_count', matchId }, 'sub_count');
      if (sc.count >= 1) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    await sendWorkerCmd(
      instA.child,
      {
        cmd: 'broadcast_ball',
        ball: {
          id: 'g1-reconn-ball-1',
          matchId,
          cycleNumber: 1,
          innings: 1,
          seq: 1,
          over: 0,
          ballNumber: 1,
          runs: 4,
          isWicket: false,
          isLegal: true,
          createdAt: new Date().toISOString(),
        },
      },
      'broadcast_done'
    );

    const tWait = Date.now();
    while (
      !wsB.messages.some((m) => m.type === 'ball' && m.seq === 1) &&
      Date.now() - tWait < 5000
    ) {
      await new Promise((r) => setTimeout(r, 30));
    }

    assert.ok(
      wsB.messages.some((m) => m.type === 'ball' && m.seq === 1),
      'Worker B must receive cross-instance ball after Redis startup recovery'
    );
    wsB.ws.close();
  } finally {
    await Promise.all([stopWorker(instA.child), stopWorker(instB.child)]);
    if (redis) await redis.stop().catch(() => {});
  }
});
