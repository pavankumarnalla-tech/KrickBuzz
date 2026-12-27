import { env } from '../config/env.js';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';

let customGroqTransport = null;

export function setGroqTransport(fn) {
  customGroqTransport = typeof fn === 'function' ? fn : null;
}

export function resetGroqTransport() {
  customGroqTransport = null;
}

function normalizeSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  const copy = { ...schema };
  if (typeof copy.type === 'string') {
    copy.type = copy.type.toLowerCase();
  }
  if (copy.properties && typeof copy.properties === 'object') {
    const nextProps = {};
    for (const [k, v] of Object.entries(copy.properties)) {
      nextProps[k] = normalizeSchema(v);
    }
    copy.properties = nextProps;
  }
  if (copy.items) {
    copy.items = normalizeSchema(copy.items);
  }
  return copy;
}

function toGroqTools(tools = []) {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: normalizeSchema(t.parameters || { type: 'object', properties: {} }),
    },
  }));
}

function createProviderError(statusCode, code, message, retryable) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  err.retryable = retryable;
  return err;
}

async function callGroqChatCompletions(body, options = {}) {
  const apiKey = env.groqApiKey;
  if (!apiKey && !customGroqTransport) {
    throw createProviderError(503, 'GROQ_NOT_CONFIGURED', 'GROQ_API_KEY is not configured.', true);
  }

  const timeoutMs = options.timeoutMs || env.groqTimeoutMs || 12000;

  if (customGroqTransport) {
    return customGroqTransport({ body, timeoutMs });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    if (response.status === 429) {
      const errBody = await response.json().catch(() => null);
      const errMsg = errBody?.error?.message || 'Groq rate limit exceeded.';
      const isPermanentQuota = /insufficient_quota|billing|exceeded your current quota/i.test(
        errMsg
      );
      throw createProviderError(429, 'AI_RATE_LIMITED', errMsg, !isPermanentQuota);
    }

    if (response.status === 503 || response.status === 502 || response.status === 500) {
      throw createProviderError(
        response.status,
        'AI_UPSTREAM_ERROR',
        `Groq returned HTTP ${response.status}.`,
        true
      );
    }

    if (response.status === 413) {
      const errBody = await response.json().catch(() => null);
      throw createProviderError(
        413,
        'AI_PAYLOAD_TOO_LARGE',
        errBody?.error?.message || 'Groq payload exceeded TPM limit.',
        true
      );
    }

    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      throw createProviderError(
        response.status,
        'AI_INVALID_REQUEST',
        errBody?.error?.message || `Groq rejected request (HTTP ${response.status}).`,
        false
      );
    }

    return await response.json();
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw createProviderError(504, 'AI_TIMEOUT', 'Groq request timed out.', true);
    }
    if (err?.code && err.statusCode) {
      throw err;
    }
    throw createProviderError(503, 'AI_UNAVAILABLE', 'Unable to reach Groq API.', true);
  } finally {
    clearTimeout(timer);
  }
}

export async function generateGroqConversation({
  systemInstruction,
  contents = [],
  tools = [],
  toolExecutor,
  maxToolRounds = 4,
  ...options
}) {
  const model = options.model || env.groqModel || 'openai/gpt-oss-120b';
  const groqTools = toGroqTools(tools);
  const toolsUsed = [];

  const messages = [];
  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction });
  }
  for (const item of contents) {
    const text = item?.parts?.map((p) => p.text).filter(Boolean).join('\n') || '';
    if (!text) continue;
    messages.push({
      role: item.role === 'model' ? 'assistant' : 'user',
      content: text,
    });
  }

  for (let round = 0; round <= maxToolRounds; round++) {
    const body = {
      model,
      messages,
      ...(groqTools.length > 0 ? { tools: groqTools, tool_choice: 'auto' } : {}),
      temperature: options.temperature ?? 0.3,
      max_tokens: options.maxOutputTokens ?? 500,
    };

    const data = await callGroqChatCompletions(body, options);
    const choice = data?.choices?.[0]?.message;
    const toolCalls = choice?.tool_calls;

    if (Array.isArray(toolCalls) && toolCalls.length > 0 && typeof toolExecutor === 'function') {
      if (round === maxToolRounds) {
        break;
      }

      messages.push({
        role: 'assistant',
        content: choice.content || '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const fnName = tc.function?.name;
        let parsedArgs = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }

        toolsUsed.push(fnName);
        let result;
        try {
          result = await toolExecutor(fnName, parsedArgs);
        } catch (toolErr) {
          result = {
            error: true,
            code: toolErr?.code || 'TOOL_ERROR',
            message: toolErr?.message || 'Tool execution failed.',
          };
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        });
      }
      continue;
    }

    const text = (choice?.content || '').trim();
    if (!text) {
      throw createProviderError(502, 'AI_EMPTY_RESPONSE', 'Groq returned an empty response.', true);
    }

    return {
      provider: 'groq',
      text,
      toolsUsed: Array.from(new Set(toolsUsed)),
    };
  }

  throw createProviderError(502, 'AI_TOOL_LIMIT', 'Groq exceeded maximum tool-calling steps.', true);
}

/**
 * Streams a Groq conversation with tool calling support.
 * Emits tokens progressively via onToken(deltaText) during the final answer round.
 */
export async function streamGroqConversation({
  systemInstruction,
  contents = [],
  tools = [],
  toolExecutor,
  maxToolRounds = 4,
  onToken,
  ...options
}) {
  const apiKey = env.groqApiKey;
  if (!apiKey && !customGroqTransport) {
    throw createProviderError(503, 'GROQ_NOT_CONFIGURED', 'GROQ_API_KEY is not configured.', true);
  }

  if (customGroqTransport) {
    const res = await generateGroqConversation({
      systemInstruction,
      contents,
      tools,
      toolExecutor,
      maxToolRounds,
      ...options,
    });
    if (res?.text && typeof onToken === 'function') {
      onToken(res.text);
    }
    return res;
  }

  const model = options.model || env.groqModel || 'openai/gpt-oss-120b';
  const groqTools = toGroqTools(tools);
  const toolsUsed = [];
  const timeoutMs = options.timeoutMs || env.groqTimeoutMs || 12000;

  const messages = [];
  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction });
  }
  for (const item of contents) {
    const text = item?.parts?.map((p) => p.text).filter(Boolean).join('\n') || '';
    if (!text) continue;
    messages.push({
      role: item.role === 'model' ? 'assistant' : 'user',
      content: text,
    });
  }

  for (let round = 0; round <= maxToolRounds; round++) {
    const body = {
      model,
      messages,
      stream: true,
      ...(groqTools.length > 0 ? { tools: groqTools, tool_choice: 'auto' } : {}),
      temperature: options.temperature ?? 0.3,
      max_tokens: options.maxOutputTokens ?? 500,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let emittedAnyToken = false;

    try {
      const response = await fetch(GROQ_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify(body),
      });

      if (response.status === 429) {
        const errBody = await response.json().catch(() => null);
        const errMsg = errBody?.error?.message || 'Groq rate limit exceeded.';
        const isPermanentQuota = /insufficient_quota|billing|exceeded your current quota/i.test(errMsg);
        throw createProviderError(429, 'AI_RATE_LIMITED', errMsg, !isPermanentQuota);
      }
      if (response.status === 413) {
        const errBody = await response.json().catch(() => null);
        throw createProviderError(413, 'AI_PAYLOAD_TOO_LARGE', errBody?.error?.message || 'Groq payload exceeded TPM limit.', true);
      }
      if (response.status === 503 || response.status === 502 || response.status === 500) {
        throw createProviderError(response.status, 'AI_UPSTREAM_ERROR', `Groq returned HTTP ${response.status}.`, true);
      }
      if (!response.ok || !response.body) {
        const errBody = await response.json().catch(() => null);
        throw createProviderError(response.status || 502, 'AI_INVALID_REQUEST', errBody?.error?.message || 'Groq rejected request.', false);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let contentText = '';
      const toolCallMap = new Map();

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;

          let parsed;
          try {
            parsed = JSON.parse(payload);
          } catch {
            continue;
          }

          const delta = parsed?.choices?.[0]?.delta;
          if (!delta) continue;

          if (Array.isArray(delta.tool_calls)) {
            for (const tcDelta of delta.tool_calls) {
              const idx = tcDelta.index ?? 0;
              const existing = toolCallMap.get(idx) || {
                id: tcDelta.id || `call_${idx}`,
                type: 'function',
                function: { name: '', arguments: '' },
              };
              if (tcDelta.id) existing.id = tcDelta.id;
              if (tcDelta.function?.name) existing.function.name += tcDelta.function.name;
              if (tcDelta.function?.arguments) existing.function.arguments += tcDelta.function.arguments;
              toolCallMap.set(idx, existing);
            }
          }

          if (typeof delta.content === 'string' && delta.content.length > 0) {
            contentText += delta.content;
            emittedAnyToken = true;
            if (typeof onToken === 'function') {
              onToken(delta.content);
            }
          }
        }
      }

      const toolCalls = Array.from(toolCallMap.values());
      if (toolCalls.length > 0 && typeof toolExecutor === 'function') {
        if (round === maxToolRounds) break;

        messages.push({
          role: 'assistant',
          content: contentText || '',
          tool_calls: toolCalls,
        });

        for (const tc of toolCalls) {
          const fnName = tc.function?.name;
          let parsedArgs = {};
          try {
            parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          } catch {
            parsedArgs = {};
          }

          toolsUsed.push(fnName);
          let result;
          try {
            result = await toolExecutor(fnName, parsedArgs);
          } catch (toolErr) {
            result = {
              error: true,
              code: toolErr?.code || 'TOOL_ERROR',
              message: toolErr?.message || 'Tool execution failed.',
            };
          }

          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify(result),
          });
        }
        continue;
      }

      const trimmed = contentText.trim();
      if (!trimmed) {
        throw createProviderError(502, 'AI_EMPTY_RESPONSE', 'Groq returned an empty response.', true);
      }

      return {
        provider: 'groq',
        text: trimmed,
        toolsUsed: Array.from(new Set(toolsUsed)),
      };
    } catch (err) {
      if (emittedAnyToken) {
        err.retryable = false;
      }
      if (err?.name === 'AbortError') {
        throw createProviderError(504, 'AI_TIMEOUT', 'Groq request timed out.', !emittedAnyToken);
      }
      if (err?.code && err.statusCode) {
        throw err;
      }
      throw createProviderError(503, 'AI_UNAVAILABLE', 'Unable to reach Groq API.', !emittedAnyToken);
    } finally {
      clearTimeout(timer);
    }
  }

  throw createProviderError(502, 'AI_TOOL_LIMIT', 'Groq exceeded maximum tool-calling steps.', true);
}
