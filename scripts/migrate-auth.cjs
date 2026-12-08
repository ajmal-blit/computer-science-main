#!/usr/bin/env node
'use strict';

/*
 * Emulator-only migration utility. It must never be used with a cloud project.
 * This script validates the complete local target before loading firebase-admin.
 */
const {
  resolveMigrationEnvironment,
  validateMigrationOptions
} = require('./firebase-env-safety.cjs');

function normalizeReg(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}
function isSupportedReg(value) {
  return value === 'ADMIN' || /^GVAZSCS\d{3}$/.test(value);
}
function aliasFor(regNo, emailDomain) {
  return (regNo === 'ADMIN' ? 'admin' : regNo.toLowerCase()) + '@' + emailDomain;
}
const SUPPORTED_ROLES = new Set(['student', 'teacher', 'admin']);

function roleFor(regNo, record = {}) {
  const normalizedReg = normalizeReg(regNo);
  const rawRole = record && record.role !== undefined && record.role !== null
    ? String(record.role).trim().toLowerCase()
    : '';
  if (normalizedReg === 'ADMIN') {
    if (!rawRole || rawRole === 'admin') return 'admin';
    throw new Error(`Unsupported role "${record.role}" for ADMIN record.`);
  }
  if (!rawRole) return 'student';
  if (SUPPORTED_ROLES.has(rawRole)) return rawRole;
  throw new Error(`Unsupported role "${record.role}" for ${normalizedReg}.`);
}
function safeName(record, regNo) {
  const name = String(record.name || regNo).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  return name || regNo;
}
function isNotFound(error) {
  return error && error.code === 'auth/user-not-found';
}

async function runMigration(admin, environment, options) {
  // No credential provider is supplied. The Admin SDK is directed to local
  // emulators by the already-validated FIREBASE_*_EMULATOR_HOST variables.
  admin.initializeApp({
    projectId: environment.projectId,
    databaseURL: environment.databaseUrl
  });

  const auth = admin.auth();
  const db = admin.database();
  const snapshot = await db.ref('globalStudentDB').once('value');
  const records = snapshot.val() || {};
  const entries = Object.keys(records)
    .map((key) => ({ regNo: normalizeReg(key), record: records[key] || {} }))
    .filter((item) => isSupportedReg(item.regNo))
    .sort((a, b) => a.regNo.localeCompare(b.regNo));

  const mappingsSnapshot = await db.ref('authUsers').once('value');
  const mappings = mappingsSnapshot.val() || {};
  const mappedRegToUid = new Map();
  for (const [uid, mapping] of Object.entries(mappings)) {
    const regNo = normalizeReg(mapping && mapping.regNo);
    if (!regNo) continue;
    if (mappedRegToUid.has(regNo) && mappedRegToUid.get(regNo) !== uid) {
      throw new Error('Duplicate role mappings exist in emulator data.');
    }
    mappedRegToUid.set(regNo, uid);
  }

  const planned = [];
  let skipped = 0;
  for (const item of entries) {
    const { regNo, record } = item;
    const password = String(record.password || '');
    if (!password || password.length < 6) {
      skipped += 1;
      continue;
    }
    const email = aliasFor(regNo, environment.authEmailDomain);
    const role = roleFor(regNo, record);
    const existingMappedUid = mappedRegToUid.get(regNo) || null;
    let user = null;
    try {
      user = await auth.getUserByEmail(email);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    if (user && existingMappedUid && existingMappedUid !== user.uid) {
      throw new Error('An emulator Auth user conflicts with its role mapping.');
    }
    if (!user && existingMappedUid) {
      throw new Error('An emulator role mapping points to a missing Auth user.');
    }
    planned.push({ regNo, record, email, role, user });
  }

  console.log(`Eligible synthetic emulator records: ${planned.length}; skipped: ${skipped}.`);
  if (!options.apply) {
    console.log('Dry-run complete. No emulator records were changed.');
    return;
  }

  const migrated = [];
  for (const item of planned) {
    let user = item.user;
    if (!user) {
      user = await auth.createUser({
        email: item.email,
        password: String(item.record.password),
        displayName: safeName(item.record, item.regNo),
        disabled: false
      });
    }
    const existing = await db.ref('authUsers/' + user.uid).once('value');
    const existingMapping = existing.val();
    if (existingMapping) {
      if (normalizeReg(existingMapping.regNo) !== item.regNo) {
        throw new Error('An emulator UID is already mapped to a different synthetic record.');
      }
      if (String(existingMapping.role || '').trim().toLowerCase() !== item.role) {
        throw new Error('An emulator UID mapping role conflicts with the source record.');
      }
    } else {
      await db.ref('authUsers/' + user.uid).set({
        regNo: item.regNo,
        name: safeName(item.record, item.regNo),
        role: item.role
      });
    }
    migrated.push(item.regNo);
  }

  if (options.removeLegacyPasswords) {
    for (const regNo of migrated) {
      await db.ref('globalStudentDB/' + regNo + '/password').remove();
    }
  }
  console.log(`Emulator-only run complete. Processed synthetic records: ${migrated.length}.`);
}

async function main(argv = process.argv.slice(2), env = process.env) {
  // Both checks run before firebase-admin is loaded or any Firebase API is called.
  const environment = resolveMigrationEnvironment(env);
  const options = validateMigrationOptions(argv, env);
  console.log('Environment: local Firebase emulators only.');
  console.log(`Project: ${environment.projectId}.`);
  console.log(`Auth emulator: ${environment.authHost}; Database emulator: ${environment.databaseHost}.`);
  console.log(`Mode: ${options.apply ? 'apply (explicit emulator write confirmation)' : 'dry-run'}.`);

  const admin = require('firebase-admin');
  await runMigration(admin, environment, options);
}

if (require.main === module) {
  main().catch((error) => {
    const code = error && error.code === 'ERR_UNSAFE_FIREBASE_ENV' ? error.message : 'Migration failed; detailed error output is suppressed.';
    console.error(code);
    process.exitCode = 1;
  });
}

module.exports = { main, runMigration, roleFor, normalizeReg, isSupportedReg, aliasFor, SUPPORTED_ROLES };
