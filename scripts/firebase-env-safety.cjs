'use strict';

const PRODUCTION_PROJECT_ID = 'cs-database-42dd0';
const EMULATOR_PROJECT_ID = 'demo-cs-dept-local';
const AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const DATABASE_EMULATOR_HOST = '127.0.0.1:9000';
const DATABASE_EMULATOR_URL = 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb';

const CREDENTIAL_OR_PROJECT_OVERRIDES = [
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_CLOUD_PROJECT',
  'GCLOUD_PROJECT',
  'FIREBASE_CONFIG',
  'FIREBASE_TOKEN'
];

function reject(message) {
  const error = new Error(message);
  error.code = 'ERR_UNSAFE_FIREBASE_ENV';
  throw error;
}

function resolveMigrationEnvironment(env = process.env) {
  if (env.FIREBASE_PROJECT_ID === PRODUCTION_PROJECT_ID) {
    reject('Production Firebase project is forbidden for local migration utilities.');
  }
  if (env.APP_ENV !== 'local') {
    reject('APP_ENV must explicitly be local.');
  }
  if (env.FIREBASE_EMULATOR_MODE !== 'true') {
    reject('FIREBASE_EMULATOR_MODE=true is required.');
  }
  if (env.FIREBASE_PROJECT_ID !== EMULATOR_PROJECT_ID) {
    reject('FIREBASE_PROJECT_ID must be the approved demo emulator project.');
  }
  if (env.FIREBASE_AUTH_EMULATOR_HOST !== AUTH_EMULATOR_HOST) {
    reject('Firebase Auth emulator must use the approved loopback host and port.');
  }
  if (env.FIREBASE_DATABASE_EMULATOR_HOST !== DATABASE_EMULATOR_HOST) {
    reject('Firebase Database emulator must use the approved loopback host and port.');
  }
  if (env.FIREBASE_DATABASE_URL !== DATABASE_EMULATOR_URL) {
    reject('FIREBASE_DATABASE_URL must be the approved local emulator URL.');
  }

  for (const name of CREDENTIAL_OR_PROJECT_OVERRIDES) {
    if (env[name]) reject(`Remove ${name}; implicit credentials and project overrides are not accepted.`);
  }

  return Object.freeze({
    environment: 'local-emulator',
    projectId: EMULATOR_PROJECT_ID,
    authHost: AUTH_EMULATOR_HOST,
    databaseHost: DATABASE_EMULATOR_HOST,
    databaseUrl: DATABASE_EMULATOR_URL,
    authEmailDomain: 'demo-cs-dept-local.test'
  });
}

function validateMigrationOptions(argv = process.argv.slice(2), env = process.env) {
  const apply = argv.includes('--apply');
  const removeLegacyPasswords = argv.includes('--remove-legacy-passwords');
  const expectedConfirmation = `--confirm-emulator-project=${EMULATOR_PROJECT_ID}`;

  if (removeLegacyPasswords && !apply) {
    reject('--remove-legacy-passwords requires --apply.');
  }
  if (argv.some((arg) => arg.startsWith('--confirm-emulator-project=')) && !apply) {
    reject('Emulator write confirmation is valid only with --apply.');
  }
  if (apply) {
    if (!argv.includes(expectedConfirmation)) {
      reject(`--apply requires ${expectedConfirmation}.`);
    }
    if (env.CS_ALLOW_EMULATOR_MIGRATION_WRITES !== 'YES') {
      reject('CS_ALLOW_EMULATOR_MIGRATION_WRITES=YES is required with --apply.');
    }
  }

  return Object.freeze({ apply, removeLegacyPasswords });
}

module.exports = {
  PRODUCTION_PROJECT_ID,
  EMULATOR_PROJECT_ID,
  AUTH_EMULATOR_HOST,
  DATABASE_EMULATOR_HOST,
  DATABASE_EMULATOR_URL,
  resolveMigrationEnvironment,
  validateMigrationOptions
};
