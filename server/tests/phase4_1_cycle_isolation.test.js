import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  applyBallToState,
  createInitialState,
  generateNextDelivery,
  reconstructStateFromBalls,
} from '../src/engine/matchEngine.js';
import { hasOverStarted } from '../src/engine/predictionScoring.js';
import { createBall, getBallsForMatch } from '../src/services/ball.service.js';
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

test('Engine increments cycleNumber exactly once on COMPLETED -> Innings 1 transition and hasOverStarted scopes to active cycle', () => {
  let state = createInitialState('cycle-unit', { maxOvers: 1, maxWickets: 10 });
  assert.equal(state.cycleNumber, 1);

  // Cycle 1 Innings 1 (6 balls -> 6 runs, transitions to Innings 2 target 7)
  const cycle1Balls = [];
  for (let i = 1; i <= 6; i++) {
    const b = { cycleNumber: 1, innings: 1, seq: i, over: 0, ballNumber: i, runs: 1, isWicket: false, isLegal: true };
    cycle1Balls.push(b);
    state = applyBallToState(state, b);
  }
  assert.equal(state.innings, 2);
  assert.equal(state.cycleNumber, 1);

  // Cycle 1 Innings 2 (1 ball of 6 + 1 = 7 runs -> COMPLETED)
  const b7 = { cycleNumber: 1, innings: 2, seq: 7, over: 0, ballNumber: 1, runs: 6, isWicket: false, isLegal: true };
  const b8 = { cycleNumber: 1, innings: 2, seq: 8, over: 0, ballNumber: 2, runs: 1, isWicket: false, isLegal: true };
  cycle1Balls.push(b7, b8);
  state = applyBallToState(state, b7);
  state = applyBallToState(state, b8);
  assert.equal(state.status, 'COMPLETED');

  // Next delivery generated must increment cycleNumber to 2 and reset innings to 1
  const nextGen = generateNextDelivery(state, () => 0.5);
  assert.equal(nextGen.cycleNumber, 2);
  assert.equal(nextGen.innings, 1);
  assert.equal(nextGen.seq, 9);

  // Apply Cycle 2 ball 1 (Over 0) -> cycleNumber becomes 2
  state = applyBallToState(state, nextGen);
  assert.equal(state.cycleNumber, 2);
  assert.equal(state.innings, 1);

  // Even though cycle1Balls has (innings: 1, over: 0), Cycle 2 Over 1 has NOT started!
  assert.equal(hasOverStarted([...cycle1Balls, nextGen], state, 1, 1), false);
  // Cycle 2 Over 0 HAS started
  assert.equal(hasOverStarted([...cycle1Balls, nextGen], state, 1, 0), true);
});

test('Cycle isolation: old-cycle balls do not lock new-cycle over, same user can predict same over in Cycle 2, scoring counts only Cycle 2 runs, and historical records remain accessible', async () => {
  const matchId = `cycle-iso-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Cycle Isolation Integration Test',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });

  const user = await signupAndLogin('CycleUser', `cycle.${Date.now()}@example.com`);

  // 1. User predicts Cycle 1, Innings 1, Over 0 (bucket 11+)
  const c1PredRes = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
    body: JSON.stringify({ innings: 1, over: 0, bucket: '11+' }),
  });
  assert.equal(c1PredRes.status, 201);
  const c1PredBody = await c1PredRes.json();
  assert.equal(c1PredBody.prediction.cycleNumber, 1);

  // 2. Complete Cycle 1 (1 over per innings simulated via 20 overs? No: make Cycle 1 all-out in Innings 1 & chased in Innings 2 using 10 wickets in Over 0 & Over 1!)
  // Cycle 1 Innings 1: 6 balls in Over 0 totaling 12 runs (bucket 11+ -> 10 pts) + 10 wickets across Over 1 & 2
  let seq = 1;
  for (let i = 1; i <= 6; i++) {
    await createBall({
      matchId,
      cycleNumber: 1,
      innings: 1,
      seq: seq++,
      over: 0,
      ballNumber: i,
      runs: 2,
      isWicket: false,
      isLegal: true,
    });
  }
  const c1Score = await scoreCompletedOver(matchId, 1, 1, 0);
  assert.equal(c1Score.actualRuns, 12);
  assert.equal(c1Score.scoredCount, 1);

  // 10 wickets in Innings 1 Over 1..2 to end Innings 1
  for (let w = 1; w <= 10; w++) {
    await createBall({
      matchId,
      cycleNumber: 1,
      innings: 1,
      seq: seq++,
      over: 1 + Math.floor((w - 1) / 6),
      ballNumber: ((w - 1) % 6) + 1,
      runs: 0,
      isWicket: true,
      isLegal: true,
    });
  }

  // Cycle 1 Innings 2: 3 balls of 6+6+1 = 13 runs -> Cycle 1 COMPLETED!
  await createBall({ matchId, cycleNumber: 1, innings: 2, seq: seq++, over: 0, ballNumber: 1, runs: 6, isWicket: false, isLegal: true });
  await createBall({ matchId, cycleNumber: 1, innings: 2, seq: seq++, over: 0, ballNumber: 2, runs: 6, isWicket: false, isLegal: true });
  await createBall({ matchId, cycleNumber: 1, innings: 2, seq: seq++, over: 0, ballNumber: 3, runs: 1, isWicket: false, isLegal: true });

  // 3. Start Cycle 2 with 1 delivery in Innings 1, Over 0 (1 run) -> Cycle 2 Over 1 is NOT started!
  // Wait: to test Cycle 2 Over 0 prediction BEFORE Cycle 2 Over 0 starts, let's check state right after Cycle 1 COMPLETED?
  // Note: When status === 'COMPLETED', hasOverStarted returns true until Cycle 2 starts.
  // Once Cycle 2 starts at Over 0, Cycle 2 Over 1 (over: 1) is open for prediction even though Cycle 1 had Over 1!
  await createBall({
    matchId,
    cycleNumber: 2,
    innings: 1,
    seq: seq++,
    over: 0,
    ballNumber: 1,
    runs: 1,
    isWicket: false,
    isLegal: true,
  });

  // Also create a Cycle 1 prediction for Over 1 so we prove the SAME user can predict Over 1 in Cycle 2
  await prisma.prediction.create({
    data: {
      matchId,
      userId: user.user.id,
      cycleNumber: 1,
      innings: 1,
      over: 1,
      bucket: '0-5',
      points: 10,
      isScored: true,
    },
  });

  // 4. User submits prediction for Cycle 2, Innings 1, Over 1 (bucket 0-5)
  // Must succeed (201) despite Cycle 1 having Over 1 balls AND Cycle 1 having a prediction by the same user for Over 1!
  const c2PredRes = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.token}` },
    body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
  });
  assert.equal(c2PredRes.status, 201);
  const c2PredBody = await c2PredRes.json();
  assert.equal(c2PredBody.prediction.cycleNumber, 2);

  // 5. Complete Cycle 2, Innings 1, Over 1 with 3 total runs (0-5)
  for (let i = 1; i <= 6; i++) {
    await createBall({
      matchId,
      cycleNumber: 2,
      innings: 1,
      seq: seq++,
      over: 1,
      ballNumber: i,
      runs: i <= 3 ? 1 : 0,
      isWicket: false,
      isLegal: true,
    });
  }

  // Score Cycle 2 Over 1 -> must count ONLY Cycle 2's 3 runs (not Cycle 1's Over 1 deliveries)
  const c2Score = await scoreCompletedOver(matchId, 2, 1, 1);
  assert.equal(c2Score.actualRuns, 3);
  assert.equal(c2Score.scoredCount, 1);

  // 6. Historical balls and predictions from both Cycle 1 and Cycle 2 remain intact
  const allBalls = await getBallsForMatch(matchId);
  assert.ok(allBalls.some((b) => b.cycleNumber === 1));
  assert.ok(allBalls.some((b) => b.cycleNumber === 2));

  const myPredsRes = await fetch(`${baseUrl}/api/matches/${matchId}/predictions`, {
    headers: { Authorization: `Bearer ${user.token}` },
  });
  assert.equal(myPredsRes.status, 200);
  const myPredsBody = await myPredsRes.json();
  assert.equal(myPredsBody.predictions.length, 3);
  assert.ok(myPredsBody.predictions.some((p) => p.cycleNumber === 1));
  assert.ok(myPredsBody.predictions.some((p) => p.cycleNumber === 2 && p.points === 10));

  const snapshotRes = await fetch(`${baseUrl}/api/matches/${matchId}`);
  const snapshot = await snapshotRes.json();
  assert.equal(snapshot.scoreboard.cycleNumber, 2);
});
