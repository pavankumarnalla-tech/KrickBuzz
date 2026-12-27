import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import { generateAndBroadcastCommentary } from '../src/services/commentary.service.js';
import {
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';
import {
  initAiModeration,
  resetChatModerator,
} from '../src/services/moderation.service.js';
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

function waitForType(messages, type, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const found = messages.filter((m) => m.type === type);
      if (found.length > 0) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for WS message type "${type}"`));
      }
    }, 20);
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

test('AI commentary persists to Supabase, broadcasts over WS, and fails safely when Gemini errors', async () => {
  const matchId = `ai-comm-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'AI Commentary Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  const user = await signupAndLogin('CommFan', `comm.fan.${Date.now()}@example.com`);
  const client = await connectWs(matchId, user.token);
  const waitSub = Date.now();
  while (getSubscriberCount(matchId) < 1 && Date.now() - waitSub < 5000) {
    await new Promise((r) => setTimeout(r, 25));
  }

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

  setGeminiTransport(async () => 'Cracking shot! Launched straight back over the bowler for six.');
  const saved = await generateAndBroadcastCommentary(ball, {
    innings: 1,
    runs: 6,
    wickets: 0,
    legalBalls: 1,
    config: { ballsPerOver: 6 },
  });
  assert.ok(saved);
  assert.equal(saved.isAi, true);

  const wsComms = await waitForType(client.messages, 'commentary');
  assert.equal(wsComms[0].id, saved.id);
  assert.match(wsComms[0].text, /six/i);

  const listRes = await fetch(`${baseUrl}/api/matches/${matchId}/commentaries`);
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.commentaries.length, 1);

  // Gemini failure on a new ball must return null and never throw
  const ball2 = await createBall({
    matchId,
    innings: 1,
    seq: 2,
    over: 0,
    ballNumber: 2,
    runs: 0,
    isWicket: false,
    isLegal: true,
  });
  setGeminiTransport(async () => {
    const err = new Error('Simulated timeout');
    err.statusCode = 504;
    throw err;
  });
  const failed = await generateAndBroadcastCommentary(ball2, null, { maxAttempts: 1 });
  assert.equal(failed, null);

  resetGeminiTransport();
  client.ws.close();
});

test('Ask the Match enforces auth, grounds answers in stored data, handles empty/unsupported cases, and handles AI failures', async () => {
  const matchId = `ai-ask-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Ask Match Test',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });

  // Unauthenticated -> 401
  const unauth = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'What is the score?' }),
  });
  assert.equal(unauth.status, 401);

  const user = await signupAndLogin('AskUser', `ask.user.${Date.now()}@example.com`);

  // Empty question -> 400
  const badReq = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'hi' }),
  });
  assert.equal(badReq.status, 400);

  // Add a ball and verify grounded answer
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

  // Force fallback to Gemini transport for this Gemini-grounded Ask test
  setGroqTransport(async () => {
    const err = new Error('Simulated Groq unavailable');
    err.statusCode = 503;
    err.retryable = true;
    throw err;
  });

  let capturedPrompt = '';
  setGeminiTransport(async ({ prompt, body }) => {
    capturedPrompt = prompt || JSON.stringify(body || {});
    if (prompt.includes('What is the weather')) {
      return 'The stored match data does not contain that information.';
    }
    return 'Southern Strikers are 4/0 after 0.1 overs.';
  });

  const askScore = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'What is the current score?' }),
  });
  assert.equal(askScore.status, 200);
  const askScoreBody = await askScore.json();
  assert.match(capturedPrompt, /What is the current score\?/);
  assert.match(askScoreBody.answer, /4\/0/);

  const askUnsupported = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'What is the weather forecast at the stadium?' }),
  });
  assert.equal(askUnsupported.status, 200);
  const askUnsupportedBody = await askUnsupported.json();
  assert.match(askUnsupportedBody.answer, /does not contain/i);

  // AI rate limit -> 429
  setGeminiTransport(async () => {
    const err = new Error('AI service rate limit exceeded.');
    err.statusCode = 429;
    throw err;
  });
  const rateLimitRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'Who is winning?' }),
  });
  assert.equal(rateLimitRes.status, 429);

  resetGroqTransport();
  resetGeminiTransport();
});

test('initAiModeration integrates Gemini moderation into chat and degrades safely on AI errors', async () => {
  resetChatRateLimiter();
  resetChatModerator();

  const matchId = `ai-mod-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'AI Moderation Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  const user = await signupAndLogin('AiModUser', `aimod.user.${Date.now()}@example.com`);
  const enabled = initAiModeration();
  assert.equal(enabled, true);

  // Gemini rejects toxic message -> 422
  setGeminiTransport(async () => 'REJECT');
  const rejectRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'Hostile toxic message' }),
  });
  assert.equal(rejectRes.status, 422);

  // Gemini allows clean message -> 201
  setGeminiTransport(async () => 'ALLOW');
  const allowRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'Great bowling spell!' }),
  });
  assert.equal(allowRes.status, 201);

  // Gemini error degrades safely -> 201
  setGeminiTransport(async () => {
    throw new Error('Upstream 500');
  });
  const fallbackRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'Nice boundary!' }),
  });
  assert.equal(fallbackRes.status, 201);

  resetGeminiTransport();
  resetChatModerator();
  resetChatRateLimiter();
});
