import api from './api';

export const REAL_MATCH_TIMEOUT_MS = 25000;

function isRetryableNetworkOrServerError(err) {
  const status = err?.response?.status;
  if (status && status >= 400 && status < 500) {
    // Never retry 400/401/403/404/429 (quota/validation/auth)
    return false;
  }
  return (
    err?.code === 'ECONNABORTED' ||
    err?.code === 'ERR_NETWORK' ||
    !err?.response ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

async function withSafeSingleRetry(requestFn) {
  try {
    return await requestFn();
  } catch (err) {
    if (!isRetryableNetworkOrServerError(err)) {
      throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
    return requestFn();
  }
}

export const fetchRealFixtures = async ({ date, countryCode, limit = 100 } = {}) => {
  const params = {};
  if (date) params.date = date;
  if (countryCode) params.countryCode = countryCode;
  if (limit) params.limit = limit;

  return withSafeSingleRetry(async () => {
    const response = await api.get('/real-matches/fixtures', {
      params,
      timeout: REAL_MATCH_TIMEOUT_MS,
    });
    return response.data;
  });
};

export const fetchRealMatchDetail = async (matchId) => {
  const response = await api.get(`/real-matches/${encodeURIComponent(matchId)}`, {
    timeout: REAL_MATCH_TIMEOUT_MS,
  });
  return response.data;
};

export const fetchDelayedRealMatch = async (matchId) => {
  const response = await api.get(`/real-matches/${encodeURIComponent(matchId)}/delayed`, {
    timeout: REAL_MATCH_TIMEOUT_MS,
  });
  return response.data;
};

export const fetchRealMatchScorecard = async (matchId) => {
  const response = await api.get(`/real-matches/${encodeURIComponent(matchId)}/scorecard`, {
    timeout: REAL_MATCH_TIMEOUT_MS,
  });
  return response.data;
};
