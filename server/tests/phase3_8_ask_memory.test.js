import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import { askMatchQuestion } from '../src/services/ask.service.js';
import {
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';

let server;
let baseUrl;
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
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Ask AI persists AskMessage turns in Supabase, resolves follow-ups with fresh tool data, and supports clear-chat', async () => {
  const matchId = `ask-mem-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Ask Memory Test Match',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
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

  const user = await signupAndLogin('MemUser', `ask.mem.${Date.now()}@example.com`);

  // Empty history initially
  const initHistRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask/history`, {
    headers: { Authorization: `Bearer ${user.token}` },
  });
  assert.equal(initHistRes.status, 200);
  const initHist = await initHistRes.json();
  assert.deepEqual(initHist.history, []);

  // Force fallback to Gemini transport for deterministic multi-turn functionCall/contents assertions
  setGroqTransport(async () => {
    const err = new Error('Simulated Groq unavailable');
    err.statusCode = 503;
    err.retryable = true;
    throw err;
  });

  const capturedBodies = [];
  setGeminiTransport(async ({ body }) => {
    capturedBodies.push(body);
    const lastPart = body.contents[body.contents.length - 1]?.parts?.[0];
    if (lastPart?.text === 'Who is the current batsman?') {
      return 'The simulated demo match tracks team scores (4/0) without individual batsman names.';
    }
    if (lastPart?.text === 'How many runs has he scored?') {
      return 'Individual batsman runs are not stored in the demo match, though the team total is 4/0.';
    }
    if (lastPart?.text === 'And what is the updated score now?') {
      return {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'get_demo_live_match_state',
                    args: { matchId },
                  },
                },
              ],
            },
          },
        ],
      };
    }
    if (lastPart?.functionResponse) {
      const sb = lastPart.functionResponse.response.result.scoreboard;
      return `Southern Strikers are now ${sb.runs}/${sb.wickets} in ${sb.overs} overs.`;
    }
    return 'Grounded response.';
  });

  // Turn 1
  const q1 = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'Who is the current batsman?' }),
  });
  assert.equal(q1.status, 200);
  const b1 = await q1.json();
  assert.equal(b1.history.length, 2);

  // Turn 2: Follow-up with pronoun -> contents must include Turn 1
  const q2 = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'How many runs has he scored?' }),
  });
  assert.equal(q2.status, 200);
  const contentsTexts = capturedBodies[1].contents.map((c) => c.parts?.[0]?.text);
  assert.ok(contentsTexts.includes('Who is the current batsman?'));

  // Live match data changes (new 6-run ball persisted)
  await createBall({
    matchId,
    innings: 1,
    seq: 2,
    over: 0,
    ballNumber: 2,
    runs: 6,
    isWicket: false,
    isLegal: true,
  });

  // Turn 3: Tool call fetches fresh 10/0 in 0.2 overs
  const q3 = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({ question: 'And what is the updated score now?' }),
  });
  assert.equal(q3.status, 200);
  const b3 = await q3.json();
  assert.match(b3.answer, /10\/0 in 0\.2 overs/);
  assert.ok(b3.toolsUsed.includes('get_demo_live_match_state'));

  // Page refresh simulation: GET /ask/history returns all 6 messages (3 turns)
  const refreshRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask/history`, {
    headers: { Authorization: `Bearer ${user.token}` },
  });
  assert.equal(refreshRes.status, 200);
  const refreshBody = await refreshRes.json();
  assert.equal(refreshBody.history.length, 6);

  // Clear chat
  const clearRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask/history`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${user.token}` },
  });
  assert.equal(clearRes.status, 200);

  const afterClearRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask/history`, {
    headers: { Authorization: `Bearer ${user.token}` },
  });
  const afterClearBody = await afterClearRes.json();
  assert.deepEqual(afterClearBody.history, []);

  resetGeminiTransport();
});

test('Ask AI isolates DB history per user and match and enforces configurable history window', async () => {
  const ts = Date.now();
  const m1 = `ask-iso1-${ts}`;
  const m2 = `ask-iso2-${ts}`;
  createdMatchIds.push(m1, m2);

  await prisma.match.createMany({
    data: [
      { id: m1, title: 'Match 1', teamA: 'A1', teamB: 'B1', status: 'LIVE' },
      { id: m2, title: 'Match 2', teamA: 'A2', teamB: 'B2', status: 'LIVE' },
    ],
  });

  const u1 = await signupAndLogin('IsoOne', `iso1.${ts}@example.com`);
  const u2 = await signupAndLogin('IsoTwo', `iso2.${ts}@example.com`);

  setGroqTransport(async () => {
    const err = new Error('Simulated Groq unavailable');
    err.statusCode = 503;
    err.retryable = true;
    throw err;
  });
  setGeminiTransport(async () => 'Answer.');

  await fetch(`${baseUrl}/api/matches/${m1}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
    body: JSON.stringify({ question: 'User1 Match1 question' }),
  });

  const u2m1 = await fetch(`${baseUrl}/api/matches/${m1}/ask/history`, {
    headers: { Authorization: `Bearer ${u2.token}` },
  }).then((r) => r.json());
  assert.deepEqual(u2m1.history, []);

  const u1m2 = await fetch(`${baseUrl}/api/matches/${m2}/ask/history`, {
    headers: { Authorization: `Bearer ${u1.token}` },
  }).then((r) => r.json());
  assert.deepEqual(u1m2.history, []);

  // Configurable window: maxTurns = 2 keeps only last 4 messages (2 Q&A turns)
  await askMatchQuestion(m1, 'Window Q1', u2.user.id, { maxTurns: 2 });
  await askMatchQuestion(m1, 'Window Q2', u2.user.id, { maxTurns: 2 });
  const winRes = await askMatchQuestion(m1, 'Window Q3', u2.user.id, { maxTurns: 2 });

  assert.equal(winRes.history.length, 4);
  assert.equal(winRes.history[0].text, 'Window Q2');
  assert.equal(winRes.history[2].text, 'Window Q3');

  resetGeminiTransport();
});
