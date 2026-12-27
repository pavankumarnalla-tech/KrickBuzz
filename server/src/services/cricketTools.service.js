import { prisma } from '../config/prisma.js';
import { formatOvers, reconstructStateFromBalls } from '../engine/matchEngine.js';
import { hasOverStarted } from '../engine/predictionScoring.js';
import {
  getMatchById,
  getPlayersForMatch,
} from './ball.service.js';
import { getMatchLeaderboard } from './prediction.service.js';
import {
  getCompetitionLeaderboard,
  getCompetitionStandings,
  getMatchDetails,
  getMatchScorecard,
  getOpenCricketCapabilities,
  getPlayerProfile,
  getTeamProfile,
  searchEntities,
  searchMatches,
} from './openCricket.service.js';

export const CRICKET_TOOL_DECLARATIONS = [
  {
    name: 'get_demo_live_match_state',
    description:
      'Retrieve the latest simulated live match state, scoreboard, innings, overs, runs, wickets, extras, current striker, non-striker, current bowler, their live calculated stats, and recent deliveries for the Krikbuzz Live simulated demo match (matchId "demo"). Use whenever the user asks about the current batsman/striker, bowler, live score, or Southern Strikers / Northern Capitals in the demo match.',
    parameters: {
      type: 'OBJECT',
      properties: {
        matchId: {
          type: 'STRING',
          description: 'Local match ID, defaults to "demo".',
        },
      },
    },
  },
  {
    name: 'get_demo_team_roster',
    description:
      'Retrieve the fictional playing XI rosters and calculated live stats for Southern Strikers and Northern Capitals in the local simulated demo match.',
    parameters: {
      type: 'OBJECT',
      properties: {
        matchId: { type: 'STRING', description: 'Local match ID, defaults to "demo".' },
        teamName: {
          type: 'STRING',
          description: 'Optional team filter: "Southern Strikers" or "Northern Capitals".',
        },
      },
    },
  },
  {
    name: 'get_user_match_predictions',
    description:
      'Retrieve the authenticated user\'s persisted over predictions and scoring results for the active cycle (or a specified cycle/innings/over), along with current over lock status and prediction scoring rules.',
    parameters: {
      type: 'OBJECT',
      properties: {
        matchId: { type: 'STRING', description: 'Local match ID, defaults to active match.' },
        cycleNumber: { type: 'INTEGER', description: 'Optional demo cycle number; defaults to active cycle.' },
        innings: { type: 'INTEGER', description: 'Optional innings filter (1 or 2).' },
        over: { type: 'INTEGER', description: 'Optional 0-based over index filter (0 = 1st over).' },
      },
    },
  },
  {
    name: 'get_match_prediction_leaderboard',
    description:
      'Retrieve the cumulative match prediction leaderboard (leader, rankings, total points, prediction counts), look up a specific user\'s points, and explain how prediction points are calculated.',
    parameters: {
      type: 'OBJECT',
      properties: {
        matchId: { type: 'STRING', description: 'Local match ID, defaults to active match.' },
        userName: { type: 'STRING', description: 'Optional user display name filter to check a specific user\'s points and rank.' },
        limit: { type: 'INTEGER', description: 'Maximum leaderboard entries to return (1-25, default 10).' },
      },
    },
  },
  {
    name: 'search_cricket_matches',
    description:
      'Search historical cricket matches from OpenCricket API by team, competition, format, or season.',
    parameters: {
      type: 'OBJECT',
      properties: {
        team: { type: 'STRING', description: 'Team name or ID filter' },
        competition: { type: 'STRING', description: 'Competition name or ID filter' },
        format: { type: 'STRING', description: 'Match format e.g. T20, ODI, Test' },
        season: { type: 'STRING', description: 'Season e.g. 2025 or 2025/26' },
        limit: { type: 'INTEGER', description: 'Maximum matches to return (1-25)' },
      },
    },
  },
  {
    name: 'get_match_details',
    description:
      'Get detailed metadata and innings summary for a specific OpenCricket match ID.',
    parameters: {
      type: 'OBJECT',
      properties: {
        matchId: { type: 'STRING', description: 'OpenCricket match ID (e.g. match_cs_1566847)' },
      },
      required: ['matchId'],
    },
  },
  {
    name: 'get_match_scorecard',
    description:
      'Get the full batting and bowling scorecard for a specific OpenCricket match ID.',
    parameters: {
      type: 'OBJECT',
      properties: {
        matchId: { type: 'STRING', description: 'OpenCricket match ID' },
      },
      required: ['matchId'],
    },
  },
  {
    name: 'search_cricket_players',
    description:
      'Search real cricket players, teams, or competitions in OpenCricket API by name.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Search query (e.g. Virat Kohli, India, IPL)' },
        type: { type: 'STRING', description: 'Optional filter: player, team, or competition' },
        limit: { type: 'INTEGER', description: 'Maximum results (1-25)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_player_profile',
    description: 'Get career profile and statistics for an OpenCricket player ID.',
    parameters: {
      type: 'OBJECT',
      properties: {
        playerId: { type: 'STRING', description: 'OpenCricket player ID' },
      },
      required: ['playerId'],
    },
  },
  {
    name: 'get_team_profile',
    description: 'Get profile and match summary for an OpenCricket team ID.',
    parameters: {
      type: 'OBJECT',
      properties: {
        teamId: { type: 'STRING', description: 'OpenCricket team ID (e.g. team_cs_india)' },
      },
      required: ['teamId'],
    },
  },
  {
    name: 'get_competition_standings',
    description: 'Get points table / standings for an OpenCricket competition ID.',
    parameters: {
      type: 'OBJECT',
      properties: {
        competitionId: { type: 'STRING', description: 'OpenCricket competition ID' },
      },
      required: ['competitionId'],
    },
  },
  {
    name: 'get_competition_leaderboard',
    description: 'Get top run-scorers or wicket-takers leaderboard for an OpenCricket competition ID.',
    parameters: {
      type: 'OBJECT',
      properties: {
        competitionId: { type: 'STRING', description: 'OpenCricket competition ID' },
        metric: { type: 'STRING', description: 'Optional metric such as runs or wickets' },
      },
      required: ['competitionId'],
    },
  },
  {
    name: 'get_api_capabilities',
    description:
      'Check which OpenCricket API endpoints are available on the current Free Starter plan versus Developer plan (e.g. live real-time matches, upcoming fixtures, ball-by-ball deliveries).',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
];

export function formatActorWithStats(player, rawStat) {
  if (!player) return null;
  const stat = rawStat || {
    runs: 0,
    ballsFaced: 0,
    fours: 0,
    sixes: 0,
    dismissed: false,
    legalBallsBowled: 0,
    runsConceded: 0,
    wicketsTaken: 0,
  };
  const strikeRate =
    stat.ballsFaced > 0 ? Number(((stat.runs / stat.ballsFaced) * 100).toFixed(2)) : 0;
  const economy =
    stat.legalBallsBowled > 0
      ? Number(((stat.runsConceded / stat.legalBallsBowled) * 6).toFixed(2))
      : 0;

  return {
    id: player.id,
    name: player.name,
    teamName: player.teamName,
    role: player.role,
    battingOrder: player.battingOrder,
    isFictional: player.isFictional,
    batting: {
      runs: stat.runs,
      ballsFaced: stat.ballsFaced,
      fours: stat.fours,
      sixes: stat.sixes,
      strikeRate,
      dismissed: stat.dismissed,
    },
    bowling: {
      overs: formatOvers(stat.legalBallsBowled),
      runsConceded: stat.runsConceded,
      wicketsTaken: stat.wicketsTaken,
      economy,
    },
  };
}

async function loadDemoMatchAndState(matchId = 'demo') {
  const safeId = typeof matchId === 'string' && matchId.trim() ? matchId.trim() : 'demo';

  const [match, players, latestBall] = await Promise.all([
    getMatchById(safeId),
    getPlayersForMatch(safeId),
    prisma.ball.findFirst({
      where: { matchId: safeId },
      orderBy: { seq: 'desc' },
      select: { cycleNumber: true },
    }),
  ]);

  if (!match) {
    return null;
  }

  const activeCycle = latestBall?.cycleNumber ?? 1;
  const balls = await prisma.ball.findMany({
    where: { matchId: safeId, cycleNumber: activeCycle },
    orderBy: { seq: 'asc' },
  });

  const rosters = {
    teamAPlayers: players.filter((p) => p.teamName === match.teamA),
    teamBPlayers: players.filter((p) => p.teamName === match.teamB),
  };

  const state = reconstructStateFromBalls(balls, safeId, {}, rosters);
  const playerById = new Map(players.map((p) => [p.id, p]));

  return { match, balls, players, rosters, state, playerById };
}

async function getDemoLiveMatchState({ matchId = 'demo' } = {}) {
  const loaded = await loadDemoMatchAndState(matchId);
  if (!loaded) {
    return {
      found: false,
      source: 'Krikbuzz Live Demo Simulator',
      message: `Local match "${matchId}" was not found.`,
    };
  }

  const { match, balls, state, playerById } = loaded;
  const overs = formatOvers(state.legalBalls, state.config.ballsPerOver);

  const striker = formatActorWithStats(
    playerById.get(state.strikerId),
    state.playerStats[state.strikerId]
  );
  const nonStriker = formatActorWithStats(
    playerById.get(state.nonStrikerId),
    state.playerStats[state.nonStrikerId]
  );
  const bowler = formatActorWithStats(
    playerById.get(state.bowlerId),
    state.playerStats[state.bowlerId]
  );

  const runsRequired =
    state.innings === 2 && state.target != null
      ? Math.max(state.target - state.runs, 0)
      : null;

  const currentInningsBalls = balls.filter((b) => b.innings === state.innings);

  return {
    found: true,
    source: 'Krikbuzz Live Demo Simulator (Simulated & Fictional Players)',
    dataType: 'simulated_live',
    isFictionalMatch: true,
    match: {
      id: match.id,
      title: match.title,
      teamA: match.teamA,
      teamB: match.teamB,
      status: state.status,
    },
    scoreboard: {
      currentInnings: state.innings,
      innings: state.innings,
      battingTeam: state.innings === 2 ? match.teamB : match.teamA,
      bowlingTeam: state.innings === 2 ? match.teamA : match.teamB,
      currentScore: `${state.runs}/${state.wickets}`,
      runs: state.runs,
      wickets: state.wickets,
      overs,
      extras: state.extras,
      target: state.target,
      runsRequired,
      completedFirstInningsSummary: state.innings === 2 ? state.innings1Summary : null,
      totalDeliveriesInCurrentInnings: currentInningsBalls.length,
    },
    currentActors: {
      striker,
      nonStriker,
      bowler,
    },
    recentBalls: currentInningsBalls.slice(-10).map((b) => ({
      seq: b.seq,
      innings: b.innings,
      over: b.over,
      ballNumber: b.ballNumber,
      runs: b.runs,
      isWicket: b.isWicket,
      isLegal: b.isLegal,
      strikerName: playerById.get(b.strikerId)?.name || null,
      bowlerName: playerById.get(b.bowlerId)?.name || null,
    })),
  };
}

async function getDemoTeamRoster({ matchId = 'demo', teamName } = {}) {
  const loaded = await loadDemoMatchAndState(matchId);
  if (!loaded) {
    return {
      found: false,
      source: 'Krikbuzz Live Demo Simulator',
      message: `Local match "${matchId}" was not found.`,
    };
  }

  const { players, state } = loaded;
  const filtered = teamName
    ? players.filter((p) => p.teamName.toLowerCase().includes(teamName.trim().toLowerCase()))
    : players;

  return {
    found: true,
    source: 'Krikbuzz Live Demo Simulator (Fictional Demo Roster)',
    isFictionalMatch: true,
    players: filtered.map((p) => formatActorWithStats(p, state.playerStats[p.id])),
  };
}

const PREDICTION_SCORING_RULES = {
  buckets: ['0-5', '6-10', '11+'],
  exactPoints: 10,
  adjacentPoints: 3,
  missPoints: 0,
  description:
    'Fans predict runs for an upcoming over (0-5, 6-10, or 11+). Predictions lock once the over starts, one prediction per user per match/cycle/innings/over, and scoring awards 10 points for exact bucket, 3 points for adjacent bucket, or 0 otherwise.',
};

async function getUserMatchPredictionsTool(args = {}, context = {}) {
  const userId = context.userId;
  if (!userId) {
    return {
      found: false,
      authenticated: false,
      message: 'Authentication is required to inspect your personal predictions.',
      scoringRules: PREDICTION_SCORING_RULES,
    };
  }

  const targetMatchId = args.matchId || context.matchId || 'demo';
  const loaded = await loadDemoMatchAndState(targetMatchId);
  if (!loaded) {
    return {
      found: false,
      message: `Local match "${targetMatchId}" was not found.`,
      scoringRules: PREDICTION_SCORING_RULES,
    };
  }

  const { balls, state } = loaded;
  const activeCycle = state.cycleNumber ?? 1;
  const targetCycle =
    Number.isInteger(args.cycleNumber) && args.cycleNumber > 0 ? args.cycleNumber : activeCycle;

  const where = {
    matchId: targetMatchId,
    userId,
    cycleNumber: targetCycle,
    ...(Number.isInteger(args.innings) ? { innings: args.innings } : {}),
    ...(Number.isInteger(args.over) && args.over >= 0 ? { over: args.over } : {}),
  };

  const rows = await prisma.prediction.findMany({
    where,
    orderBy: [{ innings: 'asc' }, { over: 'asc' }],
  });

  const ballsPerOver = state.config?.ballsPerOver ?? 6;
  const currentOverZeroBased = Math.floor((state.legalBalls ?? 0) / ballsPerOver);
  const currentOverStarted = hasOverStarted(balls, state, state.innings, currentOverZeroBased);
  const targetOverZeroBased = currentOverStarted
    ? currentOverZeroBased + 1
    : currentOverZeroBased;

  const formattedPredictions = rows.map((p) => ({
    id: p.id,
    cycleNumber: p.cycleNumber,
    innings: p.innings,
    overZeroBased: p.over,
    overNumber: p.over + 1,
    bucket: p.bucket,
    isScored: p.isScored,
    points: p.points,
    createdAt: p.createdAt,
  }));

  return {
    found: true,
    hasPredictions: formattedPredictions.length > 0,
    matchId: targetMatchId,
    activeCycle,
    queriedCycle: targetCycle,
    currentInnings: state.innings,
    currentOverZeroBased,
    currentOverNumber: currentOverZeroBased + 1,
    nextOpenOverZeroBased: targetOverZeroBased,
    nextOpenOverNumber: targetOverZeroBased + 1,
    currentOverLocked: currentOverStarted,
    matchStatus: state.status,
    predictions: formattedPredictions,
    scoringRules: PREDICTION_SCORING_RULES,
    ...(formattedPredictions.length === 0
      ? {
          message: `You have not submitted any predictions for match "${targetMatchId}" (cycle ${targetCycle}${Number.isInteger(args.over) ? `, over ${args.over + 1}` : ''}).`,
        }
      : {}),
  };
}

async function getMatchPredictionLeaderboardTool(args = {}, context = {}) {
  const targetMatchId = args.matchId || context.matchId || 'demo';
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 25);

  let ranked;
  try {
    ranked = await getMatchLeaderboard(targetMatchId);
  } catch (err) {
    if (err?.statusCode === 404) {
      return {
        found: false,
        message: `Local match "${targetMatchId}" was not found.`,
        scoringRules: PREDICTION_SCORING_RULES,
      };
    }
    throw err;
  }

  const currentUserEntry = context.userId
    ? ranked.find((entry) => entry.userId === context.userId) || null
    : null;

  const queryName = typeof args.userName === 'string' ? args.userName.trim().toLowerCase() : '';
  const matchedUsers = queryName
    ? ranked.filter((entry) => entry.name.toLowerCase().includes(queryName))
    : null;

  if (ranked.length === 0) {
    return {
      found: true,
      hasEntries: false,
      matchId: targetMatchId,
      leader: null,
      leaderboard: [],
      currentUserEntry: null,
      ...(queryName ? { matchedUsers: [], userFound: false } : {}),
      scoringRules: PREDICTION_SCORING_RULES,
      message: `No predictions have been recorded for match "${targetMatchId}" yet.`,
    };
  }

  return {
    found: true,
    hasEntries: true,
    matchId: targetMatchId,
    totalParticipants: ranked.length,
    leader: ranked[0],
    leaderboard: ranked.slice(0, limit),
    currentUserEntry,
    ...(queryName
      ? {
          userQuery: args.userName,
          userFound: matchedUsers.length > 0,
          matchedUsers,
          ...(matchedUsers.length === 0
            ? { message: `No user matching "${args.userName}" was found on the leaderboard for "${targetMatchId}".` }
            : {}),
        }
      : {}),
    scoringRules: PREDICTION_SCORING_RULES,
  };
}

const TOOL_HANDLERS = {
  get_demo_live_match_state: (args) => getDemoLiveMatchState(args),
  get_demo_team_roster: (args) => getDemoTeamRoster(args),
  get_user_match_predictions: (args, context) => getUserMatchPredictionsTool(args, context),
  get_match_prediction_leaderboard: (args, context) =>
    getMatchPredictionLeaderboardTool(args, context),
  search_cricket_matches: (args) => searchMatches(args),
  get_match_details: (args) => getMatchDetails(args.matchId),
  get_match_scorecard: (args) => getMatchScorecard(args.matchId),
  search_cricket_players: (args) =>
    searchEntities(args.query, { type: args.type, limit: args.limit }),
  get_player_profile: (args) => getPlayerProfile(args.playerId),
  get_team_profile: (args) => getTeamProfile(args.teamId),
  get_competition_standings: (args) => getCompetitionStandings(args.competitionId),
  get_competition_leaderboard: (args) =>
    getCompetitionLeaderboard(args.competitionId, { metric: args.metric }),
  get_api_capabilities: () => getOpenCricketCapabilities(),
};

/**
 * Executes an allowlisted cricket tool with validated arguments and trusted server context.
 */
export async function executeCricketTool(name, args = {}, context = {}) {
  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    const err = new Error(`Tool "${name}" is not allowlisted.`);
    err.code = 'TOOL_NOT_ALLOWED';
    throw err;
  }
  return handler(args, context);
}
