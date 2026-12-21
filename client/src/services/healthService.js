import api from './api';

/**
 * Queries GET /api/health to verify backend connectivity.
 * @returns {Promise<{ status: string }>}
 */
export const fetchHealthStatus = async () => {
  const response = await api.get('/health');
  return response.data;
};
