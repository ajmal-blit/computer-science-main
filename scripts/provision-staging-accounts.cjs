#!/usr/bin/env node
'use strict';

/*
 * Synthetic-only emulator & isolated-staging account provisioning tool.
 * Strictly forbids the production project (cs-database-42dd0).
 * Generates unguessable CSPRNG credentials in memory only; never prints or saves secrets.
 */
const crypto = require('node:crypto');
const { PRODUCTION_PROJECT_ID, resolveBackendConfig } = require('../backend/config.cjs');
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

async function signUpSyntheticAuthUser(config, email) {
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
  throw new Error('Hosted staging Auth sign-up requires Identity Toolkit Admin access via firebase-admin in staging operator environment.');
}

async function deleteSyntheticAuthUser(config, rtdb, uid) {
  if (config.mode !== 'emulator') {
    throw new Error('Hosted staging Auth deletion requires firebase-admin in staging operator environment.');
  }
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
}

async function provisionSyntheticStagingAccounts({ env = process.env, rtdb: rtdbOverride = null, createAuthUid = null } = {}) {
  const { config, authEmailDomain } = resolveProvisioningTarget(env);
  const rtdb = rtdbOverride || createFirebaseRestClient(config);

  const existingMappings = (await rtdb.rtdbGet('authUsers')) || {};
  for (const spec of SYNTHETIC_ACCOUNTS) {
    if (Object.values(existingMappings).some((m) => m && m.regNo === spec.regNo)) {
      throw new Error(`Synthetic mapping already exists for ${spec.regNo}; refusing overwrite.`);
    }
    const existingDb = await rtdb.rtdbGet(`globalStudentDB/${spec.regNo}`);
    if (existingDb !== null) {
      throw new Error(`Synthetic student record path occupied for ${spec.regNo}; refusing overwrite.`);
    }
  }

  const credentials = {};
  const createdUids = [];
  try {
    for (const spec of SYNTHETIC_ACCOUNTS) {
      const email = `${spec.regNo.toLowerCase()}@${authEmailDomain}`;
      const password = generateSyntheticPassword();
      const uid = createAuthUid ? await createAuthUid(email, spec) : await signUpSyntheticAuthUser(config, email);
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
      if (!createAuthUid && config.mode === 'emulator') {
        await deleteSyntheticAuthUser(config, rtdb, item.uid).catch(() => {});
      }
    }
    throw error;
  }
}

async function cleanupSyntheticStagingAccounts({ env = process.env, rtdb: rtdbOverride = null, deleteAuthUid = null } = {}) {
  const { config } = resolveProvisioningTarget(env);
  const rtdb = rtdbOverride || createFirebaseRestClient(config);
  const authUsers = (await rtdb.rtdbGet('authUsers')) || {};
  let deleted = 0;

  for (const [uid, mapping] of Object.entries(authUsers)) {
    if (!mapping || mapping.testFixture !== FIXTURE_MARKER) continue;
    await removeCredentialVerifier({ config, rtdb, regNo: mapping.regNo }).catch(() => {});
    await rtdb.rtdbDelete(`globalStudentDB/${mapping.regNo}`).catch(() => {});
    await rtdb.rtdbDelete(`authUsers/${uid}`).catch(() => {});
    if (deleteAuthUid) {
      await deleteAuthUid(uid);
    } else if (config.mode === 'emulator') {
      await deleteSyntheticAuthUser(config, rtdb, uid).catch(() => {});
    }
    deleted += 1;
  }
  return { deleted };
}

if (require.main === module) {
  const action = process.argv[2];
  if (action === 'cleanup') {
    cleanupSyntheticStagingAccounts()
      .then((res) => console.log(JSON.stringify({ action: 'cleanup', deleted: res.deleted })))
      .catch((err) => { console.error(err.message); process.exitCode = 1; });
  } else {
    console.error('Use programmatic provisionSyntheticStagingAccounts() for ephemeral credentials or "cleanup" for teardown.');
    process.exitCode = 1;
  }
}

module.exports = {
  FIXTURE_MARKER,
  SYNTHETIC_ACCOUNTS,
  generateSyntheticPassword,
  resolveProvisioningTarget,
  provisionSyntheticStagingAccounts,
  cleanupSyntheticStagingAccounts
};
