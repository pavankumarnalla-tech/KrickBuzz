import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import { generateAndBroadcastInningsSummary } from '../src/services/inningsSummary.service.js';
import {
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';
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
let baseUrl;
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
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });
  return matchId;
}

test.before(async () => {
  testUser = await prisma.user.create({
    data: {
      name: 'G2 Summary Fan',
      email: `g2-summary-${Date.now()}@krikbuzz.test`,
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
      baseUrl = `http://127.0.0.1:${port}`;
      wsBaseUrl = `ws://127.0.0.1:${port}`;
      resolve();
    });
  });
  initWebSocketServer(httpServer);
});

test.after(async () => {
  stopDemoSimulator();
  resetGroqTransport();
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

test('1. Simulator innings completion triggers async Groq summary with 3 highlights, persists to DB, and broadcasts over WS', async () => {
  const matchId = await createTestMatch('g2-sim-groq');
  // Seed 5 legal balls of Innings 1 (maxOvers: 1 => 6th legal ball ends Innings 1)
  for (let b = 1; b <= 5; b++) {
    await createBall({
      matchId,
      cycleNumber: 1,
      innings: 1,
      seq: b,
      over: 0,
      ballNumber: b,
      runs: 2,
      isWicket: false,
      isLegal: true,
    });
  }

  setGeminiTransport(async () => 'Dot ball.');
  setGroqTransport(async ({ body }) => {
    const userPrompt = body.messages.find((m) => m.role === 'user')?.content || '';
    // No players seeded for this isolated match -> prompt explicitly marks player stats unavailable
    assert.match(userPrompt, /Unavailable/i);
    return {
      choices: [
        {
          message: {
            role: 'assistant',
            content: JSON.stringify({
              summary: 'Southern Strikers completed a brisk 1-over innings.',
              highlights: [
                'Innings closed after 1.0 over with steady scoring.',
                'No individual batter/bowler IDs were available in persisted records.',
                'Northern Capitals face a clear target in Innings 2.',
              ],
            }),
          },
        },
      ],
    };
  });

  await startDemoSimulator({
    matchId,
    intervalMs: 60000,
    config: { maxOvers: 1, maxWickets: 2, ballsPerOver: 6 },
  });

  const client = await connectWs(matchId);
  while (getSubscriberCount(matchId) < 1) {
    await new Promise((r) => setTimeout(r, 20));
  }

  const tick = await tickDemoSimulator();
  assert.ok(tick);
  assert.equal(tick.state.innings, 2);

  // Wait for async innings_summary WS broadcast
  const start = Date.now();
  while (
    !client.messages.some((m) => m.type === 'innings_summary' && m.innings === 1) &&
    Date.now() - start < 6000
  ) {
    await new Promise((r) => setTimeout(r, 25));
  }

  const summaryMsg = client.messages.find(
    (m) => m.type === 'innings_summary' && m.innings === 1
  );
  assert.ok(summaryMsg);
  assert.equal(summaryMsg.highlights.length, 3);
  assert.equal(summaryMsg.provider, 'groq');

  // Snapshot recovery (GET /api/matches/:id) includes persisted inningsSummaries
  const snapRes = await fetch(`${baseUrl}/api/matches/${matchId}`);
  assert.equal(snapRes.status, 200);
  const snapBody = await snapRes.json();
  assert.equal(snapBody.inningsSummaries.length, 1);
  assert.equal(snapBody.inningsSummaries[0].highlights.length, 3);

  client.ws.close();
  stopDemoSimulator();
});

test('2. Duplicate prevention (concurrent + DB unique constraint) and cycle isolation', async () => {
  const matchId = await createTestMatch('g2-dup');
  await createBall({
    matchId,
    cycleNumber: 1,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 4,
    isWicket: false,
    isLegal: true,
  });

  let groqCalls = 0;
  setGroqTransport(async () => {
    groqCalls += 1;
    await new Promise((r) => setTimeout(r, 40));
    return {
      choices: [
        {
          message: {
            role: 'assistant',
            content: JSON.stringify({
              summary: 'Cycle 1 summary.',
              highlights: ['Highlight 1', 'Highlight 2', 'Highlight 3'],
            }),
          },
        },
      ],
    };
  });

  const [r1, r2, r3] = await Promise.all([
    generateAndBroadcastInningsSummary({ matchId, cycleNumber: 1, innings: 1 }),
    generateAndBroadcastInningsSummary({ matchId, cycleNumber: 1, innings: 1 }),
    generateAndBroadcastInningsSummary({ matchId, cycleNumber: 1, innings: 1 }),
  ]);

  assert.equal(groqCalls, 1);
  assert.equal(r1.id, r2.id);
  assert.equal(r2.id, r3.id);

  // Direct DB unique constraint check
  await assert.rejects(
    () =>
      prisma.inningsSummary.create({
        data: {
          matchId,
          cycleNumber: 1,
          innings: 1,
          summary: 'Duplicate',
          highlights: ['1', '2', '3'],
          provider: 'groq',
        },
      }),
    (err) => err?.code === 'P2002'
  );

  // Cycle 2 Innings 1 is isolated and allowed
  await createBall({
    matchId,
    cycleNumber: 2,
    innings: 1,
    seq: 2,
    over: 0,
    ballNumber: 1,
    runs: 6,
    isWicket: false,
    isLegal: true,
  });
  const c2 = await generateAndBroadcastInningsSummary({
    matchId,
    cycleNumber: 2,
    innings: 1,
  });
  assert.ok(c2);
  assert.equal(c2.cycleNumber, 2);
  assert.equal(groqCalls, 2);
});

test('3. Gemini fallback activates on Groq 503, and total AI failure never blocks simulator', async () => {
  const matchId = await createTestMatch('g2-fallback');
  await createBall({
    matchId,
    cycleNumber: 1,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 6,
    isWicket: false,
    isLegal: true,
  });

  setGroqTransport(async () => {
    const err = new Error('Groq 503');
    err.statusCode = 503;
    throw err;
  });
  setGeminiTransport(async () => ({
    candidates: [
      {
        content: {
          role: 'model',
          parts: [
            {
              text: JSON.stringify({
                summary: 'Gemini fallback summary.',
                highlights: ['H1', 'H2', 'H3'],
              }),
            },
          ],
        },
      },
    ],
  }));

  const fallbackRes = await generateAndBroadcastInningsSummary({
    matchId,
    cycleNumber: 1,
    innings: 1,
  });
  assert.ok(fallbackRes);
  assert.equal(fallbackRes.provider, 'gemini');
  assert.equal(fallbackRes.highlights.length, 3);

  // Both providers fail on Innings 2 -> returns null safely without throwing
  await createBall({
    matchId,
    cycleNumber: 1,
    innings: 2,
    seq: 2,
    over: 0,
    ballNumber: 1,
    runs: 1,
    isWicket: false,
    isLegal: true,
  });
  setGeminiTransport(async () => {
    const err = new Error('Gemini 500');
    err.statusCode = 500;
    throw err;
  });

  const failedRes = await generateAndBroadcastInningsSummary({
    matchId,
    cycleNumber: 1,
    innings: 2,
  });
  assert.equal(failedRes, null);
});
