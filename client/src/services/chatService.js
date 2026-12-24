import api from './api';

export const fetchChatHistory = async (matchId = 'demo') => {
  const response = await api.get(`/matches/${matchId}/chat`);
  return response.data;
};

export const sendChatMessage = async (matchId = 'demo', { text, clientMessageId }) => {
  const response = await api.post(
    `/matches/${matchId}/chat`,
    { text, clientMessageId },
    { timeout: 20000 }
  );
  return response.data;
};
