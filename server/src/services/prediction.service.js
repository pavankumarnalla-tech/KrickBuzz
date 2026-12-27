import { prisma } from '../config/prisma.js';
import { reconstructStateFromBalls } from '../engine/matchEngine.js';
import {
  calculatePredictionPoints,
  hasOverStarted,
} from '../engine/predictionScoring.js';
import { getBallsForMatch, getMatchById } from './ball.service.js';

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

export async function createUserPrediction({ matchId, userId, innings, over, bucket }) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const balls = await getBallsForMatch(matchId);
  const matchState = reconstructStateFromBalls(balls, matchId);

  const activeCycle = matchState.cycleNumber ?? 1;

  if (over >= matchState.config.maxOvers) {
    throw createHttpError(
      400,
      `Over must be between 0 and ${matchState.config.maxOvers - 1}.`
    );
  }

  if (hasOverStarted(balls, matchState, innings, over)) {
    throw createHttpError(409, 'Predictions are locked because this over has already started.');
  }

  try {
    return await prisma.prediction.create({
      data: {
        matchId,
        userId,
        cycleNumber: activeCycle,
        innings,
        over,
        bucket,
      },
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      throw createHttpError(
        409,
        'You have already submitted a prediction for this over.'
      );
    }
    throw err;
  }
}

export async function getUserPredictionsForMatch(matchId, userId) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  return prisma.prediction.findMany({
    where: { matchId, userId },
    orderBy: [{ innings: 'asc' }, { over: 'asc' }],
  });
}

/**
 * Scores all unscored predictions for a completed over in a specific cycle exactly once.
 * Uses an atomic isScored: false -> true guard per prediction inside a transaction.
 */
export async function scoreCompletedOver(matchId, cycleNumberOrInnings, inningsOrOver, maybeOver) {
  const isLegacy3Arg = maybeOver === undefined;
  const cycleNumber = isLegacy3Arg ? 1 : cycleNumberOrInnings;
  const innings = isLegacy3Arg ? cycleNumberOrInnings : inningsOrOver;
  const over = isLegacy3Arg ? inningsOrOver : maybeOver;

  const unscored = await prisma.prediction.findMany({
    where: { matchId, cycleNumber, innings, over, isScored: false },
  });

  if (unscored.length === 0) {
    return { scoredCount: 0, actualRuns: 0, cycleNumber };
  }

  const sumResult = await prisma.ball.aggregate({
    where: { matchId, cycleNumber, innings, over },
    _sum: { runs: true },
  });
  const actualRuns = sumResult._sum.runs ?? 0;

  const results = await prisma.$transaction(
    unscored.map((prediction) => {
      const points = calculatePredictionPoints(prediction.bucket, actualRuns);
      return prisma.prediction.updateMany({
        where: { id: prediction.id, isScored: false },
        data: { points, isScored: true },
      });
    })
  );

  const scoredCount = results.reduce((sum, r) => sum + r.count, 0);
  return { scoredCount, actualRuns, cycleNumber };
}

export async function getMatchLeaderboard(matchId) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const grouped = await prisma.prediction.groupBy({
    by: ['userId'],
    where: { matchId },
    _sum: { points: true },
    _count: { id: true },
  });

  if (grouped.length === 0) {
    return [];
  }

  const userIds = grouped.map((g) => g.userId);
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true },
  });
  const userNameById = new Map(users.map((u) => [u.id, u.name]));

  const ranked = grouped
    .map((entry) => ({
      userId: entry.userId,
      name: userNameById.get(entry.userId) || 'Unknown Player',
      totalPoints: entry._sum.points ?? 0,
      predictionsCount: entry._count.id ?? 0,
    }))
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (a.predictionsCount !== b.predictionsCount) {
        return a.predictionsCount - b.predictionsCount;
      }
      return a.name.localeCompare(b.name);
    })
    .map((entry, index) => ({
      rank: index + 1,
      ...entry,
    }));

  return ranked;
}

export const REAL_MATCH_BUCKETS = ['HOME', 'AWAY', 'DRAW_TIE'];

export function isScheduledRealMatch(matchDetail) {
  if (!matchDetail || !matchDetail.state) return false;
  const st = matchDetail.state;
  if (st.home?.score || st.away?.score || st.winningTeamId != null) {
    return false;
  }
  const desc = String(st.description || '').trim();
  if (!desc) return false;
  if (
    /live|in progress|innings|finished|complete|won|result|abandon|cancel|no result|tie|draw|stumps|lunch|tea|break|delay/i.test(
      desc
    )
  ) {
    return false;
  }
  return /scheduled|not started|upcoming/i.test(desc);
}

export function resolveRealMatchOutcome(matchDetail) {
  if (!matchDetail || !matchDetail.state) {
    return { isFinal: false, winningBucket: null, isNoResult: false };
  }

  const st = matchDetail.state;
  const desc = String(st.description || '');
  const report = String(st.report || '');
  const combined = `${desc} ${report}`.toLowerCase();

  if (st.winningTeamId != null) {
    if (String(st.winningTeamId) === String(matchDetail.homeTeam?.id)) {
      return { isFinal: true, winningBucket: 'HOME', isNoResult: false };
    }
    if (String(st.winningTeamId) === String(matchDetail.awayTeam?.id)) {
      return { isFinal: true, winningBucket: 'AWAY', isNoResult: false };
    }
  }

  if (/abandon|cancel|no result|washed out/i.test(combined)) {
    return { isFinal: true, winningBucket: null, isNoResult: true };
  }

  if (/match tied|tied|\bdraw\b|\bdrawn\b/i.test(combined)) {
    return { isFinal: true, winningBucket: 'DRAW_TIE', isNoResult: false };
  }

  return { isFinal: false, winningBucket: null, isNoResult: false };
}

export async function createRealMatchPrediction({ matchId, userId, bucket, matchDetail }) {
  if (!matchId || !matchId.startsWith('real:')) {
    throw createHttpError(400, 'Invalid real match ID.');
  }
  if (!REAL_MATCH_BUCKETS.includes(bucket)) {
    throw createHttpError(
      400,
      `Bucket must be one of: ${REAL_MATCH_BUCKETS.join(', ')}.`
    );
  }

  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  if (!isScheduledRealMatch(matchDetail)) {
    throw createHttpError(
      409,
      'Predictions are locked because this match has already started or is not scheduled.'
    );
  }

  try {
    return await prisma.prediction.create({
      data: {
        matchId,
        userId,
        cycleNumber: 1,
        innings: 0,
        over: 0,
        bucket,
      },
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      throw createHttpError(
        409,
        'You have already submitted a winner prediction for this match.'
      );
    }
    throw err;
  }
}

export async function scoreRealMatchPredictions(matchId, matchDetail) {
  if (!matchId || !matchId.startsWith('real:')) {
    return { scoredCount: 0, settled: false };
  }

  const outcome = resolveRealMatchOutcome(matchDetail);
  if (!outcome.isFinal) {
    return { scoredCount: 0, settled: false };
  }

  const unscored = await prisma.prediction.findMany({
    where: {
      matchId,
      cycleNumber: 1,
      innings: 0,
      over: 0,
      isScored: false,
    },
  });

  if (unscored.length === 0) {
    return {
      scoredCount: 0,
      settled: true,
      winningBucket: outcome.winningBucket,
      isNoResult: outcome.isNoResult,
    };
  }

  const results = await prisma.$transaction(
    unscored.map((prediction) => {
      const points =
        !outcome.isNoResult && prediction.bucket === outcome.winningBucket ? 10 : 0;
      return prisma.prediction.updateMany({
        where: { id: prediction.id, isScored: false },
        data: { points, isScored: true },
      });
    })
  );

  const scoredCount = results.reduce((sum, r) => sum + r.count, 0);
  return {
    scoredCount,
    settled: true,
    winningBucket: outcome.winningBucket,
    isNoResult: outcome.isNoResult,
  };
}
