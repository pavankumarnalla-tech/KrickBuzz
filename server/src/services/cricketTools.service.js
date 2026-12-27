import { prisma } from '../config/prisma.js';
import { formatOvers, reconstructStateFromBalls } from '../engine/matchEngine.js';
import {
  getMatchById,
  getPlayersForMatch,
} from './ball.service.js';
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

const TOOL_HANDLERS = {
  get_demo_live_match_state: (args) => getDemoLiveMatchState(args),
  get_demo_team_roster: (args) => getDemoTeamRoster(args),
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
 * Executes an allowlisted cricket tool with validated arguments.
 */
export async function executeCricketTool(name, args = {}) {
  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    const err = new Error(`Tool "${name}" is not allowlisted.`);
    err.code = 'TOOL_NOT_ALLOWED';
    throw err;
  }
  return handler(args);
}
