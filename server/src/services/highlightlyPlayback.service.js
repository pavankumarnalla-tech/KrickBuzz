import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { broadcastDelayedRealMatchUpdate } from '../ws/wsServer.js';
import { generateAndBroadcastRealMatchInsight } from './commentary.service.js';
import { classifyHighlightlyMatchStatus } from './highlightlyScheduler.service.js';
import { scoreRealMatchPredictions } from './prediction.service.js';

const PROVIDER_NAME = 'Highlightly';
const LEASE_TTL_MS = 30 * 1000;
const INSTANCE_ID = `playback-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

let playbackTimer = null;
let playbackTickInProgress = false;

export function getPlaybackInstanceId() {
  return INSTANCE_ID;
}

/**
 * Computes a stable SHA-256 fingerprint over meaningful score and match state fields.
 */
export function buildSnapshotFingerprint(match) {
  const st = match?.state || {};
  const compactBatsmen = Array.isArray(match?.bestBatsmen)
    ? match.bestBatsmen.map((g) => ({
        team: g.team?.name || g.teamName || null,
        players: (g.players || []).slice(0, 3).map((p) => ({
          id: p.id ?? null,
          name: p.name ?? null,
          runs: p.statistics?.runs ?? null,
          sr: p.statistics?.battingStrikeRate ?? null,
        })),
      }))
    : [];
  const compactBowlers = Array.isArray(match?.bestBowlers)
    ? match.bestBowlers.map((g) => ({
        team: g.team?.name || g.teamName || null,
        players: (g.players || []).slice(0, 3).map((p) => ({
          id: p.id ?? null,
          name: p.name ?? null,
          wkts: p.statistics?.wickets ?? null,
          econ: p.statistics?.economy ?? null,
        })),
      }))
    : [];

  const canonical = JSON.stringify({
    desc: st.description || null,
    report: st.report || null,
    winner: st.winningTeamId ?? null,
    homeScore: st.home?.score ?? null,
    homeInfo: st.home?.info ?? null,
    awayScore: st.away?.score ?? null,
    awayInfo: st.away?.info ?? null,
    bestBatsmen: compactBatsmen,
    bestBowlers: compactBowlers,
  });

  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Persists a new PENDING snapshot if the match state meaningfully changed and
 * the match was not already in a terminal state (FINISHED/ABANDONED).
 * Delay is always measured from server-side UTC observedAt.
 */
export async function captureRealMatchSnapshot(
  normalizedMatch,
  { observedAt = new Date(), delayMs = env.highlightlyPlaybackDelayMs ?? 300000 } = {}
) {
  if (!normalizedMatch || normalizedMatch.id == null) {
    return { created: false, reason: 'invalid_match', snapshot: null };
  }

  const externalId = String(normalizedMatch.id);
  const fingerprint = buildSnapshotFingerprint(normalizedMatch);

  const latest = await prisma.externalMatchSnapshot.findFirst({
    where: { provider: PROVIDER_NAME, externalId },
    orderBy: [{ observedAt: 'desc' }, { createdAt: 'desc' }],
  });

  if (latest) {
    if (latest.fingerprint === fingerprint) {
      return { created: false, reason: 'unchanged', snapshot: latest };
    }
    const latestLifecycle = classifyHighlightlyMatchStatus(latest.payloadJson);
    if (latestLifecycle === 'FINISHED' || latestLifecycle === 'ABANDONED') {
      return { created: false, reason: 'match_already_terminal', snapshot: latest };
    }
  }

  const safeObservedAt = observedAt instanceof Date ? observedAt : new Date(observedAt);
  const safeDelayMs = Math.max(Number(delayMs) || 0, 0);
  const releaseAt = new Date(safeObservedAt.getTime() + safeDelayMs);

  try {
    const created = await prisma.externalMatchSnapshot.create({
      data: {
        externalId,
        provider: PROVIDER_NAME,
        fingerprint,
        status: 'PENDING',
        observedAt: safeObservedAt,
        releaseAt,
        payloadJson: normalizedMatch,
      },
    });
    return { created: true, reason: 'captured', snapshot: created };
  } catch (err) {
    if (err?.code === 'P2002') {
      const existing = await prisma.externalMatchSnapshot.findUnique({
        where: {
          provider_externalId_fingerprint: {
            provider: PROVIDER_NAME,
            externalId,
            fingerprint,
          },
        },
      });
      return { created: false, reason: 'duplicate_fingerprint', snapshot: existing };
    }
    throw err;
  }
}

/**
 * Returns only the latest PUBLISHED delayed snapshot for normal users and AI context.
 * Never exposes unpublished PENDING snapshot payloads.
 */
export async function getLatestPublishedSnapshot(externalId) {
  const safeId = String(externalId || '').trim();
  if (!safeId) {
    return {
      available: false,
      delayed: true,
      delayMs: env.highlightlyPlaybackDelayMs ?? 300000,
      snapshotId: null,
      observedAt: null,
      releaseAt: null,
      publishedAt: null,
      nextReleaseAt: null,
      match: null,
    };
  }

  const [published, oldestPending] = await Promise.all([
    prisma.externalMatchSnapshot.findFirst({
      where: { provider: PROVIDER_NAME, externalId: safeId, status: 'PUBLISHED' },
      orderBy: [{ observedAt: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.externalMatchSnapshot.findFirst({
      where: { provider: PROVIDER_NAME, externalId: safeId, status: 'PENDING' },
      orderBy: [{ observedAt: 'asc' }, { createdAt: 'asc' }],
    }),
  ]);

  if (!published) {
    return {
      available: false,
      delayed: true,
      delayMs: env.highlightlyPlaybackDelayMs ?? 300000,
      snapshotId: null,
      observedAt: null,
      releaseAt: null,
      publishedAt: null,
      nextReleaseAt: oldestPending ? oldestPending.releaseAt.toISOString() : null,
      match: null,
    };
  }

  return {
    available: true,
    delayed: true,
    delayMs: env.highlightlyPlaybackDelayMs ?? 300000,
    snapshotId: published.id,
    observedAt: published.observedAt.toISOString(),
    releaseAt: published.releaseAt.toISOString(),
    publishedAt: published.publishedAt ? published.publishedAt.toISOString() : null,
    nextReleaseAt: oldestPending ? oldestPending.releaseAt.toISOString() : null,
    match: published.payloadJson,
  };
}

async function acquireSnapshotLease(snapshotId, now = new Date(), ownerId = INSTANCE_ID) {
  const leaseExpiresAt = new Date(now.getTime() + LEASE_TTL_MS);
  const res = await prisma.externalMatchSnapshot.updateMany({
    where: {
      id: snapshotId,
      status: 'PENDING',
      releaseAt: { lte: now },
      OR: [
        { leaseExpiresAt: null },
        { leaseExpiresAt: { lt: now } },
        { leaseOwner: ownerId },
      ],
    },
    data: {
      leaseOwner: ownerId,
      leaseExpiresAt,
    },
  });
  return res.count === 1;
}

async function releaseSnapshotLease(snapshotId, ownerId = INSTANCE_ID) {
  await prisma.externalMatchSnapshot
    .updateMany({
      where: { id: snapshotId, leaseOwner: ownerId },
      data: { leaseOwner: null, leaseExpiresAt: null },
    })
    .catch(() => {});
}

/**
 * Releases due snapshots strictly in chronological order per match.
 * Never releases a newer snapshot while an older snapshot for that match is still pending.
 */
export async function runPlaybackTick(now = new Date(), ownerId = INSTANCE_ID) {
  if (playbackTickInProgress) {
    return { publishedCount: 0, skipped: 'tick_in_progress' };
  }
  playbackTickInProgress = true;

  try {
    const duePending = await prisma.externalMatchSnapshot.findMany({
      where: {
        provider: PROVIDER_NAME,
        status: 'PENDING',
        releaseAt: { lte: now },
      },
      select: { externalId: true },
      distinct: ['externalId'],
      take: 25,
    });

    let publishedCount = 0;

    for (const { externalId } of duePending) {
      // Process pending snapshots for this match in chronological order
      while (true) {
        const oldest = await prisma.externalMatchSnapshot.findFirst({
          where: { provider: PROVIDER_NAME, externalId, status: 'PENDING' },
          orderBy: [{ observedAt: 'asc' }, { createdAt: 'asc' }],
        });

        if (!oldest || oldest.releaseAt > now) {
          // Either no more pending snapshots, or oldest is not yet due (blocks newer ones!)
          break;
        }

        const leased = await acquireSnapshotLease(oldest.id, now, ownerId);
        if (!leased) {
          // Another instance holds the lease for the oldest snapshot; do not skip ahead
          break;
        }

        let didPublish = false;
        try {
          const prevPublished = await prisma.externalMatchSnapshot.findFirst({
            where: { provider: PROVIDER_NAME, externalId, status: 'PUBLISHED' },
            orderBy: [{ observedAt: 'desc' }, { createdAt: 'desc' }],
          });

          const publishRes = await prisma.externalMatchSnapshot.updateMany({
            where: { id: oldest.id, status: 'PENDING' },
            data: {
              status: 'PUBLISHED',
              publishedAt: now,
              leaseOwner: null,
              leaseExpiresAt: null,
            },
          });

          if (publishRes.count === 1) {
            didPublish = true;
            publishedCount += 1;
            const realMatchId = `real:${externalId}`;
            const payload = {
              snapshotId: oldest.id,
              observedAt: oldest.observedAt.toISOString(),
              releaseAt: oldest.releaseAt.toISOString(),
              publishedAt: now.toISOString(),
              delayMs: env.highlightlyPlaybackDelayMs ?? 300000,
              match: oldest.payloadJson,
            };

            broadcastDelayedRealMatchUpdate(externalId, payload);

            await scoreRealMatchPredictions(realMatchId, oldest.payloadJson).catch((err) => {
              console.warn('[Delayed Playback] Prediction scoring skipped:', err?.message);
            });

            generateAndBroadcastRealMatchInsight(
              realMatchId,
              prevPublished?.payloadJson || null,
              oldest.payloadJson
            ).catch(() => {});
          }
        } finally {
          if (!didPublish) {
            await releaseSnapshotLease(oldest.id, ownerId);
          }
        }
      }
    }

    return { publishedCount };
  } finally {
    playbackTickInProgress = false;
  }
}

export function startHighlightlyPlaybackScheduler() {
  if (!env.highlightlySchedulerEnabled) {
    return false;
  }
  if (playbackTimer) return false;

  const tickMs = env.highlightlyPlaybackTickMs || 10000;
  playbackTimer = setInterval(() => {
    runPlaybackTick().catch((err) => {
      console.warn('[Delayed Playback] Tick error:', err?.message);
    });
  }, tickMs);
  playbackTimer.unref?.();

  console.log(
    `[Delayed Playback] Started (${INSTANCE_ID}, delay=${env.highlightlyPlaybackDelayMs}ms, tick=${tickMs}ms)`
  );
  return true;
}

export function stopHighlightlyPlaybackScheduler() {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
}
