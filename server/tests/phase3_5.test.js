import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  closeWebSocketServer,
  getSubscriberCount,
  initWebSocketServer,
} from '../src/ws/wsServer.js';
import { resetChatRateLimiter } from '../src/middleware/rateLimit.middleware.js';
import {
  resetChatModerator,
  setChatModerator,
} from '../src/services/moderation.service.js';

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

function waitForChatCount(messages, count, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const chatMsgs = messages.filter((m) => m.type === 'chat');
      if (chatMsgs.length >= count) {
        clearInterval(timer);
        resolve(chatMsgs);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for ${count} chat messages`));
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

test('Live chat enforces auth, validation, persistence, multi-client WS broadcast, and history retrieval', async () => {
  resetChatRateLimiter();
  resetChatModerator();

  const matchId = `chat-test-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Live Chat Integration Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  // Unauthenticated POST -> 401
  const unauth = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello' }),
  });
  assert.equal(unauth.status, 401);

  const user = await signupAndLogin('ChatFan', `chat.fan.${Date.now()}@example.com`);

  // Empty text -> 400
  const emptyRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: '   ' }),
  });
  assert.equal(emptyRes.status, 400);

  // Connect two WebSocket clients
  const c1 = await connectWs(matchId, user.token);
  const c2 = await connectWs(matchId, user.token);

  const waitSub = Date.now();
  while (getSubscriberCount(matchId) < 2 && Date.now() - waitSub < 5000) {
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(getSubscriberCount(matchId), 2);

  // Send valid message -> 201 + broadcast to both clients
  const postRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'What a yorker!' }),
  });
  assert.equal(postRes.status, 201);
  const postBody = await postRes.json();
  assert.equal(postBody.message.username, 'ChatFan');
  assert.equal(postBody.message.text, 'What a yorker!');

  const [c1Chats, c2Chats] = await Promise.all([
    waitForChatCount(c1.messages, 1),
    waitForChatCount(c2.messages, 1),
  ]);
  assert.equal(c1Chats[0].id, postBody.message.id);
  assert.equal(c2Chats[0].text, 'What a yorker!');

  // Disconnect c2, post another message, verify history retrieval
  c2.ws.close();
  await new Promise((r) => setTimeout(r, 50));

  const postRes2 = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'Six over long-on!' }),
  });
  assert.equal(postRes2.status, 201);

  const historyRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`);
  assert.equal(historyRes.status, 200);
  const historyBody = await historyRes.json();
  assert.equal(historyBody.messages.length, 2);
  assert.equal(historyBody.messages[0].text, 'What a yorker!');
  assert.equal(historyBody.messages[1].text, 'Six over long-on!');

  c1.ws.close();
});

test('Live chat enforces moderation (422), safe moderation error fallback, and 5 msgs / 10s rate limit (429)', async (t) => {
  resetChatRateLimiter();
  resetChatModerator();

  const matchId = `chat-mod-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Moderation & Rate Limit Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  const user = await signupAndLogin('ModFan', `chat.mod.${Date.now()}@example.com`);

  // Baseline abusive filter -> 422
  const abusiveRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'You are an asshole' }),
  });
  assert.equal(abusiveRes.status, 422);

  // Custom AI moderation hook rejecting -> 422
  setChatModerator(async (txt) => ({
    allowed: !txt.includes('spam-link'),
    reason: 'Blocked by AI moderation',
  }));
  const aiRejectRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ text: 'Check this spam-link now' }),
  });
  assert.equal(aiRejectRes.status, 422);

  // AI moderation hook throwing an error must NOT crash server
  setChatModerator(async () => {
    throw new Error('Gemini API timeout');
  });

  // Reset rate limit counter and freeze Date.now() so remote DB latency cannot expire the 10s window
  resetChatRateLimiter();
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });

  try {
    // Send 5 valid messages concurrently within 10s -> all 201
    const burstResponses = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${user.token}`,
          },
          body: JSON.stringify({ text: `Cheer #${i}` }),
        })
      )
    );
    for (const okRes of burstResponses) {
      assert.equal(okRes.status, 201);
    }

    // 6th message within 10s -> 429 Too Many Requests
    const rateLimitedRes = await fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${user.token}`,
      },
      body: JSON.stringify({ text: 'Cheer #6' }),
    });
    assert.equal(rateLimitedRes.status, 429);
  } finally {
    t.mock.timers.reset();
    resetChatModerator();
    resetChatRateLimiter();
  }
});
