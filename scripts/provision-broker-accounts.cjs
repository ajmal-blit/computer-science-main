#!/usr/bin/env node
'use strict';

/*
 * Emulator-only Auth Broker verifier provisioning & account recovery utility.
 * Validates local emulator safety guards before loading credentials or writing
 * salted scrypt verifiers to serverPrivate/authAccounts/<hmac>.
 */
const { resolveMigrationEnvironment, validateMigrationOptions } = require('./firebase-env-safety.cjs');
const { resolveBackendConfig } = require('../backend/config.cjs');
const { createFirebaseRestClient } = require('../backend/firebase-rest.cjs');
const { hmacKey } = require('../backend/crypto-utils.cjs');
const { provisionCredentialVerifier } = require('../backend/provision.cjs');

function normalizeRegNo(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}

function isValidRegNo(value) {
  const reg = normalizeRegNo(value);
  return reg === 'ADMIN' || /^GVAZSCS\d{3}$/.test(reg);
}

async function provisionFromStudentDb(config, rtdb, { apply = false, unlockAccount = false } = {}) {
  const mappings = (await rtdb.rtdbGet('authUsers')) || {};
  const regToUid = new Map();
  for (const [uid, mapping] of Object.entries(mappings)) {
    const regNo = normalizeRegNo(mapping && mapping.regNo);
    if (isValidRegNo(regNo)) regToUid.set(regNo, uid);
  }

  const dbShallow = (await rtdb.rtdbGet('globalStudentDB', { shallow: 'true' })) || {};
  const regList = Object.keys(dbShallow).map(normalizeRegNo).filter(isValidRegNo).sort();
  let eligible = 0;
  let provisioned = 0;
  let skippedMissingUid = 0;
  let skippedMissingPassword = 0;

  for (const regNo of regList) {
    const uid = regToUid.get(regNo);
    if (!uid) {
      skippedMissingUid += 1;
      continue;
    }
    const password = await rtdb.rtdbGet(`globalStudentDB/${regNo}/password`);
    if (typeof password !== 'string' || password.length < 1 || password.length > 128) {
      skippedMissingPassword += 1;
      continue;
    }
    eligible += 1;
    if (apply) {
      await provisionCredentialVerifier({ config, rtdb, regNo, uid, password });
      if (unlockAccount) {
        const acctRateKey = hmacKey(config.hmacSecret, 'login-acct', regNo);
        await rtdb.rtdbDelete(`serverPrivate/rateLimits/loginAccounts/${acctRateKey}`).catch(() => {});
      }
      provisioned += 1;
    }
  }

  return {
    mode: apply ? 'apply' : 'dry-run',
    scannedRecords: regList.length,
    eligible,
    provisioned,
    skippedMissingUid,
    skippedMissingPassword
  };
}

async function resetAccountCredentials(config, rtdb, { regNo, newPassword, clearLockout = true } = {}) {
  const normalized = normalizeRegNo(regNo);
  if (!isValidRegNo(normalized)) throw new Error('Invalid registration number.');
  const mappings = (await rtdb.rtdbGet('authUsers')) || {};
  const match = Object.entries(mappings).find(([, entry]) => normalizeRegNo(entry && entry.regNo) === normalized);
  if (!match) throw new Error('No trusted authUsers mapping exists for registration number.');
  const [uid] = match;
  await provisionCredentialVerifier({ config, rtdb, regNo: normalized, uid, password: newPassword });
  if (clearLockout) {
    const acctRateKey = hmacKey(config.hmacSecret, 'login-acct', normalized);
    await rtdb.rtdbDelete(`serverPrivate/rateLimits/loginAccounts/${acctRateKey}`).catch(() => {});
  }
  return { reset: true, uidMapped: true, lockoutCleared: Boolean(clearLockout) };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const environment = resolveMigrationEnvironment(env);
  const options = validateMigrationOptions(argv, env);
  const config = resolveBackendConfig({
    ...env,
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_PROJECT_ID: environment.projectId,
    FIREBASE_AUTH_EMULATOR_HOST: environment.authHost,
    FIREBASE_DATABASE_EMULATOR_HOST: environment.databaseHost,
    FIREBASE_DATABASE_URL: environment.databaseUrl
  });
  const rtdb = createFirebaseRestClient(config);
  const result = await provisionFromStudentDb(config, rtdb, {
    apply: options.apply,
    unlockAccount: argv.includes('--clear-lockout')
  });
  console.log(JSON.stringify(result));
}

if (require.main === module) {
  main().catch((error) => {
    const msg = error && error.code === 'ERR_UNSAFE_FIREBASE_ENV' ? error.message : 'Provisioning failed.';
    console.error(msg);
    process.exitCode = 1;
  });
}

module.exports = {
  provisionFromStudentDb,
  resetAccountCredentials
};
