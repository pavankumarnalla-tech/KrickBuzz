import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBallToState,
  createInitialState,
  formatOvers,
  generateNextDelivery,
  reconstructStateFromBalls,
  VALID_LEGAL_RUNS,
} from '../src/engine/matchEngine.js';
import {
  createBall,
  getBallsForMatch,
  getLatestSeq,
} from '../src/services/ball.service.js';
import {
  getSimulatorState,
  startDemoSimulator,
  stopDemoSimulator,
  tickDemoSimulator,
} from '../src/engine/matchSimulator.js';
import { prisma } from '../src/config/prisma.js';

const testMatchIds = [];

test.after(async () => {
  stopDemoSimulator();
  if (testMatchIds.length > 0) {
    await prisma.match.deleteMany({
      where: { id: { in: testMatchIds } },
    });
  }
  await prisma.$disconnect();
});

test('Engine tracks legal balls, wides/no-balls, runs (0,1,2,3,4,6), and wickets accurately', () => {
  let state = createInitialState('unit-test', { maxOvers: 2, maxWickets: 10 });

  const deliveries = [
    { seq: 1, innings: 1, over: 0, ballNumber: 1, runs: 0, isWicket: false, isLegal: true },
    { seq: 2, innings: 1, over: 0, ballNumber: 1, runs: 1, isWicket: false, isLegal: false }, // wide
    { seq: 3, innings: 1, over: 0, ballNumber: 2, runs: 4, isWicket: false, isLegal: true },
    { seq: 4, innings: 1, over: 0, ballNumber: 2, runs: 1, isWicket: false, isLegal: false }, // no-ball
    { seq: 5, innings: 1, over: 0, ballNumber: 3, runs: 6, isWicket: false, isLegal: true },
    { seq: 6, innings: 1, over: 0, ballNumber: 4, runs: 2, isWicket: false, isLegal: true },
    { seq: 7, innings: 1, over: 0, ballNumber: 5, runs: 3, isWicket: false, isLegal: true },
    { seq: 8, innings: 1, over: 0, ballNumber: 6, runs: 0, isWicket: true, isLegal: true }, // wicket
  ];

  for (const ball of deliveries) {
    state = applyBallToState(state, ball);
  }

  assert.equal(state.lastSeq, 8);
  assert.equal(state.legalBalls, 6); // 2 illegal deliveries did not increment legalBalls
  assert.equal(formatOvers(state.legalBalls), '1.0');
  assert.equal(state.runs, 17); // 0+1+4+1+6+2+3+0
  assert.equal(state.extras, 2);
  assert.equal(state.wickets, 1);
  assert.equal(state.innings, 1);
});

test('Engine transitions from innings 1 to innings 2 on overs completion and completes on target chase', () => {
  let state = createInitialState('transition-test', { maxOvers: 1, maxWickets: 10 });

  // 6 legal deliveries of 2 runs each = 12 runs in 1.0 over -> transitions to innings 2, target 13
  for (let i = 1; i <= 6; i++) {
    state = applyBallToState(state, {
      seq: i,
      innings: 1,
      over: 0,
      ballNumber: i,
      runs: 2,
      isWicket: false,
      isLegal: true,
    });
  }

  assert.equal(state.innings, 2);
  assert.equal(state.target, 13);
  assert.equal(state.runs, 0);
  assert.equal(state.legalBalls, 0);
  assert.equal(state.innings1Summary.runs, 12);

  // Innings 2: chase target 13 with 6 + 6 + 1
  state = applyBallToState(state, { seq: 7, innings: 2, over: 0, ballNumber: 1, runs: 6, isWicket: false, isLegal: true });
  state = applyBallToState(state, { seq: 8, innings: 2, over: 0, ballNumber: 2, runs: 6, isWicket: false, isLegal: true });
  assert.equal(state.status, 'LIVE');
  state = applyBallToState(state, { seq: 9, innings: 2, over: 0, ballNumber: 3, runs: 1, isWicket: false, isLegal: true });
  assert.equal(state.status, 'COMPLETED');
  assert.equal(state.innings2Summary.runs, 13);
});

test('Engine transitions innings on 10 wickets and supports continuous cycle restart with monotonic seq', () => {
  let state = createInitialState('allout-test', { maxOvers: 20, maxWickets: 10 });

  for (let i = 1; i <= 10; i++) {
    state = applyBallToState(state, {
      seq: i,
      innings: 1,
      over: Math.floor((i - 1) / 6),
      ballNumber: ((i - 1) % 6) + 1,
      runs: 0,
      isWicket: true,
      isLegal: true,
    });
  }

  assert.equal(state.innings, 2);
  assert.equal(state.target, 1);

  // Chase 1 run in innings 2 -> COMPLETED
  state = applyBallToState(state, {
    seq: 11,
    innings: 2,
    over: 0,
    ballNumber: 1,
    runs: 1,
    isWicket: false,
    isLegal: true,
  });
  assert.equal(state.status, 'COMPLETED');

  // Next generated delivery starts fresh innings 1 with seq 12
  const nextBall = generateNextDelivery(state, () => 0.5);
  assert.equal(nextBall.seq, 12);
  assert.equal(nextBall.innings, 1);
  assert.ok(VALID_LEGAL_RUNS.includes(nextBall.runs));
});

test('Supabase Ball persistence enforces unique (matchId, seq) and reconstructs state on restart', async () => {
  const matchId = `test-engine-${Date.now()}`;
  testMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Engine Persistence Test',
      teamA: 'Team A',
      teamB: 'Team B',
      status: 'LIVE',
    },
  });

  await createBall({ matchId, innings: 1, seq: 1, over: 0, ballNumber: 1, runs: 4, isWicket: false, isLegal: true });
  await createBall({ matchId, innings: 1, seq: 2, over: 0, ballNumber: 1, runs: 1, isWicket: false, isLegal: false });
  await createBall({ matchId, innings: 1, seq: 3, over: 0, ballNumber: 2, runs: 6, isWicket: false, isLegal: true });

  // Duplicate seq must fail with P2002
  await assert.rejects(
    () =>
      createBall({
        matchId,
        innings: 1,
        seq: 3,
        over: 0,
        ballNumber: 2,
        runs: 0,
        isWicket: false,
        isLegal: true,
      }),
    (err) => err?.code === 'P2002'
  );

  const persistedBalls = await getBallsForMatch(matchId);
  assert.equal(persistedBalls.length, 3);

  const restored = reconstructStateFromBalls(persistedBalls, matchId);
  assert.equal(restored.lastSeq, 3);
  assert.equal(restored.runs, 11);
  assert.equal(restored.legalBalls, 2);
  assert.equal(restored.extras, 1);
});

test('Demo simulator singleton starts safely, avoids duplicate instances, and persists strictly increasing seq', async () => {
  const seqBefore = await getLatestSeq('demo');

  const firstStart = await startDemoSimulator({ intervalMs: 60000 });
  const secondStart = await startDemoSimulator({ intervalMs: 60000 });

  assert.equal(firstStart.isRunning, true);
  assert.equal(secondStart.isRunning, true);
  assert.equal(firstStart.lastSeq, seqBefore);

  const tickResult = await tickDemoSimulator();
  assert.ok(tickResult, 'Expected tickDemoSimulator to persist a delivery');
  assert.equal(tickResult.ball.matchId, 'demo');
  assert.equal(tickResult.ball.seq, seqBefore + 1);
  assert.equal(getSimulatorState().lastSeq, seqBefore + 1);

  stopDemoSimulator();
  assert.equal(getSimulatorState().isRunning, false);
});
