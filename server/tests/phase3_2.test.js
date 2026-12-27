import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import {
  startDemoSimulator,
  stopDemoSimulator,
  tickDemoSimulator,
} from '../src/engine/matchSimulator.js';
import {
  broadcastBall,
  closeWebSocketServer,
  getSubscriberCount,
  initWebSocketServer,
} from '../src/ws/wsServer.js';

let httpServer;
let wsBaseUrl;
let testUser;
let validToken;
const createdMatchIds = [];

function connectWs(query, { token = validToken, useHeader = false } = {}) {
  return new Promise((resolve, reject) => {
    const ws = useHeader
      ? new WebSocket(`${wsBaseUrl}/ws${query}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
      : new WebSocket(
          `${wsBaseUrl}/ws${query}`,
          token ? ['krikbuzz-ws', token] : undefined
        );
    const messages = [];

    ws.on('message', (data) => {
      try {
        messages.push(JSON.parse(data.toString()));
      } catch {
        messages.push(data.toString());
      }
    });

    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

function expectWsUpgradeRejected(query, { protocols, headers } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${wsBaseUrl}/ws${query}`,
      protocols,
      headers ? { headers } : undefined
    );
    ws.once('open', () => {
      ws.close();
      reject(new Error('Expected WebSocket upgrade to be rejected, but it opened.'));
    });
    ws.once('unexpected-response', (_req, res) => {
      resolve(res.statusCode);
    });
    ws.once('error', (err) => {
      // Fallback if socket destroyed before HTTP response parsed
      resolve(err);
    });
  });
}

function waitForCount(messages, count, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (messages.length >= count) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${count} messages (got ${messages.length})`));
      }
    }, 20);
  });
}

test.before(async () => {
  testUser = await prisma.user.create({
    data: {
      name: 'WS Test Fan',
      email: `ws-test-${Date.now()}@krikbuzz.test`,
      passwordHash: 'not-used-in-ws-test',
      role: 'USER',
    },
  });
  validToken = jwt.sign({ sub: testUser.id, role: testUser.role }, env.jwtSecret, {
    expiresIn: '1h',
  });

  await new Promise((resolve) => {
    httpServer = app.listen(0, () => {
      const { port } = httpServer.address();
      wsBaseUrl = `ws://127.0.0.1:${port}`;
      resolve();
    });
  });
  initWebSocketServer(httpServer);
});

test.after(async () => {
  stopDemoSimulator();
  await closeWebSocketServer();
  if (createdMatchIds.length > 0) {
    await prisma.match.deleteMany({
      where: { id: { in: createdMatchIds } },
    });
  }
  if (testUser?.id) {
    await prisma.user.deleteMany({
      where: { id: testUser.id },
    });
  }
  await prisma.$disconnect();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test('WebSocket upgrade enforces JWT auth via subprotocol or Authorization header and rejects missing/invalid/expired/query tokens', async () => {
  // Missing token
  const missingStatus = await expectWsUpgradeRejected('?matchId=demo');
  assert.equal(missingStatus, 401);

  // Query-string-only token must NOT authenticate
  const queryStatus = await expectWsUpgradeRejected(`?matchId=demo&token=${validToken}`);
  assert.equal(queryStatus, 401);

  // Invalid token
  const invalidStatus = await expectWsUpgradeRejected('?matchId=demo', {
    protocols: ['krikbuzz-ws', 'not.a.valid.jwt'],
  });
  assert.equal(invalidStatus, 401);

  // Expired token
  const expiredToken = jwt.sign({ sub: testUser.id, role: testUser.role }, env.jwtSecret, {
    expiresIn: -10,
  });
  const expiredStatus = await expectWsUpgradeRejected('?matchId=demo', {
    protocols: ['krikbuzz-ws', expiredToken],
  });
  assert.equal(expiredStatus, 401);

  // Valid token via Sec-WebSocket-Protocol (negotiates krikbuzz-ws, never echoes JWT)
  const subprotoClient = await connectWs('?matchId=demo&since=999999999');
  assert.equal(subprotoClient.ws.protocol, 'krikbuzz-ws');
  subprotoClient.ws.close();

  // Valid token via Authorization: Bearer header
  const headerClient = await connectWs('?matchId=demo&since=999999999', { useHeader: true });
  headerClient.ws.close();
});

test('Invalid and missing matchIds close cleanly with error message', async () => {
  const missing = await connectWs('');
  const missingClose = new Promise((resolve) => {
    missing.ws.once('close', (code) => resolve(code));
  });
  const missingCode = await missingClose;
  assert.equal(missingCode, 1008);
  assert.equal(missing.messages[0]?.type, 'error');

  const unknown = await connectWs('?matchId=nonexistent-match-999');
  const unknownClose = new Promise((resolve) => {
    unknown.ws.once('close', (code) => resolve(code));
  });
  const unknownCode = await unknownClose;
  assert.equal(unknownCode, 1008);
  assert.equal(unknown.messages[0]?.type, 'error');
});

test('WebSocket replay (since=<seq>), sequence ordering, and malformed message handling', async () => {
  const matchId = `ws-replay-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'WS Replay Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  for (let seq = 1; seq <= 5; seq++) {
    await createBall({
      matchId,
      innings: 1,
      seq,
      over: 0,
      ballNumber: seq,
      runs: seq % 4,
      isWicket: false,
      isLegal: true,
    });
  }

  // Connect with since=2 -> should receive seq 3, 4, 5 in ascending order
  const client = await connectWs(`?matchId=${matchId}&since=2`);
  await waitForCount(client.messages, 3);

  assert.deepEqual(
    client.messages.map((m) => ({ type: m.type, seq: m.seq })),
    [
      { type: 'ball', seq: 3 },
      { type: 'ball', seq: 4 },
      { type: 'ball', seq: 5 },
    ]
  );

  // Malformed JSON message does not crash or close socket
  client.ws.send('not-valid-json{{{');
  await waitForCount(client.messages, 4);
  assert.equal(client.messages[3].type, 'error');

  client.ws.close();
});

test('Multiple clients receive live broadcasts under 1s and reconnect catches missed balls without duplicates', async () => {
  const matchId = `ws-multi-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'WS Multi Client Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  const c1 = await connectWs(`?matchId=${matchId}&since=0`);
  const c2 = await connectWs(`?matchId=${matchId}&since=0`);

  // Wait until both subscriptions are registered after remote DB match validation
  const subStart = Date.now();
  while (getSubscriberCount(matchId) < 2 && Date.now() - subStart < 5000) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(getSubscriberCount(matchId), 2);

  const b1 = await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 4,
    isWicket: false,
    isLegal: true,
  });

  const t0 = Date.now();
  broadcastBall(b1);

  await Promise.all([waitForCount(c1.messages, 1), waitForCount(c2.messages, 1)]);
  const elapsedMs = Date.now() - t0;

  assert.ok(elapsedMs < 1000, `Expected broadcast < 1000ms, got ${elapsedMs}ms`);
  assert.equal(c1.messages[0].type, 'ball');
  assert.equal(c1.messages[0].seq, 1);
  assert.equal(c1.messages[0].runs, 4);
  assert.equal(c2.messages[0].seq, 1);

  // Disconnect c2, persist seq 2 while offline, then reconnect c2 with since=1
  c2.ws.close();
  await new Promise((r) => setTimeout(r, 50));

  const b2 = await createBall({
    matchId,
    innings: 1,
    seq: 2,
    over: 0,
    ballNumber: 2,
    runs: 6,
    isWicket: false,
    isLegal: true,
  });
  broadcastBall(b2);

  await waitForCount(c1.messages, 2);
  assert.equal(c1.messages[1].seq, 2);

  const c2Reconnected = await connectWs(`?matchId=${matchId}&since=1`);
  await waitForCount(c2Reconnected.messages, 1);
  assert.equal(c2Reconnected.messages.length, 1);
  assert.equal(c2Reconnected.messages[0].seq, 2);
  assert.equal(c2Reconnected.messages[0].runs, 6);

  c1.ws.close();
  c2Reconnected.ws.close();
});

test('Demo simulator broadcasts persisted delivery to isolated match /ws client', async () => {
  const matchId = `ws-sim-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'WS Simulator Isolation Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  const simState = await startDemoSimulator({ matchId, intervalMs: 60000 });
  const simClient = await connectWs(`?matchId=${matchId}&since=${simState.lastSeq}`);

  const waitSub = Date.now();
  while (getSubscriberCount(matchId) < 1 && Date.now() - waitSub < 5000) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.ok(getSubscriberCount(matchId) >= 1);

  const tick = await tickDemoSimulator();
  assert.ok(tick);

  await waitForCount(simClient.messages, 1);
  assert.equal(simClient.messages[0].type, 'ball');
  assert.equal(simClient.messages[0].matchId, matchId);
  assert.equal(simClient.messages[0].seq, tick.ball.seq);

  simClient.ws.close();
  stopDemoSimulator();
});
