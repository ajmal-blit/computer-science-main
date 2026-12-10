'use strict';

const crypto = require('node:crypto');
const {
  PRODUCTION_PROJECT_ID,
  STAGING_PROJECT_ID,
  STAGING_DATABASE_URL,
  loadServiceAccountFromEnv
} = require('./config.cjs');

const SECURE_TOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const GOOGLE_OAUTH_HOSTS = new Set(['oauth2.googleapis.com', 'www.googleapis.com']);

function resolveClientServiceAccount(config) {
  if (config.serviceAccountJson && config.serviceAccountJson.private_key) {
    if (
      (config.mode === 'local-staging' || config.projectId === STAGING_PROJECT_ID) &&
      config.serviceAccountJson.project_id === PRODUCTION_PROJECT_ID
    ) {
      throw Object.assign(new Error('Production service account credentials are strictly forbidden in staging.'), {
        code: 'ERR_UNSAFE_FIREBASE_ENV'
      });
    }
    return config.serviceAccountJson;
  }
  const credPath = String(config.credentialsPath || '').trim();
  if (credPath) {
    const loaded = loadServiceAccountFromEnv(
      { GOOGLE_APPLICATION_CREDENTIALS: credPath },
      config.projectId,
      { forbidProduction: config.mode === 'local-staging' || config.projectId !== PRODUCTION_PROJECT_ID }
    );
    return loaded.serviceAccountJson;
  }
  return null;
}

function createFirebaseRestClient(config) {
  if (config.mode === 'local-staging') {
    if (config.projectId !== STAGING_PROJECT_ID || String(config.databaseUrl || '').includes(PRODUCTION_PROJECT_ID)) {
      throw Object.assign(new Error(`Local staging client requires ${STAGING_PROJECT_ID}.`), { code: 'ERR_UNSAFE_FIREBASE_ENV' });
    }
    if (new URL(config.databaseUrl).origin !== STAGING_DATABASE_URL) {
      throw Object.assign(new Error(`Local staging client requires ${STAGING_DATABASE_URL}.`), { code: 'ERR_UNSAFE_FIREBASE_ENV' });
    }
  }
  const serviceAccountJson = resolveClientServiceAccount(config);
  if (config.mode === 'local-staging' && (!serviceAccountJson || !serviceAccountJson.private_key)) {
    throw Object.assign(
      new Error(
        `Staging service account credentials are required for ${STAGING_PROJECT_ID}. Set GOOGLE_APPLICATION_CREDENTIALS outside the repository.`
      ),
      { code: 'ERR_MISSING_STAGING_ADC' }
    );
  }

  let cachedCerts = null;
  let certsExpireAtMs = 0;
  let cachedAccessToken = null;
  let accessTokenExpireAtMs = 0;
  const localLocks = new Map();

  async function withKeyLock(key, fn) {
    const previous = localLocks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    const chain = previous.then(() => current);
    localLocks.set(key, chain);
    try {
      await previous;
      return await fn();
    } finally {
      release();
      if (localLocks.get(key) === chain) localLocks.delete(key);
    }
  }

  function buildDatabaseUrl(pathName, queryParams = {}, accessToken = null) {
    const url = new URL(config.databaseUrl);
    const basePath = url.pathname.replace(/\/+$/, '');
    const clean = String(pathName || '').replace(/^\/+|\/+$/g, '');
    const encoded = clean ? clean.split('/').map(encodeURIComponent).join('/') : '';
    url.pathname = encoded ? `${basePath}/${encoded}.json` : `${basePath}/.json`;
    if (accessToken) url.searchParams.set('access_token', accessToken);
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    return url.href;
  }

  async function getAdminAccessToken() {
    if (config.mode === 'emulator') return 'owner';
    const nowMs = Date.now();
    if (cachedAccessToken && nowMs < accessTokenExpireAtMs - 60_000) {
      return cachedAccessToken;
    }

    if (serviceAccountJson && serviceAccountJson.private_key) {
      const tokenUri = String(serviceAccountJson.token_uri || 'https://oauth2.googleapis.com/token').trim();
      const parsedTokenUri = new URL(tokenUri);
      if (parsedTokenUri.protocol !== 'https:' || !GOOGLE_OAUTH_HOSTS.has(parsedTokenUri.hostname.toLowerCase())) {
        throw Object.assign(new Error('Service account token_uri must target a Google HTTPS OAuth endpoint.'), {
          code: 'ERR_INVALID_STAGING_CREDENTIAL'
        });
      }
      const iat = Math.floor(nowMs / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({
        iss: serviceAccountJson.client_email,
        scope: [
          'https://www.googleapis.com/auth/firebase.database',
          'https://www.googleapis.com/auth/userinfo.email',
          'https://www.googleapis.com/auth/identitytoolkit'
        ].join(' '),
        aud: parsedTokenUri.href,
        iat,
        exp: iat + 3600
      })).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${header}.${payload}`);
      const assertion = `${header}.${payload}.${signer.sign(serviceAccountJson.private_key, 'base64url')}`;
      const res = await fetch(parsedTokenUri.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion
        }).toString()
      });
      if (!res.ok) throw new Error(`OAuth2 token exchange failed (HTTP ${res.status}).`);
      const body = await res.json();
      cachedAccessToken = body.access_token;
      accessTokenExpireAtMs = nowMs + (Number(body.expires_in) || 3600) * 1000;
      return cachedAccessToken;
    }

    if (config.mode === 'local-staging') {
      throw Object.assign(
        new Error(
          `Staging service account credentials are required for ${STAGING_PROJECT_ID}. Set GOOGLE_APPLICATION_CREDENTIALS outside the repository.`
        ),
        { code: 'ERR_MISSING_STAGING_ADC' }
      );
    }

    const metaRes = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' } }
    );
    if (!metaRes.ok) throw new Error(`Metadata token fetch failed (HTTP ${metaRes.status}).`);
    const metaBody = await metaRes.json();
    cachedAccessToken = metaBody.access_token;
    accessTokenExpireAtMs = nowMs + (Number(metaBody.expires_in) || 3600) * 1000;
    return cachedAccessToken;
  }

  async function rtdbRequest(method, pathName, { body, headers = {}, query = {} } = {}) {
    const token = await getAdminAccessToken();
    const url = buildDatabaseUrl(pathName, query, token);
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch (_) {}
    return { status: res.status, headers: res.headers, body: parsed };
  }

  async function rtdbGet(pathName, query = {}) {
    const res = await rtdbRequest('GET', pathName, { query });
    if (res.status !== 200) throw new Error(`RTDB GET failed (HTTP ${res.status}).`);
    return res.body;
  }

  async function rtdbPut(pathName, value) {
    const res = await rtdbRequest('PUT', pathName, { body: value });
    if (res.status !== 200) throw new Error(`RTDB PUT failed (HTTP ${res.status}).`);
    return res.body;
  }

  async function rtdbPush(pathName, value) {
    const res = await rtdbRequest('POST', pathName, { body: value });
    if (res.status !== 200 || !res.body || !res.body.name) {
      throw new Error(`RTDB POST failed (HTTP ${res.status}).`);
    }
    return res.body.name;
  }

  async function rtdbDelete(pathName) {
    const res = await rtdbRequest('DELETE', pathName);
    if (res.status !== 200) throw new Error(`RTDB DELETE failed (HTTP ${res.status}).`);
  }

  async function rtdbCasTransaction(pathName, updateFn, maxRetries = 12) {
    return withKeyLock(pathName, async () => {
      for (let attempt = 0; attempt < maxRetries; attempt += 1) {
        const readRes = await rtdbRequest('GET', pathName, { headers: { 'X-Firebase-ETag': 'true' } });
        if (readRes.status !== 200) throw new Error(`RTDB CAS read failed (HTTP ${readRes.status}).`);
        const etag = readRes.headers.get('etag');
        const nextValue = updateFn(readRes.body);
        if (nextValue === undefined) {
          return { committed: false, value: readRes.body };
        }
        const writeRes = await rtdbRequest('PUT', pathName, {
          body: nextValue,
          headers: etag ? { 'If-Match': etag } : {}
        });
        if (writeRes.status === 200) {
          return { committed: true, value: writeRes.body };
        }
        if (writeRes.status !== 412) {
          throw new Error(`RTDB CAS write failed (HTTP ${writeRes.status}).`);
        }
      }
      throw new Error('RTDB transaction aborted after maximum contention retries.');
    });
  }

  async function getPublicCerts() {
    const nowMs = Date.now();
    if (cachedCerts && nowMs < certsExpireAtMs) return cachedCerts;
    const res = await fetch(SECURE_TOKEN_CERTS_URL);
    if (!res.ok) throw new Error(`Unable to load Google public certs (HTTP ${res.status}).`);
    const cacheControl = String(res.headers.get('cache-control') || '');
    const match = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = match ? Number(match[1]) : 300;
    cachedCerts = await res.json();
    certsExpireAtMs = nowMs + maxAgeSec * 1000;
    return cachedCerts;
  }

  async function verifyIdToken(idToken) {
    if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) {
      throw new Error('Missing or malformed ID token.');
    }
    const parts = idToken.split('.');
    if (parts.length !== 3) throw new Error('Malformed JWT format.');
    let header;
    let payload;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch (_) {
      throw new Error('Invalid JWT encoding.');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== config.projectId) throw new Error('Token audience mismatch.');
    if (payload.iss !== `https://securetoken.google.com/${config.projectId}`) {
      throw new Error('Token issuer mismatch.');
    }
    if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
      throw new Error('Token subject missing.');
    }
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      throw new Error('Token expired.');
    }
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
      throw new Error('Token issued-at invalid.');
    }

    if (config.mode === 'emulator') {
      const lookupUrl = `http://${config.authHost}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config.authApiKey)}`;
      const res = await fetch(lookupUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken })
      });
      if (!res.ok) throw new Error('Emulator rejected ID token.');
      const body = await res.json();
      const user = body && Array.isArray(body.users) ? body.users[0] : null;
      if (!user || user.localId !== payload.sub || user.disabled) {
        throw new Error('Token user does not match active emulator account.');
      }
      return { uid: user.localId, claims: payload };
    }

    if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
      throw new Error('Unsupported token signing algorithm.');
    }
    const certs = await getPublicCerts();
    const pem = certs[header.kid];
    if (!pem) throw new Error('Unknown signing key ID.');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const signature = Buffer.from(parts[2], 'base64url');
    if (!verifier.verify(pem, signature)) {
      throw new Error('Invalid ID token signature.');
    }
    return { uid: payload.sub, claims: payload };
  }

  async function createCustomToken(uid, claims = undefined) {
    if (typeof uid !== 'string' || !uid || uid.length > 128) {
      throw new Error('Invalid UID for custom token.');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const bodyObj = {
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: nowSec,
      exp: nowSec + 300,
      uid
    };
    if (claims && Object.keys(claims).length > 0) {
      bodyObj.claims = claims;
    }

    if (config.mode === 'emulator') {
      const issuer = `firebase-adminsdk-local@${config.projectId}.iam.gserviceaccount.com`;
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ iss: issuer, sub: issuer, ...bodyObj })).toString('base64url');
      return `${header}.${payload}.`;
    }

    if (serviceAccountJson && serviceAccountJson.private_key) {
      const issuer = serviceAccountJson.client_email;
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ iss: issuer, sub: issuer, ...bodyObj })).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${header}.${payload}`);
      return `${header}.${payload}.${signer.sign(serviceAccountJson.private_key, 'base64url')}`;
    }

    if (config.mode === 'local-staging') {
      throw Object.assign(
        new Error(`Staging service account credentials are required for ${STAGING_PROJECT_ID} custom token signing.`),
        { code: 'ERR_MISSING_STAGING_ADC' }
      );
    }

    const emailRes = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email',
      { headers: { 'Metadata-Flavor': 'Google' } }
    );
    if (!emailRes.ok) throw new Error('Unable to resolve service account email for custom token.');
    const serviceEmail = (await emailRes.text()).trim();
    const accessToken = await getAdminAccessToken();
    const unsignedPayload = JSON.stringify({ iss: serviceEmail, sub: serviceEmail, ...bodyObj });
    const signRes = await fetch(
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(serviceEmail)}:signJwt`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ payload: unsignedPayload })
      }
    );
    if (!signRes.ok) throw new Error(`IAM signJwt failed (HTTP ${signRes.status}).`);
    const signed = await signRes.json();
    return signed.signedJwt;
  }

  async function identityToolkitAdminRequest(endpointSuffix, body) {
    if (config.projectId === PRODUCTION_PROJECT_ID) {
      throw new Error('Identity Toolkit Admin calls are forbidden against production project.');
    }
    const accessToken = await getAdminAccessToken();
    const baseUrl = config.mode === 'emulator'
      ? `http://${config.authHost}/identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}`
      : `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}`;
    const res = await fetch(`${baseUrl}${endpointSuffix}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body || {})
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch (_) {}
    if (!res.ok) {
      const msg = (parsed && parsed.error && parsed.error.message) || `HTTP ${res.status}`;
      throw new Error(`Identity Toolkit Admin request failed: ${msg}`);
    }
    return parsed || {};
  }

  async function lookupAuthUserByEmail(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) return null;
    const body = await identityToolkitAdminRequest('/accounts:lookup', { email: [cleanEmail] });
    const user = body && Array.isArray(body.users) ? body.users[0] : null;
    return user ? { uid: user.localId, email: user.email, disabled: Boolean(user.disabled) } : null;
  }

  async function createAuthUser({ email, password, displayName, disabled = false }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const payload = {
      email: cleanEmail,
      password: String(password || ''),
      disabled: Boolean(disabled)
    };
    if (displayName) payload.displayName = String(displayName).slice(0, 100);
    const body = await identityToolkitAdminRequest('/accounts', payload);
    if (!body || !body.localId) {
      throw new Error('Identity Toolkit Admin user creation did not return localId.');
    }
    return { uid: body.localId, email: body.email || cleanEmail };
  }

  async function deleteAuthUser(uid) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) throw new Error('UID is required to delete Auth user.');
    await identityToolkitAdminRequest('/accounts:delete', { localId: cleanUid });
  }

  return {
    rtdbGet,
    rtdbPut,
    rtdbPush,
    rtdbDelete,
    rtdbCasTransaction,
    verifyIdToken,
    createCustomToken,
    lookupAuthUserByEmail,
    createAuthUser,
    deleteAuthUser
  };
}

module.exports = { createFirebaseRestClient };
