export const DEFAULT_ENGINE_CONFIG = {
  maxOvers: 20,
  maxWickets: 10,
  ballsPerOver: 6,
};

export const VALID_LEGAL_RUNS = [0, 1, 2, 3, 4, 6];

export function createInitialState(matchId = 'demo', config = {}) {
  const merged = { ...DEFAULT_ENGINE_CONFIG, ...config };
  return {
    matchId,
    config: merged,
    innings: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    lastSeq: 0,
    target: null,
    status: 'LIVE',
    innings1Summary: null,
    innings2Summary: null,
  };
}

export function formatOvers(legalBalls, ballsPerOver = 6) {
  const completedOvers = Math.floor(legalBalls / ballsPerOver);
  const ballsInOver = legalBalls % ballsPerOver;
  return `${completedOvers}.${ballsInOver}`;
}

/**
 * Pure state reducer: applies a persisted or generated Ball to match state.
 * Handles legal-ball counting, extras, wickets, and innings 1 -> 2 / completion transitions.
 */
export function applyBallToState(prevState, ball) {
  let state = {
    ...prevState,
    config: { ...prevState.config },
  };

  // If a previous continuous demo cycle completed and a new innings-1 delivery arrives,
  // reset the scoreboard for the new cycle while preserving monotonic seq.
  if (state.status === 'COMPLETED' && ball.innings === 1) {
    state = {
      ...createInitialState(state.matchId, state.config),
      lastSeq: state.lastSeq,
    };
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
  }

  const { maxOvers, maxWickets, ballsPerOver } = state.config;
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

  return state;
}

/**
 * Reconstructs the exact scoreboard state from persisted Ball rows ordered by seq ASC.
 */
export function reconstructStateFromBalls(balls, matchId = 'demo', config = {}) {
  let state = createInitialState(matchId, config);
  for (const ball of balls) {
    state = applyBallToState(state, ball);
  }
  return state;
}

/**
 * Generates the next delivery (runs 0,1,2,3,4,6, wickets, wides, or no-balls)
 * without mutating the input state.
 */
export function generateNextDelivery(state, rng = Math.random) {
  const { ballsPerOver } = state.config;

  // If the previous cycle completed, the next delivery starts a fresh innings 1.
  const effectiveInnings = state.status === 'COMPLETED' ? 1 : state.innings;
  const effectiveLegalBalls = state.status === 'COMPLETED' ? 0 : state.legalBalls;

  const roll = rng();
  let isLegal = true;
  let isWicket = false;
  let runs = 0;
  let extraType = 'NONE';

  if (roll < 0.06) {
    // Wide ball (illegal delivery, 1 extra run, does not increment legal balls)
    isLegal = false;
    runs = 1;
    extraType = 'WIDE';
  } else if (roll < 0.09) {
    // No-ball (illegal delivery, 1 extra run, does not increment legal balls)
    isLegal = false;
    runs = 1;
    extraType = 'NOBALL';
  } else if (roll < 0.14) {
    // Wicket on a legal delivery
    isLegal = true;
    isWicket = true;
    runs = 0;
  } else {
    // Legal scoring or dot delivery: 0, 1, 2, 3, 4, or 6
    const runRoll = rng();
    if (runRoll < 0.34) runs = 0;
    else if (runRoll < 0.68) runs = 1;
    else if (runRoll < 0.80) runs = 2;
    else if (runRoll < 0.84) runs = 3;
    else if (runRoll < 0.94) runs = 4;
    else runs = 6;
  }

  const over = isLegal
    ? Math.floor(effectiveLegalBalls / ballsPerOver)
    : Math.floor(effectiveLegalBalls / ballsPerOver);

  const ballNumber = isLegal
    ? (effectiveLegalBalls % ballsPerOver) + 1
    : effectiveLegalBalls % ballsPerOver;

  return {
    matchId: state.matchId,
    innings: effectiveInnings,
    seq: state.lastSeq + 1,
    over,
    ballNumber,
    runs,
    isWicket,
    isLegal,
    extraType,
  };
}
