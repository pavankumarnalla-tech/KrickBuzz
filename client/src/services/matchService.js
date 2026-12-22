import api from './api';

export const fetchMatchSnapshot = async (matchId = 'demo') => {
  const response = await api.get(`/matches/${matchId}`);
  return response.data;
};
