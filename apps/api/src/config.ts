import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Load local .env first, then monorepo root .env so `npm run dev:api` always picks up root .env
dotenv.config();
const rootEnvPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath, override: false });
}

export type AIProviderName = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'cloudflare' | 'ollama' | 'fallback';

function detectAIProvider(): AIProviderName {
  const explicit = (process.env.AI_PROVIDER ?? 'auto').toLowerCase();
  if (
    explicit === 'gemini' ||
    explicit === 'groq' ||
    explicit === 'openrouter' ||
    explicit === 'openai' ||
    explicit === 'cloudflare' ||
    explicit === 'ollama' ||
    explicit === 'fallback'
  ) {
    return explicit;
  }
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter';
  if (process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ACCOUNT_ID) return 'cloudflare';
  if (process.env.OLLAMA_BASE_URL) return 'ollama';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return 'fallback';
}

export const config = {
  port: Number(process.env.PORT ?? 4001),
  host: process.env.HOST ?? '0.0.0.0',
  corsOrigin: process.env.CORS_ORIGIN ?? '*',

  jwtSecret: process.env.JWT_SECRET ?? 'dev-krikbuzz-secret-change-me-in-production',
  adminEmail: process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'AdminPass123!',
  adminName: process.env.ADMIN_NAME ?? 'Match Admin',

  databaseUrl: process.env.DATABASE_URL?.trim() || process.env.MONGODB_URI?.trim() || '',
  mongodbDbName: process.env.MONGODB_DB_NAME?.trim() || 'krikbuzz',
  sqlitePath: process.env.SQLITE_PATH?.trim() || './data/krikbuzz.db',
  redisUrl: process.env.REDIS_URL?.trim() || '',

  simulatorEnabled: (process.env.SIMULATOR_ENABLED ?? 'true').toLowerCase() !== 'false',
  simulatorIntervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS ?? 2500)),
  demoOversLimit: Math.max(2, Number(process.env.DEMO_OVERS_LIMIT ?? 5)),

  aiProvider: detectAIProvider(),
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
  groqApiKey: process.env.GROQ_API_KEY?.trim() || '',
  groqModel: process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant',
  openrouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || '',
  openrouterModel: process.env.OPENROUTER_MODEL?.trim() || 'meta-llama/llama-3.1-8b-instruct:free',
  openaiApiKey: process.env.OPENAI_API_KEY?.trim() || '',
  openaiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || '',
  cloudflareApiToken: process.env.CLOUDFLARE_API_TOKEN?.trim() || '',
  cloudflareModel: process.env.CLOUDFLARE_MODEL?.trim() || '@cf/meta/llama-3.1-8b-instruct',
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL?.trim() || '',
  ollamaModel: process.env.OLLAMA_MODEL?.trim() || 'llama3.2:1b',

  aiMaxRpm: Math.max(1, Number(process.env.AI_MAX_RPM ?? 15)),
  aiMaxConcurrency: Math.max(1, Number(process.env.AI_MAX_CONCURRENCY ?? 1)),
  aiMaxRetries: Math.max(0, Number(process.env.AI_MAX_RETRIES ?? 2)),
  aiTimeoutMs: Math.max(1000, Number(process.env.AI_TIMEOUT_MS ?? 3500)),
  aiAskCacheTtlMs: Math.max(5000, Number(process.env.AI_ASK_CACHE_TTL_MS ?? 120000)),

  vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim() || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY?.trim() || '',
  vapidSubject: process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@krikbuzz.live',
};

const DEFAULT_JWT_SECRET = 'dev-krikbuzz-secret-change-me-in-production';
const DEFAULT_ADMIN_PASSWORD = 'AdminPass123!';

export function validateProductionConfig(): void {
  if (process.env.NODE_ENV !== 'production') return;
  const errors: string[] = [];
  if (!process.env.JWT_SECRET || config.jwtSecret === DEFAULT_JWT_SECRET || config.jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be set to a random value of at least 32 characters in production.');
  }
  if (!process.env.ADMIN_PASSWORD || config.adminPassword === DEFAULT_ADMIN_PASSWORD || config.adminPassword.length < 10) {
    errors.push('ADMIN_PASSWORD must be explicitly changed from the default (min 10 characters) in production.');
  }
  if (config.corsOrigin === '*') {
    errors.push('CORS_ORIGIN should be set to explicit allowed origin(s) in production, not "*".');
  }
  if (errors.length > 0) {
    throw new Error(`Unsafe production configuration:\n- ${errors.join('\n- ')}`);
  }
}
