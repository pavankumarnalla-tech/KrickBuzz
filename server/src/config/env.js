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
  redisUrl: process.env.REDIS_URL || '',
  redisChannelPrefix: process.env.REDIS_CHANNEL_PREFIX || 'krikbuzz',
  simulatorLockTtlMs: Math.max(Number(process.env.SIMULATOR_LOCK_TTL_MS) || 15000, 3000),
  enableDemoSimulator: process.env.ENABLE_DEMO_SIMULATOR === 'true',
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:alerts@krikbuzz.live',
};
