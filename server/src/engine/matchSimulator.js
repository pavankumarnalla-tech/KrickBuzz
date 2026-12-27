import {
  applyBallToState,
  createInitialState,
  formatOvers,
  generateNextDelivery,
  reconstructStateFromBalls,
} from './matchEngine.js';
import {
  claimSimulatorEpoch,
  createBallWithFencing,
  ensureDemoMatch,
  getActiveCycleBallsForMatch,
  getLatestSeq,
  getMatchById,
  getPlayersForMatch,
  updateMatchStatus,
} from '../services/ball.service.js';
import { formatActorWithStats } from '../services/cricketTools.service.js';
import { scoreCompletedOver } from '../services/prediction.service.js';
import { generateAndBroadcastCommentary } from '../services/commentary.service.js';
import { generateAndBroadcastInningsSummary } from '../services/inningsSummary.service.js';
import { sendWicketPushNotifications } from '../services/push.service.js';
import {
  acquireSimulatorLock,
  getInstanceId,
  isRedisConfigured,
  releaseSimulatorLock,
  renewSimulatorLock,
} from '../services/redis.service.js';
import { env } from '../config/env.js';
import { broadcastBall } from '../ws/wsServer.js';

const DEMO_MATCH_ID = 'demo';
const DEFAULT_INTERVAL_MS = 3000;

let activeMatchId = DEMO_MATCH_ID;
let activeMatchTitle = 'Demo Match';
let state = createInitialState(DEMO_MATCH_ID);
let playerByIdCache = new Map();
let intervalHandle = null;
let leaseHandle = null;
let standbyHandle = null;
let isRunning = false;
let isTicking = false;
let startPromise = null;
let ownedEpoch = null;
let startGeneration = 0;

/**
 * Generates and persists one delivery for the demo match.
 * Enforces DB-level fencing epoch validation inside the ball insert transaction.
 */
export async function tickDemoSimulator() {
  if (isTicking || !isRunning || ownedEpoch === null) {
    return null;
  }

  const tickEpoch = ownedEpoch;
  const ownerId = getInstanceId();
  isTicking = true;
  try {
    const nextDelivery = generateNextDelivery(state);

    let savedBall;
    try {
      savedBall = await createBallWithFencing(nextDelivery, {
        expectedEpoch: tickEpoch,
        ownerId,
      });
    } catch (err) {
      if (err?.code === 'STALE_SIMULATOR_LEASE') {
        console.warn(`[MatchSimulator] ${err.message}; stopping stale simulator.`);
        clearSimulatorTimers();
        isRunning = false;
        ownedEpoch = null;
        return null;
      }
      // Handle P2002 unique constraint on (matchId, seq) by resyncing lastSeq from DB
      if (err?.code === 'P2002') {
        const dbSeq = await getLatestSeq(activeMatchId);
        state = { ...state, lastSeq: Math.max(state.lastSeq, dbSeq) };
        return null;
      }
      throw err;
    }

    const prevInnings = state.innings;
    const prevStatus = state.status;
    state = applyBallToState(state, savedBall);

    if (savedBall.isLegal && savedBall.ballNumber === state.config.ballsPerOver) {
      try {
        await scoreCompletedOver(
          savedBall.matchId,
          savedBall.cycleNumber ?? state.cycleNumber ?? 1,
          savedBall.innings,
          savedBall.over
        );
      } catch (scoreErr) {
        console.error('[MatchSimulator] Error scoring over:', scoreErr.message);
      }
    }

    let currentActors = null;
    if (playerByIdCache.size > 0) {
      currentActors = {
        striker: formatActorWithStats(
          playerByIdCache.get(state.strikerId),
          state.playerStats[state.strikerId]
        ),
        nonStriker: formatActorWithStats(
          playerByIdCache.get(state.nonStrikerId),
          state.playerStats[state.nonStrikerId]
        ),
        bowler: formatActorWithStats(
          playerByIdCache.get(state.bowlerId),
          state.playerStats[state.bowlerId]
        ),
      };
    }

    broadcastBall(savedBall, currentActors);

    // Fire-and-forget async AI commentary: never delays ball simulation or score broadcasts
    void generateAndBroadcastCommentary(savedBall, state);

    // Fire-and-forget Web Push notification ONLY after persisted wicket delivery
    if (savedBall.isWicket) {
      const dismissedPlayerName = savedBall.dismissedPlayerId
        ? playerByIdCache.get(savedBall.dismissedPlayerId)?.name || null
        : null;
      void sendWicketPushNotifications(savedBall, state, {
        match: { id: savedBall.matchId, title: activeMatchTitle },
        dismissedPlayerName,
      });
    }

    // Fire-and-forget async AI innings summary on innings completion
    const activeCycle = savedBall.cycleNumber ?? state.cycleNumber ?? 1;
    if (prevInnings === 1 && state.innings === 2) {
      void generateAndBroadcastInningsSummary({
        matchId: savedBall.matchId,
        cycleNumber: activeCycle,
        innings: 1,
      });
    } else if (prevStatus !== 'COMPLETED' && state.status === 'COMPLETED') {
      void generateAndBroadcastInningsSummary({
        matchId: savedBall.matchId,
        cycleNumber: activeCycle,
        innings: 2,
      });
    }

    return { ball: savedBall, state: getSimulatorState() };
  } catch (err) {
    console.error('[MatchSimulator] Error during delivery tick:', err.message);
    return null;
  } finally {
    isTicking = false;
  }
}

function clearSimulatorTimers() {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
  if (leaseHandle) {
    clearInterval(leaseHandle);
    leaseHandle = null;
  }
  if (standbyHandle) {
    clearInterval(standbyHandle);
    standbyHandle = null;
  }
}

function scheduleStandbyTakeover(options, lockTtlMs) {
  if (standbyHandle) return;
  const retryMs = Math.max(Math.floor(lockTtlMs / 2), 1000);
  standbyHandle = setInterval(() => {
    if (!isRunning && !startPromise) {
      void startDemoSimulator(options);
    }
  }, retryMs);
  if (typeof standbyHandle.unref === 'function') {
    standbyHandle.unref();
  }
}

/**
 * Starts the singleton demo match simulator (or enters standby when Redis lock is held by another instance).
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
  const targetMatchId = options.matchId || DEMO_MATCH_ID;
  const useLock = options.useDistributedLock ?? isRedisConfigured();
  const lockTtlMs = options.lockTtlMs ?? env.simulatorLockTtlMs;
  const myGeneration = ++startGeneration;

  const isCancelled = () => myGeneration !== startGeneration;

  startPromise = (async () => {
    let acquiredLockHere = false;
    try {
      activeMatchId = targetMatchId;

      if (useLock) {
        const lock = await acquireSimulatorLock(targetMatchId, lockTtlMs);
        if (isCancelled()) {
          if (lock.acquired) {
            await releaseSimulatorLock(targetMatchId).catch(() => {});
          }
          return getSimulatorState();
        }
        if (!lock.acquired) {
          console.info(
            `[MatchSimulator] Standby mode for match="${targetMatchId}" (lock owned by another instance or Redis unavailable).`
          );
          scheduleStandbyTakeover(options, lockTtlMs);
          return getSimulatorState();
        }

        acquiredLockHere = true;

        if (isRedisConfigured()) {
          const renewMs = Math.max(Math.floor(lockTtlMs / 3), 400);
          leaseHandle = setInterval(async () => {
            const renewed = await renewSimulatorLock(targetMatchId, lockTtlMs);
            if (!renewed && isRunning) {
              console.warn(
                `[MatchSimulator] Lost simulator lease for match="${targetMatchId}"; pausing active simulation and entering standby.`
              );
              clearSimulatorTimers();
              isRunning = false;
              ownedEpoch = null;
              scheduleStandbyTakeover(options, lockTtlMs);
            }
          }, renewMs);
          if (typeof leaseHandle.unref === 'function') {
            leaseHandle.unref();
          }
        }
      }

      if (standbyHandle) {
        clearInterval(standbyHandle);
        standbyHandle = null;
      }

      const match =
        targetMatchId === DEMO_MATCH_ID
          ? await ensureDemoMatch()
          : await getMatchById(targetMatchId);
      if (isCancelled()) {
        clearSimulatorTimers();
        if (acquiredLockHere && useLock) {
          await releaseSimulatorLock(targetMatchId).catch(() => {});
        }
        return getSimulatorState();
      }
      if (!match) {
        throw new Error(`Match "${targetMatchId}" not found.`);
      }

      await updateMatchStatus(targetMatchId, 'LIVE');
      if (isCancelled()) {
        clearSimulatorTimers();
        if (acquiredLockHere && useLock) {
          await releaseSimulatorLock(targetMatchId).catch(() => {});
        }
        return getSimulatorState();
      }

      const [existingBalls, players] = await Promise.all([
        getActiveCycleBallsForMatch(targetMatchId),
        getPlayersForMatch(targetMatchId),
      ]);
      if (isCancelled()) {
        clearSimulatorTimers();
        if (acquiredLockHere && useLock) {
          await releaseSimulatorLock(targetMatchId).catch(() => {});
        }
        return getSimulatorState();
      }

      const claimedEpoch = await claimSimulatorEpoch(targetMatchId, getInstanceId());
      if (isCancelled()) {
        clearSimulatorTimers();
        if (acquiredLockHere && useLock) {
          await releaseSimulatorLock(targetMatchId).catch(() => {});
        }
        return getSimulatorState();
      }

      ownedEpoch = claimedEpoch;
      activeMatchTitle = match.title || 'Demo Match';
      playerByIdCache = new Map(players.map((p) => [p.id, p]));
      const rosters = {
        teamAPlayers: players.filter((p) => p.teamName === match.teamA),
        teamBPlayers: players.filter((p) => p.teamName === match.teamB),
      };
      state = reconstructStateFromBalls(existingBalls, targetMatchId, options.config, rosters);

      isRunning = true;
      intervalHandle = setInterval(() => {
        tickDemoSimulator();
      }, intervalMs);

      if (typeof intervalHandle.unref === 'function') {
        intervalHandle.unref();
      }

      console.log(
        `[MatchSimulator] Demo match simulator started (epoch=${ownedEpoch}, interval=${intervalMs}ms, restoredSeq=${state.lastSeq}, innings=${state.innings}, score=${state.runs}/${state.wickets} in ${formatOvers(state.legalBalls)} ov)`
      );

      return getSimulatorState();
    } catch (err) {
      console.error('[MatchSimulator] Failed to start simulator:', err.message);
      clearSimulatorTimers();
      isRunning = false;
      ownedEpoch = null;
      if (acquiredLockHere && useLock) {
        await releaseSimulatorLock(targetMatchId).catch(() => {});
      }
      return getSimulatorState();
    } finally {
      startPromise = null;
    }
  })();

  return startPromise;
}

/**
 * Starts the demo simulator on server boot only when explicitly enabled
 * via ENABLE_DEMO_SIMULATOR=true, preventing local dev from claiming DB ownership.
 */
export async function startConfiguredDemoSimulator(options = {}) {
  const enabled = options.enabled ?? env.enableDemoSimulator;
  if (!enabled) {
    console.info(
      '[MatchSimulator] Auto-start disabled (set ENABLE_DEMO_SIMULATOR=true to enable).'
    );
    return null;
  }

  const startFn = options.startFn || startDemoSimulator;
  return startFn(options);
}

export function stopDemoSimulator() {
  startGeneration += 1;
  clearSimulatorTimers();
  isRunning = false;
  ownedEpoch = null;
  if (isRedisConfigured()) {
    void releaseSimulatorLock(activeMatchId);
  }
}

export function getSimulatorState() {
  return {
    ...state,
    overs: formatOvers(state.legalBalls, state.config.ballsPerOver),
    isRunning,
    ownedEpoch,
  };
}
