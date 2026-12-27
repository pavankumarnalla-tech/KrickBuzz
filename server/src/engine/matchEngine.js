export const DEFAULT_ENGINE_CONFIG = {
  maxOvers: 20,
  maxWickets: 10,
  ballsPerOver: 6,
};

export const VALID_LEGAL_RUNS = [0, 1, 2, 3, 4, 6];

function normalizeRosters(rosters = null) {
  if (!rosters) return { teamAPlayers: [], teamBPlayers: [] };
  return {
    teamAPlayers: Array.isArray(rosters.teamAPlayers) ? rosters.teamAPlayers : [],
    teamBPlayers: Array.isArray(rosters.teamBPlayers) ? rosters.teamBPlayers : [],
  };
}

function getBowlingPool(players) {
  const specialists = players.filter(
    (p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER'
  );
  return specialists.length > 0 ? specialists : players;
}

function initInningsActors(innings, rosters) {
  const battingSquad = innings === 2 ? rosters.teamBPlayers : rosters.teamAPlayers;
  const bowlingSquad = innings === 2 ? rosters.teamAPlayers : rosters.teamBPlayers;
  const bowlingPool = getBowlingPool(bowlingSquad);

  return {
    strikerId: battingSquad[0]?.id || null,
    nonStrikerId: battingSquad[1]?.id || null,
    bowlerId: bowlingPool[0]?.id || null,
    nextBatterIndex: battingSquad.length > 2 ? 2 : battingSquad.length,
    bowlerIndex: 0,
  };
}

function ensurePlayerStat(playerStats, playerId) {
  if (!playerId) return null;
  if (!playerStats[playerId]) {
    playerStats[playerId] = {
      runs: 0,
      ballsFaced: 0,
      fours: 0,
      sixes: 0,
      dismissed: false,
      legalBallsBowled: 0,
      runsConceded: 0,
      wicketsTaken: 0,
    };
  }
  return playerStats[playerId];
}

export function createInitialState(matchId = 'demo', config = {}, rosters = null) {
  const merged = { ...DEFAULT_ENGINE_CONFIG, ...config };
  const normalizedRosters = normalizeRosters(rosters);
  const actors = initInningsActors(1, normalizedRosters);

  return {
    matchId,
    config: merged,
    rosters: normalizedRosters,
    cycleNumber: 1,
    innings: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    lastSeq: 0,
    target: null,
    status: 'LIVE',
    currentRunRate: 0,
    requiredRunRate: null,
    innings1Summary: null,
    innings2Summary: null,
    strikerId: actors.strikerId,
    nonStrikerId: actors.nonStrikerId,
    bowlerId: actors.bowlerId,
    nextBatterIndex: actors.nextBatterIndex,
    bowlerIndex: actors.bowlerIndex,
    playerStats: {},
  };
}

export function formatOvers(legalBalls, ballsPerOver = 6) {
  const completedOvers = Math.floor(legalBalls / ballsPerOver);
  const ballsInOver = legalBalls % ballsPerOver;
  return `${completedOvers}.${ballsInOver}`;
}

export function calculateRunRates({
  runs = 0,
  legalBalls = 0,
  innings = 1,
  target = null,
  status = 'LIVE',
  maxOvers = DEFAULT_ENGINE_CONFIG.maxOvers,
  ballsPerOver = DEFAULT_ENGINE_CONFIG.ballsPerOver,
}) {
  const currentRunRate =
    legalBalls > 0 ? Number(((runs / legalBalls) * ballsPerOver).toFixed(2)) : 0;

  let requiredRunRate = null;
  if (innings === 2 && target !== null && status !== 'COMPLETED') {
    const runsRemaining = Math.max(0, target - runs);
    const ballsRemaining = Math.max(0, maxOvers * ballsPerOver - legalBalls);
    if (runsRemaining === 0) {
      requiredRunRate = 0;
    } else if (ballsRemaining > 0) {
      requiredRunRate = Number(((runsRemaining / ballsRemaining) * ballsPerOver).toFixed(2));
    }
  }

  return { currentRunRate, requiredRunRate };
}

/**
 * Pure state reducer: applies a persisted or generated Ball to match state.
 * Handles legal-ball counting, extras, wickets, strike rotation, bowler rotation,
 * per-player stats, and innings 1 -> 2 / completion transitions.
 */
export function applyBallToState(prevState, ball) {
  let state = {
    ...prevState,
    config: { ...prevState.config },
    rosters: prevState.rosters || { teamAPlayers: [], teamBPlayers: [] },
    playerStats: { ...(prevState.playerStats || {}) },
  };

  // If a previous continuous demo cycle completed and a new innings-1 delivery arrives,
  // reset the scoreboard for the new cycle while incrementing cycleNumber and preserving monotonic seq.
  if (state.status === 'COMPLETED' && ball.innings === 1) {
    const nextCycle = (state.cycleNumber ?? 1) + 1;
    const resolvedCycle =
      typeof ball.cycleNumber === 'number' && ball.cycleNumber > (state.cycleNumber ?? 1)
        ? ball.cycleNumber
        : nextCycle;
    state = {
      ...createInitialState(state.matchId, state.config, state.rosters),
      cycleNumber: resolvedCycle,
      lastSeq: state.lastSeq,
    };
  } else if (typeof ball.cycleNumber === 'number' && ball.cycleNumber > (state.cycleNumber ?? 1)) {
    state.cycleNumber = ball.cycleNumber;
  }

  const battingSquad = state.innings === 2 ? state.rosters.teamBPlayers : state.rosters.teamAPlayers;
  const bowlingSquad = state.innings === 2 ? state.rosters.teamAPlayers : state.rosters.teamBPlayers;
  const bowlingPool = getBowlingPool(bowlingSquad);

  const activeStrikerId = ball.strikerId || state.strikerId;
  const activeNonStrikerId = ball.nonStrikerId || state.nonStrikerId;
  const activeBowlerId = ball.bowlerId || state.bowlerId;

  state.strikerId = activeStrikerId;
  state.nonStrikerId = activeNonStrikerId;
  state.bowlerId = activeBowlerId;

  if (activeStrikerId) {
    const batStat = { ...ensurePlayerStat(state.playerStats, activeStrikerId) };
    if (ball.isLegal) {
      batStat.ballsFaced += 1;
      batStat.runs += ball.runs;
      if (ball.runs === 4) batStat.fours += 1;
      if (ball.runs === 6) batStat.sixes += 1;
    }
    if (ball.isWicket) {
      batStat.dismissed = true;
    }
    state.playerStats[activeStrikerId] = batStat;
  }

  if (activeBowlerId) {
    const bowlStat = { ...ensurePlayerStat(state.playerStats, activeBowlerId) };
    bowlStat.runsConceded += ball.runs;
    if (ball.isLegal) {
      bowlStat.legalBallsBowled += 1;
    }
    if (ball.isWicket) {
      bowlStat.wicketsTaken += 1;
    }
    state.playerStats[activeBowlerId] = bowlStat;
  }

  state.runs += ball.runs;
  state.lastSeq = Math.max(state.lastSeq, ball.seq);

  if (ball.isLegal) {
    state.legalBalls += 1;
  } else {
    state.extras += 1;
  }

  if (ball.isWicket) {
    state.wickets += 1;
    if (state.nextBatterIndex < battingSquad.length) {
      state.strikerId = battingSquad[state.nextBatterIndex].id;
      state.nextBatterIndex += 1;
    } else {
      state.strikerId = null;
    }
  } else if (ball.isLegal && ball.runs % 2 === 1 && state.strikerId && state.nonStrikerId) {
    // Rotate strike on odd runs
    const temp = state.strikerId;
    state.strikerId = state.nonStrikerId;
    state.nonStrikerId = temp;
  }

  const { maxOvers, maxWickets, ballsPerOver } = state.config;

  // End-of-over strike & bowler rotation
  if (ball.isLegal && state.legalBalls > 0 && state.legalBalls % ballsPerOver === 0) {
    if (state.strikerId && state.nonStrikerId) {
      const temp = state.strikerId;
      state.strikerId = state.nonStrikerId;
      state.nonStrikerId = temp;
    }
    if (bowlingPool.length > 0) {
      state.bowlerIndex = (state.bowlerIndex + 1) % bowlingPool.length;
      state.bowlerId = bowlingPool[state.bowlerIndex].id;
    }
  }

  const maxLegalBalls = maxOvers * ballsPerOver;

  if (state.innings === 1) {
    const inningsEnded = state.wickets >= maxWickets || state.legalBalls >= maxLegalBalls;
    if (inningsEnded) {
      state.innings1Summary = {
        runs: state.runs,
        wickets: state.wickets,
        legalBalls: state.legalBalls,
        extras: state.extras,
        overs: formatOvers(state.legalBalls, ballsPerOver),
      };
      state.target = state.runs + 1;
      state.innings = 2;
      state.runs = 0;
      state.wickets = 0;
      state.legalBalls = 0;
      state.extras = 0;

      const inn2Actors = initInningsActors(2, state.rosters);
      state.strikerId = inn2Actors.strikerId;
      state.nonStrikerId = inn2Actors.nonStrikerId;
      state.bowlerId = inn2Actors.bowlerId;
      state.nextBatterIndex = inn2Actors.nextBatterIndex;
      state.bowlerIndex = inn2Actors.bowlerIndex;
    }
  } else if (state.innings === 2) {
    const targetChased = state.target !== null && state.runs >= state.target;
    const inningsEnded =
      targetChased || state.wickets >= maxWickets || state.legalBalls >= maxLegalBalls;

    if (inningsEnded) {
      state.innings2Summary = {
        runs: state.runs,
        wickets: state.wickets,
        legalBalls: state.legalBalls,
        extras: state.extras,
        overs: formatOvers(state.legalBalls, ballsPerOver),
      };
      state.status = 'COMPLETED';
    }
  }

  const runRates = calculateRunRates({
    runs: state.runs,
    legalBalls: state.legalBalls,
    innings: state.innings,
    target: state.target,
    status: state.status,
    maxOvers,
    ballsPerOver,
  });
  state.currentRunRate = runRates.currentRunRate;
  state.requiredRunRate = runRates.requiredRunRate;

  return state;
}

/**
 * Reconstructs the exact scoreboard and player state from persisted Ball rows ordered by seq ASC.
 */
export function reconstructStateFromBalls(balls, matchId = 'demo', config = {}, rosters = null) {
  let state = createInitialState(matchId, config, rosters);
  for (const ball of balls) {
    state = applyBallToState(state, ball);
  }
  return state;
}

/**
 * Generates the next delivery (runs 0,1,2,3,4,6, wickets, wides, or no-balls)
 * with current striker, non-striker, and bowler IDs without mutating the input state.
 */
export function generateNextDelivery(state, rng = Math.random) {
  const { ballsPerOver } = state.config;

  const isRestartingCycle = state.status === 'COMPLETED';
  const effectiveCycleNumber = isRestartingCycle
    ? (state.cycleNumber ?? 1) + 1
    : (state.cycleNumber ?? 1);
  const effectiveInnings = isRestartingCycle ? 1 : state.innings;
  const effectiveLegalBalls = isRestartingCycle ? 0 : state.legalBalls;
  const restartActors = isRestartingCycle
    ? initInningsActors(1, state.rosters || { teamAPlayers: [], teamBPlayers: [] })
    : null;

  const strikerId = restartActors ? restartActors.strikerId : state.strikerId || null;
  const nonStrikerId = restartActors ? restartActors.nonStrikerId : state.nonStrikerId || null;
  const bowlerId = restartActors ? restartActors.bowlerId : state.bowlerId || null;

  const roll = rng();
  let isLegal = true;
  let isWicket = false;
  let runs = 0;
  let extraType = 'NONE';

  if (roll < 0.06) {
    isLegal = false;
    runs = 1;
    extraType = 'WIDE';
  } else if (roll < 0.09) {
    isLegal = false;
    runs = 1;
    extraType = 'NOBALL';
  } else if (roll < 0.14) {
    isLegal = true;
    isWicket = true;
    runs = 0;
  } else {
    const runRoll = rng();
    if (runRoll < 0.34) runs = 0;
    else if (runRoll < 0.68) runs = 1;
    else if (runRoll < 0.80) runs = 2;
    else if (runRoll < 0.84) runs = 3;
    else if (runRoll < 0.94) runs = 4;
    else runs = 6;
  }

  const over = Math.floor(effectiveLegalBalls / ballsPerOver);
  const ballNumber = isLegal
    ? (effectiveLegalBalls % ballsPerOver) + 1
    : effectiveLegalBalls % ballsPerOver;

  return {
    matchId: state.matchId,
    cycleNumber: effectiveCycleNumber,
    innings: effectiveInnings,
    seq: state.lastSeq + 1,
    over,
    ballNumber,
    runs,
    isWicket,
    isLegal,
    extraType,
    strikerId,
    nonStrikerId,
    bowlerId,
    dismissedPlayerId: isWicket ? strikerId : null,
  };
}
