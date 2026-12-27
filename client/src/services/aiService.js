import api, { TOKEN_STORAGE_KEY } from './api';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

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

export const askMatchStream = async (
  matchId = 'demo',
  question,
  matchContext = null,
  { onToken, onDone } = {}
) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  const response = await fetch(`${API_BASE_URL}/matches/${matchId}/ask/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ question, ...(matchContext ? { matchContext } : {}) }),
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => null);
    const err = new Error(errData?.message || 'Unable to get an answer right now.');
    err.statusCode = response.status;
    throw err;
  }

  if (!response.body) {
    return askMatch(matchId, question, matchContext);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';

    for (const block of blocks) {
      let eventName = 'message';
      let dataLine = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      let parsed;
      try {
        parsed = JSON.parse(dataLine);
      } catch {
        continue;
      }
      if (eventName === 'token' && parsed.text) {
        onToken?.(parsed.text);
      } else if (eventName === 'done') {
        finalResult = parsed;
        onDone?.(parsed);
      } else if (eventName === 'error') {
        const err = new Error(parsed.message || 'AI assistant is temporarily unavailable.');
        err.statusCode = parsed.statusCode || 503;
        throw err;
      }
    }
  }

  return finalResult;
};

export const fetchAskHistory = async (matchId = 'demo') => {
  const response = await api.get(`/matches/${matchId}/ask/history`);
  return response.data;
};

export const clearAskHistory = async (matchId = 'demo') => {
  const response = await api.delete(`/matches/${matchId}/ask/history`);
  return response.data;
};
