import { asyncHandler } from '../utils/asyncHandler.js';
import { VALID_BUCKETS } from '../engine/predictionScoring.js';
import {
  REAL_MATCH_BUCKETS,
  createRealMatchPrediction,
  createUserPrediction,
  getMatchLeaderboard,
  getUserPredictionsForMatch,
} from '../services/prediction.service.js';
import { getRealMatchDetails } from '../services/highlightly.service.js';

export const submitPrediction = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const { innings, over, bucket } = req.body ?? {};

  if (matchId.startsWith('real:')) {
    if (typeof bucket !== 'string' || !REAL_MATCH_BUCKETS.includes(bucket)) {
      return res.status(400).json({
        error: 'Validation Error',
        message: `Bucket must be one of: ${REAL_MATCH_BUCKETS.join(', ')}.`,
      });
    }

    const externalId = matchId.slice(5);
    const details = await getRealMatchDetails(externalId);
    const prediction = await createRealMatchPrediction({
      matchId,
      userId: req.user.id,
      bucket,
      matchDetail: details.match,
    });

    return res.status(201).json({ prediction });
  }

  if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Innings must be 1 or 2.',
    });
  }

  if (!Number.isInteger(over) || over < 0) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Over must be a non-negative integer.',
    });
  }

  if (typeof bucket !== 'string' || !VALID_BUCKETS.includes(bucket)) {
    return res.status(400).json({
      error: 'Validation Error',
      message: `Bucket must be one of: ${VALID_BUCKETS.join(', ')}.`,
    });
  }

  const prediction = await createUserPrediction({
    matchId,
    userId: req.user.id,
    innings,
    over,
    bucket,
  });

  return res.status(201).json({ prediction });
});

export const listMyPredictions = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const predictions = await getUserPredictionsForMatch(matchId, req.user.id);
  return res.status(200).json({ predictions });
});

export const getLeaderboard = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const leaderboard = await getMatchLeaderboard(matchId);
  return res.status(200).json({ leaderboard });
});
