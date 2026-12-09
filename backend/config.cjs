'use strict';

const PRODUCTION_PROJECT_ID = 'cs-database-42dd0';
const EMULATOR_PROJECT_ID = 'demo-cs-dept-local';
const AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const DATABASE_EMULATOR_HOST = '127.0.0.1:9000';
const DATABASE_EMULATOR_URL = 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb';
const DEFAULT_EMULATOR_HMAC_SECRET = 'emulator-only-not-for-production-hmac-key-32b';
const CANONICAL_PRODUCTION_ORIGIN = 'https://computer-science-main.vercel.app';

function toPositiveInt(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : fallback;
}

function resolveScryptConfig(env) {
  const N = toPositiveInt(env.AUTH_SCRYPT_N, 16384);
  const r = toPositiveInt(env.AUTH_SCRYPT_R, 8);
  const p = toPositiveInt(env.AUTH_SCRYPT_P, 1);
  const keylen = toPositiveInt(env.AUTH_SCRYPT_KEYLEN, 64);
  if (N < 16384 || (N & (N - 1)) !== 0) {
    throw new Error('AUTH_SCRYPT_N must be a power of two >= 16384.');
  }
  if (r < 8 || p < 1 || keylen < 32) {
    throw new Error('Scrypt parameters must satisfy r >= 8, p >= 1, and keylen >= 32.');
  }
  return Object.freeze({ N, r, p, keylen });
}

function resolveBackendConfig(env = process.env) {
  const emulatorMode = env.FIREBASE_EMULATOR_MODE === 'true';
  const scrypt = resolveScryptConfig(env);
  const trustProxyHops = toPositiveInt(env.TRUST_PROXY_HOPS, 1);
  const trustProxyMode = String(env.TRUST_PROXY_MODE || (emulatorMode ? 'none' : 'rightmost')).trim();
  if (!['none', 'rightmost', 'hops'].includes(trustProxyMode)) {
    throw new Error('TRUST_PROXY_MODE must be one of none, rightmost, or hops.');
  }
  const proxySharedSecret = String(env.PORTAL_PROXY_SHARED_SECRET || '');
  if (!emulatorMode && proxySharedSecret && proxySharedSecret.length < 32) {
    throw new Error('PORTAL_PROXY_SHARED_SECRET must be at least 32 characters when configured.');
  }

  if (emulatorMode) {
    if (env.FIREBASE_PROJECT_ID === PRODUCTION_PROJECT_ID) {
      throw new Error('Production Firebase project is forbidden in emulator backend mode.');
    }
    const projectId = env.FIREBASE_PROJECT_ID || EMULATOR_PROJECT_ID;
    if (projectId !== EMULATOR_PROJECT_ID) {
      throw new Error(`Emulator backend requires FIREBASE_PROJECT_ID=${EMULATOR_PROJECT_ID}.`);
    }
    const authHost = env.FIREBASE_AUTH_EMULATOR_HOST || AUTH_EMULATOR_HOST;
    const databaseHost = env.FIREBASE_DATABASE_EMULATOR_HOST || DATABASE_EMULATOR_HOST;
    const databaseUrl = env.FIREBASE_DATABASE_URL || DATABASE_EMULATOR_URL;
    if (new URL(`http://${authHost}`).hostname !== '127.0.0.1') {
      throw new Error('Emulator Auth host must remain on 127.0.0.1.');
    }
    const parsedDb = new URL(databaseUrl);
    if (parsedDb.hostname !== '127.0.0.1' || !databaseHost.startsWith('127.0.0.1:')) {
      throw new Error('Emulator Database endpoint must remain on 127.0.0.1.');
    }
    return Object.freeze({
      mode: 'emulator',
      projectId,
      authHost,
      databaseHost,
      databaseUrl,
      authApiKey: 'demo-api-key',
      hmacSecret: env.AUTH_RATE_LIMIT_HMAC_SECRET || DEFAULT_EMULATOR_HMAC_SECRET,
      scrypt,
      allowedOrigins: new Set([
        'http://127.0.0.1:5500',
        'http://localhost:5500',
        'http://127.0.0.1:5501',
        'http://localhost:5501'
      ]),
      trustProxyMode,
      trustProxyHops,
      proxySharedSecret,
      accountMaxFailures: toPositiveInt(env.LOGIN_ACCOUNT_MAX_FAILURES, 5),
      accountWindowMs: toPositiveInt(env.LOGIN_ACCOUNT_WINDOW_MS, 15 * 60 * 1000),
      accountLockMs: toPositiveInt(env.LOGIN_ACCOUNT_LOCK_MS, 15 * 60 * 1000),
      networkMaxFailures: toPositiveInt(env.LOGIN_NETWORK_MAX_FAILURES, 25),
      networkWindowMs: toPositiveInt(env.LOGIN_NETWORK_WINDOW_MS, 15 * 60 * 1000),
      networkLockMs: toPositiveInt(env.LOGIN_NETWORK_LOCK_MS, 15 * 60 * 1000),
      forumWindowMs: toPositiveInt(env.FORUM_QUOTA_WINDOW_MS, 60 * 60 * 1000),
      forumMaxQueriesPerWindow: toPositiveInt(env.FORUM_QUOTA_MAX_QUERIES, 5),
      forumMaxPostsPerWindow: toPositiveInt(env.FORUM_QUOTA_MAX_POSTS, 15)
    });
  }

  const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
  const databaseUrl = String(env.FIREBASE_DATABASE_URL || '').trim();
  const hmacSecret = String(env.AUTH_RATE_LIMIT_HMAC_SECRET || '');
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is required outside emulator mode.');
  if (!databaseUrl.startsWith('https://')) throw new Error('FIREBASE_DATABASE_URL must use HTTPS outside emulator mode.');
  if (hmacSecret.length < 32 || hmacSecret === DEFAULT_EMULATOR_HMAC_SECRET) {
    throw new Error('AUTH_RATE_LIMIT_HMAC_SECRET must be a strong secret of at least 32 characters.');
  }

  const rawOrigins = String(env.ALLOWED_CORS_ORIGINS || CANONICAL_PRODUCTION_ORIGIN)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  for (const origin of rawOrigins) {
    if (origin.includes('*') || !origin.startsWith('https://')) {
      throw new Error(`Invalid CORS origin "${origin}"; exact HTTPS origins only.`);
    }
  }

  return Object.freeze({
    mode: 'cloud',
    projectId,
    authHost: 'identitytoolkit.googleapis.com',
    databaseHost: new URL(databaseUrl).host,
    databaseUrl,
    authApiKey: String(env.FIREBASE_WEB_API_KEY || ''),
    hmacSecret,
    scrypt,
    serviceAccountJson: env.FIREBASE_SERVICE_ACCOUNT_JSON ? JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) : null,
    allowedOrigins: new Set([...rawOrigins, CANONICAL_PRODUCTION_ORIGIN, 'https://csdept2026.vercel.app']),
    trustProxyMode,
    trustProxyHops,
    proxySharedSecret,
    accountMaxFailures: toPositiveInt(env.LOGIN_ACCOUNT_MAX_FAILURES, 5),
    accountWindowMs: toPositiveInt(env.LOGIN_ACCOUNT_WINDOW_MS, 15 * 60 * 1000),
    accountLockMs: toPositiveInt(env.LOGIN_ACCOUNT_LOCK_MS, 15 * 60 * 1000),
    networkMaxFailures: toPositiveInt(env.LOGIN_NETWORK_MAX_FAILURES, 25),
    networkWindowMs: toPositiveInt(env.LOGIN_NETWORK_WINDOW_MS, 15 * 60 * 1000),
    networkLockMs: toPositiveInt(env.LOGIN_NETWORK_LOCK_MS, 15 * 60 * 1000),
    forumWindowMs: toPositiveInt(env.FORUM_QUOTA_WINDOW_MS, 60 * 60 * 1000),
    forumMaxQueriesPerWindow: toPositiveInt(env.FORUM_QUOTA_MAX_QUERIES, 5),
    forumMaxPostsPerWindow: toPositiveInt(env.FORUM_QUOTA_MAX_POSTS, 15)
  });
}

module.exports = {
  PRODUCTION_PROJECT_ID,
  EMULATOR_PROJECT_ID,
  AUTH_EMULATOR_HOST,
  DATABASE_EMULATOR_HOST,
  DATABASE_EMULATOR_URL,
  CANONICAL_PRODUCTION_ORIGIN,
  resolveScryptConfig,
  resolveBackendConfig
};
