import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  applyBallToState,
  createInitialState,
} from '../src/engine/matchEngine.js';
import { createBall } from '../src/services/ball.service.js';

let server;
let baseUrl;
const createdMatchIds = [];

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
  await prisma.$disconnect();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /api/matches/:id returns currentActors (striker, nonStriker, bowler) with updated stats after new deliveries', async () => {
  const matchId = `actors-snap-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Southern Strikers vs Northern Capitals (Snapshot Test)',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });

  const teamAPlayers = [
    { id: `${matchId}-str-1`, matchId, teamName: 'Southern Strikers', name: 'Aarav Menon (Demo)', role: 'BATTER', battingOrder: 1, isFictional: true },
    { id: `${matchId}-str-2`, matchId, teamName: 'Southern Strikers', name: 'Rohan Kulkarni (Demo)', role: 'BATTER', battingOrder: 2, isFictional: true },
  ];
  const teamBPlayers = [
    { id: `${matchId}-nth-1`, matchId, teamName: 'Northern Capitals', name: 'Deepak Negi (Demo)', role: 'BOWLER', battingOrder: 1, isFictional: true },
  ];
  await prisma.player.createMany({ data: [...teamAPlayers, ...teamBPlayers] });

  // Ball 1: Aarav scores 4 -> remains striker (4(1), 1 four)
  let state = createInitialState(matchId, {}, { teamAPlayers, teamBPlayers });
  const b1 = await createBall({
    matchId,
    cycleNumber: 1,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 4,
    isWicket: false,
    isLegal: true,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId: state.bowlerId,
  });
  state = applyBallToState(state, b1);

  const snap1 = await fetch(`${baseUrl}/api/matches/${matchId}`).then((r) => r.json());
  assert.equal(snap1.currentActors.striker.name, 'Aarav Menon (Demo)');
  assert.equal(snap1.currentActors.striker.isFictional, true);
  assert.equal(snap1.currentActors.striker.batting.runs, 4);
  assert.equal(snap1.currentActors.striker.batting.ballsFaced, 1);
  assert.equal(snap1.currentActors.striker.batting.fours, 1);
  assert.equal(snap1.currentActors.nonStriker.name, 'Rohan Kulkarni (Demo)');
  assert.equal(snap1.currentActors.bowler.name, 'Deepak Negi (Demo)');
  assert.equal(snap1.currentActors.bowler.bowling.runsConceded, 4);
  assert.equal(snap1.currentActors.bowler.bowling.overs, '0.1');

  // Ball 2: Aarav scores 1 -> strike rotates to Rohan Kulkarni (Demo)
  const b2 = await createBall({
    matchId,
    cycleNumber: 1,
    innings: 1,
    seq: 2,
    over: 0,
    ballNumber: 2,
    runs: 1,
    isWicket: false,
    isLegal: true,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId: state.bowlerId,
  });
  state = applyBallToState(state, b2);

  const snap2 = await fetch(`${baseUrl}/api/matches/${matchId}`).then((r) => r.json());
  assert.equal(snap2.currentActors.striker.name, 'Rohan Kulkarni (Demo)');
  assert.equal(snap2.currentActors.nonStriker.name, 'Aarav Menon (Demo)');
  assert.equal(snap2.currentActors.nonStriker.batting.runs, 5);
  assert.equal(snap2.currentActors.nonStriker.batting.ballsFaced, 2);
  assert.equal(snap2.currentActors.bowler.bowling.runsConceded, 5);
  assert.equal(snap2.currentActors.bowler.bowling.overs, '0.2');
});
