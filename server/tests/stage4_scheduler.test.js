import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  acquireMatchPollLease,
  calculateAdaptivePollIntervalMs,
  classifyHighlightlyMatchStatus,
  computeNextPollAt,
  releaseMatchPollLease,
  resetSchedulerDetailFetcher,
  runSchedulerTick,
  setSchedulerDetailFetcher,
  syncFixturesToSchedule,
  updateScheduleFromMatchDetail,
} from '../src/services/highlightlyScheduler.service.js';

const TEST_IDS = ['s4-live-1', 's4-live-2', 's4-sched-1', 's4-fin-1'];
let httpServer;
let baseUrl;

test.before(async () => {
  await prisma.externalMatchSchedule.deleteMany({
    where: { externalId: { in: TEST_IDS } },
  });
  await new Promise((resolve) => {
    httpServer = app.listen(0, () => {
      const { port } = httpServer.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  resetSchedulerDetailFetcher();
  await prisma.externalMatchSchedule.deleteMany({
    where: { externalId: { in: TEST_IDS } },
  });
  await new Promise((resolve) => httpServer.close(resolve));
});

test('1. Lifecycle classification handles scheduled, live, break, finished, and abandoned', () => {
  assert.equal(
    classifyHighlightlyMatchStatus({ state: { description: 'Scheduled', home: {}, away: {} } }),
    'SCHEDULED'
  );
  assert.equal(
    classifyHighlightlyMatchStatus({
      state: { description: 'In Progress', home: { score: '102/2' }, away: {} },
    }),
    'LIVE'
  );
  assert.equal(
    classifyHighlightlyMatchStatus({ state: { description: 'Innings Break', home: {}, away: {} } }),
    'BREAK'
  );
  assert.equal(
    classifyHighlightlyMatchStatus({
      state: { description: 'Finished', winningTeamId: '101', home: {}, away: {} },
    }),
    'FINISHED'
  );
  assert.equal(
    classifyHighlightlyMatchStatus({
      state: { description: 'Abandoned', report: 'Match abandoned due to rain', home: {}, away: {} },
    }),
    'ABANDONED'
  );
});

test('2. Dynamic adaptive interval scales with live matches, reserve, and low quota', () => {
  const oneLive = calculateAdaptivePollIntervalMs({
    liveMatchCount: 1,
    remainingQuota: 100,
    dailyLimit: 100,
    dailyReserve: 20,
    minIntervalMs: 180000,
    format: 'T20',
    status: 'LIVE',
  });
  assert.equal(oneLive, 180000);

  const threeLive = calculateAdaptivePollIntervalMs({
    liveMatchCount: 3,
    remainingQuota: 100,
    dailyLimit: 100,
    dailyReserve: 20,
    minIntervalMs: 180000,
    format: 'T20',
    status: 'LIVE',
  });
  const fiveLive = calculateAdaptivePollIntervalMs({
    liveMatchCount: 5,
    remainingQuota: 100,
    dailyLimit: 100,
    dailyReserve: 20,
    minIntervalMs: 180000,
    format: 'T20',
    status: 'LIVE',
  });
  assert.ok(threeLive > oneLive);
  assert.ok(fiveLive > threeLive);

  // Reserve protection mode (remaining <= dailyReserve)
  const reserveLive = calculateAdaptivePollIntervalMs({
    liveMatchCount: 1,
    remainingQuota: 18,
    dailyLimit: 100,
    dailyReserve: 20,
    minIntervalMs: 180000,
    status: 'LIVE',
  });
  assert.ok(reserveLive >= 15 * 60 * 1000);
  assert.equal(
    calculateAdaptivePollIntervalMs({
      liveMatchCount: 1,
      remainingQuota: 18,
      dailyLimit: 100,
      dailyReserve: 20,
      status: 'SCHEDULED',
    }),
    null
  );

  // Critically low quota
  assert.equal(
    calculateAdaptivePollIntervalMs({ remainingQuota: 2, status: 'BREAK' }),
    null
  );
  assert.equal(
    calculateAdaptivePollIntervalMs({ remainingQuota: 0, status: 'LIVE' }),
    null
  );

  // Finished / Abandoned stop polling
  assert.equal(calculateAdaptivePollIntervalMs({ remainingQuota: 90, status: 'FINISHED' }), null);
  assert.equal(calculateAdaptivePollIntervalMs({ remainingQuota: 90, status: 'ABANDONED' }), null);
});

test('3. Scheduled matches wait until startTime and live matches stagger poll times', () => {
  const now = new Date('2026-12-27T10:00:00Z');
  const futureStart = new Date('2026-12-27T14:00:00Z');

  const schedNext = computeNextPollAt({
    status: 'SCHEDULED',
    startTime: futureStart,
    now,
  });
  assert.ok(schedNext.getTime() >= futureStart.getTime());

  const live0 = computeNextPollAt({
    status: 'LIVE',
    intervalMs: 180000,
    now,
    staggerIndex: 0,
    staggerTotal: 3,
  });
  const live1 = computeNextPollAt({
    status: 'LIVE',
    intervalMs: 180000,
    now,
    staggerIndex: 1,
    staggerTotal: 3,
  });
  assert.ok(live1.getTime() > live0.getTime());
});

test('4. DB schedule sync, lease coordination, tick execution, and status endpoint', async () => {
  const now = new Date();
  const pastDue = new Date(now.getTime() - 60000).toISOString();
  const futureStart = new Date(now.getTime() + 3600000).toISOString();

  await syncFixturesToSchedule([
    {
      id: 's4-live-1',
      format: 'T20',
      startTime: pastDue,
      state: { description: 'In Progress', home: { score: '50/1' }, away: {} },
    },
    {
      id: 's4-sched-1',
      format: 'T20',
      startTime: futureStart,
      state: { description: 'Scheduled', home: {}, away: {} },
    },
    {
      id: 's4-fin-1',
      format: 'T20',
      startTime: pastDue,
      state: { description: 'Finished', winningTeamId: '1', home: {}, away: {} },
    },
  ]);

  // Force s4-live-1 due now
  await prisma.externalMatchSchedule.update({
    where: { externalId: 's4-live-1' },
    data: { nextPollAt: new Date(now.getTime() - 5000) },
  });

  // Verify DB lease prevents concurrent poll when held by another owner
  await prisma.externalMatchSchedule.update({
    where: { externalId: 's4-live-1' },
    data: {
      leaseOwner: 'other-instance',
      leaseExpiresAt: new Date(now.getTime() + 60000),
    },
  });
  const blockedLease = await acquireMatchPollLease('s4-live-1', now);
  assert.equal(blockedLease, false);

  // Expire other lease, verify acquisition succeeds and releases cleanly
  await prisma.externalMatchSchedule.update({
    where: { externalId: 's4-live-1' },
    data: { leaseOwner: null, leaseExpiresAt: null },
  });
  const gotLease = await acquireMatchPollLease('s4-live-1', now);
  assert.equal(gotLease, true);
  await releaseMatchPollLease('s4-live-1');

  const polledIds = [];
  setSchedulerDetailFetcher(async (externalId) => {
    polledIds.push(externalId);
    // Simulate match finishing during poll
    await updateScheduleFromMatchDetail({
      id: externalId,
      format: 'T20',
      state: { description: 'Finished', winningTeamId: '10', home: { score: '160/4' }, away: {} },
    });
  });

  const tickRes = await runSchedulerTick(new Date());
  assert.equal(tickRes.processed >= 1, true);
  assert.equal(polledIds.includes('s4-live-1'), true);
  assert.equal(polledIds.includes('s4-fin-1'), false);
  assert.equal(polledIds.includes('s4-sched-1'), false);

  const finRow = await prisma.externalMatchSchedule.findUnique({
    where: { externalId: 's4-live-1' },
  });
  assert.equal(finRow.status, 'FINISHED');
  assert.equal(finRow.nextPollAt, null);

  const statusRes = await fetch(`${baseUrl}/api/real-matches/scheduler/status`);
  assert.equal(statusRes.status, 200);
  const statusBody = await statusRes.json();
  assert.equal(typeof statusBody.dailyReserve, 'number');
  assert.equal(Array.isArray(statusBody.schedules), true);
});
