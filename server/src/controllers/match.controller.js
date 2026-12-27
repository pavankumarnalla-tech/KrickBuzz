import { asyncHandler } from '../utils/asyncHandler.js';
import {
  getActiveCycleBallsForMatch,
  getMatchById,
  getPlayersForMatch,
} from '../services/ball.service.js';
import { formatOvers, reconstructStateFromBalls } from '../engine/matchEngine.js';
import {
  getSimulatorState,
  startDemoSimulator,
  stopDemoSimulator,
} from '../engine/matchSimulator.js';
import { formatActorWithStats } from '../services/cricketTools.service.js';
import { getInningsSummariesForMatch } from '../services/inningsSummary.service.js';

export const getMatchSnapshot = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const [match, balls, players] = await Promise.all([
    getMatchById(id),
    getActiveCycleBallsForMatch(id),
    getPlayersForMatch(id),
  ]);

  if (!match) {
    return res.status(404).json({
      error: 'Not Found',
      message: `Match "${id}" does not exist.`,
    });
  }

  const rosters = {
    teamAPlayers: players.filter((p) => p.teamName === match.teamA),
    teamBPlayers: players.filter((p) => p.teamName === match.teamB),
  };

  const state = reconstructStateFromBalls(balls, id, {}, rosters);
  const inningsSummaries = await getInningsSummariesForMatch(id, state.cycleNumber ?? 1);
  const playerById = new Map(players.map((p) => [p.id, p]));

  const currentActors = {
    striker: formatActorWithStats(
      playerById.get(state.strikerId),
      state.playerStats[state.strikerId]
    ),
    nonStriker: formatActorWithStats(
      playerById.get(state.nonStrikerId),
      state.playerStats[state.nonStrikerId]
    ),
    bowler: formatActorWithStats(
      playerById.get(state.bowlerId),
      state.playerStats[state.bowlerId]
    ),
  };

  return res.status(200).json({
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: state.status,
    },
    scoreboard: {
      cycleNumber: state.cycleNumber ?? 1,
      innings: state.innings,
      runs: state.runs,
      wickets: state.wickets,
      legalBalls: state.legalBalls,
      overs: formatOvers(state.legalBalls, state.config.ballsPerOver),
      extras: state.extras,
      lastSeq: state.lastSeq,
      target: state.target,
      status: state.status,
      currentRunRate: state.currentRunRate ?? 0,
      requiredRunRate: state.requiredRunRate ?? null,
      innings1Summary: state.innings1Summary,
      innings2Summary: state.innings2Summary,
    },
    currentActors,
    balls,
    inningsSummaries,
  });
});

export const startSimulation = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const match = await getMatchById(id);

  if (!match) {
    return res.status(404).json({
      error: 'Not Found',
      message: `Match "${id}" does not exist.`,
    });
  }

  if (id !== 'demo') {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Simulator controls are only supported for the "demo" match.',
    });
  }

  const simulator = await startDemoSimulator({ intervalMs: 3000 });
  return res.status(200).json({
    status: 'running',
    matchId: id,
    simulator,
  });
});

export const stopSimulation = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const match = await getMatchById(id);

  if (!match) {
    return res.status(404).json({
      error: 'Not Found',
      message: `Match "${id}" does not exist.`,
    });
  }

  if (id !== 'demo') {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Simulator controls are only supported for the "demo" match.',
    });
  }

  stopDemoSimulator();
  return res.status(200).json({
    status: 'stopped',
    matchId: id,
    simulator: getSimulatorState(),
  });
});
