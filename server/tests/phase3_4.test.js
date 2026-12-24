import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  calculatePredictionPoints,
  getBucketForRuns,
} from '../src/engine/predictionScoring.js';
import { createBall } from '../src/services/ball.service.js';
import { scoreCompletedOver } from '../src/services/prediction.service.js';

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

test('Scoring helper awards 10 for exact, 3 for adjacent, and 0 otherwise', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');

  // Exact = 10
  assert.equal(calculatePredictionPoints('0-5', 4), 10);
  assert.equal(calculatePredictionPoints('6-10', 8), 10);
  assert.equal(calculatePredictionPoints('11+', 15), 10);

  // Adjacent = 3
  assert.equal(calculatePredictionPoints('0-5', 7), 3);
  assert.equal(calculatePredictionPoints('6-10', 3), 3);
  assert.equal(calculatePredictionPoints('6-10', 12), 3);
  assert.equal(calculatePredictionPoints('11+', 9), 3);

  // Non-adjacent = 0
  assert.equal(calculatePredictionPoints('0-5', 14), 0);
  assert.equal(calculatePredictionPoints('11+', 2), 0);
});

test('Predictions API enforces auth, input validation, duplicate prevention, over locking, single scoring, and leaderboard ranking', async () => {
  const matchId = `pred-test-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Prediction Integration Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  // Unauthenticated -> 401
  const unauthRes = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
  });
  assert.equal(unauthRes.status, 401);

  const ts = Date.now();
  const u1 = await signupAndLogin('Alpha', `pred.alpha.${ts}@example.com`);
  const u2 = await signupAndLogin('Bravo', `pred.bravo.${ts}@example.com`);
  const u3 = await signupAndLogin('Charlie', `pred.charlie.${ts}@example.com`);

  // Invalid bucket -> 400
  const badBucket = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u1.token}`,
    },
    body: JSON.stringify({ innings: 1, over: 0, bucket: '12-15' }),
  });
  assert.equal(badBucket.status, 400);

  // Valid prediction creation -> 201
  const p1 = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u1.token}`,
    },
    body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
  });
  assert.equal(p1.status, 201);

  // Duplicate prediction for same user/innings/over -> 409
  const dup = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u1.token}`,
    },
    body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
  });
  assert.equal(dup.status, 409);

  // u2 predicts 6-10, u3 predicts 11+ for over 0
  const p2 = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u2.token}`,
    },
    body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
  });
  assert.equal(p2.status, 201);

  // Start over 0 with 1 wide (runs=1, isLegal=false) -> over 0 is now locked!
  await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 0,
    runs: 1,
    isWicket: false,
    isLegal: false,
  });

  // u3 tries to predict over 0 after it started -> 409
  const lockedRes = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u3.token}`,
    },
    body: JSON.stringify({ innings: 1, over: 0, bucket: '11+' }),
  });
  assert.equal(lockedRes.status, 409);

  // u3 predicts over 1 before over 1 starts -> 201
  const p3Over1 = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u3.token}`,
    },
    body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
  });
  assert.equal(p3Over1.status, 201);

  // Complete over 0 with 6 legal balls totaling 7 more runs (total with wide = 8 runs -> bucket 6-10)
  const over0LegalRuns = [2, 1, 1, 1, 1, 1];
  for (let i = 0; i < 6; i++) {
    await createBall({
      matchId,
      innings: 1,
      seq: i + 2,
      over: 0,
      ballNumber: i + 1,
      runs: over0LegalRuns[i],
      isWicket: false,
      isLegal: true,
    });
  }

  // Score over 0 -> u2 gets 10 (exact 6-10), u1 gets 3 (adjacent 0-5)
  const firstScore = await scoreCompletedOver(matchId, 1, 0);
  assert.equal(firstScore.actualRuns, 8);
  assert.equal(firstScore.scoredCount, 2);

  // Second call must be a no-op (score only once!)
  const secondScore = await scoreCompletedOver(matchId, 1, 0);
  assert.equal(secondScore.scoredCount, 0);

  // Complete over 1 with 6 legal balls totaling 2 runs (bucket 0-5) -> u3 (11+) gets 0 points
  for (let i = 0; i < 6; i++) {
    await createBall({
      matchId,
      innings: 1,
      seq: i + 8,
      over: 1,
      ballNumber: i + 1,
      runs: i === 0 ? 2 : 0,
      isWicket: false,
      isLegal: true,
    });
  }
  const over1Score = await scoreCompletedOver(matchId, 1, 1);
  assert.equal(over1Score.actualRuns, 2);
  assert.equal(over1Score.scoredCount, 1);

  // Verify leaderboard ranking: Bravo (10) -> Alpha (3) -> Charlie (0)
  const lbRes = await fetch(`${baseUrl}/api/matches/${matchId}/leaderboard`);
  assert.equal(lbRes.status, 200);
  const lbBody = await lbRes.json();
  assert.equal(lbBody.leaderboard.length, 3);
  assert.deepEqual(
    lbBody.leaderboard.map((r) => ({ rank: r.rank, name: r.name, totalPoints: r.totalPoints })),
    [
      { rank: 1, name: 'Bravo', totalPoints: 10 },
      { rank: 2, name: 'Alpha', totalPoints: 3 },
      { rank: 3, name: 'Charlie', totalPoints: 0 },
    ]
  );
  assert.equal(lbBody.leaderboard[0].email, undefined);
  assert.equal(lbBody.leaderboard[0].passwordHash, undefined);
});
