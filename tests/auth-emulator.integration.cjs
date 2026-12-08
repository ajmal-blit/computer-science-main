'use strict';

// Synthetic-only Auth + Realtime Database Rules smoke test. It never accepts
// remote endpoints, a production project, or credentials from the environment.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { createBackendApp } = require('../backend/server.js');
const { hmacKey } = require('../backend/crypto-utils.cjs');
const { provisionCredentialVerifier, removeCredentialVerifier } = require('../backend/provision.cjs');

const PROJECT_ID = 'demo-cs-dept-local';
const DATABASE_NAMESPACE = `${PROJECT_ID}-default-rtdb`;
const AUTH_HOST = '127.0.0.1:9099';
const DATABASE_HOST = '127.0.0.1:9000';
const AUTH_BASE = `http://${AUTH_HOST}`;
const DATABASE_BASE = `http://${DATABASE_HOST}`;
const API_KEY = 'demo-api-key';

function assertEmulatorEnvironment() {
  const expected = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    FIREBASE_DATABASE_EMULATOR_HOST: DATABASE_HOST,
    FIREBASE_DATABASE_URL: `${DATABASE_BASE}/?ns=${DATABASE_NAMESPACE}`,
    FIREBASE_EMULATOR_MODE: 'true'
  };
  for (const [key, value] of Object.entries(expected)) {
    if (process.env[key] !== value) throw new Error(`${key} must explicitly equal the approved local emulator value.`);
  }
  if (![AUTH_BASE, DATABASE_BASE].every((url) => new URL(url).hostname === '127.0.0.1')) {
    throw new Error('Only loopback emulator endpoints are permitted.');
  }
  for (const key of ['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'FIREBASE_CONFIG', 'FIREBASE_TOKEN']) {
    if (process.env[key]) throw new Error(`Remove ${key}; implicit credentials and project overrides are forbidden.`);
  }
}

async function requestJson(url, options = {}) {
  const parsed = new URL(url);
  if (!['127.0.0.1'].includes(parsed.hostname) || ![9099, 9000].includes(Number(parsed.port))) {
    throw new Error('Refusing a non-loopback Firebase endpoint.');
  }
  const response = await fetch(parsed, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) {}
  return { status: response.status, body };
}

function databaseUrl(pathName, token) {
  const url = new URL(`${DATABASE_BASE}/${pathName}.json`);
  url.searchParams.set('ns', DATABASE_NAMESPACE);
  // Realtime Database REST reserves access_token=owner for emulator admin access;
  // auth= is for Firebase ID tokens and does not make the fixture seeding an admin.
  if (token) url.searchParams.set(token === 'owner' ? 'access_token' : 'auth', token);
  return url.href;
}

async function expectDenied(url, description, options) {
  const result = await requestJson(url, options);
  const parsed = new URL(url);
  assert.ok(
    [401, 403].includes(result.status),
    `expected emulator permission denial for ${description}; received HTTP ${result.status} ` +
      `to ${options?.method || 'GET'} ${parsed.pathname}?ns=${parsed.searchParams.get('ns') || ''}; ` +
      `response=${JSON.stringify(result.body)}`
  );
  assert.match(String(result.body?.error || ''), /permission|denied/i, `${description} response must explain the denial`);
}

function normalizeRegNo(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}

function authAliasEmail(regNo) {
  const normalized = normalizeRegNo(regNo);
  return `${normalized === 'ADMIN' ? 'admin' : normalized.toLowerCase()}@${PROJECT_ID}.test`;
}

function forumQuery(regNo, author, overrides = {}) {
  return {
    author,
    role: 'Student',
    text: 'Synthetic emulator forum query',
    timestamp: new Date().toISOString(),
    regNo,
    ...overrides
  };
}

function forumAnswer(regNo, author, overrides = {}) {
  return {
    author,
    role: 'Student',
    text: 'Synthetic emulator forum answer',
    timestamp: new Date().toISOString(),
    regNo,
    ...overrides
  };
}

async function expectForumDenied(pathName, label, options, failures, ownedRoots) {
  const result = await requestJson(databaseUrl(pathName, options.token), {
    method: options.method,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
  });
  const denied = [401, 403].includes(result.status) && /permission|denied/i.test(String(result.body?.error || ''));
  if (denied) return;

  failures.push(`${label}: expected an emulator permission denial, received HTTP ${result.status}`);
  if (options.method && options.method !== 'GET') {
    const parts = pathName.split('/');
    const forumIndex = parts.indexOf('cs_department_forum_queries_global');
    if (forumIndex >= 0 && parts[forumIndex + 1]) ownedRoots.add(parts[forumIndex + 1]);
  }
}

async function main() {
  assertEmulatorEnvironment();
  await expectDenied(databaseUrl(''), 'unauthenticated database-root rules preflight');
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  const numericSuffix = Number(suffix.slice(-3));
  const regNo = `GVAZSCS${String(100 + (numericSuffix % 890)).padStart(3, '0')}`;
  const otherRegNo = `GVAZSCS${String(100 + ((numericSuffix + 1) % 890)).padStart(3, '0')}`;
  const adminRegNo = `GVAZSCS${String(100 + ((numericSuffix + 2) % 890)).padStart(3, '0')}`;
  const adminWriteRegNo = `GVAZSCS${String(100 + ((numericSuffix + 3) % 890)).padStart(3, '0')}`;
  const unmappedRegNo = `GVAZSCS${String(100 + ((numericSuffix + 4) % 890)).padStart(3, '0')}`;
  const email = authAliasEmail(` ${regNo.toLowerCase()} `);
  const password = `Emulator-${suffix}-Only!`;
  let uid = null;
  let idToken = null;
  let authCreated = false;
  let mappingCreated = false;
  let recordCreated = false;
  let otherRecordCreated = false;
  let forumUid = null;
  let forumIdToken = null;
  let forumAuthCreated = false;
  let forumMappingCreated = false;
  let adminUid = null;
  let adminIdToken = null;
  let adminAuthCreated = false;
  let adminMappingCreated = false;
  let primaryAdminUid = null;
  let primaryAdminIdToken = null;
  let primaryAdminAuthCreated = false;
  let primaryAdminMappingCreated = false;
  let unmappedUid = null;
  let unmappedIdToken = null;
  let unmappedAuthCreated = false;
  let adminWriteCreated = false;
  let tempMappingCreated = false;
  let insightsPublishedByTest = false;
  const tempMappingUid = `synthetic-temp-${suffix}`;
  const forumRoots = new Set();
  const forumFailures = [];
  const studentRecord = { name: 'Synthetic Emulator Student', role: 'student', testFixture: true };

  try {
    const created = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    assert.equal(created.status, 200, 'Auth Emulator must create the synthetic account');
    uid = created.body.localId;
    idToken = created.body.idToken;
    authCreated = Boolean(uid && idToken);
    assert.ok(authCreated, 'Auth Emulator must return synthetic UID and token');

    for (const pathName of [
      `authUsers/${uid}`,
      `authUsers/${tempMappingUid}`,
      `globalStudentDB/${regNo}`,
      `globalStudentDB/${otherRegNo}`,
      `globalStudentDB/${adminWriteRegNo}`
    ]) {
      const existing = await requestJson(databaseUrl(pathName, 'owner'));
      assert.equal(existing.status, 200, 'emulator fixture collision check succeeds');
      assert.equal(existing.body, null, 'refusing to overwrite pre-existing emulator data');
    }

    const seeded = await requestJson(databaseUrl(`authUsers/${uid}`, 'owner'), {
      method: 'PUT', body: JSON.stringify({ regNo, name: studentRecord.name, role: 'student' })
    });
    assert.equal(seeded.status, 200, 'seed trusted synthetic UID mapping through emulator owner token');
    mappingCreated = true;
    const recordSeeded = await requestJson(databaseUrl(`globalStudentDB/${regNo}`, 'owner'), {
      method: 'PUT', body: JSON.stringify(studentRecord)
    });
    assert.equal(recordSeeded.status, 200, 'seed synthetic student record through emulator owner token');
    recordCreated = true;
    const otherSeeded = await requestJson(databaseUrl(`globalStudentDB/${otherRegNo}`, 'owner'), {
      method: 'PUT', body: JSON.stringify({ name: 'Synthetic Other Student', testFixture: true })
    });
    assert.equal(otherSeeded.status, 200, 'seed synthetic unrelated record through emulator owner token');
    otherRecordCreated = true;

    const login = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email, password, returnSecureToken: true })
    });
    assert.equal(login.status, 200, 'synthetic Firebase Auth login succeeds');
    idToken = login.body.idToken;

    const wrongPasswordLogin = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email, password: `${password}-wrong`, returnSecureToken: true })
    });
    assert.equal(wrongPasswordLogin.status, 400, 'wrong password is rejected by Auth Emulator');

    const missingUserLogin = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email: authAliasEmail(`GVAZSCS${String(100 + ((numericSuffix + 5) % 890)).padStart(3, '0')}`), password, returnSecureToken: true })
    });
    assert.equal(missingUserLogin.status, 400, 'missing Auth account is rejected by Auth Emulator');

    const ownMapping = await requestJson(databaseUrl(`authUsers/${uid}`, idToken));
    assert.equal(ownMapping.status, 200);
    assert.equal(ownMapping.body.regNo, regNo);
    const ownRecord = await requestJson(databaseUrl(`globalStudentDB/${regNo}`, idToken));
    assert.equal(ownRecord.status, 200, 'authenticated student can read their own record');
    assert.equal(ownRecord.body.testFixture, true);

    await expectDenied(databaseUrl(`globalStudentDB/${regNo}`), 'unauthenticated own-record read');
    await expectDenied(databaseUrl(`globalStudentDB/${otherRegNo}`, idToken), 'authenticated cross-student record read');
    await expectDenied(databaseUrl('globalStudentDB', idToken), 'student root database read');
    await expectDenied(databaseUrl(`globalStudentDB/${regNo}`, idToken), 'student self-record write', {
      method: 'PATCH', body: JSON.stringify({ sgpa: 10 })
    });
    await expectDenied(databaseUrl('authUsers/synthetic-other-uid', idToken), 'authenticated cross-UID mapping read');
    await expectDenied(databaseUrl(`authUsers/${uid}`, idToken), 'student self role escalation', {
      method: 'PUT', body: JSON.stringify({ regNo, name: studentRecord.name, role: 'admin' })
    });
    await expectDenied(databaseUrl('publicStudentInsights', idToken), 'student write to publicStudentInsights', {
      method: 'PUT', body: JSON.stringify({ semester2: [] })
    });

    // Unmapped Auth account has no trusted mapping and cannot access Insights, student records, or forum.
    const unmappedAccount = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email: authAliasEmail(unmappedRegNo), password, returnSecureToken: true })
    });
    assert.equal(unmappedAccount.status, 200, 'Auth Emulator creates unmapped synthetic account');
    unmappedUid = unmappedAccount.body.localId;
    unmappedIdToken = unmappedAccount.body.idToken;
    unmappedAuthCreated = Boolean(unmappedUid && unmappedIdToken);
    assert.ok(unmappedAuthCreated);
    const unmappedOwnMapping = await requestJson(databaseUrl(`authUsers/${unmappedUid}`, unmappedIdToken));
    assert.equal(unmappedOwnMapping.status, 200);
    assert.equal(unmappedOwnMapping.body, null, 'unmapped Auth user sees null mapping');
    await expectDenied(databaseUrl('publicStudentInsights', unmappedIdToken), 'unmapped Auth user Insights read');
    await expectDenied(databaseUrl('cs_department_forum_queries_global', unmappedIdToken), 'unmapped Auth user forum read');

    // A second synthetic student is used only to exercise forum ownership.
    const forumEmail = `${otherRegNo.toLowerCase()}@demo-cs-dept-local.test`;
    const forumAccount = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email: forumEmail, password, returnSecureToken: true })
    });
    assert.equal(forumAccount.status, 200, 'Auth Emulator creates the second synthetic forum identity');
    forumUid = forumAccount.body.localId;
    forumIdToken = forumAccount.body.idToken;
    forumAuthCreated = Boolean(forumUid && forumIdToken);
    assert.ok(forumAuthCreated, 'Auth Emulator returns the second synthetic forum identity');

    const existingForumMapping = await requestJson(databaseUrl(`authUsers/${forumUid}`, 'owner'));
    assert.equal(existingForumMapping.status, 200);
    assert.equal(existingForumMapping.body, null, 'refusing to overwrite the second synthetic UID mapping');
    const seededForumMapping = await requestJson(databaseUrl(`authUsers/${forumUid}`, 'owner'), {
      method: 'PUT', body: JSON.stringify({ regNo: otherRegNo, name: 'Synthetic Forum Student B', role: 'student' })
    });
    assert.equal(seededForumMapping.status, 200);
    forumMappingCreated = true;

    // Synthetic GVAZSCS### admin account exercising valid CSAuth alias + trusted UID mapping.
    const adminEmail = authAliasEmail(adminRegNo);
    const adminAccount = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email: adminEmail, password, returnSecureToken: true })
    });
    assert.equal(adminAccount.status, 200, 'Auth Emulator creates the synthetic admin identity');
    adminUid = adminAccount.body.localId;
    adminAuthCreated = Boolean(adminUid && adminAccount.body.idToken);
    assert.ok(adminAuthCreated, 'Auth Emulator returns the synthetic admin identity');
    const adminLogin = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email: adminEmail, password, returnSecureToken: true })
    });
    assert.equal(adminLogin.status, 200, 'synthetic Firebase admin Auth login succeeds');
    adminIdToken = adminLogin.body.idToken;
    const existingAdminMapping = await requestJson(databaseUrl(`authUsers/${adminUid}`, 'owner'));
    assert.equal(existingAdminMapping.status, 200);
    assert.equal(existingAdminMapping.body, null, 'refusing to overwrite the synthetic admin UID mapping');
    const seededAdminMapping = await requestJson(databaseUrl(`authUsers/${adminUid}`, 'owner'), {
      method: 'PUT', body: JSON.stringify({ regNo: adminRegNo, name: 'Synthetic Forum Admin', role: 'admin', testFixture: true })
    });
    assert.equal(seededAdminMapping.status, 200);
    adminMappingCreated = true;

    // Synthetic special ADMIN alias (`admin@demo-cs-dept-local.test`) sign-in and trusted mapping check.
    const existingMappings = await requestJson(databaseUrl('authUsers', 'owner'));
    assert.equal(existingMappings.status, 200);
    const hasExistingAdminAlias = Object.values(existingMappings.body || {}).some((entry) => normalizeRegNo(entry?.regNo) === 'ADMIN');
    assert.equal(hasExistingAdminAlias, false, 'refusing to overwrite an existing ADMIN mapping');
    const primaryAdminEmail = authAliasEmail(' admin ');
    assert.equal(primaryAdminEmail, 'admin@demo-cs-dept-local.test');
    const primaryAdminSignup = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email: primaryAdminEmail, password, returnSecureToken: true })
    });
    assert.equal(primaryAdminSignup.status, 200, 'Auth Emulator creates synthetic ADMIN alias account');
    primaryAdminUid = primaryAdminSignup.body.localId;
    primaryAdminAuthCreated = Boolean(primaryAdminUid && primaryAdminSignup.body.idToken);
    const primaryAdminLogin = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}&useEmulator=true`, {
      method: 'POST', body: JSON.stringify({ email: primaryAdminEmail, password, returnSecureToken: true })
    });
    assert.equal(primaryAdminLogin.status, 200, 'synthetic ADMIN alias Auth login succeeds');
    primaryAdminIdToken = primaryAdminLogin.body.idToken;
    const seededPrimaryAdminMapping = await requestJson(databaseUrl(`authUsers/${primaryAdminUid}`, 'owner'), {
      method: 'PUT', body: JSON.stringify({ regNo: 'ADMIN', name: 'Synthetic Department Admin', role: 'admin', testFixture: true })
    });
    assert.equal(seededPrimaryAdminMapping.status, 200);
    primaryAdminMappingCreated = true;

    // Admin-only Realtime Database operations verified with synthetic admin identities.
    const adminReadOwnMapping = await requestJson(databaseUrl(`authUsers/${primaryAdminUid}`, primaryAdminIdToken));
    assert.equal(adminReadOwnMapping.status, 200);
    assert.equal(adminReadOwnMapping.body.role, 'admin');
    const adminReadStudentMapping = await requestJson(databaseUrl(`authUsers/${uid}`, primaryAdminIdToken));
    assert.equal(adminReadStudentMapping.status, 200, 'admin can read another user trusted mapping');
    assert.equal(adminReadStudentMapping.body.regNo, regNo);
    const adminWriteTempMapping = await requestJson(databaseUrl(`authUsers/${tempMappingUid}`, primaryAdminIdToken), {
      method: 'PUT', body: JSON.stringify({ regNo: adminWriteRegNo, name: 'Temp Admin Managed', role: 'student', testFixture: true })
    });
    assert.equal(adminWriteTempMapping.status, 200, 'admin can write trusted authUsers mapping');
    tempMappingCreated = true;

    const adminRootRead = await requestJson(databaseUrl('globalStudentDB', primaryAdminIdToken));
    assert.equal(adminRootRead.status, 200, 'admin can read globalStudentDB root');
    assert.equal(adminRootRead.body[regNo].testFixture, true);

    const adminShallowRead = await requestJson(`${databaseUrl('globalStudentDB', primaryAdminIdToken)}&shallow=true`);
    assert.equal(adminShallowRead.status, 200, 'admin can list globalStudentDB keys via shallow=true');
    assert.equal(adminShallowRead.body[regNo], true, 'shallow listing returns boolean key markers without photoData');
    await expectDenied(`${databaseUrl('globalStudentDB', idToken)}&shallow=true`, 'student shallow globalStudentDB listing');

    const adminWriteStudent = await requestJson(databaseUrl(`globalStudentDB/${adminWriteRegNo}`, adminIdToken), {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Admin Managed Synthetic',
        sgpa: 8.75,
        attendance: 92,
        role: 'student',
        photoData: 'data:image/png;base64,AAA',
        tasks: [{ text: 'Verify assignment', status: 'pending' }],
        testFixture: true
      })
    });
    assert.equal(adminWriteStudent.status, 200, 'admin can write valid student records in globalStudentDB');
    adminWriteCreated = true;

    const studentFieldRead = await requestJson(databaseUrl(`globalStudentDB/${regNo}/name`, idToken));
    assert.equal(studentFieldRead.status, 200, 'student can read own individual field path');
    assert.equal(studentFieldRead.body, studentRecord.name);

    // Phase 6.3.7 database validation hardening checks on authUsers, globalStudentDB, publicStudentInsights, and unlisted paths.
    await expectDenied(databaseUrl(`authUsers/${tempMappingUid}`, primaryAdminIdToken), 'authUsers invalid role', {
      method: 'PUT', body: JSON.stringify({ regNo: adminWriteRegNo, name: 'Bad Role', role: 'superadmin' })
    });
    await expectDenied(databaseUrl(`authUsers/${tempMappingUid}`, primaryAdminIdToken), 'authUsers invalid regNo format', {
      method: 'PUT', body: JSON.stringify({ regNo: 'BADREG', name: 'Bad Reg', role: 'student' })
    });
    await expectDenied(databaseUrl(`authUsers/${tempMappingUid}`, primaryAdminIdToken), 'authUsers unexpected field', {
      method: 'PUT', body: JSON.stringify({ regNo: adminWriteRegNo, name: 'Extra', role: 'student', unexpected: true })
    });
    const adminTeacherMapping = await requestJson(databaseUrl(`authUsers/${tempMappingUid}`, primaryAdminIdToken), {
      method: 'PUT', body: JSON.stringify({ regNo: adminWriteRegNo, name: 'Temp Teacher Managed', role: 'teacher', testFixture: true })
    });
    assert.equal(adminTeacherMapping.status, 200, 'admin can write valid teacher role mapping');

    await expectDenied(databaseUrl(`globalStudentDB/${adminWriteRegNo}/sgpa`, adminIdToken), 'globalStudentDB out-of-range sgpa', {
      method: 'PUT', body: JSON.stringify(15)
    });
    await expectDenied(databaseUrl(`globalStudentDB/${adminWriteRegNo}/tasks/0`, adminIdToken), 'globalStudentDB invalid task status', {
      method: 'PUT', body: JSON.stringify({ text: 'Bad task', status: 'bogus' })
    });
    await expectDenied(databaseUrl('globalStudentDB/INVALID_KEY', adminIdToken), 'globalStudentDB invalid registration key', {
      method: 'PUT', body: JSON.stringify({ name: 'Bad Key', role: 'student' })
    });

    for (const unlisted of ['attendance/test', 'results/test', 'resources/test', 'announcements/test']) {
      await expectDenied(databaseUrl(unlisted), `unauthenticated read on unlisted /${unlisted}`);
      await expectDenied(databaseUrl(unlisted, idToken), `student write on unlisted /${unlisted}`, {
        method: 'PUT', body: JSON.stringify({ test: true })
      });
    }

    // Incomplete authUsers node (missing valid role/regNo) seeded as owner must not grant Insights/forum reads.
    const malformedMappingWrite = await requestJson(databaseUrl(`authUsers/${unmappedUid}`, 'owner'), {
      method: 'PUT', body: JSON.stringify({ testFixture: true })
    });
    assert.equal(malformedMappingWrite.status, 200);
    await expectDenied(databaseUrl('publicStudentInsights', unmappedIdToken), 'incomplete authUsers mapping Insights read');
    await expectDenied(databaseUrl('cs_department_forum_queries_global', unmappedIdToken), 'incomplete authUsers mapping forum read');
    const malformedCleanup = await requestJson(databaseUrl(`authUsers/${unmappedUid}`, 'owner'), { method: 'DELETE' });
    assert.equal(malformedCleanup.status, 200);

    const existingInsights = await requestJson(databaseUrl('publicStudentInsights', 'owner'));
    assert.equal(existingInsights.status, 200);
    if (existingInsights.body === null) {
      await expectDenied(databaseUrl('publicStudentInsights', primaryAdminIdToken), 'publicStudentInsights unexpected top-level key', {
        method: 'PUT', body: JSON.stringify({ semester3: [{ name: studentRecord.name, sgpa: 8.5 }] })
      });
      await expectDenied(databaseUrl('publicStudentInsights', primaryAdminIdToken), 'publicStudentInsights out-of-range sgpa', {
        method: 'PUT', body: JSON.stringify({ semester2: [{ name: studentRecord.name, sgpa: 12 }] })
      });
      const adminPublishInsights = await requestJson(databaseUrl('publicStudentInsights', primaryAdminIdToken), {
        method: 'PUT', body: JSON.stringify({ semester2: [{ name: studentRecord.name, sgpa: 8.5 }] })
      });
      assert.equal(adminPublishInsights.status, 200, 'admin can publish publicStudentInsights');
      insightsPublishedByTest = true;
      const studentReadInsights = await requestJson(databaseUrl('publicStudentInsights', idToken));
      assert.equal(studentReadInsights.status, 200, 'mapped student can read published publicStudentInsights');
    }

    const forumPath = 'cs_department_forum_queries_global';
    const suffixKey = crypto.randomBytes(12).toString('hex');
    const queryA = `phase632-${suffixKey}-a`;
    const queryUnauth = `phase632-${suffixKey}-unauth`;
    const queryOrphan = `phase632-${suffixKey}-orphan`;
    const queryForgedAuthor = `phase632-${suffixKey}-author`;
    const queryForgedRole = `phase632-${suffixKey}-role`;
    const queryForgedRegNo = `phase632-${suffixKey}-regno`;
    const queryOversized = `phase632-${suffixKey}-oversized`;
    const queryExtra = `phase632-${suffixKey}-extra`;
    const queryBadTimestamp = `phase632-${suffixKey}-timestamp`;
    const queryBadTimestampFormat = `phase632-${suffixKey}-timestamp-format`;
    const queryLocaleTimestamp = `phase632-${suffixKey}-timestamp-locale`;
    const queryNestedAnswer = `phase632-${suffixKey}-nested-answer`;
    const queryNestedSelfAnswer = `phase632-${suffixKey}-nested-self-answer`;
    const queryAdmin = `phase632-${suffixKey}-admin`;
    const answerA = `phase632-${suffixKey}-answer-b`;
    const answerAdmin = `phase632-${suffixKey}-answer-admin`;
    const answerOrphan = `phase632-${suffixKey}-answer-orphan`;
    const auditCleanupPaths = [];
    const serverPrivateCleanupPaths = [];
    let backendServer = null;

    // Spin up the trusted backend against the live local emulators on an ephemeral loopback port.
    const brokerApp = createBackendApp({
      FIREBASE_EMULATOR_MODE: 'true',
      FIREBASE_PROJECT_ID: PROJECT_ID,
      FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
      FIREBASE_DATABASE_EMULATOR_HOST: DATABASE_HOST,
      FIREBASE_DATABASE_URL: `${DATABASE_BASE}/?ns=${DATABASE_NAMESPACE}`,
      LOGIN_ACCOUNT_MAX_FAILURES: '3',
      LOGIN_ACCOUNT_WINDOW_MS: '2500',
      LOGIN_ACCOUNT_LOCK_MS: '2500',
      LOGIN_NETWORK_MAX_FAILURES: '25',
      LOGIN_NETWORK_WINDOW_MS: '5000',
      LOGIN_NETWORK_LOCK_MS: '2500',
      FORUM_QUOTA_WINDOW_MS: '5000',
      FORUM_QUOTA_MAX_QUERIES: '2',
      FORUM_QUOTA_MAX_POSTS: '4'
    });
    backendServer = http.createServer((req, res) => brokerApp.routeRequest(req, res));
    await new Promise((resolve) => backendServer.listen(0, '127.0.0.1', resolve));
    const backendPort = backendServer.address().port;
    const backendCall = async (apiPath, body, token = null) => {
      const response = await fetch(`http://127.0.0.1:${backendPort}${apiPath}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(body)
      });
      const text = await response.text();
      let parsed = null;
      try { parsed = text ? JSON.parse(text) : null; } catch (_) {}
      return { status: response.status, body: parsed };
    };

    try {
      // Phase 6.3.11A Workstream 2: Non-bypassable Auth broker + Custom Token flow against live Auth & RTDB Emulators.
      const brokerRegNo = `GVAZSCS${String(100 + ((numericSuffix + 6) % 890)).padStart(3, '0')}`;
      const brokerUserPassword = `BrokerOnly-${suffix}-Pass!`;
      const authRandomPassword = crypto.randomBytes(24).toString('base64url');
      const brokerAuthSignup = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}&useEmulator=true`, {
        method: 'POST', body: JSON.stringify({ email: authAliasEmail(brokerRegNo), password: authRandomPassword, returnSecureToken: true })
      });
      assert.equal(brokerAuthSignup.status, 200);
      const brokerUid = brokerAuthSignup.body.localId;
      let brokerIdToken = brokerAuthSignup.body.idToken;
      try {
        const brokerMappingSeed = await requestJson(databaseUrl(`authUsers/${brokerUid}`, 'owner'), {
          method: 'PUT', body: JSON.stringify({ regNo: brokerRegNo, name: 'Synthetic Broker Student', role: 'student', testFixture: true })
        });
        assert.equal(brokerMappingSeed.status, 200);
        const brokerDbSeed = await requestJson(databaseUrl(`globalStudentDB/${brokerRegNo}`, 'owner'), {
          method: 'PUT', body: JSON.stringify({ name: 'Synthetic Broker Student', role: 'student', testFixture: true })
        });
        assert.equal(brokerDbSeed.status, 200);
        await provisionCredentialVerifier({
          config: brokerApp.config,
          rtdb: brokerApp.rtdb,
          regNo: brokerRegNo,
          uid: brokerUid,
          password: brokerUserPassword
        });
        const acctCredKey = hmacKey(brokerApp.config.hmacSecret, 'auth-acct', brokerRegNo);
        const acctRateKey = hmacKey(brokerApp.config.hmacSecret, 'login-acct', brokerRegNo);
        const netRateKey = hmacKey(brokerApp.config.hmacSecret, 'login-net', '127.0.0.1');
        serverPrivateCleanupPaths.push(
          `serverPrivate/authAccounts/${acctCredKey}`,
          `serverPrivate/rateLimits/loginAccounts/${acctRateKey}`,
          `serverPrivate/rateLimits/loginNetworks/${netRateKey}`,
          `serverPrivate/rateLimits/forumPosts/${hmacKey(brokerApp.config.hmacSecret, 'forum-quota', uid)}`,
          `serverPrivate/rateLimits/forumPosts/${hmacKey(brokerApp.config.hmacSecret, 'forum-quota', forumUid)}`
        );

        // serverPrivate must be completely unreadable and unwritable even to authenticated admins.
        await expectDenied(databaseUrl(`serverPrivate/authAccounts/${acctCredKey}`, idToken), 'student read on serverPrivate');
        await expectDenied(databaseUrl(`serverPrivate/authAccounts/${acctCredKey}`, primaryAdminIdToken), 'admin client read on serverPrivate');
        await expectDenied(databaseUrl('serverPrivate/rateLimits', primaryAdminIdToken), 'admin client write on serverPrivate', {
          method: 'PUT', body: JSON.stringify({ tampered: true })
        });

        // Direct Identity Toolkit signInWithPassword using the user's password MUST fail (no bypass!).
        const directBypassAttempt = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}&useEmulator=true`, {
          method: 'POST', body: JSON.stringify({ email: authAliasEmail(brokerRegNo), password: brokerUserPassword, returnSecureToken: true })
        });
        assert.equal(directBypassAttempt.status, 400, 'direct Identity Toolkit login with user password must fail');

        // Broker login succeeds and exchanges Custom Token for live Firebase Auth ID token.
        const brokerOk = await backendCall('/api/auth/login', { regNo: brokerRegNo, password: brokerUserPassword });
        assert.equal(brokerOk.status, 200, 'Auth broker issues custom token');
        assert.equal(typeof brokerOk.body.customToken, 'string');
        const tokenExchange = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${API_KEY}&useEmulator=true`, {
          method: 'POST', body: JSON.stringify({ token: brokerOk.body.customToken, returnSecureToken: true })
        });
        assert.equal(tokenExchange.status, 200, 'Auth Emulator exchanges broker customToken for idToken');
        brokerIdToken = tokenExchange.body.idToken;
        const brokerOwnDb = await requestJson(databaseUrl(`globalStudentDB/${brokerRegNo}`, brokerIdToken));
        assert.equal(brokerOwnDb.status, 200, 'broker-authenticated user reads own globalStudentDB record');

        // Concurrent bad passwords trigger live RTDB CAS rate limiting -> 429; after window expires, login recovers!
        const burstBad = await Promise.all(
          Array.from({ length: 4 }, () => backendCall('/api/auth/login', { regNo: brokerRegNo, password: 'wrong-password' }))
        );
        assert.ok(burstBad.some((r) => r.status === 429), 'live emulator concurrent bad logins trigger 429');
        const validWhileLocked = await backendCall('/api/auth/login', { regNo: brokerRegNo, password: brokerUserPassword });
        assert.equal(validWhileLocked.status, 429, 'correct password blocked while account locked');

        await new Promise((resolve) => setTimeout(resolve, 2650));
        const recovered = await backendCall('/api/auth/login', { regNo: brokerRegNo, password: brokerUserPassword });
        assert.equal(recovered.status, 200, 'broker login succeeds after lockout window expires');
      } finally {
        await removeCredentialVerifier({ config: brokerApp.config, rtdb: brokerApp.rtdb, regNo: brokerRegNo }).catch(() => {});
        await requestJson(databaseUrl(`globalStudentDB/${brokerRegNo}`, 'owner'), { method: 'DELETE' }).catch(() => {});
        await requestJson(databaseUrl(`authUsers/${brokerUid}`, 'owner'), { method: 'DELETE' }).catch(() => {});
        await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${API_KEY}&useEmulator=true`, {
          method: 'POST', body: JSON.stringify({ idToken: brokerIdToken })
        }).catch(() => {});
      }

      for (const queryId of [queryA, queryUnauth, queryForgedAuthor, queryForgedRole, queryForgedRegNo,
        queryOversized, queryExtra, queryBadTimestamp, queryBadTimestampFormat, queryLocaleTimestamp,
        queryNestedAnswer, queryNestedSelfAnswer, queryOrphan, queryAdmin]) {
        const existing = await requestJson(databaseUrl(`${forumPath}/${queryId}`, 'owner'));
        assert.equal(existing.status, 200, 'forum fixture collision check succeeds');
        assert.equal(existing.body, null, 'refusing to overwrite a pre-existing forum record');
      }
      const existingOrphanAnswer = await requestJson(databaseUrl(`${forumPath}/${queryOrphan}/answers/${answerOrphan}`, 'owner'));
      assert.equal(existingOrphanAnswer.status, 200);
      assert.equal(existingOrphanAnswer.body, null, 'refusing to overwrite a pre-existing orphan answer');

      // Phase 6.3.11A Workstream 3: Direct student writes to RTDB forum path are now completely disabled.
      await expectForumDenied(`${forumPath}/${queryA}`, 'direct student forum query write', {
        method: 'PUT', token: idToken, body: forumQuery(regNo, studentRecord.name)
      }, forumFailures, forumRoots);
      await expectForumDenied(`${forumPath}/${queryNestedAnswer}`, 'direct student nested answer injection', {
        method: 'PUT', token: idToken,
        body: forumQuery(regNo, studentRecord.name, { answers: { forged: forumAnswer(otherRegNo, 'B', { role: 'Admin' }) } })
      }, forumFailures, forumRoots);
      await expectForumDenied(`${forumPath}/${queryNestedSelfAnswer}`, 'direct student self-identity nested answer', {
        method: 'PUT', token: idToken,
        body: forumQuery(regNo, studentRecord.name, { answers: { selfNested: forumAnswer(regNo, studentRecord.name) } })
      }, forumFailures, forumRoots);

      // Forum backend rejects missing/invalid tokens and unmapped UIDs.
      assert.equal((await backendCall('/api/forum/queries', { text: 'No auth' })).status, 401);
      assert.equal((await backendCall('/api/forum/queries', { text: 'Bad tok' }, 'not.a.valid.jwt')).status, 401);
      assert.equal((await backendCall('/api/forum/queries', { text: 'Unmapped' }, unmappedIdToken)).status, 403);
      assert.equal((await backendCall('/api/forum/queries', { text: 'Forged', regNo: 'ADMIN', role: 'Admin' }, idToken)).status, 400);

      // Student posts valid query via trusted backend -> sanitized public record (no regNo), admin-only audit populated.
      const backendQuery = await backendCall('/api/forum/queries', { text: 'Live emulator backend query' }, idToken);
      assert.equal(backendQuery.status, 201, 'student creates valid query via backend');
      const createdQueryId = backendQuery.body.id;
      forumRoots.add(createdQueryId);
      auditCleanupPaths.push(`cs_department_forum_audit/queries/${createdQueryId}`);

      const publicQuerySnap = await requestJson(databaseUrl(`${forumPath}/${createdQueryId}`, forumIdToken));
      assert.equal(publicQuerySnap.status, 200);
      assert.equal(publicQuerySnap.body.regNo, undefined, 'public forum query must omit regNo');
      assert.equal(publicQuerySnap.body.author, studentRecord.name);
      assert.equal(publicQuerySnap.body.role, 'Student');

      // Audit attribution is hidden from students and visible to admins.
      await expectDenied(databaseUrl('cs_department_forum_audit', idToken), 'student read on cs_department_forum_audit');
      const adminAuditQuery = await requestJson(databaseUrl(`cs_department_forum_audit/queries/${createdQueryId}`, adminIdToken));
      assert.equal(adminAuditQuery.status, 200, 'admin can read forum audit attribution');
      assert.equal(adminAuditQuery.body.regNo, regNo);
      assert.equal(adminAuditQuery.body.uid, uid);

      // Student B posts valid answer via backend.
      const backendAnswer = await backendCall('/api/forum/answers', { queryId: createdQueryId, text: 'Live emulator backend answer' }, forumIdToken);
      assert.equal(backendAnswer.status, 201, 'mapped student B creates valid answer via backend');
      const createdAnswerId = backendAnswer.body.id;
      auditCleanupPaths.push(`cs_department_forum_audit/answers/${createdQueryId}/${createdAnswerId}`);
      const publicAnswerSnap = await requestJson(databaseUrl(`${forumPath}/${createdQueryId}/answers/${createdAnswerId}`, idToken));
      assert.equal(publicAnswerSnap.status, 200);
      assert.equal(publicAnswerSnap.body.regNo, undefined, 'public forum answer must omit regNo');

      // Direct student answer write on existing query is also denied at DB rules level.
      await expectForumDenied(`${forumPath}/${createdQueryId}/answers/${answerA}`, 'direct student answer write', {
        method: 'PUT', token: forumIdToken, body: forumAnswer(otherRegNo, 'Synthetic Forum Student B')
      }, forumFailures, forumRoots);

      // Concurrent posting quota enforcement against live emulator RTDB CAS.
      const quotaBurst = await Promise.all(
        Array.from({ length: 4 }, (_, i) => backendCall('/api/forum/queries', { text: `Quota burst ${i}` }, idToken))
      );
      const succeededBurst = quotaBurst.filter((r) => r.status === 201);
      for (const item of succeededBurst) {
        forumRoots.add(item.body.id);
        auditCleanupPaths.push(`cs_department_forum_audit/queries/${item.body.id}`);
      }
      assert.equal(succeededBurst.length, 1, 'maxQueries=2 allows 1 more query alongside initial query');
      assert.equal(quotaBurst.filter((r) => r.status === 429).length, 3, 'excessive concurrent queries return 429');

      // Historical legacy-shape query compatibility via backend reply.
      const legacyQueryId = `phase632-${suffixKey}-legacy`;
      const seededLegacy = await requestJson(databaseUrl(`${forumPath}/${legacyQueryId}`, 'owner'), {
        method: 'PUT', body: JSON.stringify({ author: studentRecord.name, role: 'Student', text: 'Synthetic legacy query', timestamp: '12/9/2026, 10:00:00 AM', regNo, legacyExtra: true })
      });
      assert.equal(seededLegacy.status, 200, 'seed synthetic historical-shape query');
      forumRoots.add(legacyQueryId);
      const legacyAnswerRes = await backendCall('/api/forum/answers', { queryId: legacyQueryId, text: 'Backend reply to legacy query' }, forumIdToken);
      assert.equal(legacyAnswerRes.status, 201, 'backend answer succeeds on legacy-shape parent');
      auditCleanupPaths.push(`cs_department_forum_audit/answers/${legacyQueryId}/${legacyAnswerRes.body.id}`);

      const authenticatedForumRead = await requestJson(databaseUrl(forumPath, idToken));
      assert.equal(authenticatedForumRead.status, 200, 'mapped student can read forum records');
      await expectForumDenied(forumPath, 'unauthenticated forum read', { method: 'GET' }, forumFailures, forumRoots);
      await expectForumDenied(`${forumPath}/${createdQueryId}`, 'unauthenticated forum record read', { method: 'GET' }, forumFailures, forumRoots);
      await expectForumDenied(`${forumPath}/${queryUnauth}`, 'unauthenticated forum write', {
        method: 'PUT', body: forumQuery(regNo, studentRecord.name)
      }, forumFailures, forumRoots);
      await expectForumDenied(`${forumPath}/${createdQueryId}`, 'cross-user query modification', {
        method: 'PATCH', token: forumIdToken, body: { text: 'Synthetic unauthorized edit' }
      }, forumFailures, forumRoots);
      await expectForumDenied(`${forumPath}/${createdQueryId}`, 'author query deletion', {
        method: 'DELETE', token: idToken
      }, forumFailures, forumRoots);
      await expectForumDenied(`${forumPath}/${createdQueryId}/answers/${createdAnswerId}`, 'cross-user answer deletion', {
        method: 'DELETE', token: idToken
      }, forumFailures, forumRoots);

      // Admin moderation preserves direct admin create/answer/delete capabilities.
      const adminQuery = await requestJson(databaseUrl(`${forumPath}/${queryAdmin}`, adminIdToken), {
        method: 'PUT', body: JSON.stringify(forumQuery(adminRegNo, 'Synthetic Forum Admin', { role: 'Admin' }))
      });
      assert.equal(adminQuery.status, 200, 'mapped admin can create a valid forum query');
      forumRoots.add(queryAdmin);
      const adminAnswer = await requestJson(databaseUrl(`${forumPath}/${createdQueryId}/answers/${answerAdmin}`, adminIdToken), {
        method: 'PUT', body: JSON.stringify(forumAnswer(adminRegNo, 'Synthetic Forum Admin', { role: 'Admin' }))
      });
      assert.equal(adminAnswer.status, 200, 'mapped admin can create a valid answer under an existing query');
      const adminDeleteAnswer = await requestJson(databaseUrl(`${forumPath}/${createdQueryId}/answers/${createdAnswerId}`, adminIdToken), { method: 'DELETE' });
      assert.equal(adminDeleteAnswer.status, 200, 'mapped admin can delete a forum answer');
      const adminDeleteQuery = await requestJson(databaseUrl(`${forumPath}/${queryAdmin}`, adminIdToken), { method: 'DELETE' });
      assert.equal(adminDeleteQuery.status, 200, 'mapped admin can delete a forum query');

      if (forumFailures.length) {
        throw new Error(`Forum emulator security failures: ${forumFailures.join('; ')}`);
      }
    } finally {
      if (backendServer) {
        await new Promise((resolve) => backendServer.close(resolve));
      }
      for (const p of serverPrivateCleanupPaths) {
        await requestJson(databaseUrl(p, 'owner'), { method: 'DELETE' }).catch(() => {});
      }
      for (const p of auditCleanupPaths) {
        await requestJson(databaseUrl(p, 'owner'), { method: 'DELETE' }).catch(() => {});
      }
    }
  } finally {
    for (const queryId of forumRoots) {
      const result = await requestJson(databaseUrl(`cs_department_forum_queries_global/${queryId}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove only this test run’s synthetic forum query');
    }
    if (insightsPublishedByTest) {
      const result = await requestJson(databaseUrl('publicStudentInsights', 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove synthetic publicStudentInsights fixture');
    }
    if (adminWriteCreated) {
      const result = await requestJson(databaseUrl(`globalStudentDB/${adminWriteRegNo}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove admin-written synthetic student record');
    }
    if (tempMappingCreated) {
      const result = await requestJson(databaseUrl(`authUsers/${tempMappingUid}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove temporary admin-managed UID mapping');
    }
    if (forumUid && forumMappingCreated) {
      const result = await requestJson(databaseUrl(`authUsers/${forumUid}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove second synthetic UID mapping');
    }
    if (adminUid && adminMappingCreated) {
      const result = await requestJson(databaseUrl(`authUsers/${adminUid}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove synthetic admin UID mapping');
    }
    if (primaryAdminUid && primaryAdminMappingCreated) {
      const result = await requestJson(databaseUrl(`authUsers/${primaryAdminUid}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove synthetic ADMIN alias UID mapping');
    }
    if (primaryAdminAuthCreated && primaryAdminIdToken) {
      const result = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${API_KEY}&useEmulator=true`, {
        method: 'POST', body: JSON.stringify({ idToken: primaryAdminIdToken })
      });
      assert.equal(result.status, 200, 'remove synthetic ADMIN alias Auth account');
    }
    if (unmappedAuthCreated && unmappedUid) {
      await requestJson(databaseUrl(`authUsers/${unmappedUid}`, 'owner'), { method: 'DELETE' }).catch(() => {});
    }
    if (unmappedAuthCreated && unmappedIdToken) {
      const result = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${API_KEY}&useEmulator=true`, {
        method: 'POST', body: JSON.stringify({ idToken: unmappedIdToken })
      });
      assert.equal(result.status, 200, 'remove synthetic unmapped Auth account');
    }
    if (adminAuthCreated && adminIdToken) {
      const result = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${API_KEY}&useEmulator=true`, {
        method: 'POST', body: JSON.stringify({ idToken: adminIdToken })
      });
      assert.equal(result.status, 200, 'remove synthetic admin Auth account');
    }
    if (forumAuthCreated && forumIdToken) {
      const result = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${API_KEY}&useEmulator=true`, {
        method: 'POST', body: JSON.stringify({ idToken: forumIdToken })
      });
      assert.equal(result.status, 200, 'remove second synthetic Auth account');
    }
    if (uid && mappingCreated) {
      const result = await requestJson(databaseUrl(`authUsers/${uid}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove synthetic trusted UID mapping');
    }
    if (recordCreated) {
      const result = await requestJson(databaseUrl(`globalStudentDB/${regNo}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove synthetic own student record');
    }
    if (otherRecordCreated) {
      const result = await requestJson(databaseUrl(`globalStudentDB/${otherRegNo}`, 'owner'), { method: 'DELETE' });
      assert.equal(result.status, 200, 'remove synthetic unrelated student record');
    }
    if (authCreated && idToken) {
      const result = await requestJson(`${AUTH_BASE}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${API_KEY}&useEmulator=true`, {
        method: 'POST', body: JSON.stringify({ idToken })
      });
      assert.equal(result.status, 200, 'remove synthetic Auth account');
    }
  }
  console.log('PASS synthetic student/admin Auth checks; forum allow/deny and admin checks; synthetic emulator fixtures deleted.');
}

main().catch((error) => {
  console.error(`Emulator integration test failed: ${error && error.message ? error.message : 'unknown failure'}`);
  process.exitCode = 1;
});
