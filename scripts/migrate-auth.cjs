#!/usr/bin/env node
'use strict';

/*
 * One-time migration from globalStudentDB/<REGNO>.password to Firebase Auth.
 * Run locally with a private Firebase service-account credential.
 *
 * Dry run: node scripts/migrate-auth.cjs
 * Apply:   node scripts/migrate-auth.cjs --apply
 * Cleanup: node scripts/migrate-auth.cjs --apply --remove-legacy-passwords
 */
const admin = require('firebase-admin');

const PROJECT_ID = 'cs-database-42dd0';
const DATABASE_URL = 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app';
const EMAIL_DOMAIN = 'cs-database-42dd0.firebaseapp.com';
const APPLY = process.argv.includes('--apply');
const REMOVE_LEGACY = process.argv.includes('--remove-legacy-passwords');

function normalizeReg(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}
function isSupportedReg(value) {
  return value === 'ADMIN' || /^GVAZSCS\d{3}$/.test(value);
}
function aliasFor(regNo) {
  return (regNo === 'ADMIN' ? 'admin' : regNo.toLowerCase()) + '@' + EMAIL_DOMAIN;
}
function roleFor(regNo, record) {
  return regNo === 'ADMIN' || String(record.role || '').toLowerCase() === 'admin'
    ? 'admin'
    : 'student';
}
function safeName(record, regNo) {
  const name = String(record.name || regNo).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  return name || regNo;
}
function isNotFound(error) {
  return error && (error.code === 'auth/user-not-found' || error.code === 'auth/user-not-found');
}

async function main() {
  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error('Set GOOGLE_APPLICATION_CREDENTIALS to a Firebase service-account JSON file outside this repository.');
  }

  admin.initializeApp({
    credential: admin.credential.applicationDefault(),
    projectId: PROJECT_ID,
    databaseURL: DATABASE_URL
  });

  const auth = admin.auth();
  const db = admin.database();
  const snapshot = await db.ref('globalStudentDB').once('value');
  const records = snapshot.val() || {};
  const entries = Object.keys(records)
    .map((key) => ({ regNo: normalizeReg(key), record: records[key] || {} }))
    .filter((item) => isSupportedReg(item.regNo))
    .sort((a, b) => a.regNo.localeCompare(b.regNo));

  const existingMappingsSnapshot = await db.ref('authUsers').once('value');
  const mappings = existingMappingsSnapshot.val() || {};
  const mappedRegToUid = new Map();
  for (const [uid, mapping] of Object.entries(mappings)) {
    const regNo = normalizeReg(mapping && mapping.regNo);
    if (!regNo) continue;
    if (mappedRegToUid.has(regNo) && mappedRegToUid.get(regNo) !== uid) {
      throw new Error('More than one authUsers mapping exists for ' + regNo + '. Resolve duplicate mappings before migration.');
    }
    mappedRegToUid.set(regNo, uid);
  }

  const planned = [];
  const skipped = [];
  for (const item of entries) {
    const { regNo, record } = item;
    const password = String(record.password || '');
    if (!password) {
      skipped.push({ regNo, reason: 'No legacy password field' });
      continue;
    }
    if (password.length < 6) {
      skipped.push({ regNo, reason: 'Legacy password is shorter than Firebase Auth minimum (6 characters)' });
      continue;
    }
    const email = aliasFor(regNo);
    const role = roleFor(regNo, record);
    const existingMappedUid = mappedRegToUid.get(regNo) || null;
    let user = null;
    try {
      user = await auth.getUserByEmail(email);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    if (user && existingMappedUid && existingMappedUid !== user.uid) {
      throw new Error('Existing Auth user for ' + regNo + ' conflicts with the current authUsers mapping. Resolve manually; no password or mapping was changed.');
    }
    if (!user && existingMappedUid) {
      throw new Error('authUsers already maps ' + regNo + ' to a missing Firebase Auth UID. Resolve that mapping before migration.');
    }
    planned.push({ regNo, record, email, role, user, existingMappedUid });
  }

  console.log(APPLY ? 'APPLY MODE: Firebase Auth accounts and mappings will be created.' : 'DRY RUN: no Firebase records will be changed.');
  console.log('Eligible accounts:', planned.length);
  console.log('Skipped records:', skipped.length);
  for (const item of planned) {
    console.log(' - ' + item.regNo + ' (' + item.role + ') ' + (item.user ? 'existing Auth account' : 'create Auth account'));
  }
  for (const item of skipped) console.log(' - SKIP ' + item.regNo + ': ' + item.reason);

  if (!APPLY) {
    console.log('\nReview the list, back up Realtime Database, then rerun with --apply.');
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
    const existingMappingSnapshot = await db.ref('authUsers/' + user.uid).once('value');
    const existingMapping = existingMappingSnapshot.val();
    if (existingMapping && normalizeReg(existingMapping.regNo) !== item.regNo) {
      throw new Error('UID ' + user.uid + ' is already mapped to a different registration number. Stopped safely.');
    }
    await db.ref('authUsers/' + user.uid).set({
      regNo: item.regNo,
      name: safeName(item.record, item.regNo),
      role: item.role
    });
    migrated.push({ regNo: item.regNo, uid: user.uid });
    console.log('Mapped ' + item.regNo + ' successfully.');
  }

  if (REMOVE_LEGACY) {
    console.log('Removing legacy plaintext password fields for migrated accounts…');
    for (const item of migrated) {
      await db.ref('globalStudentDB/' + item.regNo + '/password').remove();
    }
  } else {
    console.log('Legacy password fields were retained. After every account has been tested, rerun with --apply --remove-legacy-passwords to remove them.');
  }

  console.log('\nMigration finished. Accounts migrated:', migrated.length);
  console.log('Skipped records:', skipped.length);
  console.log('Never share the service-account key or commit it to the repository.');
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('\nMigration stopped:', error.message || error);
  process.exit(1);
});
