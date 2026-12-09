'use strict';

const crypto = require('node:crypto');

const ALLOWED_ROUTES = new Map([
  ['/api/health', new Set(['GET'])],
  ['/api/auth/login', new Set(['POST'])],
  ['/api/forum/queries', new Set(['POST'])],
  ['/api/forum/answers', new Set(['POST'])]
]);

const FORUM_AUTH_ROUTES = new Set([
  '/api/forum/queries',
  '/api/forum/answers'
]);

const GOOGLE_OAUTH_TOKEN_HOSTS = new Set([
  'oauth2.googleapis.com',
  'www.googleapis.com'
]);

const WIF_PROVIDER_RE = /^projects\/\d+\/locations\/[a-z0-9-]+\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/i;
const SERVICE_ACCOUNT_EMAIL_RE = /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/i;
const JWT_TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const ID_TOKEN_CACHE = new Map();
const INFLIGHT_TOKEN_PROMISES = new Map();

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function validateAndParseIdTokenExpiry(jwtToken, expectedAudience) {
  const token = String(jwtToken || '').trim();
  if (!JWT_TOKEN_RE.test(token)) {
    throw Object.assign(new Error('Invalid Cloud Run invocation token format.'), {
      status: 503,
      code: 'backend-auth-unavailable'
    });
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch (_) {
    throw Object.assign(new Error('Invalid Cloud Run invocation token payload.'), {
      status: 503,
      code: 'backend-auth-unavailable'
    });
  }
  if (!payload || typeof payload !== 'object' || !Number.isFinite(payload.exp)) {
    throw Object.assign(new Error('Cloud Run invocation token is missing expiry.'), {
      status: 503,
      code: 'backend-auth-unavailable'
    });
  }
  const expiresAtMs = payload.exp * 1000;
  if (expiresAtMs <= Date.now() + 5_000) {
    throw Object.assign(new Error('Received an already-expired Cloud Run invocation token.'), {
      status: 503,
      code: 'backend-auth-unavailable'
    });
  }
  if (payload.aud !== undefined && payload.aud !== expectedAudience) {
    throw Object.assign(new Error('Cloud Run invocation token audience mismatch.'), {
      status: 503,
      code: 'backend-auth-unavailable'
    });
  }
  return expiresAtMs;
}

function getCachedIdToken(cacheKey) {
  const entry = ID_TOKEN_CACHE.get(cacheKey);
  if (entry && entry.token && entry.expiresAtMs - 60_000 > Date.now()) {
    return entry.token;
  }
  if (entry) ID_TOKEN_CACHE.delete(cacheKey);
  return null;
}

function setCachedIdToken(cacheKey, token, expiresAtMs) {
  if (ID_TOKEN_CACHE.size > 32) ID_TOKEN_CACHE.clear();
  ID_TOKEN_CACHE.set(cacheKey, { token, expiresAtMs });
}

function runCoalescedTokenFetch(cacheKey, factory) {
  const cached = getCachedIdToken(cacheKey);
  if (cached) return Promise.resolve(cached);

  const existingPromise = INFLIGHT_TOKEN_PROMISES.get(cacheKey);
  if (existingPromise) return existingPromise;

  const promise = (async () => {
    try {
      return await factory();
    } finally {
      if (INFLIGHT_TOKEN_PROMISES.get(cacheKey) === promise) {
        INFLIGHT_TOKEN_PROMISES.delete(cacheKey);
      }
    }
  })();
  INFLIGHT_TOKEN_PROMISES.set(cacheKey, promise);
  return promise;
}

function resolveInvokerMode(env = process.env) {
  const explicit = String(env.PORTAL_CLOUD_RUN_INVOKER_MODE || '').trim().toLowerCase();
  if (explicit) {
    if (!['wif', 'sa-json', 'optional', 'none'].includes(explicit)) {
      throw Object.assign(new Error('PORTAL_CLOUD_RUN_INVOKER_MODE is invalid.'), {
        status: 503,
        code: 'backend-unconfigured'
      });
    }
    return explicit;
  }
  if (env.GCP_WIF_PROVIDER || env.GCP_SERVICE_ACCOUNT_EMAIL) return 'wif';
  if (env.PORTAL_CLOUD_RUN_INVOKER_SA_JSON) return 'sa-json';
  return 'optional';
}

async function fetchIdTokenViaWif(req, backendOrigin, env = process.env) {
  const wifProvider = String(env.GCP_WIF_PROVIDER || '').trim().replace(/^\/+/, '');
  const serviceAccount = String(env.GCP_SERVICE_ACCOUNT_EMAIL || '').trim();
  const oidcToken = String(
    (req && req.headers && req.headers['x-vercel-oidc-token']) ||
    env.VERCEL_OIDC_TOKEN ||
    ''
  ).trim();

  if (!wifProvider || !serviceAccount || !oidcToken) {
    throw Object.assign(new Error('Cloud Run WIF invoker credentials are not configured.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }
  if (!WIF_PROVIDER_RE.test(wifProvider) || !SERVICE_ACCOUNT_EMAIL_RE.test(serviceAccount)) {
    throw Object.assign(new Error('Cloud Run WIF provider or service account email format is invalid.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }
  if (!JWT_TOKEN_RE.test(oidcToken) || oidcToken.length > 8192) {
    throw Object.assign(new Error('Malformed Vercel OIDC token.'), {
      status: 503,
      code: 'backend-auth-unavailable'
    });
  }

  const cacheKey = `wif:${backendOrigin}:${wifProvider}:${serviceAccount}`;
  return runCoalescedTokenFetch(cacheKey, async () => {
    const stsRes = await fetch('https://sts.googleapis.com/v1/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        audience: `//iam.googleapis.com/${wifProvider}`,
        grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
        requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
        scope: 'https://www.googleapis.com/auth/cloud-platform',
        subjectToken: oidcToken,
        subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt'
      }),
      signal: AbortSignal.timeout(8000)
    });
    let stsBody = null;
    try { stsBody = await stsRes.json(); } catch (_) {}
    if (!stsRes.ok || !stsBody || typeof stsBody.access_token !== 'string' || !stsBody.access_token) {
      throw Object.assign(new Error('Failed to authenticate Cloud Run proxy via workload identity.'), {
        status: 503,
        code: 'backend-auth-unavailable'
      });
    }

    const iamRes = await fetch(
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(serviceAccount)}:generateIdToken`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${stsBody.access_token}`
        },
        body: JSON.stringify({
          audience: backendOrigin,
          includeEmail: true
        }),
        signal: AbortSignal.timeout(8000)
      }
    );
    let iamBody = null;
    try { iamBody = await iamRes.json(); } catch (_) {}
    if (!iamRes.ok || !iamBody || typeof iamBody.token !== 'string' || !iamBody.token) {
      throw Object.assign(new Error('Failed to mint Cloud Run invocation token.'), {
        status: 503,
        code: 'backend-auth-unavailable'
      });
    }

    const expiresAtMs = validateAndParseIdTokenExpiry(iamBody.token, backendOrigin);
    setCachedIdToken(cacheKey, iamBody.token, expiresAtMs);
    return iamBody.token;
  });
}

async function fetchIdTokenViaServiceAccount(backendOrigin, env = process.env) {
  const rawJson = String(env.PORTAL_CLOUD_RUN_INVOKER_SA_JSON || '').trim();
  if (!rawJson) {
    throw Object.assign(new Error('Cloud Run service account invoker credentials are not configured.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }
  let sa;
  try {
    sa = JSON.parse(rawJson);
  } catch (_) {
    throw Object.assign(new Error('PORTAL_CLOUD_RUN_INVOKER_SA_JSON is invalid JSON.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }
  if (!sa || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string') {
    throw Object.assign(new Error('PORTAL_CLOUD_RUN_INVOKER_SA_JSON is missing required fields.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }
  if (!SERVICE_ACCOUNT_EMAIL_RE.test(sa.client_email.trim())) {
    throw Object.assign(new Error('PORTAL_CLOUD_RUN_INVOKER_SA_JSON client_email is invalid.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }

  const tokenUri = String(sa.token_uri || 'https://oauth2.googleapis.com/token').trim();
  let parsedTokenUri;
  try {
    parsedTokenUri = new URL(tokenUri);
  } catch (_) {
    throw Object.assign(new Error('Cloud Run invoker token_uri is invalid.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }
  if (parsedTokenUri.protocol !== 'https:' || !GOOGLE_OAUTH_TOKEN_HOSTS.has(parsedTokenUri.hostname.toLowerCase())) {
    throw Object.assign(new Error('Cloud Run invoker token_uri must target a Google HTTPS OAuth endpoint.'), {
      status: 503,
      code: 'backend-unconfigured'
    });
  }

  const cacheKey = `sa:${backendOrigin}:${sa.client_email}`;
  return runCoalescedTokenFetch(cacheKey, async () => {
    let assertion;
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const claimB64 = base64UrlEncode(JSON.stringify({
        iss: sa.client_email,
        sub: sa.client_email,
        aud: parsedTokenUri.href,
        target_audience: backendOrigin,
        iat: nowSec,
        exp: nowSec + 3600
      }));
      const signingInput = `${headerB64}.${claimB64}`;
      const signature = crypto.createSign('RSA-SHA256').update(signingInput).sign(sa.private_key);
      assertion = `${signingInput}.${base64UrlEncode(signature)}`;
    } catch (_) {
      throw Object.assign(new Error('Failed to sign Cloud Run invoker assertion.'), {
        status: 503,
        code: 'backend-unconfigured'
      });
    }

    const form = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    });
    const tokenRes = await fetch(parsedTokenUri.href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal: AbortSignal.timeout(8000)
    });
    let tokenBody = null;
    try { tokenBody = await tokenRes.json(); } catch (_) {}
    if (!tokenRes.ok || !tokenBody || typeof tokenBody.id_token !== 'string' || !tokenBody.id_token) {
      throw Object.assign(new Error('Failed to exchange Cloud Run invocation token.'), {
        status: 503,
        code: 'backend-auth-unavailable'
      });
    }

    const expiresAtMs = validateAndParseIdTokenExpiry(tokenBody.id_token, backendOrigin);
    setCachedIdToken(cacheKey, tokenBody.id_token, expiresAtMs);
    return tokenBody.id_token;
  });
}

async function resolveCloudRunIdToken(req, backendOrigin, env = process.env) {
  const mode = resolveInvokerMode(env);
  if (mode === 'optional' || mode === 'none') return null;
  if (mode === 'wif') return fetchIdTokenViaWif(req, backendOrigin, env);
  return fetchIdTokenViaServiceAccount(backendOrigin, env);
}

function resolveTargetBackendUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) {
    throw Object.assign(new Error('PORTAL_BACKEND_URL is not configured.'), { status: 503 });
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch (_) {
    throw Object.assign(new Error('PORTAL_BACKEND_URL is invalid.'), { status: 503 });
  }
  if (parsed.protocol !== 'https:') {
    throw Object.assign(new Error('PORTAL_BACKEND_URL must use HTTPS.'), { status: 503 });
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('PORTAL_BACKEND_URL must not contain credentials.'), { status: 503 });
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
    throw Object.assign(new Error('PORTAL_BACKEND_URL must target a remote HTTPS backend.'), { status: 503 });
  }
  return parsed.origin;
}

function sendJson(res, status, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

function readRawBody(req, maxBytes = 16 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return Promise.resolve(req.body);
    return Promise.resolve(JSON.stringify(req.body));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        if (typeof req.destroy === 'function') req.destroy();
        reject(Object.assign(new Error('Payload too large.'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', () => {
      if (settled) return;
      settled = true;
      reject(Object.assign(new Error('Failed to read request body.'), { status: 400 }));
    });
  });
}

module.exports = async function handler(req, res) {
  const pathname = new URL(req.url || '/', 'https://localhost').pathname.replace(/\/+$/, '');
  const allowedMethods = ALLOWED_ROUTES.get(pathname);
  if (!allowedMethods) {
    sendJson(res, 404, { error: { code: 'not-found', message: 'Endpoint not found.' } });
    return;
  }
  if (!allowedMethods.has(req.method)) {
    sendJson(res, 405, { error: { code: 'method-not-allowed', message: 'Method not allowed.' } });
    return;
  }

  let backendOrigin;
  try {
    backendOrigin = resolveTargetBackendUrl(process.env.PORTAL_BACKEND_URL);
  } catch (err) {
    sendJson(res, err.status || 503, { error: { code: 'backend-unconfigured', message: err.message } });
    return;
  }

  let cloudRunIdToken = null;
  try {
    cloudRunIdToken = await resolveCloudRunIdToken(req, backendOrigin, process.env);
  } catch (err) {
    sendJson(res, err.status || 503, {
      error: {
        code: err.code || 'backend-auth-unavailable',
        message: 'Authentication backend credentials are unavailable.'
      }
    });
    return;
  }

  let bodyText = '';
  if (req.method === 'POST') {
    try {
      bodyText = await readRawBody(req);
    } catch (err) {
      sendJson(res, err.status || 400, { error: { code: 'invalid-request', message: err.message } });
      return;
    }
  }

  const upstreamHeaders = {
    Accept: 'application/json',
    'X-Request-Id': crypto.randomUUID()
  };
  if (req.headers['content-type']) upstreamHeaders['Content-Type'] = String(req.headers['content-type']);
  if (FORUM_AUTH_ROUTES.has(pathname) && req.headers.authorization) {
    upstreamHeaders.Authorization = String(req.headers.authorization);
  }
  if (cloudRunIdToken) upstreamHeaders['X-Serverless-Authorization'] = `Bearer ${cloudRunIdToken}`;
  if (req.headers.origin) upstreamHeaders.Origin = String(req.headers.origin);
  if (req.headers['x-vercel-forwarded-for']) {
    upstreamHeaders['X-Forwarded-For'] = String(req.headers['x-vercel-forwarded-for']);
  } else if (req.headers['x-real-ip']) {
    upstreamHeaders['X-Forwarded-For'] = String(req.headers['x-real-ip']);
  } else if (req.headers['x-forwarded-for']) {
    const hops = String(req.headers['x-forwarded-for']).split(',').map((item) => item.trim()).filter(Boolean);
    if (hops.length) upstreamHeaders['X-Forwarded-For'] = hops[hops.length - 1];
  }
  if (process.env.PORTAL_PROXY_SHARED_SECRET) {
    upstreamHeaders['X-Portal-Proxy-Secret'] = String(process.env.PORTAL_PROXY_SHARED_SECRET);
  }

  try {
    const upstream = await fetch(`${backendOrigin}${pathname}`, {
      method: req.method,
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(15000),
      ...(req.method === 'POST' ? { body: bodyText } : {})
    });
    const text = await upstream.text();
    let parsedJson = null;
    try {
      parsedJson = text ? JSON.parse(text) : null;
    } catch (_) {
      parsedJson = null;
    }
    if (!parsedJson || typeof parsedJson !== 'object') {
      const sanitizedStatus = upstream.status >= 400 ? upstream.status : 502;
      const sanitizedCode = sanitizedStatus === 401 || sanitizedStatus === 403
        ? 'backend-auth-unavailable'
        : sanitizedStatus >= 500
          ? 'backend-unavailable'
          : 'auth/broker-error';
      sendJson(res, sanitizedStatus, {
        error: {
          code: sanitizedCode,
          message: 'Authentication backend returned an invalid response.'
        }
      });
      return;
    }
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const retryAfter = upstream.headers.get('retry-after');
    if (retryAfter) res.setHeader('Retry-After', retryAfter);
    res.end(text);
  } catch (_) {
    sendJson(res, 502, { error: { code: 'backend-unavailable', message: 'Authentication backend is temporarily unavailable.' } });
  }
};

module.exports.__resetTokenCacheForTests = () => {
  ID_TOKEN_CACHE.clear();
  INFLIGHT_TOKEN_PROMISES.clear();
};
