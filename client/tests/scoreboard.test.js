import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBallToScoreboard,
  createInitialScoreboard,
  mergeBallsDeduplicated,
} from '../src/utils/scoreboard.js';

test('applyBallToScoreboard prevents duplicate seq and updates legal balls, extras, and wickets', () => {
  let board = createInitialScoreboard({ maxOvers: 1, maxWickets: 10 });

  const b1 = { seq: 1, innings: 1, over: 0, ballNumber: 1, runs: 4, isWicket: false, isLegal: true };
  const b2 = { seq: 2, innings: 1, over: 0, ballNumber: 1, runs: 1, isWicket: false, isLegal: false };
  const b3 = { seq: 3, innings: 1, over: 0, ballNumber: 2, runs: 0, isWicket: true, isLegal: true };

  board = applyBallToScoreboard(board, b1);
  board = applyBallToScoreboard(board, b2);
  // Duplicate seq=2 must be ignored
  board = applyBallToScoreboard(board, b2);
  board = applyBallToScoreboard(board, b3);

  assert.equal(board.lastSeq, 3);
  assert.equal(board.runs, 5);
  assert.equal(board.extras, 1);
  assert.equal(board.wickets, 1);
  assert.equal(board.legalBalls, 2);
  assert.equal(board.overs, '0.2');
});

test('mergeBallsDeduplicated removes duplicates and sorts ascending by seq', () => {
  const existing = [
    { seq: 2, runs: 1 },
    { seq: 1, runs: 0 },
  ];
  const incoming = [
    { seq: 2, runs: 1 },
    { seq: 4, runs: 6 },
    { seq: 3, runs: 4 },
  ];

  const merged = mergeBallsDeduplicated(existing, incoming);
  assert.deepEqual(
    merged.map((b) => b.seq),
    [1, 2, 3, 4]
  );
});
