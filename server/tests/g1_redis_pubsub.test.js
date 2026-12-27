import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { createMiniRedisServer } from './helpers/miniRedisServer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKER_PATH = path.resolve(__dirname, 'helpers/testBackendWorker.mjs');

const createdMatchIds = [];
const createdUserIds = [];

function spawnWorker(redisUrl) {
  return new Promise((resolve, reject) => {
    const child = fork(WORKER_PATH, [], {
      env: {
        ...process.env,
        REDIS_URL: redisUrl || '',
        REDIS_CHANNEL_PREFIX: `krikbuzz_test_${process.pid}`,
        SIMULATOR_LOCK_TTL_MS: '1200',
        GEMINI_API_KEY: '', // disable real AI calls during simulator lock tests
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

function waitFor(pred, timeoutMs = 8000, label = 'condition') {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (pred()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timeout waiting for ${label}`));
      }
    }, 30);
  });
}

test.after(async () => {
  if (createdMatchIds.length > 0) {
    await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
});

test('1. Cross-instance WebSocket delivery, match isolation, and Redis disconnection degradation', async () => {
  const redis = createMiniRedisServer();
  const redisPort = await redis.start();
  const redisUrl = `redis://127.0.0.1:${redisPort}`;

  const matchA = `g1-match-a-${Date.now()}`;
  const matchB = `g1-match-b-${Date.now()}`;
  createdMatchIds.push(matchA, matchB);

  const user = await prisma.user.create({
    data: {
      name: 'G1 Fan',
      email: `g1-fan-${Date.now()}@krikbuzz.test`,
      passwordHash: 'not-used',
      role: 'USER',
    },
  });
  createdUserIds.push(user.id);
  const token = jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, { expiresIn: '1h' });

  await prisma.match.createMany({
    data: [
      { id: matchA, title: 'G1 Match A', teamA: 'A1', teamB: 'A2', status: 'LIVE' },
      { id: matchB, title: 'G1 Match B', teamA: 'B1', teamB: 'B2', status: 'LIVE' },
    ],
  });

  const instA = await spawnWorker(redisUrl);
  const instB = await spawnWorker(redisUrl);

  try {
    // Allow Redis pub/sub subscriptions to settle
    await new Promise((r) => setTimeout(r, 300));

    const wsA = await connectWs(instA.port, matchA, token);
    const wsB = await connectWs(instB.port, matchA, token);
    const wsB_other = await connectWs(instB.port, matchB, token);

    await new Promise((r) => setTimeout(r, 800));

    // Broadcast a ball on Instance A -> must reach wsA (Instance A) AND wsB (Instance B), NOT wsB_other (matchB)
    await sendWorkerCmd(
      instA.child,
      {
        cmd: 'broadcast_ball',
        ball: {
          id: 'g1-ball-1',
          matchId: matchA,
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

    await waitFor(
      () =>
        wsA.messages.some((m) => m.type === 'ball' && m.seq === 1) &&
        wsB.messages.some((m) => m.type === 'ball' && m.seq === 1),
      5000,
      'cross-instance ball delivery'
    );
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(wsB_other.messages.filter((m) => m.type === 'ball').length, 0);

    // Chat POST on Instance A -> reaches wsB on Instance B
    const chatRes = await fetch(`http://127.0.0.1:${instA.port}/api/matches/${matchA}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text: 'Cross-instance hello!' }),
    });
    assert.equal(chatRes.status, 201);

    await waitFor(
      () => wsB.messages.some((m) => m.type === 'chat' && m.text === 'Cross-instance hello!'),
      5000,
      'cross-instance chat delivery'
    );
    assert.equal(wsB_other.messages.filter((m) => m.type === 'chat').length, 0);

    // Graceful degradation when Redis disconnects: neither instance crashes and local WS still works
    await redis.stop();
    await new Promise((r) => setTimeout(r, 200));

    const healthA = await fetch(`http://127.0.0.1:${instA.port}/api/health`);
    assert.equal(healthA.status, 200);

    await sendWorkerCmd(
      instA.child,
      {
        cmd: 'broadcast_ball',
        ball: {
          id: 'g1-ball-2',
          matchId: matchA,
          cycleNumber: 1,
          innings: 1,
          seq: 2,
          over: 0,
          ballNumber: 2,
          runs: 6,
          isWicket: false,
          isLegal: true,
          createdAt: new Date().toISOString(),
        },
      },
      'broadcast_done'
    );
    await waitFor(
      () => wsA.messages.some((m) => m.type === 'ball' && m.seq === 2),
      3000,
      'local WS delivery during Redis outage'
    );

    wsA.ws.close();
    wsB.ws.close();
    wsB_other.ws.close();
  } finally {
    await Promise.all([stopWorker(instA.child), stopWorker(instB.child)]);
    await redis.stop().catch(() => {});
  }
});

test('2. Distributed simulator lock: single owner across 2 instances, lease expiry recovery on crash, zero duplicate seq', async () => {
  const redis = createMiniRedisServer();
  const redisPort = await redis.start();
  const redisUrl = `redis://127.0.0.1:${redisPort}`;

  const matchId = `g1-sim-lock-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'G1 Lock Match',
      teamA: 'A1',
      teamB: 'A2',
      status: 'LIVE',
    },
  });

  const instA = await spawnWorker(redisUrl);
  const instB = await spawnWorker(redisUrl);

  try {
    await new Promise((r) => setTimeout(r, 300));

    // Start simulator on Instance A first, then Instance B
    const startA = await sendWorkerCmd(
      instA.child,
      { cmd: 'start_sim', matchId, intervalMs: 300, lockTtlMs: 1200 },
      'sim_started'
    );
    const startB = await sendWorkerCmd(
      instB.child,
      { cmd: 'start_sim', matchId, intervalMs: 300, lockTtlMs: 1200 },
      'sim_started'
    );

    assert.equal(startA.state.isRunning, true, 'Instance A should own the simulator lock');
    assert.equal(startB.state.isRunning, false, 'Instance B should be in standby');

    // Let Instance A produce at least 2 balls
    await waitFor(async () => {
      const count = await prisma.ball.count({ where: { matchId } });
      return count >= 2;
    }, 8000, 'Instance A produces balls').catch(() => {});
    // Poll DB cleanly in async loop
    const t0 = Date.now();
    while ((await prisma.ball.count({ where: { matchId } })) < 2 && Date.now() - t0 < 8000) {
      await new Promise((r) => setTimeout(r, 150));
    }
    const countBeforeCrash = await prisma.ball.count({ where: { matchId } });
    assert.ok(countBeforeCrash >= 2);

    // Simulate sudden crash of Instance A (SIGKILL without releasing lock)
    instA.child.kill('SIGKILL');

    // Wait for lock TTL (1200ms) to expire and standby Instance B to recover ownership
    await waitFor(() => false, 1500, 'wait').catch(() => {});
    const tRec = Date.now();
    let recovered = false;
    while (Date.now() - tRec < 15000) {
      const stB = await sendWorkerCmd(instB.child, { cmd: 'get_sim_state' }, 'sim_state');
      if (stB.state.isRunning) {
        recovered = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(recovered, true, 'Standby Instance B must recover simulator ownership after A crashes');

    // Wait for Instance B to persist at least 1 more ball
    const tMore = Date.now();
    while (
      (await prisma.ball.count({ where: { matchId } })) <= countBeforeCrash &&
      Date.now() - tMore < 8000
    ) {
      await new Promise((r) => setTimeout(r, 150));
    }

    const allBalls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'asc' },
    });
    assert.ok(allBalls.length > countBeforeCrash, 'Instance B continued simulation after takeover');
    const seqs = allBalls.map((b) => b.seq);
    assert.equal(new Set(seqs).size, seqs.length, 'Zero duplicate seq across failover');
    assert.ok(seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1), 'Strictly contiguous seq');
  } finally {
    await Promise.all([stopWorker(instA.child), stopWorker(instB.child)]);
    await redis.stop();
  }
});

test('3. Single-instance local dev works cleanly when REDIS_URL is not configured', async () => {
  const instLocal = await spawnWorker('');
  try {
    const health = await fetch(`http://127.0.0.1:${instLocal.port}/api/health`);
    assert.equal(health.status, 200);
  } finally {
    await stopWorker(instLocal.child);
  }
});
