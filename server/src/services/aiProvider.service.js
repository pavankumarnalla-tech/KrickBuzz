import { generateGeminiConversation } from './gemini.service.js';
import {
  generateGroqConversation,
  streamGroqConversation,
} from './groq.service.js';

function isRetryableProviderFailure(err) {
  if (err?.retryable === false) return false;
  if (err?.retryable === true) return true;
  const code = err?.code;
  const status = err?.statusCode;
  return (
    status === 429 ||
    status === 503 ||
    status === 502 ||
    status === 504 ||
    code === 'AI_TIMEOUT' ||
    code === 'AI_RATE_LIMITED' ||
    code === 'AI_UPSTREAM_ERROR' ||
    code === 'AI_UNAVAILABLE' ||
    code === 'GROQ_NOT_CONFIGURED'
  );
}

/**
 * Wraps toolExecutor with per-turn deduplication so fallback never
 * re-executes identical tool calls already completed during the primary attempt.
 */
function createDeduplicatedToolExecutor(toolExecutor) {
  if (typeof toolExecutor !== 'function') return undefined;
  const turnCache = new Map();

  return async (name, args = {}) => {
    const key = `${name}:${JSON.stringify(args)}`;
    if (turnCache.has(key)) {
      return turnCache.get(key);
    }
    const result = await toolExecutor(name, args);
    turnCache.set(key, result);
    return result;
  };
}

/**
 * Provider-independent conversational AI service.
 * Uses Groq as the primary provider and falls back to Gemini only on
 * retryable provider failures (429, 503, 502, timeout, unavailable).
 */
export async function generateAiConversation(params) {
  const dedupedToolExecutor = createDeduplicatedToolExecutor(params.toolExecutor);
  const requestParams = {
    ...params,
    ...(dedupedToolExecutor ? { toolExecutor: dedupedToolExecutor } : {}),
  };

  try {
    return await generateGroqConversation(requestParams);
  } catch (groqErr) {
    if (!isRetryableProviderFailure(groqErr)) {
      throw groqErr;
    }

    console.warn(
      `[AI Provider] Primary Groq failed (${groqErr.code || groqErr.statusCode}); falling back to Gemini.`
    );

    const geminiResult = await generateGeminiConversation(requestParams);
    return {
      provider: 'gemini',
      ...geminiResult,
    };
  }
}

export async function generateAiConversationStream(params) {
  const dedupedToolExecutor = createDeduplicatedToolExecutor(params.toolExecutor);
  const requestParams = {
    ...params,
    ...(dedupedToolExecutor ? { toolExecutor: dedupedToolExecutor } : {}),
  };

  try {
    return await streamGroqConversation(requestParams);
  } catch (groqErr) {
    if (!isRetryableProviderFailure(groqErr)) {
      throw groqErr;
    }

    console.warn(
      `[AI Provider] Primary Groq stream failed (${groqErr.code || groqErr.statusCode}); falling back to Gemini.`
    );

    const geminiResult = await generateGeminiConversation(requestParams);
    if (geminiResult?.text && typeof params.onToken === 'function') {
      params.onToken(geminiResult.text);
    }
    return {
      provider: 'gemini',
      ...geminiResult,
    };
  }
}
