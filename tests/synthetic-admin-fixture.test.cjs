'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  FIXTURE,
  validateEnvironment,
  runAction
} = require('../scripts/synthetic-admin-browser-fixture.cjs');

const DATABASE_URL = 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb';

function validEnvironment(overrides = {}) {
  return {
    FIREBASE_PROJECT_ID: 'demo-cs-dept-local',
    GCLOUD_PROJECT: 'demo-cs-dept-local',
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
    FIREBASE_DATABASE_URL: DATABASE_URL,
    ...overrides
  };
}

function secretForTest() {
  return crypto.randomBytes(24).toString('base64url');
}

function createMockRequest(handler) {
  const calls = [];
  const request = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({
      method: options.method || 'GET',
      url: parsed,
      body: options.body ? JSON.parse(options.body) : null
    });
    return handler({ method: options.method || 'GET', url: parsed, body: options.body ? JSON.parse(options.body) : null });
  };
  return { calls, request };
}

function successCreateRequest({ duplicateMapping = false } = {}) {
  let signedUp = false;
  return createMockRequest(({ method, url }) => {
    if (url.port === '9099' && url.pathname.endsWith('/accounts:signUp')) {
      signedUp = true;
      return { status: 200, body: { localId: 'synthetic-admin-uid', idToken: 'synthetic-admin-id-token' } };
    }
    if (url.port === '9000' && url.pathname === '/authUsers.json') {
      return { status: 200, body: duplicateMapping ? { existing: { regNo: FIXTURE.regNo, role: 'student' } } : null };
    }
    if (url.port === '9000' && url.pathname === `/globalStudentDB/${FIXTURE.regNo}.json` && method === 'GET') {
      return { status: 200, body: null };
    }
    if (url.port === '9000' && url.pathname === '/authUsers/synthetic-admin-uid.json' && method === 'GET') {
      return { status: 200, body: null };
    }
    if (url.port === '9000' && url.pathname === '/authUsers/synthetic-admin-uid.json' && method === 'PUT') {
      return { status: 200, body: null };
    }
    if (url.port === '9000' && url.pathname === '/globalStudentDB.json' && method === 'GET' && signedUp) {
      return { status: 200, body: null };
    }
    return { status: 500, body: { error: 'unexpected mock request' } };
  });
}

test('accepts only the complete approved emulator configuration', () => {
  assert.equal(validateEnvironment(validEnvironment()), true);
  assert.equal(FIXTURE.projectId, 'demo-cs-dept-local');
  assert.equal(FIXTURE.regNo, 'GVAZSCS997');
  assert.equal(FIXTURE.email, 'gvazscs997@demo-cs-dept-local.test');
  assert.equal(FIXTURE.role, 'admin');
  assert.equal(FIXTURE.databaseNamespace, 'demo-cs-dept-local-default-rtdb');
});

test('rejects the production Firebase project', () => {
  assert.throws(() => validateEnvironment(validEnvironment({ FIREBASE_PROJECT_ID: 'cs-database-42dd0' })), /Production Firebase project is forbidden/);
});

test('rejects a production database URL', () => {
  assert.throws(() => validateEnvironment(validEnvironment({
    FIREBASE_DATABASE_URL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app'
  })), /FIREBASE_DATABASE_URL must explicitly equal/);
});

test('rejects an incorrect Auth Emulator endpoint', () => {
  assert.throws(() => validateEnvironment(validEnvironment({ FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9098' })), /FIREBASE_AUTH_EMULATOR_HOST/);
});

test('rejects an incorrect Database Emulator endpoint', () => {
  assert.throws(() => validateEnvironment(validEnvironment({ FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9001' })), /FIREBASE_DATABASE_EMULATOR_HOST/);
});

test('creation rejects an existing Auth identity without logging the password', async () => {
  const password = secretForTest();
  const { request, calls } = createMockRequest(({ url }) => {
    if (url.pathname === '/authUsers.json') return { status: 200, body: null };
    if (url.pathname === `/globalStudentDB/${FIXTURE.regNo}.json`) return { status: 200, body: null };
    if (url.pathname.endsWith('/accounts:signUp')) return { status: 400, body: { error: password } };
    return { status: 500, body: null };
  });
  const logs = [];
  await assert.rejects(
    runAction('create', { env: validEnvironment(), password, request, log: (line) => logs.push(line) }),
    (error) => {
      assert.match(error.message, /Auth Emulator refused synthetic account creation/);
      assert.equal(error.message.includes(password), false);
      return true;
    }
  );
  assert.equal(logs.join('\n').includes(password), false);
  assert.equal(calls.some((call) => call.method === 'DELETE'), false);
});

test('creation refuses occupied mapping or student-record paths before Auth creation', async () => {
  for (const existing of [
    { mapping: { prior: { regNo: FIXTURE.regNo, role: 'admin' } }, record: null },
    { mapping: null, record: { name: 'Unrelated local fixture' } }
  ]) {
    let signUpCalls = 0;
    const { request } = createMockRequest(({ url }) => {
      if (url.pathname === '/authUsers.json') return { status: 200, body: existing.mapping };
      if (url.pathname === `/globalStudentDB/${FIXTURE.regNo}.json`) return { status: 200, body: existing.record };
      if (url.pathname.endsWith('/accounts:signUp')) { signUpCalls += 1; return { status: 500, body: null }; }
      return { status: 500, body: null };
    });
    await assert.rejects(runAction('create', {
      env: validEnvironment(), password: secretForTest(), request, log: () => {}
    }), /already exists|occupied/);
    assert.equal(signUpCalls, 0);
  }
});

test('successful creation writes only the trusted admin mapping and emits no password', async () => {
  const password = secretForTest();
  const { request, calls } = successCreateRequest();
  const logs = [];
  await runAction('create', { env: validEnvironment(), password, request, log: (line) => logs.push(line) });

  const mappingWrite = calls.find((call) => call.method === 'PUT');
  assert.ok(mappingWrite);
  assert.deepEqual(mappingWrite.body, {
    regNo: 'GVAZSCS997',
    name: 'Synthetic Browser Administrator',
    role: 'admin',
    testFixture: 'synthetic-admin-browser-fixture'
  });
  assert.equal(calls.some((call) => call.method === 'PUT' && call.url.pathname.startsWith('/globalStudentDB/')), false);
  assert.match(logs[0], /GVAZSCS997/);
  assert.equal(logs.join('\n').includes(password), false);
});

test('cleanup refuses mismatched UID mappings and does not delete anything', async () => {
  const password = secretForTest();
  const { request, calls } = createMockRequest(({ method, url }) => {
    if (url.pathname.endsWith('/accounts:signInWithPassword')) {
      return { status: 200, body: { localId: 'unrelated-uid', idToken: 'synthetic-token' } };
    }
    if (url.pathname === '/authUsers/unrelated-uid.json') {
      return { status: 200, body: { regNo: 'GVAZSCS996', name: 'Other', role: 'student' } };
    }
    return { status: 500, body: null };
  });
  await assert.rejects(runAction('cleanup', {
    env: validEnvironment(), password, request, log: () => {}
  }), /does not match/);
  assert.equal(calls.some((call) => call.method === 'DELETE'), false);
  assert.equal(calls.some((call) => call.url.pathname.endsWith('/accounts:delete')), false);
});

test('cleanup refuses an unrelated record at the fixture path', async () => {
  const password = secretForTest();
  const mapping = {
    regNo: FIXTURE.regNo,
    name: FIXTURE.name,
    role: 'admin',
    testFixture: FIXTURE.marker
  };
  const { request, calls } = createMockRequest(({ method, url }) => {
    if (url.pathname.endsWith('/accounts:signInWithPassword')) {
      return { status: 200, body: { localId: 'synthetic-admin-uid', idToken: 'synthetic-admin-id-token' } };
    }
    if (url.pathname === '/authUsers/synthetic-admin-uid.json') return { status: 200, body: mapping };
    if (url.pathname === `/globalStudentDB/${FIXTURE.regNo}.json`) return { status: 200, body: { name: 'Unrelated' } };
    return { status: 500, body: null };
  });
  await assert.rejects(runAction('cleanup', {
    env: validEnvironment(), password, request, log: () => {}
  }), /not owned by this fixture/);
  assert.equal(calls.some((call) => call.method === 'DELETE'), false);
  assert.equal(calls.some((call) => call.url.pathname.endsWith('/accounts:delete')), false);
});

test('cleanup deletes only the verified synthetic mapping and Auth account', async () => {
  const password = secretForTest();
  const mapping = {
    regNo: FIXTURE.regNo,
    name: FIXTURE.name,
    role: 'admin',
    testFixture: FIXTURE.marker
  };
  const { request, calls } = createMockRequest(({ method, url }) => {
    if (url.pathname.endsWith('/accounts:signInWithPassword')) {
      return { status: 200, body: { localId: 'synthetic-admin-uid', idToken: 'synthetic-admin-id-token' } };
    }
    if (url.pathname === '/authUsers/synthetic-admin-uid.json' && method === 'GET') {
      return { status: 200, body: mapping };
    }
    if (url.pathname === `/globalStudentDB/${FIXTURE.regNo}.json` && method === 'GET') {
      return { status: 200, body: null };
    }
    if (url.pathname === '/authUsers/synthetic-admin-uid.json' && method === 'DELETE') {
      return { status: 200, body: null };
    }
    if (url.pathname.endsWith('/accounts:delete')) return { status: 200, body: { localId: 'synthetic-admin-uid' } };
    return { status: 500, body: null };
  });
  const logs = [];
  await runAction('cleanup', { env: validEnvironment(), password, request, log: (line) => logs.push(line) });

  const deletes = calls.filter((call) => call.method === 'DELETE');
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].url.pathname, '/authUsers/synthetic-admin-uid.json');
  assert.equal(calls.filter((call) => call.method === 'POST' && call.url.pathname.endsWith('/accounts:delete')).length, 1);
  assert.equal(calls.some((call) => call.url.pathname.startsWith('/globalStudentDB/') && call.method !== 'GET'), false);
  assert.equal(logs.join('\n').includes(password), false);
});
