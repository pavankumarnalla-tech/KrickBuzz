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
