import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBallToState,
  calculateRunRates,
  createInitialState,
} from '../src/engine/matchEngine.js';

test('First innings: zero legal balls and extras-only return CRR 0 and RRR null', () => {
  let state = createInitialState('demo', { maxOvers: 2, maxWickets: 2, ballsPerOver: 6 });
  assert.equal(state.currentRunRate, 0);
  assert.equal(state.requiredRunRate, null);

  // Wide/no-ball with 0 legal balls bowled must not divide by zero
  state = applyBallToState(state, {
    seq: 1,
    innings: 1,
    over: 0,
    ballNumber: 0,
    runs: 2,
    isWicket: false,
    isLegal: false,
  });
  assert.equal(state.runs, 2);
  assert.equal(state.legalBalls, 0);
  assert.equal(state.extras, 1);
  assert.equal(state.currentRunRate, 0);
  assert.equal(state.requiredRunRate, null);

  // First legal ball: 4 runs -> total 6 runs in 1 legal ball -> CRR = 36.00
  state = applyBallToState(state, {
    seq: 2,
    innings: 1,
    over: 0,
    ballNumber: 1,
    runs: 4,
    isWicket: false,
    isLegal: true,
  });
  assert.equal(state.runs, 6);
  assert.equal(state.legalBalls, 1);
  assert.equal(state.currentRunRate, 36);
  assert.equal(state.requiredRunRate, null);
});

test('Second innings: calculates CRR and RRR accurately including extras', () => {
  // 1-over match for concise transition testing (6 legal balls max)
  let state = createInitialState('demo', { maxOvers: 1, maxWickets: 2, ballsPerOver: 6 });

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

  // Transitioned to innings 2 with target = 13, 0 runs, 0 legal balls (6 balls remaining)
  assert.equal(state.innings, 2);
  assert.equal(state.target, 13);
  assert.equal(state.currentRunRate, 0);
  assert.equal(state.requiredRunRate, 13);

  // Bowl an extra (wide, 1 run): runs=1, legalBalls=0, ballsRemaining=6, runsRemaining=12 -> RRR=12.00
  state = applyBallToState(state, {
    seq: 7,
    innings: 2,
    over: 0,
    ballNumber: 0,
    runs: 1,
    isWicket: false,
    isLegal: false,
  });
  assert.equal(state.runs, 1);
  assert.equal(state.legalBalls, 0);
  assert.equal(state.extras, 1);
  assert.equal(state.currentRunRate, 0);
  assert.equal(state.requiredRunRate, 12);

  // Bowl 3 legal balls for 2 runs each: total 7 runs in 3 balls -> CRR = 14.00, need 6 off 3 -> RRR = 12.00
  for (let b = 1; b <= 3; b++) {
    state = applyBallToState(state, {
      seq: 7 + b,
      innings: 2,
      over: 0,
      ballNumber: b,
      runs: 2,
      isWicket: false,
      isLegal: true,
    });
  }
  assert.equal(state.runs, 7);
  assert.equal(state.legalBalls, 3);
  assert.equal(state.currentRunRate, 14);
  assert.equal(state.requiredRunRate, 12);
});

test('Completed innings: clears RRR to null and preserves final CRR', () => {
  let state = createInitialState('demo', { maxOvers: 1, maxWickets: 2, ballsPerOver: 6 });

  for (let i = 1; i <= 6; i++) {
    state = applyBallToState(state, {
      seq: i,
      innings: 1,
      over: 0,
      ballNumber: i,
      runs: 1,
      isWicket: false,
      isLegal: true,
    });
  }
  assert.equal(state.innings, 2);
  assert.equal(state.target, 7);

  // Chase target in 2 legal balls (6 + 1 = 7)
  state = applyBallToState(state, {
    seq: 7,
    innings: 2,
    over: 0,
    ballNumber: 1,
    runs: 6,
    isWicket: false,
    isLegal: true,
  });
  state = applyBallToState(state, {
    seq: 8,
    innings: 2,
    over: 0,
    ballNumber: 2,
    runs: 1,
    isWicket: false,
    isLegal: true,
  });

  assert.equal(state.status, 'COMPLETED');
  assert.equal(state.currentRunRate, 21);
  assert.equal(state.requiredRunRate, null);

  // Zero balls remaining in an uncompleted/completed state never produces Infinity
  const edge = calculateRunRates({
    runs: 10,
    legalBalls: 6,
    innings: 2,
    target: 15,
    status: 'LIVE',
    maxOvers: 1,
    ballsPerOver: 6,
  });
  assert.equal(edge.currentRunRate, 10);
  assert.equal(edge.requiredRunRate, null);
});
