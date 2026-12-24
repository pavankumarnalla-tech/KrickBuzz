import { env } from '../config/env.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_RETRY_DELAY_MS = 5000;

let customTransport = null;

export function setGeminiTransport(fn) {
  customTransport = typeof fn === 'function' ? fn : null;
}

export function resetGeminiTransport() {
  customTransport = null;
}

function parseRetryAfterMs(retryAfterHeader) {
  if (!retryAfterHeader) return null;
  const seconds = Number(retryAfterHeader);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), MAX_RETRY_DELAY_MS);
  }
  const dateMs = Date.parse(retryAfterHeader);
  if (Number.isFinite(dateMs)) {
    return Math.min(Math.max(dateMs - Date.now(), 0), MAX_RETRY_DELAY_MS);
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGeminiGenerateContent(body, options = {}) {
  const apiKey = env.geminiApiKey;
  if (!apiKey && !customTransport) {
    const err = new Error('GEMINI_API_KEY is not configured.');
    err.statusCode = 503;
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  const model = options.model || env.geminiModel || 'gemini-flash-lite-latest';
  const timeoutMs = options.timeoutMs || env.geminiTimeoutMs || 15000;
  const maxRetries = Math.min(
    Math.max(options.maxRetries ?? env.geminiRetryMax ?? 2, 0),
    3
  );
  const baseBackoffMs = options.baseBackoffMs ?? 600;

  let attempt = 0;

  while (true) {
    if (customTransport) {
      try {
        const promptText =
          body?.contents?.[body.contents.length - 1]?.parts
            ?.map((p) => p.text)
            .filter(Boolean)
            .join('\n') || '';
        const res = await customTransport({
          prompt: promptText,
          body,
          model,
          timeoutMs,
          attempt,
        });
        if (typeof res === 'string') {
          return {
            candidates: [{ content: { role: 'model', parts: [{ text: res }] } }],
          };
        }
        return res;
      } catch (err) {
        if (err?.statusCode === 429 && attempt < maxRetries) {
          const retryMs =
            parseRetryAfterMs(err.retryAfter) ??
            Math.min(baseBackoffMs * 2 ** attempt, MAX_RETRY_DELAY_MS);
          attempt += 1;
          await sleep(retryMs);
          continue;
        }
        throw err;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(body),
      });

      if (response.status === 429) {
        if (attempt < maxRetries) {
          const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));
          const backoffMs =
            retryAfterMs ?? Math.min(baseBackoffMs * 2 ** attempt, MAX_RETRY_DELAY_MS);
          attempt += 1;
          clearTimeout(timer);
          await sleep(backoffMs);
          continue;
        }

        const err = new Error('AI service rate limit exceeded. Please try again shortly.');
        err.statusCode = 429;
        err.code = 'AI_RATE_LIMITED';
        throw err;
      }

      if (!response.ok) {
        const err = new Error(`AI service returned HTTP ${response.status}.`);
        err.statusCode = response.status === 503 ? 503 : 502;
        err.code = 'AI_UPSTREAM_ERROR';
        throw err;
      }

      return await response.json();
    } catch (err) {
      if (err?.name === 'AbortError') {
        const timeoutErr = new Error('AI service request timed out.');
        timeoutErr.statusCode = 504;
        timeoutErr.code = 'AI_TIMEOUT';
        throw timeoutErr;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}

function extractTextFromCandidate(candidate) {
  return (
    candidate?.content?.parts
      ?.map((p) => p.text)
      .filter(Boolean)
      .join('')
      .trim() || ''
  );
}

/**
 * Single-turn text helper used by AI commentary and chat moderation.
 */
export async function generateGeminiText(prompt, options = {}) {
  const data = await callGeminiGenerateContent(
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: options.temperature ?? 0.4,
        maxOutputTokens: options.maxOutputTokens ?? 250,
      },
    },
    options
  );

  const text = extractTextFromCandidate(data?.candidates?.[0]);
  if (!text) {
    const err = new Error('AI service returned an empty response.');
    err.statusCode = 502;
    err.code = 'AI_EMPTY_RESPONSE';
    throw err;
  }
  return text;
}

/**
 * Multi-turn conversational Gemini helper with bounded function/tool calling.
 */
export async function generateGeminiConversation({
  systemInstruction,
  contents,
  tools,
  toolExecutor,
  maxToolRounds = 4,
  ...options
}) {
  const workingContents = [...contents];
  const toolsUsed = [];

  for (let round = 0; round <= maxToolRounds; round++) {
    const body = {
      ...(systemInstruction
        ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
        : {}),
      contents: workingContents,
      ...(Array.isArray(tools) && tools.length > 0
        ? { tools: [{ functionDeclarations: tools }] }
        : {}),
      generationConfig: {
        temperature: options.temperature ?? 0.3,
        maxOutputTokens: options.maxOutputTokens ?? 500,
      },
    };

    const data = await callGeminiGenerateContent(body, options);
    const candidate = data?.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const functionCalls = parts.filter((p) => p.functionCall);

    if (functionCalls.length > 0 && typeof toolExecutor === 'function') {
      if (round === maxToolRounds) {
        break;
      }

      workingContents.push({
        role: 'model',
        parts,
      });

      const responseParts = [];
      for (const part of functionCalls) {
        const { name, args } = part.functionCall;
        toolsUsed.push(name);
        let result;
        try {
          result = await toolExecutor(name, args || {});
        } catch (toolErr) {
          result = {
            error: true,
            code: toolErr?.code || 'TOOL_ERROR',
            message: toolErr?.message || 'Tool execution failed.',
          };
        }
        responseParts.push({
          functionResponse: {
            name,
            response: { result },
          },
        });
      }

      workingContents.push({
        role: 'user',
        parts: responseParts,
      });
      continue;
    }

    const text = extractTextFromCandidate(candidate);
    if (!text) {
      const err = new Error('AI service returned an empty response.');
      err.statusCode = 502;
      err.code = 'AI_EMPTY_RESPONSE';
      throw err;
    }

    return {
      text,
      toolsUsed: Array.from(new Set(toolsUsed)),
    };
  }

  const err = new Error('AI assistant exceeded maximum tool-calling steps.');
  err.statusCode = 502;
  err.code = 'AI_TOOL_LIMIT';
  throw err;
}
