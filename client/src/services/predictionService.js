import api from './api';

export const submitPrediction = async (matchId, { innings, over, bucket }) => {
  const response = await api.post(`/matches/${matchId}/predictions`, {
    innings,
    over,
    bucket,
  });
  return response.data;
};

export const fetchMyPredictions = async (matchId) => {
  const response = await api.get(`/matches/${matchId}/predictions`);
  return response.data;
};

export const fetchLeaderboard = async (matchId) => {
  const response = await api.get(`/matches/${matchId}/leaderboard`);
  return response.data;
};
