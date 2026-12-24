import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  applyBallToState,
  createInitialState,
} from '../src/engine/matchEngine.js';
import { createBall } from '../src/services/ball.service.js';
import { executeCricketTool } from '../src/services/cricketTools.service.js';
import {
  resetGroqTransport,
  setGroqTransport,
} from '../src/services/groq.service.js';
import {
  resetGeminiTransport,
} from '../src/services/gemini.service.js';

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

test('1. Demo match returns the correct current striker from persisted match state', async () => {
  resetGroqTransport();
  resetGeminiTransport();

  const matchId = `striker-test-${Date.now()}`;
  createdMatchIds.push(matchId);

  await prisma.match.create({
    data: {
      id: matchId,
      title: 'Southern Strikers vs Northern Capitals (Test)',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });

  const teamAPlayers = [
    { id: `${matchId}-str-1`, matchId, teamName: 'Southern Strikers', name: 'Aarav Menon (Demo)', role: 'BATTER', battingOrder: 1, isFictional: true },
    { id: `${matchId}-str-2`, matchId, teamName: 'Southern Strikers', name: 'Rohan Kulkarni (Demo)', role: 'BATTER', battingOrder: 2, isFictional: true },
    { id: `${matchId}-str-3`, matchId, teamName: 'Southern Strikers', name: 'Vikram Nair (Demo)', role: 'BATTER', battingOrder: 3, isFictional: true },
  ];
  const teamBPlayers = [
    { id: `${matchId}-nth-1`, matchId, teamName: 'Northern Capitals', name: 'Deepak Negi (Demo)', role: 'BOWLER', battingOrder: 1, isFictional: true },
  ];

  await prisma.player.createMany({ data: [...teamAPlayers, ...teamBPlayers] });

  // Ball 1: Aarav (str-1) scores 1 run -> strike rotates to Rohan (str-2)
  let state = createInitialState(matchId, {}, { teamAPlayers, teamBPlayers });
  const b1 = await createBall({
    matchId,
    innings: 1,
    seq: 1,
    over: 0,
    ballNumber: 1,
    runs: 1,
    isWicket: false,
    isLegal: true,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId: state.bowlerId,
  });
  state = applyBallToState(state, b1);
  assert.equal(state.strikerId, `${matchId}-str-2`);

  // Ball 2: Rohan (str-2) is out (wicket) -> Vikram (str-3) replaces him as striker
  const b2 = await createBall({
    matchId,
    innings: 1,
    seq: 2,
    over: 0,
    ballNumber: 2,
    runs: 0,
    isWicket: true,
    isLegal: true,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId: state.bowlerId,
    dismissedPlayerId: state.strikerId,
  });
  state = applyBallToState(state, b2);
  assert.equal(state.strikerId, `${matchId}-str-3`);

  // Verify tool returns Vikram Nair (Demo) as the actual persisted striker
  const toolState = await executeCricketTool('get_demo_live_match_state', { matchId });
  assert.equal(toolState.currentActors.striker.name, 'Vikram Nair (Demo)');
  assert.equal(toolState.currentActors.nonStriker.name, 'Aarav Menon (Demo)');
  assert.equal(toolState.currentActors.bowler.name, 'Deepak Negi (Demo)');

  // Verify Ask API returns the persisted striker via Groq tool calling
  const user = await signupAndLogin('StrikerUser', `striker.${Date.now()}@example.com`);
  const res = await fetch(`${baseUrl}/api/matches/${matchId}/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({
      question: 'Who is the current batsman?',
      matchContext: {
        matchId,
        title: 'Southern Strikers vs Northern Capitals (Test)',
        teamA: 'Southern Strikers',
        teamB: 'Northern Capitals',
        innings: 1,
        battingTeam: 'Southern Strikers',
      },
    }),
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.toolsUsed.includes('get_demo_live_match_state'));
  const normalizedAnswer = body.answer.replace(/\u202f|\u00a0/g, ' ');
  assert.match(normalizedAnswer, /Vikram\s+Nair/i);
});

test('2. Follow-up question correctly retains match/team context', async () => {
  resetGroqTransport();
  resetGeminiTransport();

  await new Promise((r) => setTimeout(r, 3000));
  const user = await signupAndLogin('ContextUser', `ctx.${Date.now()}@example.com`);

  // Turn 1: Discuss Southern Strikers
  const t1Res = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({
      question: 'Tell me about Southern Strikers in this demo match.',
      matchContext: {
        matchId: 'demo',
        title: 'Southern Strikers vs Northern Capitals (Demo)',
        teamA: 'Southern Strikers',
        teamB: 'Northern Capitals',
      },
    }),
  });
  assert.equal(t1Res.status, 200);

  // Turn 2: Pronoun follow-up "Who is their current batsman?"
  const t2Res = await fetch(`${baseUrl}/api/matches/demo/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${user.token}`,
    },
    body: JSON.stringify({
      question: 'Who is their current batsman?',
      matchContext: {
        matchId: 'demo',
        title: 'Southern Strikers vs Northern Capitals (Demo)',
        teamA: 'Southern Strikers',
        teamB: 'Northern Capitals',
      },
    }),
  });
  assert.equal(t2Res.status, 200);
  const t2Body = await t2Res.json();

  const actualState = await executeCricketTool('get_demo_live_match_state', { matchId: 'demo' });
  const expectedStrikerBase = actualState.currentActors.striker.name.replace(' (Demo)', '');
  const expectedBowlerBase = actualState.currentActors.bowler.name.replace(' (Demo)', '');
  const normalizedT2 = t2Body.answer.replace(/\u202f|\u00a0/g, ' ');

  assert.ok(
    t2Body.toolsUsed.includes('get_demo_live_match_state') ||
      t2Body.toolsUsed.includes('get_demo_team_roster')
  );

  if (actualState.scoreboard.battingTeam === 'Southern Strikers') {
    assert.ok(
      normalizedT2.toLowerCase().includes(expectedStrikerBase.toLowerCase()),
      `Expected answer "${normalizedT2}" to mention current striker "${expectedStrikerBase}"`
    );
  } else {
    // Southern Strikers are fielding/bowling in innings 2: AI must retain team context and explain they are bowling/not batting
    assert.ok(
      /bowling|fielding|not batting|second innings|2nd innings/i.test(normalizedT2) ||
        normalizedT2.toLowerCase().includes(expectedBowlerBase.toLowerCase()),
      `Expected answer "${normalizedT2}" to retain Southern Strikers context`
    );
  }
  assert.equal(t2Body.history.length, 4);
});
