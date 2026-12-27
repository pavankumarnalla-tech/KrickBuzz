import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  captureRealMatchSnapshot,
  getLatestPublishedSnapshot,
  runPlaybackTick,
} from '../src/services/highlightlyPlayback.service.js';
import {
  resetHighlightlyInflight,
  resetHighlightlyTransport,
  setHighlightlyTransport,
} from '../src/services/highlightly.service.js';
import { executeCricketTool } from '../src/services/cricketTools.service.js';
import { closeWebSocketServer, initWebSocketServer } from '../src/ws/wsServer.js';

const TEST_IDS = ['s5-match-1', 's5-match-2', 's5-match-3', 's5-match-4'];
const TEST_REAL_IDS = TEST_IDS.map((id) => `real:${id}`);
const DELAY_MS = 300000; // 5 minutes

let httpServer;
let baseUrl;
let wsBaseUrl;

function makeMatch(id, scoreA, desc = 'In Progress', winningTeamId = null) {
  return {
    id,
    format: 'T20',
    homeTeam: { id: '1', name: 'Team Alpha', abbreviation: 'ALP' },
    awayTeam: { id: '2', name: 'Team Beta', abbreviation: 'BET' },
    state: {
      description: desc,
      report: `Alpha ${scoreA || 'yet to bat'}`,
      winningTeamId,
      home: { score: scoreA, info: scoreA ? '10.0 ov' : null },
      away: { score: null, info: null },
    },
    bestBatsmen: [],
    bestBowlers: [],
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

async function cleanTestRows() {
  await prisma.externalMatchSnapshot.deleteMany({ where: { externalId: { in: TEST_IDS } } });
  await prisma.externalMatchSchedule.deleteMany({ where: { externalId: { in: TEST_IDS } } });
  await prisma.externalApiCache.deleteMany({
    where: { cacheKey: { in: TEST_IDS.map((id) => `highlightly:match:${id}`) } },
  });
  await prisma.commentary.deleteMany({ where: { matchId: { in: TEST_REAL_IDS } } });
  await prisma.prediction.deleteMany({ where: { matchId: { in: TEST_REAL_IDS } } });
  await prisma.match.deleteMany({ where: { id: { in: TEST_REAL_IDS } } });
}

test.before(async () => {
  await cleanTestRows();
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
  await cleanTestRows();
  await new Promise((resolve) => httpServer.close(resolve));
});

test('1-5. Snapshot capture, deduplication, 5-min releaseAt, early block, and on-time publish', async () => {
  const t0 = new Date('2026-12-27T10:00:00.000Z');
  const m1 = makeMatch('s5-match-1', '45/1');

  const cap1 = await captureRealMatchSnapshot(m1, { observedAt: t0, delayMs: DELAY_MS });
  assert.equal(cap1.created, true);
  assert.equal(cap1.snapshot.observedAt.toISOString(), '2026-12-27T10:00:00.000Z');
  assert.equal(cap1.snapshot.releaseAt.toISOString(), '2026-12-27T10:05:00.000Z');
  assert.equal(cap1.snapshot.status, 'PENDING');

  // Unchanged response does not create duplicate
  const dup = await captureRealMatchSnapshot(m1, {
    observedAt: new Date(t0.getTime() + 60000),
    delayMs: DELAY_MS,
  });
  assert.equal(dup.created, false);
  assert.equal(dup.reason, 'unchanged');

  // Before 5 minutes (10:04:59): s5-match-1 must NOT publish
  await runPlaybackTick(new Date('2026-12-27T10:04:59.000Z'));
  const beforePub = await getLatestPublishedSnapshot('s5-match-1');
  assert.equal(beforePub.available, false);
  assert.equal(beforePub.match, null);

  // At 5 minutes (10:05:00): s5-match-1 publishes
  await runPlaybackTick(new Date('2026-12-27T10:05:00.000Z'));
  const afterPub = await getLatestPublishedSnapshot('s5-match-1');
  assert.equal(afterPub.available, true);
  assert.equal(afterPub.match.state.home.score, '45/1');
});

test('6 & 7. Chronological release and newer snapshot blocked by older pending snapshot', async () => {
  const t0 = new Date('2026-12-27T11:00:00.000Z');
  const s1 = await captureRealMatchSnapshot(makeMatch('s5-match-2', '60/2'), {
    observedAt: t0,
    delayMs: DELAY_MS,
  });
  const s2 = await captureRealMatchSnapshot(makeMatch('s5-match-2', '75/2'), {
    observedAt: new Date(t0.getTime() + 180000), // 11:03 -> release 11:08
    delayMs: DELAY_MS,
  });
  assert.equal(s1.created, true);
  assert.equal(s2.created, true);

  // Simulate s1 lease held by another worker while s2 would otherwise be due at 11:09
  await prisma.externalMatchSnapshot.update({
    where: { id: s1.snapshot.id },
    data: {
      leaseOwner: 'other-worker',
      leaseExpiresAt: new Date('2026-12-27T11:15:00.000Z'),
    },
  });

  await runPlaybackTick(new Date('2026-12-27T11:09:00.000Z'), 'worker-A');
  const s2AfterBlocked = await prisma.externalMatchSnapshot.findUnique({
    where: { id: s2.snapshot.id },
  });
  assert.equal(s2AfterBlocked.status, 'PENDING');

  // Clear s1 lease; both s1 then s2 publish in chronological order
  await prisma.externalMatchSnapshot.update({
    where: { id: s1.snapshot.id },
    data: { leaseOwner: null, leaseExpiresAt: null },
  });

  await runPlaybackTick(new Date('2026-12-27T11:09:00.000Z'), 'worker-A');
  const latest = await getLatestPublishedSnapshot('s5-match-2');
  assert.equal(latest.match.state.home.score, '75/2');
});

test('8 & 9 & 10. Restart recovery, idempotent multi-instance publish, and terminal delay', async () => {
  const t0 = new Date('2026-12-27T12:00:00.000Z');
  const fin = await captureRealMatchSnapshot(
    makeMatch('s5-match-3', '190/4', 'Finished', '1'),
    { observedAt: t0, delayMs: DELAY_MS }
  );
  assert.equal(fin.created, true);

  // Terminal match stops creating further snapshots
  const extraAfterFin = await captureRealMatchSnapshot(
    makeMatch('s5-match-3', '190/4', 'Finished', '1'),
    { observedAt: new Date(t0.getTime() + 60000), delayMs: DELAY_MS }
  );
  assert.equal(extraAfterFin.created, false);

  // Finished snapshot still respects 5-minute delay
  await runPlaybackTick(new Date('2026-12-27T12:03:00.000Z'), 'worker-1');
  const earlyPub = await getLatestPublishedSnapshot('s5-match-3');
  assert.equal(earlyPub.available, false);

  // Concurrent multi-instance tick after restart / deadline publishes exactly once
  await Promise.all([
    runPlaybackTick(new Date('2026-12-27T12:05:01.000Z'), 'worker-restart-1'),
    runPlaybackTick(new Date('2026-12-27T12:05:01.000Z'), 'worker-restart-2'),
  ]);

  const pub = await getLatestPublishedSnapshot('s5-match-3');
  assert.equal(pub.available, true);
  assert.equal(pub.match.state.description, 'Finished');
});

test('11-15. Delayed API, AI grounding, multi-client WS broadcast, and zero Highlightly calls on playback', async () => {
  let providerCalls = 0;
  setHighlightlyTransport(async () => {
    providerCalls += 1;
    return {
      status: 200,
      headers: {},
      body: {
        id: 's5-match-4',
        format: 'T20',
        homeTeam: { id: '1', name: 'Team Alpha', abbreviation: 'ALP' },
        awayTeam: { id: '2', name: 'Team Beta', abbreviation: 'BET' },
        state: {
          description: 'In Progress',
          report: 'Alpha 99/2',
          winningTeamId: null,
          teams: {
            home: { score: '99/2', info: '12.0 ov' },
            away: { score: null, info: null },
          },
        },
      },
    };
  });

  // Initial /delayed request fetches once (or reads cache), captures PENDING snapshot,
  // exposes safe metadata without leaking unpublished score
  const initRes = await fetch(`${baseUrl}/api/real-matches/s5-match-4/delayed`);
  assert.equal(initRes.status, 200);
  const initBody = await initRes.json();
  assert.equal(initBody.available, false);
  assert.equal(initBody.match, null);
  assert.equal(initBody.metadata?.homeTeam?.name, 'Team Alpha');
  assert.equal(initBody.metadata?.awayTeam?.name, 'Team Beta');
  assert.equal(initBody.metadata?.state, undefined);
  assert.equal(providerCalls, 1);

  // AI tool must NOT reveal unpublished score
  const aiPending = await executeCricketTool('get_highlightly_match_context', {
    matchId: 'real:s5-match-4',
  });
  assert.equal(aiPending.found, false);
  assert.equal(aiPending.waitingForDelayedFeed, true);

  // Connect two WS clients to real:s5-match-4
  const c1 = await connectWs('real:s5-match-4');
  const c2 = await connectWs('real:s5-match-4');

  // Playback tick at +6 minutes publishes snapshot with ZERO additional Highlightly API calls
  const callsBeforePlayback = providerCalls;
  const futureNow = new Date(Date.now() + DELAY_MS + 60000);
  const tick = await runPlaybackTick(futureNow, 'ws-broadcaster');
  assert.equal(tick.publishedCount, 1);
  assert.equal(providerCalls, callsBeforePlayback);

  await new Promise((r) => setTimeout(r, 150));

  const msg1 = c1.messages.find((m) => m.type === 'delayed_real_match_update');
  const msg2 = c2.messages.find((m) => m.type === 'delayed_real_match_update');
  assert.ok(msg1);
  assert.ok(msg2);
  assert.equal(msg1.snapshotId, msg2.snapshotId);
  assert.equal(msg1.match.state.home.score, '99/2');

  // Now /delayed and AI tool both return the published snapshot
  const pubRes = await fetch(`${baseUrl}/api/real-matches/s5-match-4/delayed`);
  const pubBody = await pubRes.json();
  assert.equal(pubBody.available, true);
  assert.equal(pubBody.match.state.home.score, '99/2');

  const aiReady = await executeCricketTool('get_highlightly_match_context', {
    matchId: 'real:s5-match-4',
  });
  assert.equal(aiReady.found, true);
  assert.equal(aiReady.delayed, true);
  assert.equal(aiReady.match.state.home.score, '99/2');

  c1.ws.close();
  c2.ws.close();
});
