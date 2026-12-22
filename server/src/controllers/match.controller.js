import { asyncHandler } from '../utils/asyncHandler.js';
import { getBallsForMatch, getMatchById } from '../services/ball.service.js';
import { formatOvers, reconstructStateFromBalls } from '../engine/matchEngine.js';

export const getMatchSnapshot = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const match = await getMatchById(id);

  if (!match) {
    return res.status(404).json({
      error: 'Not Found',
      message: `Match "${id}" does not exist.`,
    });
  }

  const balls = await getBallsForMatch(id);
  const state = reconstructStateFromBalls(balls, id);

  return res.status(200).json({
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: state.status,
    },
    scoreboard: {
      innings: state.innings,
      runs: state.runs,
      wickets: state.wickets,
      legalBalls: state.legalBalls,
      overs: formatOvers(state.legalBalls, state.config.ballsPerOver),
      extras: state.extras,
      lastSeq: state.lastSeq,
      target: state.target,
      status: state.status,
      innings1Summary: state.innings1Summary,
      innings2Summary: state.innings2Summary,
    },
    balls,
  });
});
