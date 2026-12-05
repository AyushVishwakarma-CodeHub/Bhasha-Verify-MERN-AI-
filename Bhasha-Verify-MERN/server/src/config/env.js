import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const emptyToUndefined = (schema) =>
  z.preprocess((val) => {
    if (typeof val === 'string' && val.trim() === '') return undefined;
    return val;
  }, schema.optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CLIENT_ORIGIN: z
    .string()
    .min(1, 'CLIENT_ORIGIN is required')
    .default('http://localhost:5173'),
  MONGODB_URI: z
    .string()
    .min(1, 'MONGODB_URI is required')
    .refine(
      (val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
      'MONGODB_URI must start with mongodb:// or mongodb+srv://'
    ),
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(60000)
    .default(10000),
  MONGODB_TLS: z
    .enum(['true', 'false'])
    .optional(),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  JWT_ACCESS_EXPIRES_IN: z.string().min(1).default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().min(1).default('7d'),
  JWT_ISSUER: z.string().min(1).default('bhasha-verify-api'),
  JWT_AUDIENCE: z.string().min(1).default('bhasha-verify-client'),

  GOOGLE_CLIENT_ID: emptyToUndefined(z.string().min(1)),

  // Configurable LLM & Whisper model identifiers (no hardcoded provider defaults in business logic)
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_LITE_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_LLM_MODEL: z.string().min(1).default('openai/gpt-oss-120b'),
  GROQ_LLM_FALLBACK_MODEL: z.string().min(1).default('openai/gpt-oss-20b'),
  GROQ_WHISPER_MODEL: z.string().min(1).default('whisper-large-v3-turbo'),

  // Security & Rate Limiting
  BCRYPT_COST: z.coerce.number().int().min(12).max(15).default(12),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).optional(),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),
  API_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  API_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),

  // Phase 3: LLM, URL Threat Intel, Audio, WhatsApp & Retention
  LLM_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(12000),
  URL_CHECK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(4000),
  URL_MAX_REDIRECTS: z.coerce.number().int().min(0).max(10).default(5),
  URL_FETCH_ENABLED: z.enum(['true', 'false']).default('true'),
  URL_FETCH_ISOLATED_WORKER: z.enum(['true', 'false']).default('true'),
  URL_FETCH_TIMEOUT_MS: z.coerce.number().int().min(500).max(15000).default(5000),
  URL_FETCH_MAX_BYTES: z.coerce.number().int().min(1024).max(2097152).default(524288),
  URL_FETCH_MAX_TEXT_CHARS: z.coerce.number().int().min(200).max(10000).default(2500),
  URL_SCREENSHOT_ENABLED: z.enum(['true', 'false']).optional(),
  URL_SCREENSHOT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(15000).default(8000),
  URL_SCREENSHOT_MAX_BYTES: z.coerce.number().int().min(16384).max(1572864).default(786432),
  URL_FETCH_SERVICE_URL: emptyToUndefined(z.string().url()),
  URL_FETCH_SERVICE_SECRET: emptyToUndefined(z.string()),
  SAFE_BROWSING_MODE: z.enum(['non_commercial', 'web_risk', 'disabled']).default('non_commercial'),
  GOOGLE_SAFE_BROWSING_API_KEY: z.string().optional(),
  GOOGLE_WEB_RISK_API_KEY: z.string().optional(),
  URLHAUS_AUTH_KEY: z.string().optional(),
  PHISHTANK_APP_KEY: z.string().optional(),
  PHISHTANK_USER_AGENT: z.string().default('phishtank/bhasha-verify'),

  MAX_AUDIO_SIZE_MB: z.coerce.number().int().min(1).max(50).default(25),
  RETAIN_RAW_MESSAGES: z.enum(['true', 'false']).default('false'),

  TWILIO_ACCOUNT_SID: emptyToUndefined(z.string()),
  TWILIO_AUTH_TOKEN: emptyToUndefined(z.string()),
  TWILIO_WHATSAPP_FROM: emptyToUndefined(z.string()),
  TWILIO_WEBHOOK_URL: emptyToUndefined(z.string().url()),
  TWILIO_VALIDATE_SIGNATURE: emptyToUndefined(z.enum(['true', 'false'])),

  // AI Service Bridge
  AI_SERVICE_URL: emptyToUndefined(z.string().url()),
  AI_SERVICE_SHARED_SECRET: emptyToUndefined(z.string()),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(500).max(120000).default(30000),
});

/**
 * Validates environment configuration with Zod and fails fast if required variables are missing.
 */
export function loadEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
    throw new Error('Invalid environment configuration: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct');
  }

  const allowedOrigins = data.CLIENT_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const isProduction = data.NODE_ENV === 'production';
  const isTest = data.NODE_ENV === 'test';
  const cookieSameSite = data.COOKIE_SAME_SITE || (isProduction ? 'none' : 'lax');
  const cookieSecure =
    data.COOKIE_SECURE !== undefined
      ? data.COOKIE_SECURE === 'true'
      : isProduction || cookieSameSite === 'none';

  return {
    ...data,
    allowedOrigins,
    isProduction,
    isTest,
    cookieSameSite,
    cookieSecure,
    retainRawMessages: data.RETAIN_RAW_MESSAGES === 'true',
    urlFetchEnabled: data.URL_FETCH_ENABLED === 'true',
    urlFetchIsolatedWorker: data.URL_FETCH_ISOLATED_WORKER === 'true',
    urlScreenshotEnabled:
      data.URL_SCREENSHOT_ENABLED !== undefined
        ? data.URL_SCREENSHOT_ENABLED === 'true'
        : !isTest,
    twilioValidateSignature:
      data.TWILIO_VALIDATE_SIGNATURE !== undefined
        ? data.TWILIO_VALIDATE_SIGNATURE === 'true'
        : isProduction || Boolean(data.TWILIO_AUTH_TOKEN),
  };
}

