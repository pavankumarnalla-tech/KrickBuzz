import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import { generateAndBroadcastCommentary } from '../src/services/commentary.service.js';
import {
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  startDemoSimulator,
  stopDemoSimulator,
  tickDemoSimulator,
} from '../src/engine/matchSimulator.js';
import {
  closeWebSocketServer,
  getSubscriberCount,
  initWebSocketServer,
} from '../src/ws/wsServer.js';

let httpServer;
let wsBaseUrl;
let testUser;
let validToken;
const createdMatchIds = [];

function connectWs(matchId, token = validToken) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(
      `${wsBaseUrl}/ws?matchId=${encodeURIComponent(matchId)}&since=0`,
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

async function createTestMatch(prefix) {
  const matchId = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  createdMatchIds.push(matchId);
  await prisma.match.create({
    data: {
      id: matchId,
      title: `Test ${prefix}`,
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });
  return matchId;
}

test.before(async () => {
  testUser = await prisma.user.create({
    data: {
      name: 'M6 Commentary Test',
      email: `m6-comm-${Date.now()}@krikbuzz.test`,
      passwordHash: 'not-used',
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
  resetGeminiTransport();
  await closeWebSocketServer();
  if (createdMatchIds.length > 0) {
    await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
  }
  if (testUser?.id) {
    await prisma.user.deleteMany({ where: { id: testUser.id } });
  }
  await prisma.$disconnect();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test('1 & 2. Persists commentary once per ball and prevents sequential duplicate generation', async () => {
  const matchId = await createTestMatch('m6-dup-seq');
  const client = await connectWs(matchId);
  while (getSubscriberCount(matchId) < 1) {
    await new Promise((r) => setTimeout(r, 20));
  }

  const ball = await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 4,
    isWicket: false,
    isLegal: true,
  });

  let aiCalls = 0;
  setGeminiTransport(async () => {
    aiCalls += 1;
    return 'Crisp cover drive for four!';
  });

  const first = await generateAndBroadcastCommentary(ball, {
    innings: 1,
    runs: 4,
    wickets: 0,
    legalBalls: 1,
    config: { ballsPerOver: 6 },
  });
  const second = await generateAndBroadcastCommentary(ball, {
    innings: 1,
    runs: 4,
    wickets: 0,
    legalBalls: 1,
    config: { ballsPerOver: 6 },
  });

  assert.ok(first);
  assert.equal(first.ballId, ball.id);
  assert.equal(second.id, first.id);
  assert.equal(aiCalls, 1);

  const dbRows = await prisma.commentary.findMany({ where: { matchId } });
  assert.equal(dbRows.length, 1);

  await new Promise((r) => setTimeout(r, 100));
  const commMsgs = client.messages.filter((m) => m.type === 'commentary');
  assert.equal(commMsgs.length, 1);

  client.ws.close();
});

test('3. Handles concurrent duplicate generation and enforces DB unique constraint on ballId', async () => {
  const matchId = await createTestMatch('m6-dup-conc');
  const ball = await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 6,
    isWicket: false,
    isLegal: true,
  });

  let aiCalls = 0;
  setGeminiTransport(async () => {
    aiCalls += 1;
    await new Promise((r) => setTimeout(r, 50));
    return 'Launched over long-on for six!';
  });

  const results = await Promise.all([
    generateAndBroadcastCommentary(ball, null),
    generateAndBroadcastCommentary(ball, null),
    generateAndBroadcastCommentary(ball, null),
  ]);

  assert.equal(aiCalls, 1);
  assert.equal(results[0].id, results[1].id);
  assert.equal(results[1].id, results[2].id);

  // Direct DB-level unique constraint check
  await assert.rejects(
    () =>
      prisma.commentary.create({
        data: {
          matchId,
          ballId: ball.id,
          overRef: 'Inn 1 • 0.1',
          text: 'Duplicate direct insert',
          isAi: true,
        },
      }),
    (err) => err?.code === 'P2002'
  );
});

test('4. Transient failures (429 / 503 / timeout) retry with bounded backoff and succeed', async () => {
  const matchId = await createTestMatch('m6-retry-ok');
  const ball = await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 1,
    isWicket: false,
    isLegal: true,
  });

  let attempts = 0;
  setGeminiTransport(async () => {
    attempts += 1;
    if (attempts === 1) {
      const e = new Error('Rate limited');
      e.statusCode = 429;
      throw e;
    }
    if (attempts === 2) {
      const e = new Error('Upstream unavailable');
      e.statusCode = 503;
      throw e;
    }
    return 'Quick single to mid-on.';
  });

  const saved = await generateAndBroadcastCommentary(ball, null, {
    maxAttempts: 3,
    baseBackoffMs: 10,
  });
  assert.ok(saved);
  assert.equal(attempts, 3);
  assert.equal(saved.text, 'Quick single to mid-on.');

  const count = await prisma.commentary.count({ where: { ballId: ball.id } });
  assert.equal(count, 1);
});

test('5 & 6. Exhausted retries and permanent failures stop cleanly without creating commentary', async () => {
  const matchId = await createTestMatch('m6-retry-fail');
  const b1 = await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 0,
    isWicket: false,
    isLegal: true,
  });
  const b2 = await createBall({
    matchId,
    innings: 1,
    seq: 2,
    over: 0,
    ballNumber: 2,
    runs: 2,
    isWicket: false,
    isLegal: true,
  });

  // Exhausted transient retries
  let transientAttempts = 0;
  setGeminiTransport(async () => {
    transientAttempts += 1;
    const e = new Error('Gateway timeout');
    e.statusCode = 504;
    throw e;
  });
  const res1 = await generateAndBroadcastCommentary(b1, null, {
    maxAttempts: 3,
    baseBackoffMs: 10,
  });
  assert.equal(res1, null);
  assert.equal(transientAttempts, 3);

  // Permanent failure (401 / retryable: false) must NOT retry
  let permAttempts = 0;
  setGeminiTransport(async () => {
    permAttempts += 1;
    const e = new Error('Invalid API key');
    e.statusCode = 401;
    e.retryable = false;
    throw e;
  });
  const res2 = await generateAndBroadcastCommentary(b2, null, {
    maxAttempts: 3,
    baseBackoffMs: 10,
  });
  assert.equal(res2, null);
  assert.equal(permAttempts, 1);

  const count = await prisma.commentary.count({ where: { matchId } });
  assert.equal(count, 0);
});

test('7. Simulator continues persisting and broadcasting balls during AI commentary failures', async () => {
  const matchId = await createTestMatch('m6-sim-resilient');
  await startDemoSimulator({ matchId, intervalMs: 60000 });
  const client = await connectWs(matchId);
  while (getSubscriberCount(matchId) < 1) {
    await new Promise((r) => setTimeout(r, 20));
  }

  setGeminiTransport(async () => {
    const e = new Error('Gemini 503 outage');
    e.statusCode = 503;
    throw e;
  });

  const tick = await tickDemoSimulator();
  assert.ok(tick);

  // Ball must arrive over WS immediately even though AI fails
  const start = Date.now();
  while (
    !client.messages.some((m) => m.type === 'ball' && m.seq === tick.ball.seq) &&
    Date.now() - start < 4000
  ) {
    await new Promise((r) => setTimeout(r, 20));
  }

  const ballMsg = client.messages.find((m) => m.type === 'ball' && m.seq === tick.ball.seq);
  assert.ok(ballMsg);
  assert.equal(ballMsg.matchId, matchId);

  client.ws.close();
  stopDemoSimulator();
});
