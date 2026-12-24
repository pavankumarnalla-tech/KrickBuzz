import { env } from '../config/env.js';
import { generateGeminiText } from './gemini.service.js';

const DEFAULT_BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'slut',
  'whore',
  'kill yourself',
  'kys',
];

const MODERATION_CACHE_TTL_MS = 60_000;
const MODERATION_CACHE_MAX_SIZE = 500;
const moderationCache = new Map();

let customModeratorFn = null;

/**
 * Registers an optional AI/external moderation function for integration.
 * Expected signature: async (text) => ({ allowed: boolean, reason?: string })
 */
export function setChatModerator(fn) {
  customModeratorFn = typeof fn === 'function' ? fn : null;
  moderationCache.clear();
}

export function resetChatModerator() {
  customModeratorFn = null;
  moderationCache.clear();
}

export function resetModerationCache() {
  moderationCache.clear();
}

/**
 * Registers real Gemini-powered AI chat moderation when GEMINI_API_KEY is configured.
 * Uses a fast bounded timeout and 0 retries so chat stays responsive;
 * errors/timeouts fall back safely in moderateChatMessage().
 */
export function initAiModeration() {
  if (!env.geminiApiKey) {
    return false;
  }

  setChatModerator(async (text) => {
    const prompt = [
      'You are a strict chat moderator for a live sports platform.',
      'Determine if the following fan chat message contains hate speech, slurs, harassment, threats, or explicit abuse.',
      'Reply with ONLY "ALLOW" or "REJECT".',
      `Message: ${JSON.stringify(text)}`,
    ].join('\n');

    const verdict = await generateGeminiText(prompt, {
      temperature: 0,
      maxOutputTokens: 10,
      timeoutMs: env.geminiModerationTimeoutMs,
      maxRetries: 0,
    });

    if (verdict.toUpperCase().includes('REJECT')) {
      return {
        allowed: false,
        reason: 'Message rejected by AI content moderation.',
      };
    }

    return { allowed: true };
  });

  return true;
}

function runBaselineFilter(text) {
  const normalized = text.toLowerCase();
  for (const term of DEFAULT_BLOCKED_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`\\b${escaped}\\b`, 'i');
    if (pattern.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message rejected by content moderation.',
      };
    }
  }
  return { allowed: true };
}

function readCachedModeration(cacheKey) {
  const entry = moderationCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    moderationCache.delete(cacheKey);
    return null;
  }
  return entry.result;
}

function writeCachedModeration(cacheKey, result) {
  if (moderationCache.size >= MODERATION_CACHE_MAX_SIZE) {
    const oldestKey = moderationCache.keys().next().value;
    if (oldestKey !== undefined) {
      moderationCache.delete(oldestKey);
    }
  }
  moderationCache.set(cacheKey, {
    result,
    expiresAt: Date.now() + MODERATION_CACHE_TTL_MS,
  });
}

/**
 * Moderates chat text for abusive content with short-lived caching.
 * Never throws; if an AI moderation integration fails or times out,
 * logs a warning and degrades safely to the baseline filter.
 */
export async function moderateChatMessage(text) {
  const baseline = runBaselineFilter(text);
  if (!baseline.allowed) {
    return baseline;
  }

  const cacheKey = text.trim().toLowerCase();
  const cached = readCachedModeration(cacheKey);
  if (cached) {
    return cached;
  }

  if (customModeratorFn) {
    try {
      const result = await customModeratorFn(text);
      const normalizedResult =
        result && result.allowed === false
          ? {
              allowed: false,
              reason: result.reason || 'Message rejected by AI moderation.',
            }
          : { allowed: true };

      writeCachedModeration(cacheKey, normalizedResult);
      return normalizedResult;
    } catch (err) {
      console.warn('[Moderation] AI moderation hook failed safely:', err.message);
    }
  }

  return { allowed: true };
}
