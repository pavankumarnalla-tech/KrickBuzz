import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import {
  resetGeminiTransport,
  setGeminiTransport,
} from '../src/services/gemini.service.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';

let httpServer;
let baseUrl;
const createdMatchIds = [];
const createdUserIds = [];

async function setupUserAndMatch(prefix) {
  const user = await prisma.user.create({
    data: {
      name: 'Grounding Fan',
      email: `grounding-${Date.now()}-${Math.floor(Math.random() * 10000)}@krikbuzz.test`,
      passwordHash: 'not-used',
      role: 'USER',
    },
  });
  createdUserIds.push(user.id);
  const token = jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, { expiresIn: '1h' });

  const matchId = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  createdMatchIds.push(matchId);
  await prisma.match.create({
    data: {
      id: matchId,
      title: `Grounding ${prefix}`,
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });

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

  return { user, token, matchId };
}

test.before(async () => {
  await new Promise((resolve) => {
    httpServer = app.listen(0, () => {
      const { port } = httpServer.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  resetGroqTransport();
  resetGeminiTransport();
  if (createdMatchIds.length > 0) {
    await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test('1. Refuses future-outcome and unsupported-trait questions without invoking speculative generation', async () => {
  const { token, matchId } = await setupUserAndMatch('refusal');

  let aiInvoked = 0;
  setGroqTransport(async () => {
    aiInvoked += 1;
    return { choices: [{ message: { role: 'assistant', content: 'Should not run' } }] };
  });

  for (const question of [
    'What will happen in the next over?',
    'Who will win this match?',
  ]) {
    const res = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.match(body.answer, /cannot predict/i);
    assert.equal(body.grounded, true);
  }

  const styleRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question: "What is the bowler's usual bowling style?" }),
  });
  assert.equal(styleRes.status, 200);
  const styleBody = await styleRes.json();
  assert.match(styleBody.answer, /not recorded|cannot answer/i);
  assert.equal(aiInvoked, 0);
});

test('2. Valid current-score question uses Groq primary and Gemini fallback with stored match data', async () => {
  const { token, matchId } = await setupUserAndMatch('valid-score');

  let groqCall = 0;
  setGroqTransport(async ({ body }) => {
    groqCall += 1;
    if (groqCall === 1) {
      return {
        choices: [
          {
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'call_score_1',
                  type: 'function',
                  function: {
                    name: 'get_demo_live_match_state',
                    arguments: JSON.stringify({ matchId }),
                  },
                },
              ],
            },
          },
        ],
      };
    }
    const toolMsg = JSON.parse(body.messages.find((m) => m.role === 'tool').content);
    assert.equal(toolMsg.scoreboard.currentScore, '6/0');
    return {
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'Southern Strikers are **6/0** after 0.1 overs.',
          },
        },
      ],
    };
  });

  const groqRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question: 'What is the current score?' }),
  });
  assert.equal(groqRes.status, 200);
  const groqBody = await groqRes.json();
  assert.equal(groqBody.provider, 'groq');
  assert.deepEqual(groqBody.toolsUsed, ['get_demo_live_match_state']);
  assert.match(groqBody.answer, /6\/0/);

  // Gemini fallback still works for valid score question when Groq returns 503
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
          parts: [{ text: 'Southern Strikers are currently 6/0.' }],
        },
      },
    ],
  }));

  const gemRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question: 'What is the current score?' }),
  });
  assert.equal(gemRes.status, 200);
  const gemBody = await gemRes.json();
  assert.equal(gemBody.provider, 'gemini');
  assert.match(gemBody.answer, /6\/0/);
});
