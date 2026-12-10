'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PRODUCTION_PROJECT_ID = 'cs-database-42dd0';
const STAGING_PROJECT_ID = 'grace-valley-cs-staging';
const STAGING_DATABASE_URL = 'https://grace-valley-cs-staging-default-rtdb.asia-southeast1.firebasedatabase.app';
const EMULATOR_PROJECT_ID = 'demo-cs-dept-local';
const AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const DATABASE_EMULATOR_HOST = '127.0.0.1:9000';
const DATABASE_EMULATOR_URL = 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb';
const DEFAULT_EMULATOR_HMAC_SECRET = 'emulator-only-not-for-production-hmac-key-32b';
const CANONICAL_PRODUCTION_ORIGIN = 'https://csdept2026.vercel.app';
const REPO_ROOT = path.resolve(__dirname, '..');

function isPathInsideRepo(candidatePath) {
  const resolved = path.resolve(candidatePath);
  const rel = path.relative(REPO_ROOT, resolved);
  return Boolean(rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)));
}

function validateServiceAccountObject(parsed, expectedProjectId, { forbidProduction = true } = {}) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('Service account credential is malformed.'), { code: 'ERR_INVALID_STAGING_CREDENTIAL' });
  }
  if (parsed.type !== 'service_account') {
    throw Object.assign(new Error('Credential file must contain a Google service_account credential.'), { code: 'ERR_INVALID_STAGING_CREDENTIAL' });
  }
  if (forbidProduction && parsed.project_id === PRODUCTION_PROJECT_ID) {
    throw Object.assign(new Error('Production service account credentials are strictly forbidden.'), { code: 'ERR_UNSAFE_FIREBASE_ENV' });
  }
  if (typeof parsed.project_id !== 'string' || !parsed.project_id.trim()) {
    throw Object.assign(new Error('Service account credential is missing project_id.'), { code: 'ERR_INVALID_STAGING_CREDENTIAL' });
  }
  if (expectedProjectId && parsed.project_id.trim() !== expectedProjectId) {
    throw Object.assign(new Error(`Service account project_id (${parsed.project_id}) does not match expected project (${expectedProjectId}).`), {
      code: 'ERR_INVALID_STAGING_CREDENTIAL'
    });
  }
  if (typeof parsed.client_email !== 'string' || !parsed.client_email.includes('@')) {
    throw Object.assign(new Error('Service account credential is missing a valid client_email.'), { code: 'ERR_INVALID_STAGING_CREDENTIAL' });
  }
  if (typeof parsed.private_key !== 'string' || !parsed.private_key.includes('BEGIN')) {
    throw Object.assign(new Error('Service account credential is missing a valid private_key.'), { code: 'ERR_INVALID_STAGING_CREDENTIAL' });
  }
  return Object.freeze({
    type: parsed.type,
    project_id: parsed.project_id.trim(),
    client_email: parsed.client_email.trim(),
    private_key: parsed.private_key,
    token_uri: typeof parsed.token_uri === 'string' ? parsed.token_uri.trim() : 'https://oauth2.googleapis.com/token'
  });
}

function stagingAppDataCandidates(env = process.env) {
  const appData = String(env.APPDATA || '').trim();
  if (!appData) return [];
  return [
    path.join(appData, 'GraceValleyStaging', 'service-account.json'),
    path.join(appData, 'firebase-staging', 'grace-valley-cs-staging-sa.json')
  ];
}

function loadServiceAccountFromEnv(env = process.env, expectedProjectId = '', { forbidProduction = true } = {}) {
  let credPathRaw = String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (!credPathRaw && expectedProjectId === STAGING_PROJECT_ID) {
    for (const candidate of stagingAppDataCandidates(env)) {
      if (fs.existsSync(candidate)) {
        credPathRaw = candidate;
        break;
      }
    }
  }
  if (credPathRaw) {
    const resolved = path.resolve(credPathRaw);
    if (isPathInsideRepo(resolved)) {
      throw Object.assign(new Error('GOOGLE_APPLICATION_CREDENTIALS must point outside the repository directory.'), {
        code: 'ERR_UNSAFE_FIREBASE_ENV'
      });
    }
    if (!fs.existsSync(resolved)) {
      throw Object.assign(new Error('GOOGLE_APPLICATION_CREDENTIALS file does not exist.'), {
        code: 'ERR_MISSING_STAGING_ADC'
      });
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    } catch (_) {
      throw Object.assign(new Error('GOOGLE_APPLICATION_CREDENTIALS does not contain valid JSON.'), {
        code: 'ERR_INVALID_STAGING_CREDENTIAL'
      });
    }
    return {
      credentialsPath: resolved,
      serviceAccountJson: validateServiceAccountObject(parsed, expectedProjectId, { forbidProduction })
    };
  }

  const inlineRaw = String(env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (inlineRaw) {
    let parsed;
    try {
      parsed = JSON.parse(inlineRaw);
    } catch (_) {
      throw Object.assign(new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.'), {
        code: 'ERR_INVALID_STAGING_CREDENTIAL'
      });
    }
    return {
      credentialsPath: null,
      serviceAccountJson: validateServiceAccountObject(parsed, expectedProjectId, { forbidProduction })
    };
  }

  return { credentialsPath: null, serviceAccountJson: null };
}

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
  const localStagingMode = env.LOCAL_STAGING_MODE === 'true';
  if (emulatorMode && localStagingMode) {
    throw new Error('FIREBASE_EMULATOR_MODE and LOCAL_STAGING_MODE cannot both be enabled.');
  }
  const scrypt = resolveScryptConfig(env);
  const trustProxyHops = toPositiveInt(env.TRUST_PROXY_HOPS, 1);
  const trustProxyMode = String(env.TRUST_PROXY_MODE || (emulatorMode || localStagingMode ? 'none' : 'rightmost')).trim();
  if (!['none', 'rightmost', 'hops'].includes(trustProxyMode)) {
    throw new Error('TRUST_PROXY_MODE must be one of none, rightmost, or hops.');
  }
  const proxySharedSecret = String(env.PORTAL_PROXY_SHARED_SECRET || '');
  if (!emulatorMode && !localStagingMode && proxySharedSecret && proxySharedSecret.length < 32) {
    throw new Error('PORTAL_PROXY_SHARED_SECRET must be at least 32 characters when configured.');
  }

  if (localStagingMode) {
    const projectId = String(env.FIREBASE_PROJECT_ID || '').trim();
    const databaseUrlRaw = String(env.FIREBASE_DATABASE_URL || '').trim();
    if (projectId === PRODUCTION_PROJECT_ID || databaseUrlRaw.includes('cs-database-42dd0')) {
      throw new Error('Production Firebase configuration is strictly forbidden in local staging mode.');
    }
    if (projectId !== STAGING_PROJECT_ID) {
      throw new Error(`Local staging mode requires FIREBASE_PROJECT_ID=${STAGING_PROJECT_ID}.`);
    }
    let parsedDb;
    try {
      parsedDb = new URL(databaseUrlRaw);
    } catch (_) {
      throw new Error(`Local staging mode requires FIREBASE_DATABASE_URL=${STAGING_DATABASE_URL}.`);
    }
    if (parsedDb.protocol !== 'https:' || parsedDb.origin !== STAGING_DATABASE_URL) {
      throw new Error(`Local staging mode requires FIREBASE_DATABASE_URL=${STAGING_DATABASE_URL}.`);
    }
    const hmacSecret = String(env.AUTH_RATE_LIMIT_HMAC_SECRET || '');
    if (hmacSecret.length < 32 || hmacSecret === DEFAULT_EMULATOR_HMAC_SECRET) {
      throw new Error('AUTH_RATE_LIMIT_HMAC_SECRET must be a strong secret of at least 32 characters in local staging mode.');
    }
    const bindHost = String(env.HOST || '127.0.0.1').trim();
    if (bindHost !== '127.0.0.1') {
      throw new Error('Local staging broker must bind strictly to 127.0.0.1.');
    }
    const rawOrigins = String(env.ALLOWED_CORS_ORIGINS || 'http://127.0.0.1:5500')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (rawOrigins.length === 0) {
      throw new Error('ALLOWED_CORS_ORIGINS must specify an exact loopback origin in local staging mode.');
    }
    for (const origin of rawOrigins) {
      let parsedOrigin;
      try { parsedOrigin = new URL(origin); } catch (_) { parsedOrigin = null; }
      const hostName = parsedOrigin ? parsedOrigin.hostname.toLowerCase() : '';
      if (
        !parsedOrigin ||
        origin.includes('*') ||
        parsedOrigin.protocol !== 'http:' ||
        hostName !== '127.0.0.1'
      ) {
        throw new Error(`Invalid local staging CORS origin "${origin}"; exact http://127.0.0.1 origin only.`);
      }
    }
    const { credentialsPath, serviceAccountJson } = loadServiceAccountFromEnv(env, STAGING_PROJECT_ID, { forbidProduction: true });
    return Object.freeze({
      mode: 'local-staging',
      projectId,
      authHost: 'identitytoolkit.googleapis.com',
      databaseHost: parsedDb.host,
      databaseUrl: STAGING_DATABASE_URL,
      authApiKey: String(env.FIREBASE_WEB_API_KEY || ''),
      hmacSecret,
      scrypt,
      serviceAccountJson,
      credentialsPath,
      bindHost,
      allowedHosts: new Set(['127.0.0.1']),
      allowedOrigins: new Set(rawOrigins),
      trustProxyMode: 'none',
      trustProxyHops: 1,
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

  const { credentialsPath, serviceAccountJson } = loadServiceAccountFromEnv(env, projectId, {
    forbidProduction: projectId !== PRODUCTION_PROJECT_ID
  });

  return Object.freeze({
    mode: 'cloud',
    projectId,
    authHost: 'identitytoolkit.googleapis.com',
    databaseHost: new URL(databaseUrl).host,
    databaseUrl,
    authApiKey: String(env.FIREBASE_WEB_API_KEY || ''),
    hmacSecret,
    scrypt,
    serviceAccountJson,
    credentialsPath,
    allowedOrigins: new Set(rawOrigins),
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
  STAGING_PROJECT_ID,
  STAGING_DATABASE_URL,
  EMULATOR_PROJECT_ID,
  AUTH_EMULATOR_HOST,
  DATABASE_EMULATOR_HOST,
  DATABASE_EMULATOR_URL,
  CANONICAL_PRODUCTION_ORIGIN,
  resolveScryptConfig,
  resolveBackendConfig,
  validateServiceAccountObject,
  loadServiceAccountFromEnv
};
