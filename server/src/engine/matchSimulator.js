import {
  applyBallToState,
  createInitialState,
  formatOvers,
  generateNextDelivery,
  reconstructStateFromBalls,
} from './matchEngine.js';
import {
  createBall,
  ensureDemoMatch,
  getBallsForMatch,
  getLatestSeq,
  updateMatchStatus,
} from '../services/ball.service.js';
import { broadcastBall } from '../ws/wsServer.js';

const DEMO_MATCH_ID = 'demo';
const DEFAULT_INTERVAL_MS = 3000;

let state = createInitialState(DEMO_MATCH_ID);
let intervalHandle = null;
let isRunning = false;
let isTicking = false;
let startPromise = null;

/**
 * Generates and persists one delivery for the demo match.
 * Safe against concurrent ticks and duplicate sequence numbers.
 */
export async function tickDemoSimulator() {
  if (isTicking) {
    return null;
  }

  isTicking = true;
  try {
    const nextDelivery = generateNextDelivery(state);

    let savedBall;
    try {
      savedBall = await createBall(nextDelivery);
    } catch (err) {
      // Handle P2002 unique constraint on (matchId, seq) by resyncing lastSeq from DB
      if (err?.code === 'P2002') {
        const dbSeq = await getLatestSeq(DEMO_MATCH_ID);
        state = { ...state, lastSeq: Math.max(state.lastSeq, dbSeq) };
        return null;
      }
      throw err;
    }

    state = applyBallToState(state, savedBall);
    broadcastBall(savedBall);
    return { ball: savedBall, state: getSimulatorState() };
  } catch (err) {
    console.error('[MatchSimulator] Error during delivery tick:', err.message);
    return null;
  } finally {
    isTicking = false;
  }
}

/**
 * Starts the singleton demo match simulator.
 * Reconstructs state from existing persisted Ball rows so restarts never duplicate seq.
 */
export async function startDemoSimulator(options = {}) {
  if (isRunning) {
    return getSimulatorState();
  }
  if (startPromise) {
    return startPromise;
  }

  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;

  startPromise = (async () => {
    try {
      await ensureDemoMatch();
      await updateMatchStatus(DEMO_MATCH_ID, 'LIVE');

      const existingBalls = await getBallsForMatch(DEMO_MATCH_ID);
      state = reconstructStateFromBalls(existingBalls, DEMO_MATCH_ID, options.config);

      isRunning = true;
      intervalHandle = setInterval(() => {
        tickDemoSimulator();
      }, intervalMs);

      if (typeof intervalHandle.unref === 'function') {
        intervalHandle.unref();
      }

      console.log(
        `[MatchSimulator] Demo match simulator started (interval=${intervalMs}ms, restoredSeq=${state.lastSeq}, innings=${state.innings}, score=${state.runs}/${state.wickets} in ${formatOvers(state.legalBalls)} ov)`
      );

      return getSimulatorState();
    } catch (err) {
      console.error('[MatchSimulator] Failed to start simulator:', err.message);
      isRunning = false;
      return getSimulatorState();
    } finally {
      startPromise = null;
    }
  })();

  return startPromise;
}

export function stopDemoSimulator() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
  isRunning = false;
}

export function getSimulatorState() {
  return {
    ...state,
    overs: formatOvers(state.legalBalls, state.config.ballsPerOver),
    isRunning,
  };
}
