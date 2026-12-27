import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { broadcastRealMatchUpdate } from '../ws/wsServer.js';
import { generateAndBroadcastRealMatchInsight } from './commentary.service.js';
import {
  captureRealMatchSnapshot,
  getLatestPublishedSnapshot,
} from './highlightlyPlayback.service.js';
import {
  classifyHighlightlyMatchStatus,
  syncFixturesToSchedule,
  updateScheduleFromMatchDetail,
} from './highlightlyScheduler.service.js';
import { scoreRealMatchPredictions } from './prediction.service.js';

const PROVIDER_NAME = 'Highlightly';
const KEY_NAMES = ['Highlightly1', 'Highlightly2', 'Highlightly3'];
const PRIMARY_KEY_NAME = 'Highlightly1';
const DEFAULT_DAILY_LIMIT = 100;

const FIXTURES_TTL_MS = 20 * 60 * 1000; // 20 minutes
const MATCH_DETAIL_TTL_MS = 3 * 60 * 1000; // 3 minutes

const inflightRequests = new Map();
let customTransport = null;

export function setHighlightlyTransport(fn) {
  customTransport = typeof fn === 'function' ? fn : null;
}

export function resetHighlightlyTransport() {
  customTransport = null;
}

export function resetHighlightlyInflight() {
  inflightRequests.clear();
}

function createHttpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function getUtcDateString() {
  return new Date().toISOString().slice(0, 10);
}

function getConfiguredKeys() {
  return KEY_NAMES.map((keyName) => ({
    keyName,
    value: (process.env[keyName] || '').trim(),
  })).filter((k) => k.value.length > 0);
}

function selectActiveKey() {
  const configured = getConfiguredKeys();
  const primary = configured.find((k) => k.keyName === PRIMARY_KEY_NAME);
  if (primary) return primary;
  if (configured.length > 0) return configured[0];
  if (customTransport) return { keyName: PRIMARY_KEY_NAME, value: 'test-key' };
  return null;
}

function sanitizeMatchId(matchId) {
  if (typeof matchId !== 'string' || !matchId.trim()) {
    throw createHttpError(400, 'INVALID_MATCH_ID', 'Match ID is required.');
  }
  const trimmed = matchId.trim();
  if (trimmed.toLowerCase() === 'demo') {
    throw createHttpError(
      400,
      'DEMO_ISOLATION_ERROR',
      'The "demo" match belongs to the simulator and cannot be queried as a real match.'
    );
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    throw createHttpError(400, 'INVALID_MATCH_ID', 'Invalid Highlightly match ID format.');
  }
  return trimmed;
}

export function normalizeFixture(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const stateTeams = raw.state?.teams || {};
  return {
    id: String(raw.id),
    provider: PROVIDER_NAME,
    dataType: 'real',
    format: raw.format || null,
    dayType: raw.dayType || null,
    startDate: raw.startDate || null,
    endDate: raw.endDate || null,
    startTime: raw.startTime || null,
    country: raw.country
      ? {
          code: raw.country.code || null,
          name: raw.country.name || null,
          logo: raw.country.logo || null,
        }
      : null,
    venue: raw.venue
      ? {
          name: raw.venue.name || null,
          city: raw.venue.city || null,
          country: raw.venue.country || null,
          capacity: raw.venue.capacity || null,
        }
      : null,
    league: raw.league
      ? {
          id: raw.league.id ? String(raw.league.id) : null,
          name: raw.league.name || null,
          seriesType: raw.league.seriesType || null,
          season: raw.league.season ?? null,
          logo: raw.league.logo || null,
        }
      : null,
    homeTeam: raw.homeTeam
      ? {
          id: raw.homeTeam.id ? String(raw.homeTeam.id) : null,
          name: raw.homeTeam.name || null,
          abbreviation: raw.homeTeam.abbreviation || null,
          logo: raw.homeTeam.logo || null,
        }
      : null,
    awayTeam: raw.awayTeam
      ? {
          id: raw.awayTeam.id ? String(raw.awayTeam.id) : null,
          name: raw.awayTeam.name || null,
          abbreviation: raw.awayTeam.abbreviation || null,
          logo: raw.awayTeam.logo || null,
        }
      : null,
    state: {
      description: raw.state?.description || null,
      report: raw.state?.report || null,
      winningTeamId: raw.state?.winningTeamId ? String(raw.state.winningTeamId) : null,
      home: {
        score: stateTeams.home?.score ?? null,
        info: stateTeams.home?.info ?? null,
      },
      away: {
        score: stateTeams.away?.score ?? null,
        info: stateTeams.away?.info ?? null,
      },
    },
  };
}

export function normalizeMatchDetail(raw) {
  const base = normalizeFixture(raw);
  if (!base) return null;

  return {
    ...base,
    predictions: raw.predictions ?? null,
    forecast: raw.forecast ?? null,
    bestBatsmen: Array.isArray(raw.bestBatsmen) ? raw.bestBatsmen : [],
    bestBowlers: Array.isArray(raw.bestBowlers) ? raw.bestBowlers : [],
    squad: raw.squad ?? null,
    statistics: Array.isArray(raw.statistics) ? raw.statistics : [],
  };
}

async function getOrInitQuotaRow(keyName) {
  const today = getUtcDateString();
  const existing = await prisma.externalApiQuota.findUnique({ where: { keyName } });

  if (!existing) {
    return prisma.externalApiQuota.create({
      data: {
        keyName,
        provider: PROVIDER_NAME,
        dailyLimit: DEFAULT_DAILY_LIMIT,
        remaining: DEFAULT_DAILY_LIMIT,
        requestsMade: 0,
        resetDate: today,
      },
    });
  }

  if (existing.resetDate !== today) {
    return prisma.externalApiQuota.update({
      where: { keyName },
      data: {
        remaining: existing.dailyLimit || DEFAULT_DAILY_LIMIT,
        requestsMade: 0,
        resetDate: today,
      },
    });
  }

  return existing;
}

async function recordQuotaUsage(keyName, headers, httpStatus) {
  const today = getUtcDateString();
  const current = await getOrInitQuotaRow(keyName);

  const rawLimit = headers?.['x-ratelimit-requests-limit'];
  const rawRemaining = headers?.['x-ratelimit-requests-remaining'];

  const parsedLimit = rawLimit !== undefined ? Number(rawLimit) : NaN;
  const parsedRemaining = rawRemaining !== undefined ? Number(rawRemaining) : NaN;

  const dailyLimit =
    Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : current.dailyLimit;

  let remaining;
  if (httpStatus === 429) {
    remaining = 0;
  } else if (Number.isFinite(parsedRemaining) && parsedRemaining >= 0) {
    remaining = parsedRemaining;
  } else {
    remaining = Math.max(current.remaining - 1, 0);
  }

  return prisma.externalApiQuota.update({
    where: { keyName },
    data: {
      dailyLimit,
      remaining,
      requestsMade: current.requestsMade + 1,
      resetDate: today,
      lastUsedAt: new Date(),
    },
  });
}

function normalizeHeaders(headersObj) {
  const out = {};
  if (!headersObj) return out;
  if (typeof headersObj.entries === 'function') {
    for (const [k, v] of headersObj.entries()) {
      out[k.toLowerCase()] = v;
    }
    return out;
  }
  for (const [k, v] of Object.entries(headersObj)) {
    out[k.toLowerCase()] = v;
  }
  return out;
}

async function readAnyPersistentCache(cacheKey) {
  const row = await prisma.externalApiCache.findUnique({
    where: { cacheKey },
  });
  if (!row) return null;
  const isExpired = new Date(row.expiresAt).getTime() <= Date.now();
  return {
    data: row.data,
    fetchedAt: row.fetchedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    isExpired,
  };
}

function isTransientHighlightlyError(err) {
  return (
    err?.statusCode === 502 ||
    err?.statusCode === 503 ||
    err?.statusCode === 504 ||
    err?.code === 'HIGHLIGHTLY_TIMEOUT' ||
    err?.code === 'HIGHLIGHTLY_UNAVAILABLE' ||
    err?.code === 'HIGHLIGHTLY_UPSTREAM_ERROR'
  );
}

async function writePersistentCache(cacheKey, data, ttlMs) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  await prisma.externalApiCache.upsert({
    where: { cacheKey },
    update: {
      provider: PROVIDER_NAME,
      data,
      fetchedAt: now,
      expiresAt,
    },
    create: {
      cacheKey,
      provider: PROVIDER_NAME,
      data,
      fetchedAt: now,
      expiresAt,
    },
  });
  return {
    fetchedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
}

async function executeHighlightlyRequest(path) {
  const activeKey = selectActiveKey();
  if (!activeKey) {
    throw createHttpError(
      503,
      'HIGHLIGHTLY_NOT_CONFIGURED',
      'Highlightly API key is not configured on the server.'
    );
  }

  const quota = await getOrInitQuotaRow(activeKey.keyName);
  if (quota.remaining <= 0) {
    throw createHttpError(
      429,
      'HIGHLIGHTLY_QUOTA_EXHAUSTED',
      `Daily Highlightly quota exhausted for ${activeKey.keyName} (${quota.dailyLimit} requests/day).`
    );
  }

  let status;
  let headers;
  let body;

  if (customTransport) {
    const res = await customTransport({
      path,
      keyName: activeKey.keyName,
      headers: { 'x-rapidapi-key': activeKey.value },
    });
    status = res.status;
    headers = normalizeHeaders(res.headers);
    body = res.body;
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.highlightlyTimeoutMs || 10000);
    try {
      const response = await fetch(`${env.highlightlyBaseUrl}${path}`, {
        method: 'GET',
        headers: {
          'x-rapidapi-key': activeKey.value,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      status = response.status;
      headers = normalizeHeaders(response.headers);
      body = await response.json().catch(() => null);
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw createHttpError(504, 'HIGHLIGHTLY_TIMEOUT', 'Highlightly API request timed out.');
      }
      throw createHttpError(503, 'HIGHLIGHTLY_UNAVAILABLE', 'Unable to reach Highlightly API.');
    } finally {
      clearTimeout(timer);
    }
  }

  await recordQuotaUsage(activeKey.keyName, headers, status);

  if (status === 401 || status === 403) {
    throw createHttpError(
      status,
      'HIGHLIGHTLY_AUTH_ERROR',
      'Highlightly API authentication failed.'
    );
  }
  if (status === 404) {
    throw createHttpError(404, 'HIGHLIGHTLY_NOT_FOUND', 'Requested match was not found.');
  }
  if (status === 429) {
    throw createHttpError(
      429,
      'HIGHLIGHTLY_RATE_LIMITED',
      'Highlightly API rate limit exceeded.'
    );
  }
  if (status < 200 || status >= 300 || !body) {
    throw createHttpError(
      502,
      'HIGHLIGHTLY_UPSTREAM_ERROR',
      body?.message || `Highlightly API returned HTTP ${status}.`
    );
  }

  return body;
}

async function fetchWithCacheAndDedupe(cacheKey, ttlMs, fetcher) {
  const cacheEntry = await readAnyPersistentCache(cacheKey);
  if (cacheEntry && !cacheEntry.isExpired) {
    return {
      data: cacheEntry.data,
      cached: true,
      stale: false,
      staleReason: null,
      lastUpdatedAt: cacheEntry.fetchedAt,
      expiresAt: cacheEntry.expiresAt,
    };
  }

  if (inflightRequests.has(cacheKey)) {
    return inflightRequests.get(cacheKey);
  }

  const promise = (async () => {
    try {
      const freshData = await fetcher();
      const meta = await writePersistentCache(cacheKey, freshData, ttlMs);
      return {
        data: freshData,
        cached: false,
        stale: false,
        staleReason: null,
        lastUpdatedAt: meta.fetchedAt,
        expiresAt: meta.expiresAt,
      };
    } catch (err) {
      if (cacheEntry && isTransientHighlightlyError(err)) {
        console.warn(
          `[Highlightly] Returning stale cache for ${cacheKey} after transient error: ${err.message}`
        );
        return {
          data: cacheEntry.data,
          cached: true,
          stale: true,
          staleReason: err.message,
          lastUpdatedAt: cacheEntry.fetchedAt,
          expiresAt: cacheEntry.expiresAt,
        };
      }
      throw err;
    }
  })();

  inflightRequests.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inflightRequests.delete(cacheKey);
  }
}

export async function getRealFixtures({ date, countryCode, limit = 50 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const params = new URLSearchParams();

  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    params.set('date', date.trim());
  } else if (countryCode && /^[a-zA-Z]{2}$/.test(countryCode.trim())) {
    params.set('countryCode', countryCode.trim().toUpperCase());
  } else {
    params.set('date', getUtcDateString());
  }
  params.set('limit', String(safeLimit));

  const queryStr = params.toString();
  const path = `/matches?${queryStr}`;
  const cacheKey = `highlightly:fixtures:${queryStr}`;

  const result = await fetchWithCacheAndDedupe(cacheKey, FIXTURES_TTL_MS, async () => {
    const raw = await executeHighlightlyRequest(path);
    const list = Array.isArray(raw?.data) ? raw.data : Array.isArray(raw) ? raw : [];
    return list.map(normalizeFixture).filter(Boolean);
  });

  if (!result.cached) {
    syncFixturesToSchedule(result.data).catch((err) => {
      console.warn('[Highlightly Scheduler] Fixture sync skipped:', err.message);
    });
  }

  return {
    provider: PROVIDER_NAME,
    dataType: 'real',
    cached: result.cached,
    stale: Boolean(result.stale),
    staleReason: result.staleReason || null,
    lastUpdatedAt: result.lastUpdatedAt,
    expiresAt: result.expiresAt,
    fixtures: result.data,
  };
}

export async function ensureRealMatchRecord(normalizedMatch) {
  if (!normalizedMatch || normalizedMatch.id == null) {
    throw createHttpError(400, 'HIGHLIGHTLY_INVALID_MATCH', 'Invalid Highlightly match data.');
  }

  const externalId = String(normalizedMatch.id);
  const realMatchId = `real:${externalId}`;
  const teamA = normalizedMatch.homeTeam?.name || 'Home Team';
  const teamB = normalizedMatch.awayTeam?.name || 'Away Team';
  const title = `${teamA} vs ${teamB}`;
  const status = normalizedMatch.state?.description || 'SCHEDULED';

  try {
    return await prisma.match.upsert({
      where: { id: realMatchId },
      update: {
        title,
        teamA,
        teamB,
        status,
        source: 'HIGHLIGHTLY',
        externalId,
        isSimulated: false,
      },
      create: {
        id: realMatchId,
        title,
        teamA,
        teamB,
        status,
        source: 'HIGHLIGHTLY',
        externalId,
        isSimulated: false,
      },
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      return prisma.match.findUnique({ where: { id: realMatchId } });
    }
    throw err;
  }
}

export async function getRealMatchDetails(matchId) {
  const safeId = sanitizeMatchId(matchId);
  const cacheKey = `highlightly:match:${safeId}`;

  const prevCacheRow = await prisma.externalApiCache
    .findUnique({ where: { cacheKey } })
    .catch(() => null);
  const prevMatch = prevCacheRow?.data || null;

  const result = await fetchWithCacheAndDedupe(cacheKey, MATCH_DETAIL_TTL_MS, async () => {
    const raw = await executeHighlightlyRequest(`/matches/${encodeURIComponent(safeId)}`);
    const item = Array.isArray(raw) ? raw[0] : raw?.data || raw;
    const normalized = normalizeMatchDetail(item);
    if (!normalized) {
      throw createHttpError(404, 'HIGHLIGHTLY_NOT_FOUND', `Match "${safeId}" was not found.`);
    }
    return normalized;
  });

  const realMatchId = `real:${safeId}`;
  await ensureRealMatchRecord(result.data);
  await scoreRealMatchPredictions(realMatchId, result.data).catch((err) => {
    console.warn('[Real Predictions] Scoring skipped:', err.message);
  });

  const payload = {
    provider: PROVIDER_NAME,
    dataType: 'real',
    cached: result.cached,
    lastUpdatedAt: result.lastUpdatedAt,
    expiresAt: result.expiresAt,
    match: result.data,
  };

  if (!result.cached) {
    broadcastRealMatchUpdate(safeId, payload);
    generateAndBroadcastRealMatchInsight(realMatchId, prevMatch, result.data).catch(() => {});
    await captureRealMatchSnapshot(result.data, {
      observedAt: new Date(result.lastUpdatedAt),
    }).catch((err) => {
      console.warn('[Delayed Playback] Snapshot capture skipped:', err.message);
    });
    await updateScheduleFromMatchDetail(result.data).catch((err) => {
      console.warn('[Highlightly Scheduler] Match schedule update skipped:', err.message);
    });
  }

  return payload;
}

function extractSafeMatchMetadata(match) {
  if (!match) return null;
  const lifecycleStatus = classifyHighlightlyMatchStatus(match);
  return {
    id: match.id,
    provider: PROVIDER_NAME,
    format: match.format || null,
    dayType: match.dayType || null,
    startDate: match.startDate || null,
    endDate: match.endDate || null,
    startTime: match.startTime || null,
    country: match.country || null,
    venue: match.venue || null,
    league: match.league || null,
    homeTeam: match.homeTeam || null,
    awayTeam: match.awayTeam || null,
    lifecycleStatus,
    isScheduled: lifecycleStatus === 'SCHEDULED',
  };
}

export async function getDelayedRealMatchView(matchId) {
  const safeId = sanitizeMatchId(matchId);

  let published = await getLatestPublishedSnapshot(safeId);
  let metadata = published.available ? extractSafeMatchMetadata(published.match) : null;

  if (!metadata) {
    const details = await getRealMatchDetails(safeId);
    metadata = extractSafeMatchMetadata(details.match);
    if (!published.available) {
      published = await getLatestPublishedSnapshot(safeId);
    }
  }

  return {
    provider: PROVIDER_NAME,
    dataType: 'real_delayed',
    metadata,
    ...published,
  };
}

export async function getRealMatchScorecard(matchId) {
  const details = await getRealMatchDetails(matchId);
  const m = details.match;

  return {
    provider: PROVIDER_NAME,
    dataType: 'real',
    cached: details.cached,
    lastUpdatedAt: details.lastUpdatedAt,
    expiresAt: details.expiresAt,
    matchId: m.id,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    state: m.state,
    bestBatsmen: m.bestBatsmen,
    bestBowlers: m.bestBowlers,
    statistics: m.statistics,
    squad: m.squad,
  };
}

export async function getHighlightlyQuotaStatus() {
  const configured = getConfiguredKeys();
  const rows = [];
  for (const k of configured) {
    const row = await getOrInitQuotaRow(k.keyName);
    rows.push({
      keyName: row.keyName,
      isActivePrimary: row.keyName === PRIMARY_KEY_NAME,
      provider: row.provider,
      dailyLimit: row.dailyLimit,
      remaining: row.remaining,
      requestsMade: row.requestsMade,
      resetDate: row.resetDate,
      lastUsedAt: row.lastUsedAt,
    });
  }
  return rows;
}
