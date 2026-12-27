import { prisma } from '../config/prisma.js';
import { DEMO_ROSTER_PLAYERS } from '../data/demoRoster.js';

const STATIC_CACHE_TTL_MS = 60_000;
const matchCache = new Map();
const playersCache = new Map();

export function resetBallServiceStaticCache() {
  matchCache.clear();
  playersCache.clear();
}

export async function ensureDemoMatch() {
  const match = await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      title: 'Southern Strikers vs Northern Capitals (Demo)',
      teamA: 'Southern Strikers',
      teamB: 'Northern Capitals',
      status: 'LIVE',
    },
  });
  matchCache.set('demo', { data: match, expiresAt: Date.now() + STATIC_CACHE_TTL_MS });

  const existingPlayers = await prisma.player.count({ where: { matchId: 'demo' } });
  if (existingPlayers < DEMO_ROSTER_PLAYERS.length) {
    await prisma.$transaction(
      DEMO_ROSTER_PLAYERS.map((player) =>
        prisma.player.upsert({
          where: { id: player.id },
          update: {},
          create: player,
        })
      )
    );
    playersCache.delete('demo');
  }

  return match;
}

export async function getPlayersForMatch(matchId) {
  const cached = playersCache.get(matchId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const all = await prisma.player.findMany({
    where: { matchId },
    orderBy: [{ teamName: 'asc' }, { battingOrder: 'asc' }],
  });

  if (all.length > 0) {
    playersCache.set(matchId, { data: all, expiresAt: Date.now() + STATIC_CACHE_TTL_MS });
  }
  return all;
}

export async function updateMatchStatus(matchId, status) {
  matchCache.delete(matchId);
  return prisma.match.update({
    where: { id: matchId },
    data: { status },
  });
}

export async function getMatchById(matchId) {
  const cached = matchCache.get(matchId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const match = await prisma.match.findUnique({
    where: { id: matchId },
  });
  if (match) {
    matchCache.set(matchId, { data: match, expiresAt: Date.now() + STATIC_CACHE_TTL_MS });
  }
  return match;
}

export async function getBallsForMatch(matchId) {
  return prisma.ball.findMany({
    where: { matchId },
    orderBy: { seq: 'asc' },
  });
}

/**
 * Fetches only the active cycle's Ball rows in a single PostgreSQL round-trip
 * using a parameterized raw SQL scalar subquery.
 * Preserves all historical cycles in Supabase untouched.
 */
export async function getActiveCycleBallsForMatch(matchId) {
  if (!matchId) return [];

  return prisma.$queryRaw`
    SELECT
      "id",
      "matchId",
      "cycleNumber",
      "innings",
      "seq",
      "over",
      "ballNumber",
      "runs",
      "isWicket",
      "isLegal",
      "strikerId",
      "nonStrikerId",
      "bowlerId",
      "dismissedPlayerId",
      "createdAt"
    FROM "Ball"
    WHERE "matchId" = ${matchId}
      AND "cycleNumber" = (
        SELECT "cycleNumber"
        FROM "Ball"
        WHERE "matchId" = ${matchId}
        ORDER BY "seq" DESC
        LIMIT 1
      )
    ORDER BY "seq" ASC
  `;
}

export async function getBallsForMatchSince(matchId, sinceSeq = 0) {
  return prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
  });
}

export async function getLatestSeq(matchId) {
  const latest = await prisma.ball.findFirst({
    where: { matchId },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  });
  return latest?.seq ?? 0;
}

export async function createBall({
  matchId,
  cycleNumber = 1,
  innings,
  seq,
  over,
  ballNumber,
  runs,
  isWicket,
  isLegal,
  strikerId = null,
  nonStrikerId = null,
  bowlerId = null,
  dismissedPlayerId = null,
}) {
  return prisma.ball.create({
    data: {
      matchId,
      cycleNumber,
      innings,
      seq,
      over,
      ballNumber,
      runs,
      isWicket,
      isLegal,
      strikerId,
      nonStrikerId,
      bowlerId,
      dismissedPlayerId,
    },
  });
}

/**
 * Atomically increments and claims the authoritative simulator fencing epoch for a match.
 */
export async function claimSimulatorEpoch(matchId, ownerId) {
  matchCache.delete(matchId);
  const updated = await prisma.match.update({
    where: { id: matchId },
    data: {
      simulatorEpoch: { increment: 1 },
      simulatorOwner: ownerId,
    },
    select: { simulatorEpoch: true },
  });
  return updated.simulatorEpoch;
}

/**
 * Persists a ball only if the Match row's authoritative fencing epoch & owner
 * still match inside the same database transaction (FOR UPDATE).
 */
export async function createBallWithFencing(ballData, { expectedEpoch, ownerId }) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT "simulatorEpoch", "simulatorOwner"
      FROM "Match"
      WHERE "id" = ${ballData.matchId}
      FOR UPDATE
    `;
    const current = rows[0];
    if (
      !current ||
      current.simulatorEpoch !== expectedEpoch ||
      current.simulatorOwner !== ownerId
    ) {
      const err = new Error(
        `Stale simulator fencing token: expected epoch=${expectedEpoch} owner=${ownerId}, actual epoch=${current?.simulatorEpoch} owner=${current?.simulatorOwner}`
      );
      err.code = 'STALE_SIMULATOR_LEASE';
      throw err;
    }

    return tx.ball.create({
      data: {
        matchId: ballData.matchId,
        cycleNumber: ballData.cycleNumber ?? 1,
        innings: ballData.innings,
        seq: ballData.seq,
        over: ballData.over,
        ballNumber: ballData.ballNumber,
        runs: ballData.runs,
        isWicket: ballData.isWicket,
        isLegal: ballData.isLegal,
        strikerId: ballData.strikerId ?? null,
        nonStrikerId: ballData.nonStrikerId ?? null,
        bowlerId: ballData.bowlerId ?? null,
        dismissedPlayerId: ballData.dismissedPlayerId ?? null,
      },
    });
  });
}
