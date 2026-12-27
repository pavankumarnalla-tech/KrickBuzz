import crypto from 'node:crypto';
import Redis from 'ioredis';
import { env } from '../config/env.js';

const instanceId = crypto.randomUUID();

let pubClient = null;
let subClient = null;
let eventHandler = null;
let subscribedChannel = null;
let subscribeInFlight = null;
let lastDegradedLogAt = 0;

const RENEW_LOCK_LUA = `
  if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("PEXPIRE", KEYS[1], ARGV[2])
  else
    return 0
  end
`;

const RELEASE_LOCK_LUA = `
  if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
  else
    return 0
  end
`;

export function getInstanceId() {
  return instanceId;
}

export function isRedisConfigured() {
  return Boolean(env.redisUrl && env.redisUrl.trim());
}

function getEventsChannel() {
  return `${env.redisChannelPrefix || 'krikbuzz'}:ws:events`;
}

function getLockKey(matchId) {
  return `${env.redisChannelPrefix || 'krikbuzz'}:lock:simulator:${matchId}`;
}

function logDegradedOnce(context, err) {
  const now = Date.now();
  if (now - lastDegradedLogAt > 10_000) {
    lastDegradedLogAt = now;
    console.warn(`[Redis] Degraded (${context}): ${err?.message || err}`);
  }
}

function createRedisClient(role) {
  const client = new Redis(env.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableReadyCheck: false,
    retryStrategy(times) {
      return Math.min(times * 250, 5000);
    },
  });

  client.on('error', (err) => {
    logDegradedOnce(`${role} error`, err);
  });

  return client;
}

async function ensureSubscribed(channel) {
  if (!subClient || subClient.status !== 'ready') {
    return false;
  }
  if (subscribedChannel === channel) {
    return true;
  }
  if (subscribeInFlight) {
    return subscribeInFlight;
  }

  subscribeInFlight = (async () => {
    try {
      await subClient.subscribe(channel);
      subscribedChannel = channel;
      return true;
    } catch (err) {
      subscribedChannel = null;
      logDegradedOnce('subscribe', err);
      return false;
    } finally {
      subscribeInFlight = null;
    }
  })();

  return subscribeInFlight;
}

/**
 * Initializes Redis Pub/Sub clients when REDIS_URL is configured.
 * Safe and non-fatal if Redis is unavailable or unconfigured.
 */
export async function initRedisHub({ onMatchEvent } = {}) {
  if (typeof onMatchEvent === 'function') {
    eventHandler = onMatchEvent;
  }

  if (!isRedisConfigured()) {
    return { enabled: false, connected: false };
  }

  const channel = getEventsChannel();

  if (pubClient && subClient) {
    const subscribed = await ensureSubscribed(channel);
    return {
      enabled: true,
      connected: pubClient.status === 'ready' && subClient.status === 'ready' && subscribed,
    };
  }

  pubClient = createRedisClient('pub');
  subClient = createRedisClient('sub');

  subClient.on('ready', () => {
    void ensureSubscribed(channel);
  });
  subClient.on('close', () => {
    subscribedChannel = null;
  });
  subClient.on('end', () => {
    subscribedChannel = null;
  });

  subClient.on('message', (receivedChannel, rawMessage) => {
    if (receivedChannel !== channel || !eventHandler) return;
    try {
      const parsed = JSON.parse(rawMessage);
      if (parsed?.originInstanceId === instanceId) {
        return;
      }
      if (parsed?.event) {
        eventHandler(parsed.event);
      }
    } catch {
      // Ignore malformed pub/sub payloads
    }
  });

  try {
    await Promise.all([pubClient.connect(), subClient.connect()]);
    const subscribed = await ensureSubscribed(channel);
    return { enabled: true, connected: subscribed };
  } catch (err) {
    logDegradedOnce('startup connect', err);
    return { enabled: true, connected: false };
  }
}

/**
 * Publishes a match WebSocket event to other backend instances via Redis Pub/Sub.
 * Returns true if published, false if Redis is unconfigured or degraded.
 */
export async function publishMatchEvent(matchId, event) {
  if (!isRedisConfigured() || !pubClient || pubClient.status !== 'ready') {
    return false;
  }

  try {
    await pubClient.publish(
      getEventsChannel(),
      JSON.stringify({
        originInstanceId: instanceId,
        matchId,
        event,
      })
    );
    return true;
  } catch (err) {
    logDegradedOnce('publish', err);
    return false;
  }
}

/**
 * Attempts to acquire an exclusive distributed lease for running a match simulator.
 * When Redis is not configured, grants local ownership for single-instance dev.
 */
export async function acquireSimulatorLock(matchId, ttlMs = env.simulatorLockTtlMs) {
  if (!isRedisConfigured()) {
    return { acquired: true, mode: 'local' };
  }

  if (!pubClient || pubClient.status !== 'ready') {
    return { acquired: false, mode: 'redis_unavailable' };
  }

  try {
    const result = await pubClient.set(
      getLockKey(matchId),
      instanceId,
      'PX',
      ttlMs,
      'NX'
    );
    return { acquired: result === 'OK', mode: 'redis' };
  } catch (err) {
    logDegradedOnce('acquireSimulatorLock', err);
    return { acquired: false, mode: 'redis_error' };
  }
}

/**
 * Renews the distributed simulator lease only if this instance still owns it.
 */
export async function renewSimulatorLock(matchId, ttlMs = env.simulatorLockTtlMs) {
  if (!isRedisConfigured()) return true;
  if (!pubClient || pubClient.status !== 'ready') return false;

  try {
    const res = await pubClient.eval(
      RENEW_LOCK_LUA,
      1,
      getLockKey(matchId),
      instanceId,
      String(ttlMs)
    );
    return Number(res) === 1;
  } catch (err) {
    logDegradedOnce('renewSimulatorLock', err);
    return false;
  }
}

/**
 * Releases the distributed simulator lease only if this instance still owns it.
 */
export async function releaseSimulatorLock(matchId) {
  if (!isRedisConfigured() || !pubClient || pubClient.status !== 'ready') {
    return false;
  }

  try {
    const res = await pubClient.eval(
      RELEASE_LOCK_LUA,
      1,
      getLockKey(matchId),
      instanceId
    );
    return Number(res) === 1;
  } catch (err) {
    logDegradedOnce('releaseSimulatorLock', err);
    return false;
  }
}

export function getRedisStatus() {
  return {
    instanceId,
    configured: isRedisConfigured(),
    pubStatus: pubClient?.status || 'disconnected',
    subStatus: subClient?.status || 'disconnected',
    subscribed: subscribedChannel === getEventsChannel(),
  };
}

export async function closeRedisClients() {
  const clients = [pubClient, subClient].filter(Boolean);
  pubClient = null;
  subClient = null;
  eventHandler = null;
  subscribedChannel = null;
  subscribeInFlight = null;

  await Promise.all(
    clients.map(async (c) => {
      try {
        await c.quit();
      } catch {
        try {
          c.disconnect();
        } catch {
          // ignore
        }
      }
    })
  );
}
