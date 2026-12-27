import { asyncHandler } from '../utils/asyncHandler.js';
import { getMatchCommentaries } from '../services/commentary.service.js';
import {
  askMatchQuestion,
  askMatchQuestionStream,
  clearAskHistory,
  getAskHistory,
} from '../services/ask.service.js';

const MAX_QUESTION_LENGTH = 300;

export const getCommentaries = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const commentaries = await getMatchCommentaries(matchId);
  return res.status(200).json({ commentaries });
});

export const askMatch = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const { question, matchContext } = req.body ?? {};

  if (typeof question !== 'string' || question.trim().length < 3) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Please provide a question (at least 3 characters).',
    });
  }

  const trimmedQuestion = question.trim();
  if (trimmedQuestion.length > MAX_QUESTION_LENGTH) {
    return res.status(400).json({
      error: 'Validation Error',
      message: `Question cannot exceed ${MAX_QUESTION_LENGTH} characters.`,
    });
  }

  const result = await askMatchQuestion(matchId, trimmedQuestion, req.user.id, {
    matchContext: matchContext && typeof matchContext === 'object' ? matchContext : null,
  });
  return res.status(200).json(result);
});

export const askMatchStream = async (req, res) => {
  const { id: matchId } = req.params;
  const { question, matchContext } = req.body ?? {};

  if (typeof question !== 'string' || question.trim().length < 3) {
    return res.status(400).json({
      error: 'Validation Error',
      message: 'Please provide a question (at least 3 characters).',
    });
  }

  const trimmedQuestion = question.trim();
  if (trimmedQuestion.length > MAX_QUESTION_LENGTH) {
    return res.status(400).json({
      error: 'Validation Error',
      message: `Question cannot exceed ${MAX_QUESTION_LENGTH} characters.`,
    });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event, data) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await askMatchQuestionStream(matchId, trimmedQuestion, req.user.id, {
      matchContext: matchContext && typeof matchContext === 'object' ? matchContext : null,
      onToken: (text) => sendEvent('token', { text }),
    });
    sendEvent('done', result);
    res.end();
  } catch (err) {
    sendEvent('error', {
      statusCode: err?.statusCode || 503,
      message: err?.message || 'AI assistant is temporarily unavailable.',
    });
    res.end();
  }
};

export const getAskConversation = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  const history = await getAskHistory(matchId, req.user.id);
  return res.status(200).json({ history });
});

export const clearAskConversation = asyncHandler(async (req, res) => {
  const { id: matchId } = req.params;
  await clearAskHistory(matchId, req.user.id);
  return res.status(200).json({ cleared: true, history: [] });
});
