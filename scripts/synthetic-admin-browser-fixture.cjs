'use strict';

// Opt-in local Auth + Realtime Database fixture. Importing this module performs no I/O.
// The password exists only in memory/request bodies; it is never printed or persisted.
const assert = require('node:assert/strict');

const PROJECT_ID = 'demo-cs-dept-local';
const PRODUCTION_PROJECT_ID = 'cs-database-42dd0';
const REG_NO = 'GVAZSCS997';
const EMAIL = `${REG_NO.toLowerCase()}@${PROJECT_ID}.test`;
const ADMIN_NAME = 'Synthetic Browser Administrator';
const FIXTURE_MARKER = 'synthetic-admin-browser-fixture';
const AUTH_HOST = '127.0.0.1:9099';
const DATABASE_HOST = '127.0.0.1:9000';
const DATABASE_NAMESPACE = `${PROJECT_ID}-default-rtdb`;
const AUTH_BASE = `http://${AUTH_HOST}`;
const DATABASE_BASE = `http://${DATABASE_HOST}`;
const DATABASE_URL = `${DATABASE_BASE}/?ns=${DATABASE_NAMESPACE}`;
const API_KEY = 'demo-api-key';

const FIXTURE = Object.freeze({
  projectId: PROJECT_ID,
  regNo: REG_NO,
  email: EMAIL,
  name: ADMIN_NAME,
  role: 'admin',
  marker: FIXTURE_MARKER,
  databaseNamespace: DATABASE_NAMESPACE
});

function validateEnvironment(env = process.env) {
  if (env.FIREBASE_PROJECT_ID === PRODUCTION_PROJECT_ID) {
    throw new Error('Production Firebase project is forbidden.');
  }

  const expected = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIREBASE_DATABASE_EMULATOR_HOST: DATABASE_HOST,
    FIREBASE_DATABASE_URL: DATABASE_URL
  };
  for (const [key, value] of Object.entries(expected)) {
    if (env[key] !== value) throw new Error(`${key} must explicitly equal the approved emulator value.`);
  }

  for (const key of ['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'FIREBASE_CONFIG', 'FIREBASE_TOKEN']) {
    if (env[key]) throw new Error(`Remove ${key}; implicit credentials and project overrides are forbidden.`);
  }
  return true;
}

function checkedUrl(value) {
  const url = new URL(value);
  const validPort = (url.port === '9099' && url.pathname.startsWith('/identitytoolkit.googleapis.com/')) ||
    (url.port === '9000' && url.pathname.endsWith('.json'));
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !validPort) {
    throw new Error('Refusing a non-approved emulator endpoint.');
  }
  return url;
}

async function requestJson(value, options = {}) {
  const url = checkedUrl(value);
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) {}
  return { status: response.status, body };
}

function assertStatus(result, expected, action) {
  assert.equal(result.status, expected, `${action} (HTTP ${result.status})`);
}

function authUrl(method) {
  return `${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:${method}?key=${API_KEY}&useEmulator=true`;
}

function databaseUrl(pathName, credential) {
  const encodedPath = pathName.split('/').map(encodeURIComponent).join('/');
  const url = checkedUrl(`${DATABASE_BASE}/${encodedPath}.json`);
  url.searchParams.set('ns', DATABASE_NAMESPACE);
  if (credential === 'owner') url.searchParams.set('access_token', 'owner');
  else if (credential) url.searchParams.set('auth', credential);
  return url.href;
}

function isExpectedMapping(mapping) {
  return Boolean(mapping && mapping.regNo === REG_NO && mapping.name === ADMIN_NAME &&
    mapping.role === 'admin' && mapping.testFixture === FIXTURE_MARKER);
}

async function readWithOwner(request, pathName) {
  const result = await request(databaseUrl(pathName, 'owner'));
  assertStatus(result, 200, 'read emulator fixture path');
  return result.body;
}

async function removeMapping(request, uid) {
  const result = await request(databaseUrl(`authUsers/${uid}`, 'owner'), { method: 'DELETE' });
  assertStatus(result, 200, 'delete synthetic admin UID mapping');
}

async function deleteAuthUser(request, idToken) {
  const result = await request(authUrl('delete'), {
    method: 'POST', body: JSON.stringify({ idToken })
  });
  assertStatus(result, 200, 'delete synthetic admin Auth user');
}

async function createFixture({ password, env = process.env, request = requestJson, log = console.log }) {
  validateEnvironment(env);
  const existingMappings = await readWithOwner(request, 'authUsers');
  if (existingMappings && Object.values(existingMappings).some((mapping) => mapping?.regNo === REG_NO)) {
    throw new Error('A mapping for the synthetic admin registration already exists; refusing to overwrite it.');
  }
  const existingRecord = await readWithOwner(request, `globalStudentDB/${REG_NO}`);
  if (existingRecord !== null) {
    throw new Error('The synthetic admin student path is occupied; refusing to overwrite it.');
  }

  let uid = null;
  let idToken = null;
  let mappingWriteAttempted = false;
  try {
    const created = await request(authUrl('signUp'), {
      method: 'POST',
      body: JSON.stringify({ email: EMAIL, password, returnSecureToken: true })
    });
    if (created.status !== 200) {
      throw new Error(`Auth Emulator refused synthetic account creation (HTTP ${created.status}); an identity may already exist.`);
    }
    uid = created.body?.localId || null;
    idToken = created.body?.idToken || null;
    assert.ok(uid && idToken, 'Auth Emulator did not return the expected synthetic identity.');

    const mappingPath = `authUsers/${uid}`;
    const existingUidMapping = await readWithOwner(request, mappingPath);
    if (existingUidMapping !== null) {
      throw new Error('The Auth UID mapping path is occupied; refusing to overwrite it.');
    }

    mappingWriteAttempted = true;
    const written = await request(databaseUrl(mappingPath, 'owner'), {
      method: 'PUT',
      body: JSON.stringify({
        regNo: REG_NO,
        name: ADMIN_NAME,
        role: 'admin',
        testFixture: FIXTURE_MARKER
      })
    });
    assertStatus(written, 200, 'write synthetic admin UID mapping');

    // The real dashboard reads the collection root; verify the same admin rule path.
    const dashboardRead = await request(databaseUrl('globalStudentDB', idToken));
    assertStatus(dashboardRead, 200, 'verify synthetic admin dashboard root read');
    log(`Created synthetic admin fixture ${REG_NO} successfully.`);
  } catch (error) {
    if (mappingWriteAttempted && uid) await removeMapping(request, uid).catch(() => {});
    if (uid && idToken) await deleteAuthUser(request, idToken).catch(() => {});
    throw error;
  }
}

async function cleanupFixture({ password, env = process.env, request = requestJson, log = console.log }) {
  validateEnvironment(env);
  const signedIn = await request(authUrl('signInWithPassword'), {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password, returnSecureToken: true })
  });
  if (signedIn.status !== 200) {
    throw new Error(`Could not authenticate the exact synthetic admin fixture for cleanup (HTTP ${signedIn.status}).`);
  }
  const uid = signedIn.body?.localId || signedIn.body?.userId;
  const idToken = signedIn.body?.idToken;
  assert.ok(uid && idToken, 'Auth Emulator did not return the synthetic admin identity.');

  const mappingResult = await request(databaseUrl(`authUsers/${uid}`, idToken));
  assertStatus(mappingResult, 200, 'verify synthetic admin UID mapping');
  if (!isExpectedMapping(mappingResult.body)) {
    throw new Error('UID mapping does not match the synthetic admin fixture; refusing cleanup.');
  }

  // The fixture deliberately creates no globalStudentDB record. Never delete one here.
  const record = await request(databaseUrl(`globalStudentDB/${REG_NO}`, idToken));
  assertStatus(record, 200, 'verify no unrelated record occupies the fixture registration path');
  if (record.body !== null) {
    throw new Error('A database record exists at the fixture path but is not owned by this fixture; refusing cleanup.');
  }

  await removeMapping(request, uid);
  await deleteAuthUser(request, idToken);
  log(`Cleaned up synthetic admin fixture ${REG_NO} successfully.`);
}

async function runAction(action, options = {}) {
  const env = options.env || process.env;
  validateEnvironment(env);
  if (action !== 'create' && action !== 'cleanup') {
    throw new Error('Usage: node scripts/synthetic-admin-browser-fixture.cjs <create|cleanup>');
  }
  const password = options.password ?? env.CS_SYNTHETIC_ADMIN_PASSWORD;
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    throw new Error('CS_SYNTHETIC_ADMIN_PASSWORD must be set locally to a 6-128 character synthetic password.');
  }
  const fixtureOptions = { password, env, request: options.request || requestJson, log: options.log || console.log };
  if (action === 'create') return createFixture(fixtureOptions);
  return cleanupFixture(fixtureOptions);
}

if (require.main === module) {
  runAction(process.argv[2]).catch((error) => {
    // Errors are intentionally sanitized; never echo request bodies or credentials.
    console.error(`Synthetic admin fixture failed: ${error && error.message ? error.message : 'unknown failure'}`);
    process.exitCode = 1;
  });
}

module.exports = {
  FIXTURE,
  validateEnvironment,
  checkedUrl,
  databaseUrl,
  isExpectedMapping,
  createFixture,
  cleanupFixture,
  runAction
};
