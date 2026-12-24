import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';
import {
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  resetOpenCricketState,
  resetOpenCricketTransport,
} from '../src/services/openCricket.service.js';

let server;
let baseUrl;
const createdEmails = [];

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

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  resetGroqTransport();
  resetGeminiTransport();
  resetOpenCricketTransport();
  resetOpenCricketState();
  if (createdEmails.length > 0) {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
  }
  await prisma.$disconnect();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('1. Groq answers a general cricket question', async () => {
  resetGroqTransport();
  resetGeminiTransport();

  const user = await signupAndLogin('GroqGen', `groq.gen.${Date.now()}@example.com`);

  const res = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({
      question: 'In cricket, what is a powerplay in a T20 match? Answer in 2 sentences.',
    }),
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.provider, 'groq');
  assert.ok(typeof body.answer === 'string' && body.answer.length > 10);
  assert.match(body.answer, /powerplay|overs|field/i);
});

test('2. Groq dynamically calls an OpenCricket tool and returns actual data', async () => {
  resetGroqTransport();
  resetGeminiTransport();
  resetOpenCricketState();
  resetOpenCricketTransport();

  const user = await signupAndLogin('GroqTool', `groq.tool.${Date.now()}@example.com`);

  const res = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({
      question:
        'Use the OpenCricket search tool to search for "India" and tell me the team ID and how many matches it has.',
    }),
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.provider, 'groq');
  assert.ok(Array.isArray(body.toolsUsed) && body.toolsUsed.length > 0);
  assert.ok(
    body.toolsUsed.includes('search_cricket_players') ||
      body.toolsUsed.includes('search_cricket_matches')
  );
  assert.match(body.answer, /india|team_cs_india/i);
});

test('3. Simulated Groq failure triggers Gemini fallback while preserving conversation context and avoiding duplicate persistence', async () => {
  resetGroqTransport();
  resetGeminiTransport();

  const user = await signupAndLogin('GroqFallback', `groq.fb.${Date.now()}@example.com`);

  // Turn 1 succeeds on Groq to establish conversation history
  const turn1Res = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({
      question: 'What does LBW stand for in cricket?',
    }),
  });
  assert.equal(turn1Res.status, 200);
  const turn1 = await turn1Res.json();
  assert.equal(turn1.provider, 'groq');

  // Turn 2: simulate retryable Groq 503 failure -> Gemini fallback receives Turn 1 context
  setGroqTransport(async () => {
    const err = new Error('Simulated Groq 503');
    err.statusCode = 503;
    err.code = 'AI_UPSTREAM_ERROR';
    err.retryable = true;
    throw err;
  });

  let geminiReceivedHistory = [];
  setGeminiTransport(async ({ body }) => {
    geminiReceivedHistory = body.contents.map((c) => c.parts?.[0]?.text).filter(Boolean);
    return 'Yes, it stands for Leg Before Wicket, and it occurs when the ball hits the batter in line with the stumps.';
  });

  const turn2Res = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({
      question: 'Can you explain when it is given out?',
    }),
  });

  assert.equal(turn2Res.status, 200);
  const turn2 = await turn2Res.json();
  assert.equal(turn2.provider, 'gemini');
  assert.match(turn2.answer, /Leg Before Wicket/i);

  // Verify Gemini received Turn 1 context
  assert.ok(geminiReceivedHistory.includes('What does LBW stand for in cricket?'));
  assert.ok(geminiReceivedHistory.includes('Can you explain when it is given out?'));

  // Verify DB has exactly 4 rows (2 turns: 2 user + 2 model), zero duplicates
  const dbRows = await prisma.askMessage.findMany({
    where: { userId: user.user.id, matchId: 'demo' },
    orderBy: { createdAt: 'asc' },
  });
  assert.equal(dbRows.length, 4);
  assert.equal(turn2.history.length, 4);

  resetGroqTransport();
  resetGeminiTransport();
});
