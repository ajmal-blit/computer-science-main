'use strict';

// Creates or removes one synthetic student in the local demo emulators only.
// The password is read from the process environment and is never printed or saved.
const assert = require('node:assert/strict');

const PROJECT_ID = 'demo-cs-dept-local';
const REG_NO = 'GVAZSCS998';
const EMAIL = `${REG_NO.toLowerCase()}@${PROJECT_ID}.test`;
const STUDENT_NAME = 'Synthetic Browser Student';
const AUTH_HOST = '127.0.0.1:9099';
const DATABASE_HOST = '127.0.0.1:9000';
const DATABASE_NAMESPACE = `${PROJECT_ID}-default-rtdb`;
const AUTH_BASE = `http://${AUTH_HOST}`;
const DATABASE_BASE = `http://${DATABASE_HOST}`;
const DATABASE_URL = `${DATABASE_BASE}/?ns=${DATABASE_NAMESPACE}`;
const API_KEY = 'demo-api-key';

function assertEmulatorEnvironment() {
  const expected = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIREBASE_DATABASE_EMULATOR_HOST: DATABASE_HOST,
    FIREBASE_DATABASE_URL: DATABASE_URL
  };
  for (const [key, value] of Object.entries(expected)) {
    if (process.env[key] !== value) {
      throw new Error(`${key} must explicitly equal the approved local emulator value.`);
    }
  }
}

function checkedUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || ![9000, 9099].includes(Number(url.port))) {
    throw new Error('Refusing a non-loopback Firebase endpoint.');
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
  assert.equal(result.status, expected, `${action} (HTTP ${result.status}; ${result.body?.error || 'unexpected response'})`);
}

function authUrl(method) {
  return `${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:${method}?key=${API_KEY}&useEmulator=true`;
}

function databaseUrl(pathName, credential) {
  const url = checkedUrl(`${DATABASE_BASE}/${pathName}.json`);
  url.searchParams.set('ns', DATABASE_NAMESPACE);
  if (credential === 'owner') url.searchParams.set('access_token', 'owner');
  else if (credential) url.searchParams.set('auth', credential);
  return url.href;
}

async function removeDatabasePath(pathName) {
  const result = await requestJson(databaseUrl(pathName, 'owner'), { method: 'DELETE' });
  assertStatus(result, 200, `delete emulator path ${pathName}`);
}

async function createFixture(password) {
  const studentPath = `globalStudentDB/${REG_NO}`;
  let uid = null;
  let idToken = null;
  let mappingCreated = false;
  let studentRecordCreated = false;

  const recordCollision = await requestJson(databaseUrl(studentPath, 'owner'));
  assertStatus(recordCollision, 200, 'check synthetic student path');
  assert.equal(recordCollision.body, null, 'synthetic student path must be empty');

  try {
    const created = await requestJson(authUrl('signUp'), {
      method: 'POST',
      body: JSON.stringify({ email: EMAIL, password, returnSecureToken: true })
    });
    assertStatus(created, 200, 'create synthetic Auth user');
    uid = created.body?.localId || null;
    idToken = created.body?.idToken || null;
    assert.ok(uid && idToken, 'Auth Emulator must return a UID and ID token');

    // Recheck the UID-specific path before writing so nothing is overwritten.
    const uidMappingPath = `authUsers/${uid}`;
    const uidMappingCollision = await requestJson(databaseUrl(uidMappingPath, 'owner'));
    assertStatus(uidMappingCollision, 200, 'check synthetic UID mapping path');
    assert.equal(uidMappingCollision.body, null, 'synthetic UID mapping path must be empty');

    mappingCreated = true;
    const mapping = await requestJson(databaseUrl(uidMappingPath, 'owner'), {
      method: 'PUT',
      body: JSON.stringify({ regNo: REG_NO, name: STUDENT_NAME, role: 'student', testFixture: true })
    });
    assertStatus(mapping, 200, 'write synthetic trusted UID mapping');

    studentRecordCreated = true;
    const record = await requestJson(databaseUrl(studentPath, 'owner'), {
      method: 'PUT',
      body: JSON.stringify({ name: STUDENT_NAME, role: 'student', testFixture: true })
    });
    assertStatus(record, 200, 'write synthetic student record');
  } catch (error) {
    // Best-effort rollback is limited to objects created in this operation.
    if (studentRecordCreated) await removeDatabasePath(studentPath).catch(() => {});
    if (mappingCreated && uid) await removeDatabasePath(`authUsers/${uid}`).catch(() => {});
    if (uid && idToken) {
      await requestJson(authUrl('delete'), {
        method: 'POST', body: JSON.stringify({ idToken })
      }).catch(() => {});
    }
    throw error;
  }

  console.log(`Created local synthetic student fixture for ${REG_NO} (${EMAIL}). Password was not printed or stored.`);
}

async function cleanupFixture(password) {
  const signedIn = await requestJson(authUrl('signInWithPassword'), {
    method: 'POST',
    body: JSON.stringify({ email: EMAIL, password, returnSecureToken: true })
  });
  assertStatus(signedIn, 200, 'sign in to the synthetic fixture before cleanup');
  const uid = signedIn.body?.localId || signedIn.body?.userId;
  const idToken = signedIn.body?.idToken;
  assert.ok(uid && idToken, 'Auth Emulator must return the synthetic UID and ID token');

  const mappingResult = await requestJson(databaseUrl(`authUsers/${uid}`, idToken));
  assertStatus(mappingResult, 200, 'verify synthetic fixture mapping before cleanup');
  const mapping = mappingResult.body;
  if (mapping !== null) {
    assert.ok(
      mapping && mapping.regNo === REG_NO && mapping.name === STUDENT_NAME &&
        mapping.role === 'student' && mapping.testFixture === true,
      'refusing cleanup because the signed-in account does not match this synthetic fixture'
    );
  }

  await removeDatabasePath(`authUsers/${uid}`);
  await removeDatabasePath(`globalStudentDB/${REG_NO}`);
  const deleted = await requestJson(authUrl('delete'), {
    method: 'POST', body: JSON.stringify({ idToken })
  });
  assertStatus(deleted, 200, 'delete synthetic Auth user');
  console.log(`Removed local synthetic student fixture ${REG_NO} (${EMAIL}). Password was not printed or stored.`);
}

async function main() {
  assertEmulatorEnvironment();
  const action = process.argv[2];
  if (!['create', 'cleanup'].includes(action)) {
    throw new Error('Usage: node scripts/synthetic-browser-fixture.cjs <create|cleanup>');
  }
  const password = process.env.CS_SYNTHETIC_BROWSER_PASSWORD;
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    throw new Error('CS_SYNTHETIC_BROWSER_PASSWORD must be set locally to a 6–128 character synthetic password.');
  }
  if (action === 'create') await createFixture(password);
  else await cleanupFixture(password);
}

main().catch((error) => {
  console.error(`Synthetic browser fixture failed: ${error && error.message ? error.message : 'unknown failure'}`);
  process.exitCode = 1;
});
