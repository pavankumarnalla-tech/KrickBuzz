import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Support .env in either server/ or monorepo root
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL || '',
  directUrl: process.env.DIRECT_URL || '',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-flash-lite-latest',
  geminiTimeoutMs: Number(process.env.GEMINI_TIMEOUT_MS) || 15000,
  geminiModerationTimeoutMs: Number(process.env.GEMINI_MODERATION_TIMEOUT_MS) || 3500,
  geminiRetryMax: Math.min(Math.max(Number(process.env.GEMINI_RETRY_MAX ?? 2), 0), 3),
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  groqTimeoutMs: Number(process.env.GROQ_TIMEOUT_MS) || 12000,
  askHistoryMaxTurns: Math.min(Math.max(Number(process.env.ASK_HISTORY_MAX_TURNS ?? 6), 1), 20),
  cricketApiKey: process.env.CRICKET_API_KEY || '',
  cricketApiBaseUrl: (process.env.CRICKET_API_BASE_URL || 'https://opencricketapi.com').replace(/\/$/, ''),
  cricketApiPlan: (process.env.CRICKET_API_PLAN || 'starter').toLowerCase(),
  cricketApiTimeoutMs: Number(process.env.CRICKET_API_TIMEOUT_MS) || 12000,
  highlightlyBaseUrl: (process.env.HIGHLIGHTLY_BASE_URL || 'https://cricket.highlightly.net').replace(/\/$/, ''),
  highlightlyTimeoutMs: Number(process.env.HIGHLIGHTLY_TIMEOUT_MS) || 10000,
  highlightlyDailyReserve: Math.max(Number(process.env.HIGHLIGHTLY_DAILY_RESERVE ?? 20), 0),
  highlightlyMinPollIntervalMs: Math.max(
    Number(process.env.HIGHLIGHTLY_MIN_POLL_INTERVAL_MS ?? 180000),
    60000
  ),
  highlightlySchedulerTickMs: Math.max(
    Number(process.env.HIGHLIGHTLY_SCHEDULER_TICK_MS ?? 30000),
    5000
  ),
  highlightlySchedulerEnabled: process.env.HIGHLIGHTLY_SCHEDULER_ENABLED !== 'false',
  highlightlyPlaybackDelayMs: Math.max(
    Number(process.env.HIGHLIGHTLY_PLAYBACK_DELAY_MS ?? 300000),
    0
  ),
  highlightlyPlaybackTickMs: Math.max(
    Number(process.env.HIGHLIGHTLY_PLAYBACK_TICK_MS ?? 10000),
    2000
  ),
};
