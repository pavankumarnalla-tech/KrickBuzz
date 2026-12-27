import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { createBall } from '../src/services/ball.service.js';
import { executeCricketTool } from '../src/services/cricketTools.service.js';
import { scoreCompletedOver } from '../src/services/prediction.service.js';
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

async function createTestUser(name) {
  const user = await prisma.user.create({
    data: {
      name,
      email: `m6-pred-tool-${Date.now()}-${Math.floor(Math.random() * 10000)}@krikbuzz.test`,
      passwordHash: 'not-used',
      role: 'USER',
    },
  });
  createdUserIds.push(user.id);
  const token = jwt.sign({ sub: user.id, role: user.role }, env.jwtSecret, { expiresIn: '1h' });
  return { user, token };
}

async function createTestMatch(prefix) {
  const matchId = `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

test('1. Tool execution: user isolation, cycle/innings isolation, leaderboard accuracy, and missing data', async () => {
  const matchId = await createTestMatch('m6-pred-tools');
  const { user: userA } = await createTestUser('Alice Predictor');
  const { user: userB } = await createTestUser('Bob Predictor');

  // Missing auth context for personal predictions
  const unauthPred = await executeCricketTool('get_user_match_predictions', { matchId }, {});
  assert.equal(unauthPred.found, false);
  assert.equal(unauthPred.authenticated, false);

  // Empty state before any predictions
  const emptyPred = await executeCricketTool(
    'get_user_match_predictions',
    { matchId },
    { userId: userA.id, matchId }
  );
  assert.equal(emptyPred.found, true);
  assert.equal(emptyPred.hasPredictions, false);
  assert.equal(emptyPred.scoringRules.exactPoints, 10);
  assert.equal(emptyPred.scoringRules.adjacentPoints, 3);

  const emptyLb = await executeCricketTool(
    'get_match_prediction_leaderboard',
    { matchId, userName: 'Nobody' },
    { userId: userA.id, matchId }
  );
  assert.equal(emptyLb.found, true);
  assert.equal(emptyLb.hasEntries, false);
  assert.equal(emptyLb.leader, null);
  assert.equal(emptyLb.userFound, false);

  // Cycle 1: userA predicts over 0 ('6-10', exact=10), userB predicts over 0 ('0-5', adj=3)
  await prisma.prediction.createMany({
    data: [
      { matchId, userId: userA.id, cycleNumber: 1, innings: 1, over: 0, bucket: '6-10' },
      { matchId, userId: userB.id, cycleNumber: 1, innings: 1, over: 0, bucket: '0-5' },
    ],
  });
  for (let b = 1; b <= 6; b++) {
    await createBall({
      matchId,
      cycleNumber: 1,
      innings: 1,
      seq: b,
      over: 0,
      ballNumber: b,
      runs: b === 1 ? 3 : 1, // total 8 -> '6-10'
      isWicket: false,
      isLegal: true,
    });
  }
  await scoreCompletedOver(matchId, 1, 1, 0);

  // Cycle 2 starts (seq 7 in cycle 2): userA predicts over 1 ('11+')
  await createBall({
    matchId,
    cycleNumber: 2,
    innings: 1,
    seq: 7,
    over: 0,
    ballNumber: 1,
    runs: 4,
    isWicket: false,
    isLegal: true,
  });
  await prisma.prediction.create({
    data: { matchId, userId: userA.id, cycleNumber: 2, innings: 1, over: 1, bucket: '11+' },
  });

  // Active cycle is 2 -> userA sees only Cycle 2 prediction, userB sees 0 in Cycle 2
  const userACycle2 = await executeCricketTool(
    'get_user_match_predictions',
    { matchId },
    { userId: userA.id, matchId }
  );
  assert.equal(userACycle2.activeCycle, 2);
  assert.equal(userACycle2.predictions.length, 1);
  assert.equal(userACycle2.predictions[0].bucket, '11+');
  assert.equal(userACycle2.predictions[0].overNumber, 2);

  const userBCycle2 = await executeCricketTool(
    'get_user_match_predictions',
    { matchId },
    { userId: userB.id, matchId }
  );
  assert.equal(userBCycle2.hasPredictions, false);

  // Leaderboard is cumulative across cycles: Alice=10 pts (rank 1), Bob=3 pts (rank 2)
  const lb = await executeCricketTool(
    'get_match_prediction_leaderboard',
    { matchId, userName: 'Bob' },
    { userId: userA.id, matchId }
  );
  assert.equal(lb.hasEntries, true);
  assert.equal(lb.leader.name, 'Alice Predictor');
  assert.equal(lb.leader.totalPoints, 10);
  assert.equal(lb.currentUserEntry.userId, userA.id);
  assert.equal(lb.userFound, true);
  assert.equal(lb.matchedUsers[0].name, 'Bob Predictor');
  assert.equal(lb.matchedUsers[0].totalPoints, 3);
});

test('2. Ask Match integrates prediction & leaderboard tools via Groq primary and Gemini fallback', async () => {
  const matchId = await createTestMatch('m6-ask-pred');
  const { user, token } = await createTestUser('Charlie Ask');

  await prisma.prediction.create({
    data: { matchId, userId: user.id, cycleNumber: 1, innings: 1, over: 0, bucket: '6-10', points: 10, isScored: true },
  });

  // Groq tool-calling turn for get_user_match_predictions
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
                  id: 'call_pred_1',
                  type: 'function',
                  function: {
                    name: 'get_user_match_predictions',
                    arguments: JSON.stringify({}),
                  },
                },
              ],
            },
          },
        ],
      };
    }
    const toolMsg = body.messages.find((m) => m.role === 'tool');
    const parsed = JSON.parse(toolMsg.content);
    assert.equal(parsed.predictions.length, 1);
    assert.equal(parsed.predictions[0].bucket, '6-10');
    return {
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'You predicted **6-10** runs for Over 1 and earned **10 points**.',
          },
        },
      ],
    };
  });

  const askRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ question: 'What prediction did I submit for over 1?' }),
  });
  assert.equal(askRes.status, 200);
  const askBody = await askRes.json();
  assert.equal(askBody.provider, 'groq');
  assert.deepEqual(askBody.toolsUsed, ['get_user_match_predictions']);
  assert.match(askBody.answer, /6-10/);

  // Simulated Groq 503 triggers Gemini fallback with get_match_prediction_leaderboard
  setGroqTransport(async () => {
    const err = new Error('Groq unavailable');
    err.statusCode = 503;
    throw err;
  });

  let geminiCall = 0;
  setGeminiTransport(async ({ body }) => {
    geminiCall += 1;
    if (geminiCall === 1) {
      return {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'get_match_prediction_leaderboard',
                    args: {},
                  },
                },
              ],
            },
          },
        ],
      };
    }
    const fnResp = body.contents
      .flatMap((c) => c.parts || [])
      .find((p) => p.functionResponse);
    assert.equal(fnResp.functionResponse.response.result.leader.name, 'Charlie Ask');
    return {
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: 'Charlie Ask leads the leaderboard with 10 points.' }],
          },
        },
      ],
    };
  });

  const lbAskRes = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ question: 'Who is leading the match leaderboard?' }),
  });
  assert.equal(lbAskRes.status, 200);
  const lbAskBody = await lbAskRes.json();
  assert.equal(lbAskBody.provider, 'gemini');
  assert.deepEqual(lbAskBody.toolsUsed, ['get_match_prediction_leaderboard']);
  assert.match(lbAskBody.answer, /Charlie Ask/);
});
