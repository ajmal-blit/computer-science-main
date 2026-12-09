'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const {
  PRODUCTION_PROJECT_ID,
  EMULATOR_PROJECT_ID,
  DATABASE_EMULATOR_URL,
  resolveMigrationEnvironment,
  validateMigrationOptions
} = require('../scripts/firebase-env-safety.cjs');

const repository = path.resolve(__dirname, '..');
const migrationScript = path.join(repository, 'scripts', 'migrate-auth.cjs');
const securitySource = fs.readFileSync(path.join(repository, 'security.js'), 'utf8');

function validMigrationEnvironment(overrides = {}) {
  return {
    APP_ENV: 'local',
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_PROJECT_ID: EMULATOR_PROJECT_ID,
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
    FIREBASE_DATABASE_URL: DATABASE_EMULATOR_URL,
    ...overrides
  };
}

function loadBrowserAuth({ hostname, search = '', storedMode = null, firebase } = {}) {
  const storage = new Map();
  if (storedMode) storage.set('cs_firebase_environment', storedMode);
  const calls = { initialized: [], authEmulator: [], databaseEmulator: [] };
  const fakeDatabase = {
    useEmulator(host, port) { calls.databaseEmulator.push([host, port]); }
  };
  const fakeAuth = {
    useEmulator(url) { calls.authEmulator.push(url); }
  };
  const firebaseSdk = firebase || {
    apps: [],
    initializeApp(options) {
      calls.initialized.push(options);
      const app = { options };
      this.apps.push(app);
      return app;
    },
    app() { return this.apps[0]; },
    auth() { return fakeAuth; },
    database() { return fakeDatabase; }
  };
  const window = {
    location: { hostname, search },
    sessionStorage: {
      getItem(key) { return storage.get(key) || null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); }
    },
    firebase: firebaseSdk
  };
  const context = vm.createContext({
    window,
    firebase: firebaseSdk,
    URLSearchParams,
    Set,
    Date,
    JSON,
    String,
    Object,
    Error,
    console,
    document: { documentElement: { classList: { contains: () => false, remove() {} } } }
  });
  vm.runInContext(securitySource, context, { filename: 'security.js' });
  return { auth: window.CSAuth, calls, storage, firebase: firebaseSdk };
}

test('production project ID is always rejected by local migration guard', () => {
  assert.throws(
    () => resolveMigrationEnvironment(validMigrationEnvironment({ FIREBASE_PROJECT_ID: PRODUCTION_PROJECT_ID })),
    /Production Firebase project is forbidden/
  );
});

test('missing environment selection fails closed', () => {
  assert.throws(() => resolveMigrationEnvironment({}), /APP_ENV must explicitly be local/);
  assert.throws(
    () => resolveMigrationEnvironment(validMigrationEnvironment({ APP_ENV: 'staging' })),
    /APP_ENV must explicitly be local/
  );
});

test('missing or non-loopback emulator configuration is rejected', () => {
  assert.throws(
    () => resolveMigrationEnvironment(validMigrationEnvironment({ FIREBASE_EMULATOR_MODE: '' })),
    /FIREBASE_EMULATOR_MODE=true is required/
  );
  assert.throws(
    () => resolveMigrationEnvironment(validMigrationEnvironment({ FIREBASE_AUTH_EMULATOR_HOST: '' })),
    /Auth emulator must use the approved loopback/
  );
  assert.throws(
    () => resolveMigrationEnvironment(validMigrationEnvironment({ FIREBASE_DATABASE_EMULATOR_HOST: 'remote.test:9000' })),
    /Database emulator must use the approved loopback/
  );
});

test('production and non-emulator database URLs are rejected', () => {
  for (const url of [
    'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
    'https://example.invalid/database',
    'http://127.0.0.1:9000/?ns=wrong-project'
  ]) {
    assert.throws(
      () => resolveMigrationEnvironment(validMigrationEnvironment({ FIREBASE_DATABASE_URL: url })),
      /FIREBASE_DATABASE_URL must be the approved local emulator URL/
    );
  }
});

test('emulator configuration is accepted only as an explicit complete selection', () => {
  const target = resolveMigrationEnvironment(validMigrationEnvironment());
  assert.equal(target.environment, 'local-emulator');
  assert.equal(target.projectId, EMULATOR_PROJECT_ID);
  assert.equal(target.databaseUrl, 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb');
  assert.equal(target.databaseUrl, DATABASE_EMULATOR_URL);
  assert.equal(target.authEmailDomain, 'demo-cs-dept-local.test');
});

test('Firebase CLI default project is the local demo emulator, never production', () => {
  const firebaseRc = JSON.parse(fs.readFileSync(path.join(repository, '.firebaserc'), 'utf8'));
  assert.equal(firebaseRc.projects.default, EMULATOR_PROJECT_ID);
  assert.notEqual(firebaseRc.projects.default, PRODUCTION_PROJECT_ID);
});

test('implicit credentials and project overrides are rejected', () => {
  for (const name of ['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'GCLOUD_PROJECT', 'FIREBASE_CONFIG', 'FIREBASE_TOKEN']) {
    assert.throws(
      () => resolveMigrationEnvironment(validMigrationEnvironment({ [name]: 'configured' })),
      new RegExp(`Remove ${name}`)
    );
  }
});

test('--apply requires two independent emulator write confirmations', () => {
  const target = validMigrationEnvironment();
  assert.throws(() => validateMigrationOptions(['--apply'], target), /--confirm-emulator-project=demo-cs-dept-local/);
  assert.throws(
    () => validateMigrationOptions(['--apply', '--confirm-emulator-project=demo-cs-dept-local'], target),
    /CS_ALLOW_EMULATOR_MIGRATION_WRITES=YES/
  );
  assert.deepEqual(
    validateMigrationOptions(
      ['--apply', '--confirm-emulator-project=demo-cs-dept-local'],
      { ...target, CS_ALLOW_EMULATOR_MIGRATION_WRITES: 'YES' }
    ),
    { apply: true, removeLegacyPasswords: false }
  );
  assert.throws(() => validateMigrationOptions(['--remove-legacy-passwords'], target), /requires --apply/);
});

test('migration subprocess rejects missing environment before loading Firebase Admin SDK', () => {
  const result = spawnSync(process.execPath, [migrationScript], {
    cwd: repository,
    encoding: 'utf8',
    env: {
      ...process.env,
      APP_ENV: '',
      FIREBASE_EMULATOR_MODE: '',
      FIREBASE_PROJECT_ID: '',
      FIREBASE_AUTH_EMULATOR_HOST: '',
      FIREBASE_DATABASE_EMULATOR_HOST: '',
      FIREBASE_DATABASE_URL: '',
      GOOGLE_APPLICATION_CREDENTIALS: '',
      GOOGLE_CLOUD_PROJECT: '',
      GCLOUD_PROJECT: '',
      FIREBASE_CONFIG: '',
      FIREBASE_TOKEN: ''
    }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /APP_ENV must explicitly be local/);
  assert.doesNotMatch(result.stderr, /Cannot find module 'firebase-admin'/);
  assert.doesNotMatch(result.stdout + result.stderr, /cs-database-42dd0-default-rtdb/);
});

test('migration --apply without safety confirmations is rejected before Firebase Admin loads', () => {
  const result = spawnSync(process.execPath, [migrationScript, '--apply'], {
    cwd: repository,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...validMigrationEnvironment(),
      GOOGLE_APPLICATION_CREDENTIALS: '',
      GOOGLE_CLOUD_PROJECT: '',
      GCLOUD_PROJECT: '',
      FIREBASE_CONFIG: '',
      FIREBASE_TOKEN: '',
      CS_ALLOW_EMULATOR_MIGRATION_WRITES: ''
    }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--confirm-emulator-project=demo-cs-dept-local/);
  assert.doesNotMatch(result.stderr, /Cannot find module 'firebase-admin'/);
});

test('browser Firebase fails closed on localhost without explicit emulator selection', () => {
  const { auth, calls } = loadBrowserAuth({ hostname: 'localhost' });
  assert.throws(() => auth.initFirebase(), /Local Firebase is disabled/);
  assert.equal(calls.initialized.length, 0);
});

test('browser Firebase connects explicitly selected local environment to both emulators', () => {
  const { auth, calls, storage } = loadBrowserAuth({ hostname: 'localhost', search: '?firebaseEnv=emulator' });
  auth.initFirebase();
  assert.equal(calls.initialized.length, 1);
  assert.equal(calls.initialized[0].projectId, EMULATOR_PROJECT_ID);
  assert.equal(calls.initialized[0].databaseURL, DATABASE_EMULATOR_URL);
  assert.deepEqual(calls.authEmulator, ['http://127.0.0.1:9099']);
  assert.deepEqual(calls.databaseEmulator, [['127.0.0.1', 9000]]);
  assert.equal(storage.get('cs_firebase_environment'), 'emulator');
});

test('local emulator choice persists for same-origin page navigation', () => {
  const first = loadBrowserAuth({ hostname: '127.0.0.1', search: '?firebaseEnv=emulator' });
  first.auth.resolveFirebaseEnvironment();
  const second = loadBrowserAuth({ hostname: '127.0.0.1', storedMode: first.storage.get('cs_firebase_environment') });
  assert.equal(second.auth.resolveFirebaseEnvironment().mode, 'emulator');
});

test('browser Firebase never uses production config on non-production hosts', () => {
  const { auth, calls } = loadBrowserAuth({ hostname: 'feature-branch.vercel.app' });
  assert.throws(() => auth.initFirebase(), /Firebase is disabled on this host/);
  assert.equal(calls.initialized.length, 0);
});

test('known production origin retains the existing production Firebase configuration unchanged', () => {
  const { auth, calls } = loadBrowserAuth({ hostname: 'csdept2026.vercel.app' });
  const environment = auth.resolveFirebaseEnvironment();
  assert.equal(environment.mode, 'production');
  assert.equal(environment.config.projectId, PRODUCTION_PROJECT_ID);
  assert.equal(environment.config.databaseURL, 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app');
  auth.initFirebase();
  assert.equal(calls.initialized[0].projectId, PRODUCTION_PROJECT_ID);
  assert.equal(calls.authEmulator.length, 0);
  assert.equal(calls.databaseEmulator.length, 0);

  const legacy = loadBrowserAuth({ hostname: 'computer-science-main.vercel.app' });
  assert.throws(() => legacy.auth.initFirebase(), /Firebase is disabled on this host/);
});

test('an already initialized production app is rejected on localhost', () => {
  const existingProdApp = { options: { projectId: PRODUCTION_PROJECT_ID } };
  const sdk = {
    apps: [existingProdApp],
    app() { return existingProdApp; },
    initializeApp() { throw new Error('Should not initialize over an existing app.'); },
    auth() { return { useEmulator() {} }; },
    database() { return { useEmulator() {} }; }
  };
  const { auth } = loadBrowserAuth({ hostname: 'localhost', search: '?firebaseEnv=emulator', firebase: sdk });
  assert.throws(() => auth.initFirebase(), /Existing Firebase app does not match/);
});

test('migration roleFor preserves student, teacher, and admin roles and rejects invalid roles', () => {
  const { roleFor } = require('../scripts/migrate-auth.cjs');
  assert.equal(roleFor('GVAZSCS001', { role: 'student' }), 'student');
  assert.equal(roleFor('GVAZSCS002', { role: 'Teacher' }), 'teacher');
  assert.equal(roleFor('GVAZSCS003', { role: 'ADMIN' }), 'admin');
  assert.equal(roleFor('GVAZSCS004', {}), 'student');
  assert.equal(roleFor('ADMIN', {}), 'admin');
  assert.equal(roleFor('ADMIN', { role: 'admin' }), 'admin');
  assert.throws(() => roleFor('GVAZSCS005', { role: 'moderator' }), /Unsupported role/);
  assert.throws(() => roleFor('ADMIN', { role: 'student' }), /Unsupported role/);
});

test('migration preserves teacher/student/admin roles, rejects invalid roles, and never overwrites existing mappings', async () => {
  const { runMigration } = require('../scripts/migrate-auth.cjs');
  const environment = resolveMigrationEnvironment(validMigrationEnvironment());

  const makeMockAdmin = (dbState, authUsers = new Map()) => {
    const writes = [];
    const createdAuth = [];
    const removed = [];
    return {
      writes,
      createdAuth,
      removed,
      initializeApp() {},
      auth() {
        return {
          async getUserByEmail(email) {
            if (!authUsers.has(email)) {
              const err = new Error('not found');
              err.code = 'auth/user-not-found';
              throw err;
            }
            return authUsers.get(email);
          },
          async createUser(payload) {
            const user = { uid: `uid-${payload.email}`, email: payload.email };
            authUsers.set(payload.email, user);
            createdAuth.push(payload);
            return user;
          }
        };
      },
      database() {
        return {
          ref(pathName) {
            return {
              async once() {
                if (pathName === 'globalStudentDB') return { val: () => dbState.globalStudentDB };
                if (pathName === 'authUsers') return { val: () => dbState.authUsers };
                if (pathName.startsWith('authUsers/')) {
                  const uid = pathName.slice('authUsers/'.length);
                  return { val: () => dbState.authUsers[uid] || null };
                }
                return { val: () => null };
              },
              async set(val) {
                writes.push({ pathName, val });
                if (pathName.startsWith('authUsers/')) {
                  dbState.authUsers[pathName.slice('authUsers/'.length)] = val;
                }
              },
              async remove() { removed.push(pathName); }
            };
          }
        };
      }
    };
  };

  const dbState = {
    globalStudentDB: {
      ADMIN: { name: 'Dept Admin', role: 'admin', password: 'synth-password-1' },
      GVAZSCS901: { name: 'Synth Student', role: 'student', password: 'synth-password-2' },
      GVAZSCS902: { name: 'Synth Teacher', role: 'teacher', password: 'synth-password-3' }
    },
    authUsers: {
      'uid-existing': { regNo: 'GVAZSCS901', name: 'Existing Student', role: 'student' }
    }
  };
  const existingAuth = new Map([
    ['gvazscs901@demo-cs-dept-local.test', { uid: 'uid-existing', email: 'gvazscs901@demo-cs-dept-local.test' }]
  ]);
  const mockAdmin = makeMockAdmin(dbState, existingAuth);
  await runMigration(mockAdmin, environment, { apply: true, removeLegacyPasswords: false });

  assert.equal(mockAdmin.createdAuth.length, 2, 'only ADMIN and GVAZSCS902 Auth users are created');
  assert.equal(mockAdmin.writes.some((w) => w.pathName === 'authUsers/uid-existing'), false, 'existing mapping is never overwritten');
  assert.equal(dbState.authUsers['uid-gvazscs902@demo-cs-dept-local.test'].role, 'teacher', 'teacher role is preserved');
  assert.equal(dbState.authUsers['uid-admin@demo-cs-dept-local.test'].role, 'admin', 'admin role is preserved');

  // Invalid role must fail before creating Auth accounts or writing mappings.
  const badState = {
    globalStudentDB: { GVAZSCS903: { name: 'Bad Role', role: 'principal', password: 'synth-password-4' } },
    authUsers: {}
  };
  const badAdmin = makeMockAdmin(badState);
  await assert.rejects(
    runMigration(badAdmin, environment, { apply: true, removeLegacyPasswords: false }),
    /Unsupported role/
  );
  assert.equal(badAdmin.createdAuth.length, 0);
  assert.equal(badAdmin.writes.length, 0);

  // Conflicting existing mapping role must fail without overwriting.
  const conflictState = {
    globalStudentDB: { GVAZSCS904: { name: 'Teacher Now', role: 'teacher', password: 'synth-password-5' } },
    authUsers: { 'uid-conflict': { regNo: 'GVAZSCS904', name: 'Old', role: 'student' } }
  };
  const conflictAuth = new Map([
    ['gvazscs904@demo-cs-dept-local.test', { uid: 'uid-conflict', email: 'gvazscs904@demo-cs-dept-local.test' }]
  ]);
  const conflictAdmin = makeMockAdmin(conflictState, conflictAuth);
  await assert.rejects(
    runMigration(conflictAdmin, environment, { apply: true, removeLegacyPasswords: false }),
    /role conflicts/
  );
  assert.equal(conflictAdmin.writes.length, 0);
});
