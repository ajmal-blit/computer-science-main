#!/usr/bin/env node
'use strict';

/*
 * Synthetic-only emulator & isolated-staging account provisioning tool.
 * Strictly forbids the production project (cs-database-42dd0).
 * Generates unguessable CSPRNG credentials in memory only; never prints or saves secrets.
 */
const crypto = require('node:crypto');
const { PRODUCTION_PROJECT_ID, STAGING_PROJECT_ID, resolveBackendConfig } = require('../backend/config.cjs');
const { createFirebaseRestClient } = require('../backend/firebase-rest.cjs');
const { provisionCredentialVerifier, removeCredentialVerifier } = require('../backend/provision.cjs');

const FIXTURE_MARKER = 'phase-6-3-11b-staging';
const SYNTHETIC_ACCOUNTS = Object.freeze([
  {
    regNo: 'GVAZSCS998',
    name: 'Synthetic Staging Student',
    role: 'student',
    studentRecord: {
      name: 'Synthetic Staging Student',
      role: 'student',
      sgpa: 8.75,
      attendance: 94,
      tasks: [],
      grades: [{ s: 'C Programming', g: 'A+' }],
      testFixture: FIXTURE_MARKER
    }
  },
  {
    regNo: 'GVAZSCS995',
    name: 'Synthetic Staging Teacher',
    role: 'teacher',
    studentRecord: {
      name: 'Synthetic Staging Teacher',
      role: 'teacher',
      programme: 'B.Sc. Computer Science Faculty',
      testFixture: FIXTURE_MARKER
    }
  },
  {
    regNo: 'GVAZSCS997',
    name: 'Synthetic Staging Admin',
    role: 'admin',
    studentRecord: null
  }
]);

function generateSyntheticPassword() {
  return `Synth-${crypto.randomBytes(18).toString('base64url')}!9Aa`;
}

function resolveProvisioningTarget(env = process.env) {
  if (env.FIREBASE_PROJECT_ID === PRODUCTION_PROJECT_ID) {
    throw new Error('Production Firebase project cs-database-42dd0 is strictly forbidden.');
  }
  const config = resolveBackendConfig(env);
  if (config.projectId === PRODUCTION_PROJECT_ID) {
    throw new Error('Production Firebase project cs-database-42dd0 is strictly forbidden.');
  }
  const authEmailDomain = config.mode === 'emulator'
    ? `${config.projectId}.test`
    : `${config.projectId}.firebaseapp.com`;
  return { config, authEmailDomain };
}

function createProvisioningClient(config) {
  return createFirebaseRestClient(config);
}

async function signUpSyntheticAuthUser(config, rtdb, email, spec) {
  const randomAuthPass = crypto.randomBytes(24).toString('base64url') + '!1Aa';
  if (config.mode === 'emulator') {
    const res = await fetch(
      `http://${config.authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(config.authApiKey)}&useEmulator=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: randomAuthPass, returnSecureToken: true })
      }
    );
    const body = await res.json();
    if (res.status !== 200 || !body.localId) {
      throw new Error(`Emulator Auth user creation failed (HTTP ${res.status}).`);
    }
    return body.localId;
  }
  if (rtdb && typeof rtdb.createAuthUser === 'function') {
    const userRecord = await rtdb.createAuthUser({
      email,
      password: randomAuthPass,
      displayName: spec ? spec.name : undefined,
      disabled: false
    });
    return userRecord.uid;
  }
  throw new Error('Hosted staging Auth sign-up requires firebase-admin or an injected Auth client.');
}

async function deleteSyntheticAuthUser(config, rtdb, uid) {
  if (config.mode === 'emulator') {
    const customToken = await rtdb.createCustomToken(uid);
    const exch = await fetch(
      `http://${config.authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(config.authApiKey)}&useEmulator=true`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: customToken, returnSecureToken: true })
      }
    );
    const exBody = await exch.json();
    if (exBody && exBody.idToken) {
      await fetch(
        `http://${config.authHost}/identitytoolkit.googleapis.com/v1/accounts:delete?key=${encodeURIComponent(config.authApiKey)}&useEmulator=true`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: exBody.idToken })
        }
      );
    }
    return;
  }
  if (rtdb && typeof rtdb.deleteAuthUser === 'function') {
    await rtdb.deleteAuthUser(uid);
    return;
  }
  throw new Error('Hosted staging Auth deletion requires firebase-admin or an injected deleteAuthUid hook.');
}

async function provisionSyntheticStagingAccounts({ env = process.env, rtdb: rtdbOverride = null, createAuthUid = null } = {}) {
  const { config, authEmailDomain } = resolveProvisioningTarget(env);
  const rtdb = rtdbOverride || createProvisioningClient(config);

  const existingMappings = (await rtdb.rtdbGet('authUsers')) || {};
  for (const spec of SYNTHETIC_ACCOUNTS) {
    if (Object.values(existingMappings).some((m) => m && m.regNo === spec.regNo)) {
      throw new Error(`Synthetic mapping already exists for ${spec.regNo}; refusing overwrite.`);
    }
    const existingDb = await rtdb.rtdbGet(`globalStudentDB/${spec.regNo}`);
    if (existingDb !== null) {
      throw new Error(`Synthetic student record path occupied for ${spec.regNo}; refusing overwrite.`);
    }
    if (!createAuthUid && typeof rtdb.lookupAuthUserByEmail === 'function') {
      const email = `${spec.regNo.toLowerCase()}@${authEmailDomain}`;
      const existingAuth = await rtdb.lookupAuthUserByEmail(email);
      if (existingAuth) {
        throw new Error(`Firebase Auth user already exists for ${spec.regNo}; refusing overwrite.`);
      }
    }
  }

  const credentials = {};
  const createdUids = [];
  try {
    for (const spec of SYNTHETIC_ACCOUNTS) {
      const email = `${spec.regNo.toLowerCase()}@${authEmailDomain}`;
      const password = generateSyntheticPassword();
      const uid = createAuthUid ? await createAuthUid(email, spec) : await signUpSyntheticAuthUser(config, rtdb, email, spec);
      createdUids.push({ uid, regNo: spec.regNo });

      await rtdb.rtdbPut(`authUsers/${uid}`, {
        regNo: spec.regNo,
        name: spec.name,
        role: spec.role,
        testFixture: FIXTURE_MARKER
      });
      if (spec.studentRecord) {
        await rtdb.rtdbPut(`globalStudentDB/${spec.regNo}`, spec.studentRecord);
      }
      await provisionCredentialVerifier({ config, rtdb, regNo: spec.regNo, uid, password });
      credentials[spec.regNo] = { uid, role: spec.role, password };
    }
    return { config, rtdb, credentials };
  } catch (error) {
    for (const item of createdUids) {
      await removeCredentialVerifier({ config, rtdb, regNo: item.regNo }).catch(() => {});
      await rtdb.rtdbDelete(`globalStudentDB/${item.regNo}`).catch(() => {});
      await rtdb.rtdbDelete(`authUsers/${item.uid}`).catch(() => {});
      if (!createAuthUid && (config.mode === 'emulator' || typeof rtdb.deleteAuthUser === 'function')) {
        await deleteSyntheticAuthUser(config, rtdb, item.uid).catch(() => {});
      }
    }
    throw error;
  }
}

async function resetSyntheticStagingCredentials({ env = process.env, rtdb: rtdbOverride = null } = {}) {
  const { config, authEmailDomain } = resolveProvisioningTarget(env);
  const rtdb = rtdbOverride || createProvisioningClient(config);

  const authUsers = (await rtdb.rtdbGet('authUsers')) || {};
  const existingAccounts = (await rtdb.rtdbGet('serverPrivate/authAccounts')) || {};
  const syntheticUids = new Set();
  const byReg = new Map();
  for (const [uid, mapping] of Object.entries(authUsers)) {
    if (!mapping || mapping.testFixture !== FIXTURE_MARKER) continue;
    syntheticUids.add(uid);
    byReg.set(mapping.regNo, { uid, mapping });
  }

  // Remove only stale verifier entries belonging to verified synthetic UIDs (never unmarked accounts).
  for (const [acctKey, record] of Object.entries(existingAccounts)) {
    if (record && syntheticUids.has(record.uid)) {
      await rtdb.rtdbDelete(`serverPrivate/authAccounts/${acctKey}`);
    }
  }

  const credentials = {};
  for (const spec of SYNTHETIC_ACCOUNTS) {
    const existing = byReg.get(spec.regNo);
    let uid = existing ? existing.uid : null;
    if (!uid) {
      const email = `${spec.regNo.toLowerCase()}@${authEmailDomain}`;
      const foundAuth = typeof rtdb.lookupAuthUserByEmail === 'function'
        ? await rtdb.lookupAuthUserByEmail(email)
        : null;
      uid = foundAuth ? foundAuth.uid : await signUpSyntheticAuthUser(config, rtdb, email, spec);
      await rtdb.rtdbPut(`authUsers/${uid}`, {
        regNo: spec.regNo,
        name: spec.name,
        role: spec.role,
        testFixture: FIXTURE_MARKER
      });
    }
    const existingStudent = spec.studentRecord ? await rtdb.rtdbGet(`globalStudentDB/${spec.regNo}`) : null;
    if (spec.studentRecord && existingStudent === null) {
      await rtdb.rtdbPut(`globalStudentDB/${spec.regNo}`, spec.studentRecord);
    }
    const password = generateSyntheticPassword();
    await provisionCredentialVerifier({ config, rtdb, regNo: spec.regNo, uid, password });
    credentials[spec.regNo] = { uid, role: spec.role, password };
  }
  return { config, rtdb, credentials };
}

async function cleanupSyntheticStagingAccounts({ env = process.env, rtdb: rtdbOverride = null, deleteAuthUid = null } = {}) {
  const { config } = resolveProvisioningTarget(env);
  const rtdb = rtdbOverride || createProvisioningClient(config);
  let deleted = 0;

  try {
    const authUsers = (await rtdb.rtdbGet('authUsers')) || {};
    for (const [uid, mapping] of Object.entries(authUsers)) {
      if (!mapping || mapping.testFixture !== FIXTURE_MARKER) continue;
      const existingStudent = await rtdb.rtdbGet(`globalStudentDB/${mapping.regNo}`).catch(() => null);
      if (existingStudent && existingStudent.testFixture !== FIXTURE_MARKER) {
        continue;
      }
      await removeCredentialVerifier({ config, rtdb, regNo: mapping.regNo }).catch(() => {});
      if (existingStudent) {
        await rtdb.rtdbDelete(`globalStudentDB/${mapping.regNo}`).catch(() => {});
      }
      await rtdb.rtdbDelete(`authUsers/${uid}`).catch(() => {});
      if (deleteAuthUid) {
        await deleteAuthUid(uid);
      } else if (config.mode === 'emulator' || typeof rtdb.deleteAuthUser === 'function') {
        await deleteSyntheticAuthUser(config, rtdb, uid).catch(() => {});
      }
      deleted += 1;
    }
    return { deleted };
  } finally {
    if (!rtdbOverride && typeof rtdb.close === 'function') {
      await rtdb.close().catch(() => {});
    }
  }
}

if (require.main === module) {
  const action = process.argv[2];
  if (action === 'cleanup') {
    cleanupSyntheticStagingAccounts()
      .then((res) => console.log(JSON.stringify({ action: 'cleanup', deleted: res.deleted })))
      .catch((err) => { console.error(err.message); process.exitCode = 1; });
  } else {
    console.error(`Use programmatic provisionSyntheticStagingAccounts() for ephemeral credentials or "cleanup" for teardown (target ${STAGING_PROJECT_ID} or emulator).`);
    process.exitCode = 1;
  }
}

module.exports = {
  FIXTURE_MARKER,
  SYNTHETIC_ACCOUNTS,
  generateSyntheticPassword,
  resolveProvisioningTarget,
  provisionSyntheticStagingAccounts,
  resetSyntheticStagingCredentials,
  cleanupSyntheticStagingAccounts
};
