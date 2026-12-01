import 'node:process';

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name}`);
  return v;
}

const isTest = process.env.NODE_ENV === 'test';

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL', isTest ? 'postgres://postgres@localhost:5432/enterprisex_test' : 'postgres://postgres@localhost:5432/enterprisex'),
  // Dev-only fallback secret; docker/.env must override. Never used when NODE_ENV=production.
  jwtSecret: process.env.NODE_ENV === 'production' ? required('JWT_SECRET') : (process.env.JWT_SECRET ?? 'dev-only-insecure-secret-change-me'),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL ?? '15m',
  refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 7),
  redisUrl: process.env.REDIS_URL ?? '',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()),
  vendorApiUrl: process.env.VENDOR_API_URL ?? '', // empty => in-process mock at /mock/vendor-api
  vendorApiTimeoutMs: Number(process.env.VENDOR_API_TIMEOUT_MS ?? 2000),
  storageDir: process.env.STORAGE_DIR ?? './storage',
  emailLogFile: process.env.EMAIL_LOG_FILE ?? './storage/email-outbox.log',
  enableIncidentLab: (process.env.ENABLE_INCIDENT_LAB ?? 'true') === 'true',
  isTest,
};
