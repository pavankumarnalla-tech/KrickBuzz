import { prisma } from '../config/prisma.js';
import { formatOvers } from '../engine/matchEngine.js';
import { getMatchById } from './ball.service.js';
import { generateGeminiText } from './gemini.service.js';
import { broadcastCommentary } from '../ws/wsServer.js';

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_BACKOFF_MS = 300;
const MAX_BACKOFF_MS = 3000;
const TRANSIENT_STATUS_CODES = new Set([429, 502, 503, 504]);
const TRANSIENT_ERROR_CODES = new Set([
  'AI_TIMEOUT',
  'AI_RATE_LIMITED',
  'AI_UPSTREAM_ERROR',
  'ETIMEDOUT',
  'ECONNRESET',
]);

const inflightByBallId = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientAiError(err) {
  if (!err) return false;
  if (err.retryable === false) return false;
  if (err.retryable === true) return true;
  if (TRANSIENT_STATUS_CODES.has(err.statusCode)) return true;
  if (TRANSIENT_ERROR_CODES.has(err.code)) return true;
  if (err.name === 'AbortError') return true;
  return /timeout/i.test(err.message || '');
}

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

export async function getMatchCommentaries(matchId, limit = 50) {
  const match = await getMatchById(matchId);
  if (!match) {
    throw createHttpError(404, `Match "${matchId}" does not exist.`);
  }

  const rows = await prisma.commentary.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  return rows.reverse();
}

function buildCommentaryPrompt(ball, state) {
  const outcome = ball.isWicket
    ? 'WICKET'
    : !ball.isLegal
      ? `EXTRA (${ball.runs} run${ball.runs === 1 ? '' : 's'})`
      : `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;

  const overs = state
    ? formatOvers(state.legalBalls, state.config?.ballsPerOver ?? 6)
    : `${ball.over}.${ball.ballNumber}`;

  const scoreLine = state
    ? `Score: ${state.runs}/${state.wickets} in ${overs} overs (Innings ${state.innings}).`
    : `Innings ${ball.innings}, Over ${ball.over}.${ball.ballNumber}.`;

  return [
    'You are a concise, professional cricket broadcast commentator.',
    'Write 1 short, engaging commentary sentence (max 25 words) for this delivery.',
    'Do not invent player names or statistics not provided below.',
    `Delivery: Seq #${ball.seq}, Over ${ball.over}.${ball.ballNumber}, Outcome: ${outcome}.`,
    scoreLine,
  ].join('\n');
}

async function generateTextWithRetry(prompt, options = {}) {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const baseBackoffMs = Math.max(0, options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS);

  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const text = await generateGeminiText(prompt, {
        temperature: 0.5,
        maxOutputTokens: 100,
        maxRetries: 0,
      });
      return { text, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (!isTransientAiError(err) || attempt >= maxAttempts) {
        err.attemptsMade = attempt;
        throw err;
      }
      const delayMs = Math.min(baseBackoffMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }
  throw lastError;
}

/**
 * Generates AI commentary asynchronously, persists it to Supabase (at most once per ball),
 * and broadcasts over WebSocket. Never throws so it cannot disrupt ball simulation or score broadcasts.
 */
export async function generateAndBroadcastCommentary(ball, state, options = {}) {
  const ballId = ball?.id || null;

  if (ballId && inflightByBallId.has(ballId)) {
    return inflightByBallId.get(ballId);
  }

  const runPromise = (async () => {
    try {
      if (ballId) {
        const existing = await prisma.commentary.findUnique({
          where: { ballId },
        });
        if (existing) {
          return existing;
        }
      }

      const prompt = buildCommentaryPrompt(ball, state);
      const { text } = await generateTextWithRetry(prompt, options);

      const overRef = `Inn ${ball.innings} • ${ball.over}.${ball.ballNumber}`;
      try {
        const saved = await prisma.commentary.create({
          data: {
            matchId: ball.matchId,
            ballId,
            overRef,
            text,
            isAi: true,
          },
        });

        broadcastCommentary(saved);
        return saved;
      } catch (dbErr) {
        if (dbErr?.code === 'P2002' && ballId) {
          return prisma.commentary.findUnique({ where: { ballId } });
        }
        throw dbErr;
      }
    } catch (err) {
      const attempts = err?.attemptsMade ?? 1;
      console.warn(
        `[AI Commentary] Failed after ${attempts} attempt(s) for ball ${ballId || 'unknown'} (seq #${ball?.seq ?? '?'}): ${err.message}`
      );
      return null;
    } finally {
      if (ballId) {
        inflightByBallId.delete(ballId);
      }
    }
  })();

  if (ballId) {
    inflightByBallId.set(ballId, runPromise);
  }

  return runPromise;
}
