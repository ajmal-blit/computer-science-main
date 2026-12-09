#!/usr/bin/env node
'use strict';

/*
 * PRODUCTION broker credential provisioning.
 *
 * Creates salted scrypt verifiers at serverPrivate/authAccounts/<hmac> so that
 * POST /api/auth/login can accept the existing student passwords. Source of
 * truth is globalStudentDB/<regNo>/password plus the authUsers/<uid> mapping.
 *
 * Safe by default:
 *   - dry-run unless --apply is passed
 *   - --apply also requires CONFIRM_PRODUCTION_PROVISION=cs-database-42dd0
 *   - existing verifiers are skipped unless --overwrite is passed
 *   - --only GVAZSCS001 (repeatable) limits the run to specific accounts
 *   - passwords and hashes are never printed
 *
 * Required env (use the SAME values as the deployed backend):
 *   FIREBASE_PROJECT_ID=cs-database-42dd0
 *   FIREBASE_DATABASE_URL=https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app
 *   AUTH_RATE_LIMIT_HMAC_SECRET=<backend secret, >= 32 chars>
 *   FIREBASE_SERVICE_ACCOUNT_JSON=<service account JSON with RTDB access>
 *
 * Usage:
 *   node scripts/provision-production-accounts.cjs                      # dry-run
 *   node scripts/provision-production-accounts.cjs --only GVAZSCS001 --apply
 *   node scripts/provision-production-accounts.cjs --apply
 */
const { resolveBackendConfig, PRODUCTION_PROJECT_ID } = require('../backend/config.cjs');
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

function parseArgs(argv) {
  const only = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--only' && argv[i + 1]) only.push(normalizeRegNo(argv[i + 1]));
  }
  return {
    apply: argv.includes('--apply'),
    overwrite: argv.includes('--overwrite'),
    clearLockout: argv.includes('--clear-lockout'),
    only
  };
}

async function provisionProduction(config, rtdb, options = {}) {
  const { apply = false, overwrite = false, clearLockout = false, only = [] } = options;
  const mappings = (await rtdb.rtdbGet('authUsers')) || {};
  const regToUid = new Map();
  for (const [uid, mapping] of Object.entries(mappings)) {
    const regNo = normalizeRegNo(mapping && mapping.regNo);
    if (isValidRegNo(regNo)) regToUid.set(regNo, uid);
  }

  const shallow = (await rtdb.rtdbGet('globalStudentDB', { shallow: 'true' })) || {};
  let regList = Object.keys(shallow).map(normalizeRegNo).filter(isValidRegNo).sort();
  if (only.length) regList = regList.filter((reg) => only.includes(reg));

  const summary = {
    mode: apply ? 'apply' : 'dry-run',
    scanned: regList.length,
    provisioned: 0,
    wouldProvision: 0,
    alreadyHadVerifier: 0,
    skippedMissingUid: [],
    skippedMissingPassword: []
  };

  for (const regNo of regList) {
    const uid = regToUid.get(regNo);
    if (!uid) { summary.skippedMissingUid.push(regNo); continue; }

    const password = await rtdb.rtdbGet(`globalStudentDB/${regNo}/password`);
    if (typeof password !== 'string' || password.length < 1 || password.length > 128) {
      summary.skippedMissingPassword.push(regNo);
      continue;
    }

    const key = hmacKey(config.hmacSecret, 'auth-acct', regNo);
    const existing = await rtdb.rtdbGet(`serverPrivate/authAccounts/${key}`);
    if (existing && !overwrite) { summary.alreadyHadVerifier += 1; continue; }

    if (!apply) { summary.wouldProvision += 1; continue; }

    await provisionCredentialVerifier({ config, rtdb, regNo, uid, password });
    if (clearLockout) {
      const acctKey = hmacKey(config.hmacSecret, 'login-acct', regNo);
      await rtdb.rtdbDelete(`serverPrivate/rateLimits/loginAccounts/${acctKey}`).catch(() => {});
    }
    summary.provisioned += 1;
  }
  return summary;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const options = parseArgs(argv);
  if (env.FIREBASE_EMULATOR_MODE === 'true') {
    throw new Error('Unset FIREBASE_EMULATOR_MODE; this script targets production.');
  }
  if (String(env.FIREBASE_PROJECT_ID || '') !== PRODUCTION_PROJECT_ID) {
    throw new Error(`FIREBASE_PROJECT_ID must be ${PRODUCTION_PROJECT_ID}.`);
  }
  if (options.apply && env.CONFIRM_PRODUCTION_PROVISION !== PRODUCTION_PROJECT_ID) {
    throw new Error(`--apply requires CONFIRM_PRODUCTION_PROVISION=${PRODUCTION_PROJECT_ID}.`);
  }
  const config = resolveBackendConfig(env);
  if (!config.serviceAccountJson) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is required.');
  const rtdb = createFirebaseRestClient(config);
  const result = await provisionProduction(config, rtdb, options);
  console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Provisioning failed: ${error && error.message ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  });
}

module.exports = { provisionProduction, parseArgs };
