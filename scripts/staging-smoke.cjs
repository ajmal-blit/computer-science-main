#!/usr/bin/env node
'use strict';

/*
 * End-to-end verification runner against the isolated staging Firebase project
 * (`grace-valley-cs-staging`) using local broker + local staging server on 127.0.0.1.
 * Strictly forbids cs-database-42dd0 and cleans up all temporary test artifacts.
 */
const crypto = require('node:crypto');
const { STAGING_PROJECT_ID, STAGING_DATABASE_URL } = require('../backend/config.cjs');
const { inspectCredentialSource } = require('../backend/firebase-admin.cjs');
const { createBackendApp } = require('../backend/server.js');
const { startLocalStagingServer, resolveStagingWebConfig } = require('./local-staging-dev-server.cjs');
const {
  FIXTURE_MARKER,
  SYNTHETIC_ACCOUNTS,
  provisionSyntheticStagingAccounts,
  resetSyntheticStagingCredentials,
  cleanupSyntheticStagingAccounts
} = require('./provision-staging-accounts.cjs');

async function ensureSyntheticCredentials(env, rtdb) {
  const existingAuthUsers = (await rtdb.rtdbGet('authUsers')) || {};
  const existingSyntheticCount = Object.values(existingAuthUsers)
    .filter((m) => m && m.testFixture === FIXTURE_MARKER && SYNTHETIC_ACCOUNTS.some((s) => s.regNo === m.regNo))
    .length;
  if (existingSyntheticCount === SYNTHETIC_ACCOUNTS.length) {
    const resetResult = await resetSyntheticStagingCredentials({ env, rtdb });
    return { mode: 'reset-existing-synthetic', ...resetResult };
  }
  const createdResult = await provisionSyntheticStagingAccounts({ env, rtdb });
  return { mode: 'provisioned-fresh', ...createdResult };
}

async function runStagingVerification() {
  const hmacSecret = process.env.AUTH_RATE_LIMIT_HMAC_SECRET || crypto.randomBytes(32).toString('hex');
  const env = {
    ...process.env,
    LOCAL_STAGING_MODE: 'true',
    FIREBASE_EMULATOR_MODE: 'false',
    FIREBASE_PROJECT_ID: STAGING_PROJECT_ID,
    FIREBASE_DATABASE_URL: STAGING_DATABASE_URL,
    AUTH_RATE_LIMIT_HMAC_SECRET: hmacSecret,
    HOST: '127.0.0.1',
    ALLOWED_CORS_ORIGINS: 'http://127.0.0.1:5500'
  };

  const backend = createBackendApp(env);
  const webConfig = resolveStagingWebConfig(env);
  let fixtureState = null;
  let stagingServer = null;

  try {
    fixtureState = await ensureSyntheticCredentials(env, backend.rtdb);
    stagingServer = await startLocalStagingServer({ port: 5500, host: '127.0.0.1', env, backendOverride: backend });

    const results = {};
    let studentIdToken = null;
    for (const regNo of ['GVAZSCS998', 'GVAZSCS995', 'GVAZSCS997']) {
      const loginRes = await fetch('http://127.0.0.1:5500/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5500' },
        body: JSON.stringify({ regNo, password: fixtureState.credentials[regNo].password })
      });
      const loginBody = await loginRes.json();
      if (loginRes.status !== 200 || !loginBody.customToken) {
        throw new Error(`Broker custom token mint failed for ${regNo} (HTTP ${loginRes.status}).`);
      }

      const exchRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${encodeURIComponent(webConfig.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: loginBody.customToken, returnSecureToken: true })
        }
      );
      const exchBody = await exchRes.json();
      let resolvedUid = exchBody && exchBody.localId;
      if (!resolvedUid && exchBody && typeof exchBody.idToken === 'string') {
        try {
          const idClaims = JSON.parse(Buffer.from(exchBody.idToken.split('.')[1], 'base64url').toString('utf8'));
          resolvedUid = idClaims.user_id || idClaims.sub || null;
        } catch (_) {}
      }
      if (exchRes.status !== 200 || !exchBody.idToken || !resolvedUid) {
        throw new Error(`Firebase signInWithCustomToken failed for ${regNo} (HTTP ${exchRes.status}).`);
      }
      if (regNo === 'GVAZSCS998') studentIdToken = exchBody.idToken;

      const mapRes = await fetch(
        `${STAGING_DATABASE_URL}/authUsers/${encodeURIComponent(resolvedUid)}.json?auth=${encodeURIComponent(exchBody.idToken)}`
      );
      const mapBody = await mapRes.json();
      if (mapRes.status !== 200 || !mapBody || mapBody.regNo !== regNo) {
        throw new Error(`Trusted UID mapping read failed for ${regNo} (HTTP ${mapRes.status}).`);
      }
      results[regNo] = { status: 'PASS', role: mapBody.role, uid: resolvedUid };
    }

    // Verify wrong password rejection.
    const badLogin = await fetch('http://127.0.0.1:5500/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5500' },
      body: JSON.stringify({ regNo: 'GVAZSCS998', password: 'WrongStagingPassword!1' })
    });
    if (badLogin.status !== 401) {
      throw new Error(`Expected 401 on wrong password, got ${badLogin.status}.`);
    }

    // Verify cross-student read denied by real staging RTDB rules.
    const crossRead = await fetch(
      `${STAGING_DATABASE_URL}/globalStudentDB/GVAZSCS995.json?auth=${encodeURIComponent(studentIdToken)}`
    );
    if (crossRead.status !== 401) {
      throw new Error(`Expected 401 on cross-student RTDB read, got ${crossRead.status}.`);
    }

    console.log(JSON.stringify({
      status: 'PASS',
      fixtureMode: fixtureState.mode,
      projectId: STAGING_PROJECT_ID,
      verifiedAccounts: results,
      wrongPasswordStatus: badLogin.status,
      crossStudentReadStatus: crossRead.status
    }));
  } finally {
    if (stagingServer && stagingServer.server) {
      await new Promise((resolve) => stagingServer.server.close(resolve));
    }
    await backend.rtdb.rtdbDelete('serverPrivate/rateLimits').catch(() => {});
    if (fixtureState && fixtureState.mode === 'provisioned-fresh') {
      await cleanupSyntheticStagingAccounts({ env, rtdb: backend.rtdb }).catch(() => {});
    }
    if (backend && backend.rtdb && typeof backend.rtdb.close === 'function') {
      await backend.rtdb.close().catch(() => {});
    }
  }
}

if (require.main === module) {
  runStagingVerification().catch((err) => {
    console.error(JSON.stringify({ status: 'BLOCKED_OR_FAILED', code: err.code || 'ERR', message: err.message }));
    process.exitCode = 1;
  });
}

module.exports = { runStagingVerification, ensureSyntheticCredentials, inspectCredentialSource };
