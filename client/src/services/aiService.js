import api from './api';

export const fetchMatchCommentaries = async (matchId = 'demo') => {
  const response = await api.get(`/matches/${matchId}/commentaries`);
  return response.data;
};

export const askMatch = async (matchId = 'demo', question, matchContext = null) => {
  const response = await api.post(
    `/matches/${matchId}/ask`,
    { question, ...(matchContext ? { matchContext } : {}) },
    { timeout: 20000 }
  );
  return response.data;
};

export const fetchAskHistory = async (matchId = 'demo') => {
  const response = await api.get(`/matches/${matchId}/ask/history`);
  return response.data;
};

export const clearAskHistory = async (matchId = 'demo') => {
  const response = await api.delete(`/matches/${matchId}/ask/history`);
  return response.data;
};
