#!/usr/bin/env node
'use strict';

/*
 * Production-only, allowlisted Firebase Auth migration.
 * Defaults to dry-run. Never deletes legacy password fields.
 *
 * Required environment:
 * APP_ENV=production-migration
 * FIREBASE_PROJECT_ID=cs-database-42dd0
 * FIREBASE_DATABASE_URL=https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app
 * FIREBASE_SERVICE_ACCOUNT_JSON=<service-account JSON string>
 * AUTH_RATE_LIMIT_HMAC_SECRET=<same secret used by the deployed backend>
 *
 * Apply requires:
 * --apply --confirm-production-project=cs-database-42dd0
 * --backup=/absolute/path/to/private-backup.json --confirm-sensitive-backup
 *
 * Run locally only. Never put credentials or backups in Git.
 */
const fs = require('node:fs');
const path = require('node:path');
const admin = require('firebase-admin');
const { hashPasswordScrypt, hmacKey } = require('../backend/crypto-utils.cjs');

const PROJECT_ID = 'cs-database-42dd0';
const DATABASE_URL = 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app';
const STUDENT_KEY_PATTERN = /^GVAZSCS\\d{3}$/;
const ROLES = new Set(['student', 'teacher', 'admin']);

function argsOf(argv) {
  const backupArg = argv.find((arg) => arg.startsWith('--backup='));
  return {
    apply: argv.includes('--apply'),
    confirmedProject: argv.includes('--confirm-production-project=' + PROJECT_ID),
    confirmSensitiveBackup: argv.includes('--confirm-sensitive-backup'),
    backupPath: backupArg ? backupArg.slice('--backup='.length) : ''
  };
}
function fail(message) { throw new Error(message); }
function normalizeReg(value) { return String(value || '').replace(/\s+/g, '').toUpperCase(); }
function aliasFor(regNo) {
  return (regNo === 'ADMIN' ? 'admin' : regNo.toLowerCase()) + '@' + PROJECT_ID + '.firebaseapp.com';
}
function roleFor(regNo, record) {
  const raw = String(record && record.role || '').trim().toLowerCase();
  const role = raw || (regNo === 'ADMIN' ? 'admin' : 'student');
  if (!ROLES.has(role)) fail('Unsupported role on ' + regNo + '.');
  if (regNo === 'ADMIN' && role !== 'admin') fail('ADMIN record must have role=admin.');
  if (regNo !== 'ADMIN' && role === 'admin') fail('Student allowlist entry ' + regNo + ' cannot be promoted to admin by this script.');
  return role;
}
function safeName(record, regNo) {
  const value = String(record && record.name || regNo)
    .replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return value || regNo;
}
function readConfig(env) {
  if (env.APP_ENV !== 'production-migration') fail('Set APP_ENV=production-migration explicitly.');
  if (env.FIREBASE_EMULATOR_MODE === 'true' || env.FIREBASE_AUTH_EMULATOR_HOST || env.FIREBASE_DATABASE_EMULATOR_HOST) {
    fail('Emulator settings detected. Production migration refuses emulator overrides.');
  }
  if (env.FIREBASE_PROJECT_ID !== PROJECT_ID) fail('FIREBASE_PROJECT_ID must equal ' + PROJECT_ID + '.');
  if (env.FIREBASE_DATABASE_URL !== DATABASE_URL) fail('FIREBASE_DATABASE_URL does not match the approved production database.');
  if (!env.AUTH_RATE_LIMIT_HMAC_SECRET || env.AUTH_RATE_LIMIT_HMAC_SECRET.length < 32) {
    fail('AUTH_RATE_LIMIT_HMAC_SECRET must be the same strong secret configured in Vercel.');
  }
  let serviceAccount;
  try { serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON || ''); }
  catch (_) { fail('FIREBASE_SERVICE_ACCOUNT_JSON is missing or invalid JSON.'); }
  if (serviceAccount.project_id !== PROJECT_ID || !serviceAccount.client_email || !serviceAccount.private_key) {
    fail('Service-account project_id must match the approved production project.');
  }
  return { serviceAccount, hmacSecret: env.AUTH_RATE_LIMIT_HMAC_SECRET };
}
function scryptConfig(env) {
  const positive = (key, fallback) => {
    const n = Number(env[key]);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  const config = {
    N: positive('AUTH_SCRYPT_N', 16384),
    r: positive('AUTH_SCRYPT_R', 8),
    p: positive('AUTH_SCRYPT_P', 1),
    keylen: positive('AUTH_SCRYPT_KEYLEN', 64)
  };
  if (config.N < 16384 || (config.N & (config.N - 1)) !== 0 || config.r < 8 || config.p < 1 || config.keylen < 32) {
    fail('Invalid AUTH_SCRYPT_* settings.');
  }
  return config;
}
function writePrivateBackup(filePath, payload) {
  const absolute = path.resolve(filePath);
  if (fs.existsSync(absolute)) fail('Backup path already exists. Choose a new filename; existing backups are never overwritten.');
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  const fd = fs.openSync(absolute, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(payload, null, 2), 'utf8'); }
  finally { fs.closeSync(fd); }
  try { fs.chmodSync(absolute, 0o600); } catch (_) {}
  return absolute;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const options = argsOf(argv);
  const config = readConfig(env);
  if (options.apply && (!options.confirmedProject || !options.backupPath || !options.confirmSensitiveBackup)) {
    fail('Apply requires project confirmation, --backup=<new-private-file>, and --confirm-sensitive-backup.');
  }
  const params = scryptConfig(env);

  admin.initializeApp({
    credential: admin.credential.cert(config.serviceAccount),
    projectId: PROJECT_ID,
    databaseURL: DATABASE_URL
  });
  const auth = admin.auth();
  const db = admin.database();

  const root = await db.ref('globalStudentDB').once('value');
  const records = root.val() || {};
  const mappingSnapshot = await db.ref('authUsers').once('value');
  const mappings = mappingSnapshot.val() || {};
  const existingAccountSnapshot = await db.ref('serverPrivate/authAccounts').once('value');
  const existingAccounts = existingAccountSnapshot.val() || {};

  const regToMapping = new Map();
  for (const [uid, mapping] of Object.entries(mappings)) {
    const regNo = normalizeReg(mapping && mapping.regNo);
    if (!regNo) continue;
    if (regToMapping.has(regNo) && regToMapping.get(regNo).uid !== uid) {
      fail('Duplicate authUsers mappings exist for ' + regNo + '. No changes were made.');
    }
    regToMapping.set(regNo, { uid, mapping });
  }

  const discoveredKeys = Object.keys(records).map(normalizeReg).filter(Boolean);
  const unexpectedKeys = discoveredKeys.filter((key) => key !== 'ADMIN' && !STUDENT_KEY_PATTERN.test(key));
  if (unexpectedKeys.length) {
    fail('Unexpected keys under globalStudentDB: ' + unexpectedKeys.join(', ') + '. Review them before migration so no student record is silently skipped.');
  }
  const studentKeys = discoveredKeys.filter((key) => STUDENT_KEY_PATTERN.test(key)).sort();
  if (!studentKeys.length) fail('No student registration records were found under globalStudentDB.');
  if (discoveredKeys.includes('ADMIN') && (!records.ADMIN || typeof records.ADMIN !== 'object' || Array.isArray(records.ADMIN))) {
    fail('globalStudentDB/ADMIN exists but is not a valid account record.');
  }
  const targets = [...(discoveredKeys.includes('ADMIN') ? ['ADMIN'] : []), ...studentKeys];

  const plan = [];
  for (const regNo of targets) {
    const record = records[regNo];
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      fail('Missing or invalid globalStudentDB/' + regNo + '. No changes were made.');
    }
    const password = typeof record.password === 'string' ? record.password : '';
    if (password.length < 6 || password.length > 128) {
      fail(regNo + ' has no usable legacy password (Firebase email/password requires 6-128 characters). No changes were made.');
    }
    const email = aliasFor(regNo);
    const role = roleFor(regNo, record);
    const existingMapping = regToMapping.get(regNo) || null;
    let user = null;
    try { user = await auth.getUserByEmail(email); }
    catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
    if (existingMapping && user && existingMapping.uid !== user.uid) {
      fail('Auth user and authUsers mapping conflict for ' + regNo + '. No changes were made.');
    }
    if (existingMapping && !user) {
      fail('authUsers mapping exists but matching email Auth user is missing for ' + regNo + '. Resolve manually before migration.');
    }
    if (user && user.disabled) {
      fail('Firebase Auth account for ' + regNo + ' is disabled. Resolve it manually before migration.');
    }
    if (user) {
      const userMapping = mappings[user.uid];
      if (userMapping && normalizeReg(userMapping.regNo) !== regNo) {
        fail('Firebase UID for ' + regNo + ' is already mapped to a different registration number.');
      }
      if (userMapping && String(userMapping.role || '').trim().toLowerCase() !== role) {
        fail('Existing role mapping conflicts with the expected role for ' + regNo + '.');
      }
    }
    const verifierKey = hmacKey(config.hmacSecret, 'auth-acct', regNo);
    const existingVerifier = existingAccounts[verifierKey];
    if (existingVerifier && existingVerifier.uid && (!user || existingVerifier.uid !== user.uid)) {
      fail('Existing scrypt verifier points to a different UID for ' + regNo + '. No changes were made.');
    }
    plan.push({ regNo, record, password, email, role, user, existingMapping });
  }

  console.log('Production project: ' + PROJECT_ID);
  console.log('Records discovered under globalStudentDB: ' + plan.length);
  console.log('Targets: ' + targets.join(', '));
  console.log('No legacy password fields will be removed.');
  for (const item of plan) {
    console.log(item.regNo + ': ' + (item.user ? 'Auth user exists' : 'Auth user will be created') +
      '; role=' + item.role + '; trusted mapping=' + (item.existingMapping ? 'exists' : 'will be created') +
      '; scrypt verifier=will be written');
  }
  if (!options.apply) {
    console.log('DRY RUN ONLY. No Firebase data was changed. Review output before applying.');
    return;
  }

  const backup = {
    createdAt: new Date().toISOString(),
    projectId: PROJECT_ID,
    warning: 'Contains private student records and legacy plaintext passwords. Keep offline, encrypted, and out of source control.',
    globalStudentDB: records,
    authUsers: mappings,
    serverPrivateAuthAccounts: existingAccounts
  };
  const backupFile = writePrivateBackup(options.backupPath, backup);
  console.log('Private pre-migration backup created: ' + backupFile);

  let completed = 0;
  for (const item of plan) {
    let user = item.user;
    if (!user) {
      user = await auth.createUser({
        email: item.email,
        password: item.password,
        displayName: safeName(item.record, item.regNo),
        disabled: false
      });
    }

    const mappingRef = db.ref('authUsers/' + user.uid);
    const currentMapping = (await mappingRef.once('value')).val();
    const mapping = {
      regNo: item.regNo,
      name: safeName(item.record, item.regNo),
      role: item.role
    };
    if (currentMapping) {
      if (normalizeReg(currentMapping.regNo) !== item.regNo || String(currentMapping.role || '').toLowerCase() !== item.role) {
        fail('Mapping changed during migration for ' + item.regNo + '; stopped. Earlier completed accounts remain mapped.');
      }
    } else {
      await mappingRef.set(mapping);
    }

    const verifier = await hashPasswordScrypt(item.password, params);
    const accountKey = hmacKey(config.hmacSecret, 'auth-acct', item.regNo);
    await db.ref('serverPrivate/authAccounts/' + accountKey).set({
      uid: user.uid,
      ...verifier,
      disabled: false,
      updatedAt: new Date().toISOString()
    });
    completed += 1;
    console.log('Provisioned ' + item.regNo + ' (' + completed + '/' + plan.length + ').');
  }

  console.log('Migration complete for ' + completed + ' allowlisted accounts.');
  console.log('Legacy passwords were retained. Test each account before planning a separate password-removal change.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Migration stopped: ' + String(error && error.message || 'unknown error'));
    process.exitCode = 1;
  }).finally(async () => {
    try { await admin.app().delete(); } catch (_) {}
  });
}
