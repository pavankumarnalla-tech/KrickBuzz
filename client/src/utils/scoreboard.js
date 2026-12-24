const DEFAULT_CONFIG = {
  maxOvers: 20,
  maxWickets: 10,
  ballsPerOver: 6,
};

export function formatOvers(legalBalls, ballsPerOver = 6) {
  const completedOvers = Math.floor(legalBalls / ballsPerOver);
  const ballsInOver = legalBalls % ballsPerOver;
  return `${completedOvers}.${ballsInOver}`;
}

export function createInitialScoreboard(config = {}) {
  const merged = { ...DEFAULT_CONFIG, ...config };
  return {
    cycleNumber: 1,
    innings: 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    extras: 0,
    lastSeq: 0,
    target: null,
    status: 'LIVE',
    innings1Summary: null,
    innings2Summary: null,
    config: merged,
  };
}

/**
 * Applies a single delivery to scoreboard state with strict seq deduplication.
 */
export function applyBallToScoreboard(prevState, ball) {
  if (!ball || typeof ball.seq !== 'number') {
    return prevState;
  }

  // Prevent duplicate or out-of-order scoreboard updates
  if (ball.seq <= (prevState.lastSeq ?? 0)) {
    return prevState;
  }

  const config = { ...DEFAULT_CONFIG, ...(prevState.config || {}) };
  let state = { ...prevState, config };

  // Reset scoreboard if a new continuous demo cycle begins after COMPLETED
  if (state.status === 'COMPLETED' && ball.innings === 1) {
    const nextCycle = (state.cycleNumber ?? 1) + 1;
    state = {
      ...createInitialScoreboard(config),
      cycleNumber:
        typeof ball.cycleNumber === 'number' && ball.cycleNumber > (state.cycleNumber ?? 1)
          ? ball.cycleNumber
          : nextCycle,
      lastSeq: state.lastSeq,
    };
  } else if (typeof ball.cycleNumber === 'number' && ball.cycleNumber > (state.cycleNumber ?? 1)) {
    state.cycleNumber = ball.cycleNumber;
  }

  state.runs += ball.runs;
  state.lastSeq = ball.seq;

  if (ball.isLegal) {
    state.legalBalls += 1;
  } else {
    state.extras += 1;
  }

  if (ball.isWicket) {
    state.wickets += 1;
  }

  state.overs = formatOvers(state.legalBalls, config.ballsPerOver);

  const maxLegalBalls = config.maxOvers * config.ballsPerOver;

  if (state.innings === 1) {
    if (state.wickets >= config.maxWickets || state.legalBalls >= maxLegalBalls) {
      state.innings1Summary = {
        runs: state.runs,
        wickets: state.wickets,
        legalBalls: state.legalBalls,
        extras: state.extras,
        overs: state.overs,
      };
      state.target = state.runs + 1;
      state.innings = 2;
      state.runs = 0;
      state.wickets = 0;
      state.legalBalls = 0;
      state.extras = 0;
      state.overs = '0.0';
    }
  } else if (state.innings === 2) {
    const targetChased = state.target !== null && state.runs >= state.target;
    if (
      targetChased ||
      state.wickets >= config.maxWickets ||
      state.legalBalls >= maxLegalBalls
    ) {
      state.innings2Summary = {
        runs: state.runs,
        wickets: state.wickets,
        legalBalls: state.legalBalls,
        extras: state.extras,
        overs: state.overs,
      };
      state.status = 'COMPLETED';
    }
  }

  return state;
}

/**
 * Merges incoming balls into an existing list, deduplicating by seq and keeping ascending seq order.
 */
export function mergeBallsDeduplicated(existingBalls, incomingBalls) {
  const bySeq = new Map();
  for (const b of existingBalls) {
    if (typeof b?.seq === 'number') {
      bySeq.set(b.seq, b);
    }
  }
  for (const b of incomingBalls) {
    if (typeof b?.seq === 'number' && !bySeq.has(b.seq)) {
      bySeq.set(b.seq, b);
    }
  }
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}
