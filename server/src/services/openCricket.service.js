import { env } from '../config/env.js';

const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_MINUTE = 10;
const DEFAULT_CACHE_TTL_MS = 120_000;
const PROFILE_CACHE_TTL_MS = 300_000;

const responseCache = new Map();
const requestTimestamps = [];

let customTransport = null;

export function setOpenCricketTransport(fn) {
  customTransport = typeof fn === 'function' ? fn : null;
}

export function resetOpenCricketTransport() {
  customTransport = null;
}

export function resetOpenCricketState() {
  responseCache.clear();
  requestTimestamps.length = 0;
}

export function getOpenCricketCapabilities() {
  const plan = env.cricketApiPlan || 'starter';
  const configured = Boolean(env.cricketApiKey || customTransport);

  const starterEndpoints = [
    '/v1/matches',
    '/v1/matches/{id}',
    '/v1/matches/{id}/scorecard',
    '/v1/teams/{id}',
    '/v1/players/{id}',
    '/v1/search',
    '/v1/competitions/{id}/standings',
    '/v1/competitions/{id}/leaderboard',
  ];

  const developerOnlyEndpoints = [
    '/v1/live',
    '/v1/fixtures',
    '/v1/matches/{id}/deliveries',
  ];

  return {
    provider: 'OpenCricket API',
    configured,
    plan,
    limits:
      plan === 'starter'
        ? { requestsPerMinute: 10, requestsPerMonth: 1000 }
        : null,
    supportedEndpoints:
      plan === 'starter'
        ? starterEndpoints
        : [...starterEndpoints, ...developerOnlyEndpoints],
    unavailableOnCurrentPlan:
      plan === 'starter' ? developerOnlyEndpoints : [],
    notes:
      plan === 'starter'
        ? 'Starter plan provides historical matches, scorecards, teams, players, search, and competition standings/leaderboards. Live real-time feeds, upcoming fixtures, and ball-by-ball deliveries require the Developer plan.'
        : 'Developer plan enabled.',
  };
}

function createApiError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function checkPlanAllowsEndpoint(path) {
  const plan = env.cricketApiPlan || 'starter';
  if (plan !== 'starter') return null;

  const isDeveloperOnly =
    path.startsWith('/v1/live') ||
    path.startsWith('/v1/fixtures') ||
    /^\/v1\/matches\/[^/]+\/deliveries/.test(path);

  if (isDeveloperOnly) {
    return {
      available: false,
      code: 'PLAN_UPGRADE_REQUIRED',
      currentPlan: 'starter',
      requiredPlan: 'developer',
      source: 'OpenCricket API',
      message:
        'This endpoint (live scores, upcoming fixtures, or ball-by-ball deliveries) requires the OpenCricket Developer plan and is not available on the current Free Starter plan.',
    };
  }

  return null;
}

function enforceClientRateLimit() {
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  while (requestTimestamps.length > 0 && requestTimestamps[0] <= windowStart) {
    requestTimestamps.shift();
  }
  if (requestTimestamps.length >= MAX_REQUESTS_PER_MINUTE) {
    throw createApiError(
      429,
      'CRICKET_RATE_LIMITED',
      'OpenCricket Starter rate limit (10 requests/minute) reached. Please wait a moment and try again.'
    );
  }
  requestTimestamps.push(now);
}

function readCache(cacheKey) {
  const entry = responseCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(cacheKey);
    return null;
  }
  return entry.value;
}

function writeCache(cacheKey, value, ttlMs) {
  if (responseCache.size >= 300) {
    const oldest = responseCache.keys().next().value;
    if (oldest !== undefined) responseCache.delete(oldest);
  }
  responseCache.set(cacheKey, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

function sanitizeId(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw createApiError(400, 'INVALID_ARGUMENT', `${label} is required.`);
  }
  const trimmed = value.trim();
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) {
    throw createApiError(400, 'INVALID_ARGUMENT', `Invalid ${label} format.`);
  }
  return trimmed;
}

async function requestOpenCricket(path, queryParams = {}, ttlMs = DEFAULT_CACHE_TTL_MS) {
  const planBlocked = checkPlanAllowsEndpoint(path);
  if (planBlocked) {
    return planBlocked;
  }

  const apiKey = env.cricketApiKey;
  if (!apiKey && !customTransport) {
    throw createApiError(
      503,
      'CRICKET_API_NOT_CONFIGURED',
      'OpenCricket API key is not configured on the server.'
    );
  }

  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      search.set(k, String(v).trim());
    }
  }
  const queryString = search.toString();
  const fullPath = queryString ? `${path}?${queryString}` : path;

  const cached = readCache(fullPath);
  if (cached) {
    return { ...cached, cached: true };
  }

  enforceClientRateLimit();

  const timeoutMs = env.cricketApiTimeoutMs || 12000;
  let status;
  let payload;

  if (customTransport) {
    const res = await customTransport({
      path,
      query: queryParams,
      fullPath,
      headers: { Authorization: `Bearer ${apiKey}` },
      timeoutMs,
    });
    status = res.status;
    payload = res.body;
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `${env.cricketApiBaseUrl}${fullPath}`;
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      status = response.status;
      payload = await response.json().catch(() => null);
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw createApiError(
          504,
          'CRICKET_API_TIMEOUT',
          'OpenCricket API request timed out.'
        );
      }
      throw createApiError(
        503,
        'CRICKET_API_UNAVAILABLE',
        'Unable to reach OpenCricket API.'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  if (status === 401) {
    throw createApiError(401, 'CRICKET_API_UNAUTHORIZED', 'OpenCricket API authentication failed.');
  }
  if (status === 403) {
    throw createApiError(
      403,
      'CRICKET_API_FORBIDDEN',
      payload?.error?.message || 'This OpenCricket resource is not available on your current plan.'
    );
  }
  if (status === 404) {
    throw createApiError(
      404,
      'CRICKET_NOT_FOUND',
      payload?.error?.message || 'Requested cricket resource was not found.'
    );
  }
  if (status === 429) {
    throw createApiError(
      429,
      'CRICKET_RATE_LIMITED',
      'OpenCricket API rate limit exceeded. Please try again shortly.'
    );
  }
  if (status < 200 || status >= 300 || !payload || typeof payload !== 'object') {
    throw createApiError(
      502,
      'CRICKET_API_ERROR',
      `OpenCricket API returned an unexpected response (HTTP ${status}).`
    );
  }

  const normalized = {
    available: true,
    source: 'OpenCricket API',
    dataType: 'historical',
    plan: env.cricketApiPlan || 'starter',
    meta: payload.meta || null,
    licence: payload.licence || payload.license || payload.meta?.licence || null,
    data: payload.data ?? payload,
  };

  writeCache(fullPath, normalized, ttlMs);
  return normalized;
}

export async function searchMatches({
  team,
  competition,
  format,
  season,
  limit = 10,
} = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 25);
  return requestOpenCricket(
    '/v1/matches',
    { team, competition, format, season, limit: safeLimit },
    DEFAULT_CACHE_TTL_MS
  );
}

export async function getMatchDetails(matchId) {
  const safeId = sanitizeId(matchId, 'matchId');
  return requestOpenCricket(`/v1/matches/${encodeURIComponent(safeId)}`, {}, PROFILE_CACHE_TTL_MS);
}

export async function getMatchScorecard(matchId) {
  const safeId = sanitizeId(matchId, 'matchId');
  return requestOpenCricket(
    `/v1/matches/${encodeURIComponent(safeId)}/scorecard`,
    {},
    PROFILE_CACHE_TTL_MS
  );
}

export async function getTeamProfile(teamId) {
  const safeId = sanitizeId(teamId, 'teamId');
  return requestOpenCricket(`/v1/teams/${encodeURIComponent(safeId)}`, {}, PROFILE_CACHE_TTL_MS);
}

export async function getPlayerProfile(playerId) {
  const safeId = sanitizeId(playerId, 'playerId');
  return requestOpenCricket(`/v1/players/${encodeURIComponent(safeId)}`, {}, PROFILE_CACHE_TTL_MS);
}

export async function searchEntities(query, { type, limit = 10 } = {}) {
  if (typeof query !== 'string' || query.trim().length < 2) {
    throw createApiError(400, 'INVALID_ARGUMENT', 'Search query must be at least 2 characters.');
  }
  const safeLimit = Math.min(Math.max(Number(limit) || 10, 1), 25);
  return requestOpenCricket(
    '/v1/search',
    { q: query.trim(), type, limit: safeLimit },
    DEFAULT_CACHE_TTL_MS
  );
}

export async function getCompetitionStandings(competitionId) {
  const safeId = sanitizeId(competitionId, 'competitionId');
  return requestOpenCricket(
    `/v1/competitions/${encodeURIComponent(safeId)}/standings`,
    {},
    PROFILE_CACHE_TTL_MS
  );
}

export async function getCompetitionLeaderboard(competitionId, { metric } = {}) {
  const safeId = sanitizeId(competitionId, 'competitionId');
  return requestOpenCricket(
    `/v1/competitions/${encodeURIComponent(safeId)}/leaderboard`,
    { metric },
    PROFILE_CACHE_TTL_MS
  );
}

export async function getRestrictedLiveFeed() {
  return requestOpenCricket('/v1/live');
}

export async function getRestrictedFixtures() {
  return requestOpenCricket('/v1/fixtures');
}

export async function getRestrictedDeliveries(matchId) {
  const safeId = sanitizeId(matchId, 'matchId');
  return requestOpenCricket(`/v1/matches/${encodeURIComponent(safeId)}/deliveries`);
}
