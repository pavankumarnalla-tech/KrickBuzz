import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBallToScoreboard,
  createInitialScoreboard,
} from '../src/utils/scoreboard.js';

test('Frontend scoreboard updates CRR and RRR across WS deliveries, extras, and innings completion', () => {
  let sb = createInitialScoreboard({ maxOvers: 1, maxWickets: 2, ballsPerOver: 6 });
  assert.equal(sb.currentRunRate, 0);
  assert.equal(sb.requiredRunRate, null);

  // Innings 1: extra then 6 legal balls (1 run each) -> total 7 -> target 8
  sb = applyBallToScoreboard(sb, {
    seq: 1,
    innings: 1,
    runs: 1,
    isWicket: false,
    isLegal: false,
  });
  assert.equal(sb.currentRunRate, 0);
  assert.equal(sb.requiredRunRate, null);

  for (let i = 1; i <= 6; i++) {
    sb = applyBallToScoreboard(sb, {
      seq: 1 + i,
      innings: 1,
      runs: 1,
      isWicket: false,
      isLegal: true,
    });
  }
  assert.equal(sb.innings, 2);
  assert.equal(sb.target, 8);
  assert.equal(sb.currentRunRate, 0);
  assert.equal(sb.requiredRunRate, 8);

  // Innings 2: 2 runs off 1st legal ball -> CRR 12.00, need 6 off 5 -> RRR 7.20
  sb = applyBallToScoreboard(sb, {
    seq: 8,
    innings: 2,
    runs: 2,
    isWicket: false,
    isLegal: true,
  });
  assert.equal(sb.currentRunRate, 12);
  assert.equal(sb.requiredRunRate, 7.2);

  // Complete chase with a 6 -> COMPLETED, CRR 24.00, RRR null
  sb = applyBallToScoreboard(sb, {
    seq: 9,
    innings: 2,
    runs: 6,
    isWicket: false,
    isLegal: true,
  });
  assert.equal(sb.status, 'COMPLETED');
  assert.equal(sb.currentRunRate, 24);
  assert.equal(sb.requiredRunRate, null);
});
