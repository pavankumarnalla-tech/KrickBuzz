import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';

const PROVIDER_NAME = 'Highlightly';
const PRIMARY_KEY_NAME = 'Highlightly1';
const LEASE_TTL_MS = 60 * 1000;
const INSTANCE_ID = `sched-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

let schedulerTimer = null;
let tickInProgress = false;
let customDetailFetcher = null;

export function setSchedulerDetailFetcher(fn) {
  customDetailFetcher = typeof fn === 'function' ? fn : null;
}

export function resetSchedulerDetailFetcher() {
  customDetailFetcher = null;
}

export function getSchedulerInstanceId() {
  return INSTANCE_ID;
}

/**
 * Classifies a normalized Highlightly match into lifecycle states:
 * SCHEDULED | LIVE | BREAK | FINISHED | ABANDONED
 */
export function classifyHighlightlyMatchStatus(match) {
  if (!match) return 'SCHEDULED';
  const state = match.state || {};
  const desc = String(state.description || '').trim();
  const report = String(state.report || '').trim();
  const combined = `${desc} ${report}`.toLowerCase();

  if (/abandon|cancel|no result|washed out/i.test(combined)) {
    return 'ABANDONED';
  }

  if (
    state.winningTeamId != null ||
    /\b(finished|completed|ended|won|result|match tied|tied|drawn)\b/i.test(desc)
  ) {
    return 'FINISHED';
  }

  if (
    /\b(innings break|lunch|tea|stumps|dinner|rain|delay|delayed|suspend|suspended|interrupted)\b/i.test(
      desc
    )
  ) {
    return 'BREAK';
  }

  if (
    /\b(live|in progress|1st innings|2nd innings|3rd innings|4th innings|super over|batting|bowling)\b/i.test(
      desc
    ) ||
    state.home?.score != null ||
    state.away?.score != null
  ) {
    return 'LIVE';
  }

  return 'SCHEDULED';
}

export function getExpectedMatchDurationMs(format) {
  const f = String(format || '').toUpperCase();
  if (f.includes('T10')) return 90 * 60 * 1000;
  if (f.includes('T20')) return 210 * 60 * 1000;
  if (f.includes('ODI')) return 420 * 60 * 1000;
  if (f.includes('TEST')) return 360 * 60 * 1000;
  return 210 * 60 * 1000;
}

/**
 * Dynamically calculates polling interval (ms) based on live match count,
 * remaining quota, configurable daily reserve, and expected match duration.
 * Returns null when polling should stop (finished, abandoned, or quota exhausted).
 */
export function calculateAdaptivePollIntervalMs({
  liveMatchCount = 1,
  remainingQuota = 100,
  dailyLimit = 100,
  dailyReserve = env.highlightlyDailyReserve ?? 20,
  minIntervalMs = env.highlightlyMinPollIntervalMs ?? 180000,
  format = 'T20',
  status = 'LIVE',
} = {}) {
  if (status === 'FINISHED' || status === 'ABANDONED') {
    return null;
  }

  const safeRemaining = Math.max(Number(remainingQuota) || 0, 0);
  if (safeRemaining <= 0) {
    return null;
  }

  // Critically low quota: stop nonessential checks; allow only sparse final-status checks for LIVE
  if (safeRemaining <= 2) {
    return status === 'LIVE' ? 30 * 60 * 1000 : null;
  }

  const safeReserve = Math.min(Math.max(Number(dailyReserve) || 0, 0), dailyLimit);
  const usableBudget = Math.max(safeRemaining - safeReserve, 0);
  const safeLiveCount = Math.max(Number(liveMatchCount) || 1, 1);

  if (usableBudget === 0) {
    if (status === 'SCHEDULED') return null;
    if (status === 'BREAK') return 30 * 60 * 1000;
    return Math.max(minIntervalMs * 4 * safeLiveCount, 15 * 60 * 1000);
  }

  const budgetPerMatch = Math.max(usableBudget / safeLiveCount, 1);
  const expectedDurationMs = getExpectedMatchDurationMs(format);
  const budgetIntervalMs = Math.ceil(expectedDurationMs / budgetPerMatch);
  const liveIntervalMs = Math.max(minIntervalMs, budgetIntervalMs);

  if (status === 'BREAK') {
    return Math.max(liveIntervalMs * 2, 10 * 60 * 1000);
  }

  return liveIntervalMs;
}

export function computeNextPollAt({
  status,
  startTime = null,
  intervalMs = null,
  now = new Date(),
  staggerIndex = 0,
  staggerTotal = 1,
  consecutiveErrors = 0,
}) {
  if (status === 'FINISHED' || status === 'ABANDONED') {
    return null;
  }

  if (status === 'SCHEDULED') {
    if (!startTime) return null;
    const startMs = new Date(startTime).getTime();
    if (!Number.isFinite(startMs)) return null;

    if (startMs > now.getTime()) {
      const staggerMs = Math.min(staggerIndex * 15000, 120000);
      return new Date(startMs + staggerMs);
    }

    // Delayed start: stop checking if > 6 hours past scheduled start
    if (now.getTime() - startMs > 6 * 60 * 60 * 1000) {
      return null;
    }

    const delayMs = Math.min(
      5 * 60 * 1000 * Math.pow(2, Math.min(consecutiveErrors, 2)),
      30 * 60 * 1000
    );
    return new Date(now.getTime() + delayMs);
  }

  if (intervalMs == null) {
    return null;
  }

  const backoffMultiplier = consecutiveErrors > 0 ? Math.pow(2, Math.min(consecutiveErrors, 3)) : 1;
  const baseDelayMs = Math.min(intervalMs * backoffMultiplier, 60 * 60 * 1000);
  const staggerOffsetMs =
    staggerTotal > 1
      ? Math.round((staggerIndex / staggerTotal) * Math.min(intervalMs * 0.5, 120000))
      : 0;

  return new Date(now.getTime() + baseDelayMs + staggerOffsetMs);
}

async function getPrimaryQuotaSnapshot() {
  const row = await prisma.externalApiQuota.findUnique({
    where: { keyName: PRIMARY_KEY_NAME },
  });
  return row || { dailyLimit: 100, remaining: 100, requestsMade: 0 };
}

async function recalculateLiveSchedules(now = new Date()) {
  const [liveRows, quota] = await Promise.all([
    prisma.externalMatchSchedule.findMany({
      where: { provider: PROVIDER_NAME, status: 'LIVE' },
      orderBy: { externalId: 'asc' },
    }),
    getPrimaryQuotaSnapshot(),
  ]);

  const liveCount = liveRows.length;
  if (liveCount === 0) return;

  for (let i = 0; i < liveRows.length; i += 1) {
    const row = liveRows[i];
    const intervalMs = calculateAdaptivePollIntervalMs({
      liveMatchCount: liveCount,
      remainingQuota: quota.remaining,
      dailyLimit: quota.dailyLimit,
      format: row.format,
      status: 'LIVE',
    });

    const baseTime = row.lastPolledAt ? new Date(row.lastPolledAt) : now;
    const candidateNext = computeNextPollAt({
      status: 'LIVE',
      intervalMs,
      now: baseTime > now ? now : baseTime,
      staggerIndex: i,
      staggerTotal: liveCount,
      consecutiveErrors: row.consecutiveErrors,
    });

    const finalNext =
      candidateNext && candidateNext < now ? new Date(now.getTime() + i * 15000) : candidateNext;

    await prisma.externalMatchSchedule.update({
      where: { externalId: row.externalId },
      data: { nextPollAt: finalNext },
    });
  }
}

export async function syncFixturesToSchedule(fixtures = []) {
  if (!Array.isArray(fixtures) || fixtures.length === 0) return;

  const now = new Date();
  const quota = await getPrimaryQuotaSnapshot();
  const classified = fixtures
    .filter((f) => f?.id != null)
    .map((f) => ({
      externalId: String(f.id),
      format: f.format || null,
      startTime: f.startTime ? new Date(f.startTime) : null,
      status: classifyHighlightlyMatchStatus(f),
    }));

  const liveCount = classified.filter((c) => c.status === 'LIVE').length || 1;
  let liveIdx = 0;
  let scheduledIdx = 0;

  const ops = classified.map((item) => {
    const isLive = item.status === 'LIVE';
    const isScheduled = item.status === 'SCHEDULED';
    const intervalMs = calculateAdaptivePollIntervalMs({
      liveMatchCount: liveCount,
      remainingQuota: quota.remaining,
      dailyLimit: quota.dailyLimit,
      format: item.format,
      status: item.status,
    });

    const nextPollAt = computeNextPollAt({
      status: item.status,
      startTime: item.startTime,
      intervalMs,
      now,
      staggerIndex: isLive ? liveIdx++ : isScheduled ? scheduledIdx++ : 0,
      staggerTotal: isLive ? liveCount : 1,
    });

    return prisma.externalMatchSchedule.upsert({
      where: { externalId: item.externalId },
      update: {
        format: item.format,
        startTime: item.startTime,
        status: item.status,
        nextPollAt,
      },
      create: {
        externalId: item.externalId,
        provider: PROVIDER_NAME,
        format: item.format,
        startTime: item.startTime,
        status: item.status,
        nextPollAt,
      },
    });
  });

  await prisma.$transaction(ops);
}

export async function updateScheduleFromMatchDetail(match, { now = new Date(), hadError = false } = {}) {
  if (!match?.id) return null;

  const externalId = String(match.id);
  const newStatus = classifyHighlightlyMatchStatus(match);
  const existing = await prisma.externalMatchSchedule.findUnique({
    where: { externalId },
  });
  const prevStatus = existing?.status || null;

  const [liveCountRaw, quota] = await Promise.all([
    prisma.externalMatchSchedule.count({
      where: { provider: PROVIDER_NAME, status: 'LIVE' },
    }),
    getPrimaryQuotaSnapshot(),
  ]);

  const effectiveLiveCount =
    newStatus === 'LIVE'
      ? Math.max(liveCountRaw + (prevStatus === 'LIVE' ? 0 : 1), 1)
      : Math.max(liveCountRaw - (prevStatus === 'LIVE' ? 1 : 0), 1);

  const consecutiveErrors = hadError ? (existing?.consecutiveErrors || 0) + 1 : 0;
  const intervalMs = calculateAdaptivePollIntervalMs({
    liveMatchCount: effectiveLiveCount,
    remainingQuota: quota.remaining,
    dailyLimit: quota.dailyLimit,
    format: match.format,
    status: newStatus,
  });

  const startTime = match.startTime ? new Date(match.startTime) : existing?.startTime || null;
  const nextPollAt = computeNextPollAt({
    status: newStatus,
    startTime,
    intervalMs,
    now,
    consecutiveErrors,
  });

  const updated = await prisma.externalMatchSchedule.upsert({
    where: { externalId },
    update: {
      format: match.format || existing?.format || null,
      status: newStatus,
      startTime,
      lastPolledAt: now,
      lastUpdatedAt: now,
      nextPollAt,
      consecutiveErrors,
    },
    create: {
      externalId,
      provider: PROVIDER_NAME,
      format: match.format || null,
      status: newStatus,
      startTime,
      lastPolledAt: now,
      lastUpdatedAt: now,
      nextPollAt,
      consecutiveErrors,
    },
  });

  // When a live match finishes or enters a break, recalculate remaining live matches
  if (prevStatus === 'LIVE' && newStatus !== 'LIVE') {
    await recalculateLiveSchedules(now);
  }

  return updated;
}

export async function acquireMatchPollLease(externalId, now = new Date()) {
  const leaseExpiresAt = new Date(now.getTime() + LEASE_TTL_MS);
  const res = await prisma.externalMatchSchedule.updateMany({
    where: {
      externalId: String(externalId),
      OR: [
        { leaseExpiresAt: null },
        { leaseExpiresAt: { lt: now } },
        { leaseOwner: INSTANCE_ID },
      ],
    },
    data: {
      leaseOwner: INSTANCE_ID,
      leaseExpiresAt,
    },
  });
  return res.count === 1;
}

export async function releaseMatchPollLease(externalId) {
  await prisma.externalMatchSchedule
    .updateMany({
      where: {
        externalId: String(externalId),
        leaseOwner: INSTANCE_ID,
      },
      data: {
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    })
    .catch(() => {});
}

export async function runSchedulerTick(now = new Date()) {
  if (tickInProgress) return { processed: 0, skipped: 'tick_in_progress' };
  tickInProgress = true;

  try {
    const quota = await getPrimaryQuotaSnapshot();
    if (quota.remaining <= 0) {
      return { processed: 0, skipped: 'quota_exhausted' };
    }

    const dueMatches = await prisma.externalMatchSchedule.findMany({
      where: {
        provider: PROVIDER_NAME,
        status: { in: ['LIVE', 'BREAK', 'SCHEDULED'] },
        nextPollAt: { lte: now },
      },
      orderBy: [{ status: 'asc' }, { nextPollAt: 'asc' }],
      take: 5,
    });

    // Prioritize LIVE > BREAK > SCHEDULED
    const priorityOrder = { LIVE: 0, BREAK: 1, SCHEDULED: 2 };
    dueMatches.sort((a, b) => (priorityOrder[a.status] ?? 9) - (priorityOrder[b.status] ?? 9));

    let processed = 0;
    const fetcher =
      customDetailFetcher ||
      (await import('./highlightly.service.js')).getRealMatchDetails;

    for (const entry of dueMatches) {
      const currentQuota = await getPrimaryQuotaSnapshot();
      if (currentQuota.remaining <= 0) break;

      const acquired = await acquireMatchPollLease(entry.externalId, now);
      if (!acquired) continue;

      try {
        await fetcher(entry.externalId);
        processed += 1;
      } catch (err) {
        console.warn(
          `[Highlightly Scheduler] Poll failed for ${entry.externalId}:`,
          err?.code || err?.message
        );
        const nextErrCount = (entry.consecutiveErrors || 0) + 1;
        const retryAt = new Date(
          now.getTime() + Math.min(5 * 60 * 1000 * Math.pow(2, Math.min(nextErrCount, 3)), 60 * 60 * 1000)
        );
        await prisma.externalMatchSchedule
          .update({
            where: { externalId: entry.externalId },
            data: {
              consecutiveErrors: nextErrCount,
              lastPolledAt: now,
              nextPollAt: retryAt,
            },
          })
          .catch(() => {});
      } finally {
        await releaseMatchPollLease(entry.externalId);
      }
    }

    return { processed };
  } finally {
    tickInProgress = false;
  }
}

export function startHighlightlyScheduler() {
  if (!env.highlightlySchedulerEnabled) {
    console.log('[Highlightly Scheduler] Disabled via HIGHLIGHTLY_SCHEDULER_ENABLED=false');
    return false;
  }
  if (schedulerTimer) return false;

  const tickMs = env.highlightlyTickMs || 30000;
  schedulerTimer = setInterval(() => {
    runSchedulerTick().catch((err) => {
      console.warn('[Highlightly Scheduler] Tick error:', err?.message);
    });
  }, tickMs);
  schedulerTimer.unref?.();

  console.log(
    `[Highlightly Scheduler] Started (${INSTANCE_ID}, tick=${tickMs}ms, reserve=${env.highlightlyDailyReserve}, minInterval=${env.highlightlyMinPollIntervalMs}ms)`
  );
  return true;
}

export function stopHighlightlyScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

export async function getHighlightlySchedulerStatus() {
  const [schedules, quota] = await Promise.all([
    prisma.externalMatchSchedule.findMany({
      where: { provider: PROVIDER_NAME },
      orderBy: { updatedAt: 'desc' },
      take: 25,
    }),
    getPrimaryQuotaSnapshot(),
  ]);

  const liveCount = schedules.filter((s) => s.status === 'LIVE').length;
  const currentLiveIntervalMs = calculateAdaptivePollIntervalMs({
    liveMatchCount: Math.max(liveCount, 1),
    remainingQuota: quota.remaining,
    dailyLimit: quota.dailyLimit,
    status: 'LIVE',
  });

  return {
    enabled: env.highlightlySchedulerEnabled,
    running: Boolean(schedulerTimer),
    instanceId: INSTANCE_ID,
    dailyReserve: env.highlightlyDailyReserve,
    minPollIntervalMs: env.highlightlyMinPollIntervalMs,
    liveMatchCount: liveCount,
    currentLiveIntervalMs,
    quota,
    schedules,
  };
}
