import { formatOvers, reconstructStateFromBalls } from '../engine/matchEngine.js';
import {
  getBallsForMatch,
  getMatchById,
  getPlayersForMatch,
} from './ball.service.js';
import {
  getDelayedRealMatchView,
} from './highlightly.service.js';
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
    name: 'get_highlightly_match_context',
    description:
      'Retrieve real-world cricket match details, live/final scores, overs, status, venue, best batsmen, best bowlers, squad, and statistics from Highlightly API for a real match (matchId like "real:3742" or "3742"). Use this for all questions about a selected Highlightly real match. Never use demo tools for real matches.',
    parameters: {
      type: 'OBJECT',
      properties: {
        matchId: {
          type: 'STRING',
          description: 'Real match ID, either "real:<id>" or "<id>".',
        },
      },
      required: ['matchId'],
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
  const match = await getMatchById(safeId);
  if (!match) {
    return null;
  }

  const [balls, players] = await Promise.all([
    getBallsForMatch(safeId),
    getPlayersForMatch(safeId),
  ]);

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
      innings: state.innings,
      battingTeam: state.innings === 2 ? match.teamB : match.teamA,
      bowlingTeam: state.innings === 2 ? match.teamA : match.teamB,
      runs: state.runs,
      wickets: state.wickets,
      overs,
      extras: state.extras,
      target: state.target,
      innings1Summary: state.innings1Summary,
      innings2Summary: state.innings2Summary,
      totalDeliveries: balls.length,
    },
    currentActors: {
      striker,
      nonStriker,
      bowler,
    },
    recentBalls: balls.slice(-10).map((b) => ({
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

async function getHighlightlyMatchContext({ matchId } = {}) {
  const rawId = String(matchId || '').trim();
  const externalId = rawId.startsWith('real:') ? rawId.slice(5) : rawId;
  if (!externalId) {
    return {
      found: false,
      source: 'Highlightly Cricket API',
      message: 'A valid real match ID is required.',
    };
  }

  try {
    const details = await getDelayedRealMatchView(externalId);
    if (!details.available || !details.match) {
      return {
        found: false,
        waitingForDelayedFeed: true,
        delayed: true,
        nextReleaseAt: details.nextReleaseAt || null,
        source: 'Highlightly Cricket API (5-Minute Delayed Feed)',
        message:
          'No 5-minute delayed score snapshot has been published for this match yet. Unpublished live scores are withheld.',
      };
    }

    const m = details.match;
    const compactBestBatsmen = Array.isArray(m.bestBatsmen)
      ? m.bestBatsmen.map((group) => ({
          team: group.team?.name || group.teamName || null,
          players: (group.players || []).slice(0, 3).map((p) => ({
            name: p.name,
            runs: p.statistics?.runs ?? null,
            strikeRate: p.statistics?.battingStrikeRate ?? null,
          })),
        }))
      : [];
    const compactBestBowlers = Array.isArray(m.bestBowlers)
      ? m.bestBowlers.map((group) => ({
          team: group.team?.name || group.teamName || null,
          players: (group.players || []).slice(0, 3).map((p) => ({
            name: p.name,
            wickets: p.statistics?.wickets ?? null,
            economy: p.statistics?.economy ?? null,
          })),
        }))
      : [];
    const compactSquad = Array.isArray(m.squad)
      ? m.squad.map((group) => ({
          team: group.team?.name || group.teamName || null,
          players: (group.players || []).slice(0, 15).map((p) => p.name).filter(Boolean),
        }))
      : [];

    return {
      found: true,
      source: 'Highlightly Cricket API (5-Minute Delayed Feed)',
      dataType: 'real_delayed',
      delayed: true,
      isFictionalMatch: false,
      observedAt: details.observedAt,
      publishedAt: details.publishedAt,
      match: {
        internalMatchId: `real:${m.id}`,
        id: m.id,
        format: m.format,
        startDate: m.startDate,
        startTime: m.startTime,
        venue: m.venue,
        league: m.league ? { id: m.league.id, name: m.league.name, season: m.league.season } : null,
        homeTeam: m.homeTeam
          ? { id: m.homeTeam.id, name: m.homeTeam.name, abbreviation: m.homeTeam.abbreviation }
          : null,
        awayTeam: m.awayTeam
          ? { id: m.awayTeam.id, name: m.awayTeam.name, abbreviation: m.awayTeam.abbreviation }
          : null,
        state: m.state,
        bestBatsmen: compactBestBatsmen,
        bestBowlers: compactBestBowlers,
        squad: compactSquad,
      },
      limitations: {
        ballByBallAvailable: false,
        note: 'Highlightly provides 5-minute delayed match state snapshots, summary scores, best batsmen/bowlers, and squad, not ball-by-ball deliveries.',
      },
    };
  } catch (err) {
    return {
      found: false,
      source: 'Highlightly Cricket API',
      message: err?.message || 'Unable to load Highlightly match details.',
    };
  }
}

const TOOL_HANDLERS = {
  get_demo_live_match_state: (args) => getDemoLiveMatchState(args),
  get_demo_team_roster: (args) => getDemoTeamRoster(args),
  get_highlightly_match_context: (args) => getHighlightlyMatchContext(args),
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
