import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import {
  generateGeminiText,
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';
import {
  initAiModeration,
  moderateChatMessage,
  resetChatModerator,
  resetModerationCache,
  setChatModerator,
} from '../src/services/moderation.service.js';
import { resetChatIdempotency } from '../src/controllers/chat.controller.js';
import { resetChatRateLimiter } from '../src/middleware/rateLimit.middleware.js';
import {
  closeWebSocketServer,
  getSubscriberCount,
  initWebSocketServer,
} from '../src/ws/wsServer.js';

let httpServer;
let baseUrl;
let wsBaseUrl;
const createdEmails = [];
const createdMatchIds = [];

async function signupAndLogin(name, email) {
  createdEmails.push(email);
  const password = 'StrongPassword123';

  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  assert.equal(signupRes.status, 201);

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(loginRes.status, 200);
  return loginRes.json();
}

function connectWs(matchId, token) {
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

test.before(async () => {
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
  resetGroqTransport();
  resetGeminiTransport();
  resetChatModerator();
  resetModerationCache();
  resetChatIdempotency();
  resetChatRateLimiter();
  await closeWebSocketServer();
  if (createdMatchIds.length > 0) {
    await prisma.match.deleteMany({
      where: { id: { in: createdMatchIds } },
    });
  }
  if (createdEmails.length > 0) {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
  }
  await prisma.$disconnect();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test('Gemini 429 bounded retry succeeds on transient 429 and stops at maxRetries on persistent 429', async () => {
  let calls = 0;
  setGeminiTransport(async () => {
    calls += 1;
    if (calls < 2) {
      const err = new Error('Rate limited');
      err.statusCode = 429;
      err.retryAfter = '0.02';
      throw err;
    }
    return 'Recovered after retry';
  });

  const ok = await generateGeminiText('Hello', { maxRetries: 2, baseBackoffMs: 10 });
  assert.equal(ok, 'Recovered after retry');
  assert.equal(calls, 2);

  // Persistent 429 must stop after 1 + maxRetries attempts (no unlimited retries)
  let persistentCalls = 0;
  setGeminiTransport(async () => {
    persistentCalls += 1;
    const err = new Error('Still rate limited');
    err.statusCode = 429;
    err.retryAfter = '0.01';
    throw err;
  });

  await assert.rejects(
    () => generateGeminiText('Hello', { maxRetries: 2, baseBackoffMs: 10 }),
    (err) => err?.statusCode === 429
  );
  assert.equal(persistentCalls, 3);

  resetGroqTransport();
  resetGeminiTransport();
});

test('Ask AI distinguishes unsupported questions (200) from 429, 504 timeout, and 503 upstream failures', async () => {
  const matchId = `ask-err-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Ask Error Mapping Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 4,
    isWicket: false,
    isLegal: true,
  });

  const user = await signupAndLogin('AskErr', `ask.err.${Date.now()}@example.com`);

  // Force fallback to Gemini transport to test 200/429/504/503 error mapping
  setGroqTransport(async () => {
    const err = new Error('Simulated Groq unavailable');
    err.statusCode = 503;
    err.retryable = true;
    throw err;
  });

  // Unsupported question -> 200 grounded response
  setGeminiTransport(async () => 'The stored match data does not contain that information.');
  const unsupportedRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'Who won the toss?' }),
  });
  assert.equal(unsupportedRes.status, 200);

  // Persistent 429 -> 429 user-friendly error
  setGeminiTransport(async () => {
    const err = new Error('Quota exceeded');
    err.statusCode = 429;
    err.retryAfter = '0.01';
    throw err;
  });
  const res429 = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'What is the score?' }),
  });
  assert.equal(res429.status, 429);
  const body429 = await res429.json();
  assert.match(body429.message, /rate limit/i);

  // 504 Timeout -> 504 user-friendly error
  setGeminiTransport(async () => {
    const err = new Error('Timeout');
    err.statusCode = 504;
    err.code = 'AI_TIMEOUT';
    throw err;
  });
  const res504 = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'What is the score?' }),
  });
  assert.equal(res504.status, 504);
  const body504 = await res504.json();
  assert.match(body504.message, /timed out/i);

  // 502/503 Upstream error -> 503 user-friendly error
  setGeminiTransport(async () => {
    const err = new Error('Upstream down');
    err.statusCode = 502;
    err.code = 'AI_UPSTREAM_ERROR';
    throw err;
  });
  const res503 = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'What is the score?' }),
  });
  assert.equal(res503.status, 503);

  resetGroqTransport();
  resetGeminiTransport();
});

test('Moderation cache avoids repeated Gemini calls, rejected messages are not saved, and clientMessageId prevents duplicate persistence & broadcasts on retry', async () => {
  resetChatRateLimiter();
  resetChatModerator();
  resetModerationCache();
  resetChatIdempotency();

  // Moderation cache deduplicates identical normalized text
  let modCalls = 0;
  setChatModerator(async () => {
    modCalls += 1;
    return { allowed: true };
  });

  await moderateChatMessage('Great six!');
  await moderateChatMessage('  great six! ');
  assert.equal(modCalls, 1);

  const matchId = `chat-idem-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Chat Idempotency & Moderation Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  const user = await signupAndLogin('IdemFan', `chat.idem.${Date.now()}@example.com`);
  const wsClient = await connectWs(matchId, user.token);

  const waitSub = Date.now();
  while (getSubscriberCount(matchId) < 1 && Date.now() - waitSub < 5000) {
    await new Promise((r) => setTimeout(r, 25));
  }

  // Rejected message (422) must NOT be saved in DB
  initAiModeration();
  setGeminiTransport(async () => 'REJECT');
  const rejectedRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'Abusive text', clientMessageId: 'reject-1' }),
  });
  assert.equal(rejectedRes.status, 422);
  const countAfterReject = await prisma.chatMessage.count({ where: { matchId } });
  assert.equal(countAfterReject, 0);

  // Accepted message with clientMessageId: retry after timeout must NOT create duplicate DB row or WS broadcast
  setGeminiTransport(async () => 'ALLOW');
  const clientMessageId = `client-msg-${Date.now()}`;

  const [r1, r2] = await Promise.all([
    fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ text: 'What a cover drive!', clientMessageId }),
    }),
    fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ text: 'What a cover drive!', clientMessageId }),
    }),
  ]);

  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);
  const b1 = await r1.json();
  const b2 = await r2.json();
  assert.equal(b1.message.id, b2.message.id);

  // Sequential retry with same clientMessageId
  const r3 = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'What a cover drive!', clientMessageId }),
  });
  assert.equal(r3.status, 201);
  const b3 = await r3.json();
  assert.equal(b3.message.id, b1.message.id);
  assert.equal(b3.deduplicated, true);

  await new Promise((r) => setTimeout(r, 150));

  const dbCount = await prisma.chatMessage.count({ where: { matchId } });
  assert.equal(dbCount, 1);

  const wsChats = wsClient.messages.filter((m) => m.type === 'chat');
  assert.equal(wsChats.length, 1);

  wsClient.ws.close();
  resetGeminiTransport();
  resetChatModerator();
  resetModerationCache();
  resetChatIdempotency();
  resetChatRateLimiter();
});
