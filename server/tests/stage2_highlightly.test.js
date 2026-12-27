import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  getRealFixtures,
  getRealMatchDetails,
  normalizeFixture,
  normalizeMatchDetail,
  resetHighlightlyInflight,
  resetHighlightlyTransport,
  setHighlightlyTransport,
} from '../src/services/highlightly.service.js';
import {
  closeWebSocketServer,
  getSubscriberCount,
  initWebSocketServer,
} from '../src/ws/wsServer.js';

let httpServer;
let baseUrl;
let wsBaseUrl;
const cacheKeysToClean = [];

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

test.before(async () => {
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
  await closeWebSocketServer();
  if (cacheKeysToClean.length > 0) {
    await prisma.externalApiCache.deleteMany({
      where: { cacheKey: { in: cacheKeysToClean } },
    });
  }
  await prisma.$disconnect();
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
  }
});

test('Fixture & match detail normalization maps confirmed Highlightly fields only', () => {
  const rawFixture = {
    id: '51665567',
    format: 'T20',
    dayType: 'SINGLE',
    startDate: '2025-03-09T00:00:00.000Z',
    endDate: '2025-03-09T00:00:00.000Z',
    startTime: '2025-03-09T06:00:00.000Z',
    country: { code: 'HK', name: 'Hong Kong', logo: null },
    venue: { name: 'Tin Kwong Road', city: 'Hong Kong', country: 'Hong Kong', capacity: '5000' },
    league: { id: '123', name: 'Tri-Series', seriesType: 'international', season: 2025 },
    homeTeam: { id: '9104797', name: 'Hong Kong Women', abbreviation: 'HKG-W', logo: 'h.png' },
    awayTeam: { id: '19107622', name: 'Namibia Women', abbreviation: 'NAM-W', logo: 'n.png' },
    state: {
      description: 'Finished',
      report: 'HKG Women won by 4 wickets',
      winningTeamId: '9104797',
      teams: {
        home: { score: '115/6', info: '19.2/20 ov, T:113' },
        away: { score: '112/6', info: null },
      },
    },
    bestBatsmen: [{ team: { id: 1 }, players: [] }],
    bestBowlers: [],
    squad: { 0: [], 1: [] },
    statistics: [],
  };

  const fx = normalizeFixture(rawFixture);
  assert.equal(fx.id, '51665567');
  assert.equal(fx.provider, 'Highlightly');
  assert.equal(fx.state.home.score, '115/6');
  assert.equal(fx.state.away.score, '112/6');
  assert.equal(fx.balls, undefined);

  const detail = normalizeMatchDetail(rawFixture);
  assert.equal(detail.bestBatsmen.length, 1);
  assert.ok(detail.squad);
});

test('Persistent cache, concurrent request deduplication, WebSocket broadcast, and demo isolation', async () => {
  resetHighlightlyInflight();
  const testDate = '2099-01-15';
  const fxCacheKey = `highlightly:fixtures:date=${testDate}&limit=15`;
  const matchId = '999888777';
  const matchCacheKey = `highlightly:match:${matchId}`;
  cacheKeysToClean.push(fxCacheKey, matchCacheKey);

  await prisma.externalApiCache.deleteMany({
    where: { cacheKey: { in: [fxCacheKey, matchCacheKey] } },
  });

  let transportCalls = 0;
  setHighlightlyTransport(async ({ path }) => {
    transportCalls += 1;
    await new Promise((r) => setTimeout(r, 40));
    if (path.startsWith('/matches?')) {
      return {
        status: 200,
        headers: { 'x-ratelimit-requests-limit': '100', 'x-ratelimit-requests-remaining': '95' },
        body: {
          data: [
            {
              id: matchId,
              format: 'T20',
              homeTeam: { id: '1', name: 'Real Team A', abbreviation: 'RTA' },
              awayTeam: { id: '2', name: 'Real Team B', abbreviation: 'RTB' },
              state: { description: 'Finished', report: 'RTA won', teams: { home: { score: '160/4' }, away: { score: '155/8' } } },
            },
          ],
        },
      };
    }
    return {
      status: 200,
      headers: { 'x-ratelimit-requests-limit': '100', 'x-ratelimit-requests-remaining': '94' },
      body: [
        {
          id: matchId,
          format: 'T20',
          homeTeam: { id: '1', name: 'Real Team A', abbreviation: 'RTA' },
          awayTeam: { id: '2', name: 'Real Team B', abbreviation: 'RTB' },
          state: { description: 'Finished', report: 'RTA won', teams: { home: { score: '160/4' }, away: { score: '155/8' } } },
          bestBatsmen: [],
          bestBowlers: [],
          statistics: [],
          squad: null,
        },
      ],
    };
  });

  // 1. Concurrent fixtures requests -> only 1 upstream call
  const [f1, f2] = await Promise.all([
    getRealFixtures({ date: testDate, limit: 15 }),
    getRealFixtures({ date: testDate, limit: 15 }),
  ]);
  assert.equal(transportCalls, 1);
  assert.equal(f1.fixtures[0].id, matchId);
  assert.equal(f2.fixtures[0].id, matchId);

  // 2. Subsequent call hits persistent Supabase cache -> still 1 upstream call
  const f3 = await getRealFixtures({ date: testDate, limit: 15 });
  assert.equal(f3.cached, true);
  assert.equal(transportCalls, 1);

  // 3. WebSocket client subscribed to real:<matchId> receives broadcast on fresh detail fetch
  const wsClient = await connectWs(`real:${matchId}`);
  const waitSub = Date.now();
  while (getSubscriberCount(`real:${matchId}`) < 1 && Date.now() - waitSub < 3000) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(getSubscriberCount(`real:${matchId}`), 1);

  const detail1 = await getRealMatchDetails(matchId);
  assert.equal(detail1.cached, false);
  assert.equal(transportCalls, 2);

  await new Promise((r) => setTimeout(r, 100));
  const wsMsgs = wsClient.messages.filter((m) => m.type === 'real_match_update');
  assert.equal(wsMsgs.length, 1);
  assert.equal(wsMsgs[0].matchId, matchId);
  assert.equal(wsMsgs[0].match.state.home.score, '160/4');

  // 4. Cached detail fetch does NOT call upstream or re-broadcast
  const detail2 = await getRealMatchDetails(matchId);
  assert.equal(detail2.cached, true);
  assert.equal(transportCalls, 2);

  // 5. Demo isolation: /api/real-matches/demo is rejected with 400
  const demoRes = await fetch(`${baseUrl}/api/real-matches/demo`);
  assert.equal(demoRes.status, 400);

  wsClient.ws.close();
  resetHighlightlyTransport();
});

test('Quota exhaustion blocks upstream requests and provider failures map cleanly', async () => {
  resetHighlightlyInflight();
  const errMatchId = 'err-match-404';
  const quotaKey = 'Highlightly1';
  const originalQuota = await prisma.externalApiQuota.findUnique({ where: { keyName: quotaKey } });

  try {
    // Provider 404 failure
    setHighlightlyTransport(async () => ({
      status: 404,
      headers: { 'x-ratelimit-requests-limit': '100', 'x-ratelimit-requests-remaining': '90' },
      body: { message: 'Not found' },
    }));
    await assert.rejects(
      () => getRealMatchDetails(errMatchId),
      (err) => err?.statusCode === 404 && err?.code === 'HIGHLIGHTLY_NOT_FOUND'
    );

    // Exhaust quota -> must throw 429 without calling transport
    const today = new Date().toISOString().slice(0, 10);
    await prisma.externalApiQuota.upsert({
      where: { keyName: quotaKey },
      update: { remaining: 0, resetDate: today },
      create: { keyName: quotaKey, provider: 'Highlightly', dailyLimit: 100, remaining: 0, requestsMade: 100, resetDate: today },
    });

    let calledWhenExhausted = false;
    setHighlightlyTransport(async () => {
      calledWhenExhausted = true;
      return { status: 200, headers: {}, body: [] };
    });

    await assert.rejects(
      () => getRealMatchDetails('any-other-id-777'),
      (err) => err?.statusCode === 429 && err?.code === 'HIGHLIGHTLY_QUOTA_EXHAUSTED'
    );
    assert.equal(calledWhenExhausted, false);
  } finally {
    if (originalQuota) {
      await prisma.externalApiQuota.update({
        where: { keyName: quotaKey },
        data: {
          remaining: originalQuota.remaining,
          requestsMade: originalQuota.requestsMade,
          resetDate: originalQuota.resetDate,
        },
      });
    }
    resetHighlightlyTransport();
  }
});

test('Live Highlightly API integration returns real fixtures and scorecard via REST endpoints', async () => {
  resetHighlightlyTransport();
  resetHighlightlyInflight();

  const fxRes = await fetch(`${baseUrl}/api/real-matches/fixtures?date=2025-03-09&limit=2`);
  assert.equal(fxRes.status, 200);
  const fxBody = await fxRes.json();
  assert.equal(fxBody.provider, 'Highlightly');
  assert.equal(fxBody.dataType, 'real');
  assert.ok(Array.isArray(fxBody.fixtures) && fxBody.fixtures.length > 0);

  const realId = fxBody.fixtures[0].id;
  const scRes = await fetch(`${baseUrl}/api/real-matches/${encodeURIComponent(realId)}/scorecard`);
  assert.equal(scRes.status, 200);
  const scBody = await scRes.json();
  assert.equal(scBody.matchId, realId);
  assert.equal(scBody.dataType, 'real');
  assert.ok(scBody.homeTeam?.name && scBody.awayTeam?.name);
});
