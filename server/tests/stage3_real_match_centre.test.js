import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  ensureRealMatchRecord,
  getRealMatchDetails,
  resetHighlightlyInflight,
  resetHighlightlyTransport,
  setHighlightlyTransport,
} from '../src/services/highlightly.service.js';
import {
  createRealMatchPrediction,
  getMatchLeaderboard,
  scoreRealMatchPredictions,
} from '../src/services/prediction.service.js';
import { generateAndBroadcastRealMatchInsight } from '../src/services/commentary.service.js';
import { executeCricketTool } from '../src/services/cricketTools.service.js';
import {
  closeWebSocketServer,
  initWebSocketServer,
} from '../src/ws/wsServer.js';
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
let wsBaseUrl;

const TEST_EXT_IDS = ['stage3-9901', 'stage3-9902', 'stage3-9903', 'stage3-9904'];
const TEST_MATCH_IDS = TEST_EXT_IDS.map((id) => `real:${id}`);
const TEST_EMAILS = ['stage3_u1@test.local', 'stage3_u2@test.local'];

function makeMockHighlightlyMatch(id, overrides = {}) {
  return {
    id,
    format: 'T20',
    dayType: 'Day/Night',
    startDate: '2025-03-09',
    endDate: '2025-03-09',
    startTime: '2025-03-09T14:00:00Z',
    country: { name: 'UAE', code: 'AE' },
    venue: { name: 'Dubai International Stadium', city: 'Dubai' },
    league: { id: 1, name: 'Champions Trophy' },
    homeTeam: { id: 101, name: 'India', abbreviation: 'IND' },
    awayTeam: { id: 102, name: 'New Zealand', abbreviation: 'NZ' },
    state: {
      description: 'Scheduled',
      report: null,
      winningTeamId: null,
      teams: {
        home: { score: null, info: null },
        away: { score: null, info: null },
      },
      home: { score: null, info: null },
      away: { score: null, info: null },
    },
    bestBatsmen: [],
    bestBowlers: [],
    squad: [],
    statistics: [],
    ...overrides,
  };
}

function connectWs(channelId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${encodeURIComponent(channelId)}&since=0`);
    const messages = [];
    ws.on('message', (raw) => {
      try {
        messages.push(JSON.parse(raw.toString()));
      } catch {
        // ignore
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function signupAndGetToken(name, email) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password: 'Password123!' }),
  });
  assert.equal(res.status, 201);
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Password123!' }),
  });
  assert.equal(loginRes.status, 200);
  const data = await loginRes.json();
  return { token: data.token, user: data.user };
}

test.before(async () => {
  await prisma.prediction.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.chatMessage.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.commentary.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.askMessage.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.match.deleteMany({ where: { id: { in: TEST_MATCH_IDS } } });
  await prisma.user.deleteMany({ where: { email: { in: TEST_EMAILS } } });
  await prisma.externalApiCache.deleteMany({
    where: { cacheKey: { in: TEST_EXT_IDS.map((id) => `highlightly:match:${id}`) } },
  });

  await new Promise((resolve) => {
    httpServer = app.listen(0, () => {
      const { port } = httpServer.address();
      baseUrl = `http://127.0.0.1:${port}`;
      wsBaseUrl = `ws://127.0.0.1:${port}`;
      resolve();
    });
  });
  initWebSocketServer(httpServer);
});

test.after(async () => {
  resetHighlightlyTransport();
  resetHighlightlyInflight();
  resetGeminiTransport();
  resetGroqTransport();
  await closeWebSocketServer();

  await prisma.prediction.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.chatMessage.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.commentary.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.askMessage.deleteMany({ where: { matchId: { in: TEST_MATCH_IDS } } });
  await prisma.match.deleteMany({ where: { id: { in: TEST_MATCH_IDS } } });
  await prisma.user.deleteMany({ where: { email: { in: TEST_EMAILS } } });
  await prisma.externalApiCache.deleteMany({
    where: { cacheKey: { in: TEST_EXT_IDS.map((id) => `highlightly:match:${id}`) } },
  });
  await new Promise((resolve) => httpServer.close(resolve));
});

test('1. Real match registry and concurrent upsert create single Match row with HIGHLIGHTLY source', async () => {
  const normalized = makeMockHighlightlyMatch('stage3-9901');
  const results = await Promise.all([
    ensureRealMatchRecord(normalized),
    ensureRealMatchRecord(normalized),
    ensureRealMatchRecord(normalized),
  ]);

  assert.equal(results[0].id, 'real:stage3-9901');
  assert.equal(results[1].id, 'real:stage3-9901');
  assert.equal(results[2].id, 'real:stage3-9901');

  const row = await prisma.match.findUnique({ where: { id: 'real:stage3-9901' } });
  assert.equal(row.source, 'HIGHLIGHTLY');
  assert.equal(row.externalId, 'stage3-9901');
  assert.equal(row.isSimulated, false);
});

test('2 & 3 & 4. Winner prediction creation, locking, scoring, leaderboard, and demo isolation', async () => {
  const u1 = await signupAndGetToken('Stage3 User One', 'stage3_u1@test.local');
  const u2 = await signupAndGetToken('Stage3 User Two', 'stage3_u2@test.local');

  const scheduledDetail = makeMockHighlightlyMatch('stage3-9901');
  setHighlightlyTransport(async () => ({ status: 200, headers: {}, body: scheduledDetail }));

  // User 1 picks HOME via HTTP POST, User 2 picks AWAY via HTTP POST
  const res1 = await fetch(`${baseUrl}/api/matches/real:stage3-9901/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u1.token}`,
    },
    body: JSON.stringify({ bucket: 'HOME' }),
  });
  assert.equal(res1.status, 201);

  const res2 = await fetch(`${baseUrl}/api/matches/real:stage3-9901/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u2.token}`,
    },
    body: JSON.stringify({ bucket: 'AWAY' }),
  });
  assert.equal(res2.status, 201);

  // Duplicate prediction rejected with 409
  const dupRes = await fetch(`${baseUrl}/api/matches/real:stage3-9901/predictions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u1.token}`,
    },
    body: JSON.stringify({ bucket: 'DRAW_TIE' }),
  });
  assert.equal(dupRes.status, 409);

  // Locked once match starts
  const liveDetail = makeMockHighlightlyMatch('stage3-9901', {
    state: {
      description: 'In Progress',
      report: 'India 45/1 (6.0 ov)',
      winningTeamId: null,
      home: { score: '45/1', info: '6.0 ov' },
      away: { score: null, info: null },
    },
  });
  await assert.rejects(
    () =>
      createRealMatchPrediction({
        matchId: 'real:stage3-9901',
        userId: u1.user.id,
        bucket: 'HOME',
        matchDetail: liveDetail,
      }),
    (err) => err.statusCode === 409
  );

  // Score finished match (HOME won)
  const finishedDetail = makeMockHighlightlyMatch('stage3-9901', {
    state: {
      description: 'Finished',
      report: 'India won by 4 wickets',
      winningTeamId: 101,
      home: { score: '254/6', info: '49.0 ov' },
      away: { score: '251/7', info: '50.0 ov' },
    },
  });
  const scoreRes1 = await scoreRealMatchPredictions('real:stage3-9901', finishedDetail);
  assert.equal(scoreRes1.settled, true);
  assert.equal(scoreRes1.scoredCount, 2);

  // Idempotent re-scoring does not double-award
  const scoreRes2 = await scoreRealMatchPredictions('real:stage3-9901', finishedDetail);
  assert.equal(scoreRes2.scoredCount, 0);

  const leaderboard = await getMatchLeaderboard('real:stage3-9901');
  assert.equal(leaderboard.length, 2);
  assert.equal(leaderboard[0].userId, u1.user.id);
  assert.equal(leaderboard[0].totalPoints, 10);
  assert.equal(leaderboard[1].userId, u2.user.id);
  assert.equal(leaderboard[1].totalPoints, 0);

  // Demo leaderboard remains isolated (does not include stage3-9901 picks)
  const demoLeaderboard = await getMatchLeaderboard('demo');
  assert.equal(
    demoLeaderboard.some((e) => e.userId === u1.user.id || e.userId === u2.user.id),
    false
  );
});

test('5. Tie and abandoned/no-result real-match settlement', async () => {
  const u1 = await prisma.user.findUnique({ where: { email: 'stage3_u1@test.local' } });

  const tieMatch = makeMockHighlightlyMatch('stage3-9902');
  await ensureRealMatchRecord(tieMatch);
  await createRealMatchPrediction({
    matchId: 'real:stage3-9902',
    userId: u1.id,
    bucket: 'DRAW_TIE',
    matchDetail: tieMatch,
  });

  const settledTie = await scoreRealMatchPredictions(
    'real:stage3-9902',
    makeMockHighlightlyMatch('stage3-9902', {
      state: {
        description: 'Finished',
        report: 'Match tied',
        winningTeamId: null,
        home: { score: '180/8', info: '20.0 ov' },
        away: { score: '180/9', info: '20.0 ov' },
      },
    })
  );
  assert.equal(settledTie.winningBucket, 'DRAW_TIE');
  const tieLb = await getMatchLeaderboard('real:stage3-9902');
  assert.equal(tieLb[0].totalPoints, 10);

  const abandonedMatch = makeMockHighlightlyMatch('stage3-9903');
  await ensureRealMatchRecord(abandonedMatch);
  await createRealMatchPrediction({
    matchId: 'real:stage3-9903',
    userId: u1.id,
    bucket: 'HOME',
    matchDetail: abandonedMatch,
  });

  const settledAbandoned = await scoreRealMatchPredictions(
    'real:stage3-9903',
    makeMockHighlightlyMatch('stage3-9903', {
      state: {
        description: 'Abandoned',
        report: 'Match abandoned without a ball bowled',
        winningTeamId: null,
        home: { score: null, info: null },
        away: { score: null, info: null },
      },
    })
  );
  assert.equal(settledAbandoned.isNoResult, true);
  assert.equal(settledAbandoned.scoredCount, 1);
  const abLb = await getMatchLeaderboard('real:stage3-9903');
  assert.equal(abLb[0].totalPoints, 0);
});

test('6. AI context grounding via get_highlightly_match_context and Ask isolation', async () => {
  const realMatch = makeMockHighlightlyMatch('stage3-9904', {
    state: {
      description: 'In Progress',
      report: 'India need 20 runs from 12 balls',
      winningTeamId: null,
      teams: {
        home: { score: '165/4', info: '18.0 ov' },
        away: { score: '184/6', info: '20.0 ov' },
      },
      home: { score: '165/4', info: '18.0 ov' },
      away: { score: '184/6', info: '20.0 ov' },
    },
  });
  setHighlightlyTransport(async () => ({ status: 200, headers: {}, body: realMatch }));
  await getRealMatchDetails('stage3-9904');

  const toolRes = await executeCricketTool('get_highlightly_match_context', {
    matchId: 'real:stage3-9904',
  });
  assert.equal(toolRes.found, true);
  assert.equal(toolRes.isFictionalMatch, false);
  assert.equal(toolRes.match.state.home.score, '165/4');
  assert.equal(toolRes.limitations.ballByBallAvailable, false);

  const u1 = await prisma.user.findUnique({ where: { email: 'stage3_u1@test.local' } });
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'stage3_u1@test.local', password: 'Password123!' }),
  });
  const { token } = await loginRes.json();

  setGroqTransport(async () => ({
    status: 200,
    headers: {},
    body: {
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'India are 165/4 after 18 overs chasing 185 (Highlightly data).',
          },
        },
      ],
    },
  }));

  const askRes = await fetch(`${baseUrl}/api/matches/real:stage3-9904/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ question: 'What is the current score?' }),
  });
  assert.equal(askRes.status, 200);
  const askBody = await askRes.json();
  assert.match(askBody.answer, /165\/4/);

  const askRows = await prisma.askMessage.findMany({
    where: { matchId: 'real:stage3-9904', userId: u1.id },
  });
  assert.equal(askRows.length, 2);
});

test('7 & 8 & 9. Chat moderation, WS room isolation, and AI commentary deduplication', async () => {
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'stage3_u1@test.local', password: 'Password123!' }),
  });
  const { token } = await loginRes.json();

  const roomA = await connectWs('real:stage3-9901');
  const roomB = await connectWs('real:stage3-9902');

  // Allow SAFE chat via Gemini moderation mock
  setGeminiTransport(async () => 'ALLOW');

  const chatOk = await fetch(`${baseUrl}/api/matches/real:stage3-9901/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text: 'Great match in Dubai!' }),
  });
  assert.equal(chatOk.status, 201);

  // Blocked chat returns 422
  const { initAiModeration, resetChatModerator } = await import('../src/services/moderation.service.js');
  initAiModeration();
  setGeminiTransport(async () => 'REJECT');
  const chatBlocked = await fetch(`${baseUrl}/api/matches/real:stage3-9901/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ text: 'abusive message' }),
  });
  resetChatModerator();
  assert.equal(chatBlocked.status, 422);

  // AI commentary generation + deduplication
  setGeminiTransport(async () => 'India closed out a tense chase by 4 wickets.');

  const prev = makeMockHighlightlyMatch('stage3-9901');
  const next = makeMockHighlightlyMatch('stage3-9901', {
    state: {
      description: 'Finished',
      report: 'India won by 4 wickets',
      winningTeamId: 101,
      home: { score: '254/6', info: '49.0 ov' },
      away: { score: '251/7', info: '50.0 ov' },
    },
  });

  const c1 = await generateAndBroadcastRealMatchInsight('real:stage3-9901', prev, next);
  assert.ok(c1);
  const cDup = await generateAndBroadcastRealMatchInsight('real:stage3-9901', next, next);
  assert.equal(cDup, null);

  await new Promise((r) => setTimeout(r, 150));

  // Verify roomA received chat & commentary, roomB received neither
  assert.equal(roomA.messages.some((m) => m.type === 'chat' && m.text === 'Great match in Dubai!'), true);
  assert.equal(roomA.messages.some((m) => m.type === 'commentary' && m.matchId === 'real:stage3-9901'), true);
  assert.equal(roomB.messages.length, 0);

  roomA.ws.close();
  roomB.ws.close();
});
