'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PRODUCTION_PROJECT_ID, STAGING_PROJECT_ID, STAGING_DATABASE_URL } = require('./config.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');

function isPathInsideRepo(candidatePath) {
  const resolved = path.resolve(candidatePath);
  const rel = path.relative(REPO_ROOT, resolved);
  return Boolean(rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)));
}

function defaultAdcCandidates(env = process.env) {
  const candidates = [];
  if (env.APPDATA) {
    candidates.push(path.join(env.APPDATA, 'gcloud', 'application_default_credentials.json'));
  }
  const home = os.homedir();
  if (home) {
    candidates.push(path.join(home, '.config', 'gcloud', 'application_default_credentials.json'));
  }
  return candidates;
}

function inspectCredentialSource(config, env = process.env) {
  if (config.serviceAccountJson) {
    const sa = config.serviceAccountJson;
    if (sa.project_id === PRODUCTION_PROJECT_ID) {
      throw new Error('Production Firebase service account credentials are strictly forbidden.');
    }
    if (sa.project_id && sa.project_id !== config.projectId) {
      throw new Error(`Service account project_id (${sa.project_id}) does not match configured projectId (${config.projectId}).`);
    }
    return { kind: 'inline-cert', certObj: sa };
  }

  const gacPath = String(config.credentialsPath || env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (gacPath) {
    const resolved = path.resolve(gacPath);
    if (!fs.existsSync(resolved)) {
      throw Object.assign(new Error('GOOGLE_APPLICATION_CREDENTIALS points to a missing file.'), {
        code: 'ERR_MISSING_STAGING_ADC'
      });
    }
    if (isPathInsideRepo(resolved)) {
      throw new Error('GOOGLE_APPLICATION_CREDENTIALS must live outside the repository directory.');
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    } catch (_) {
      throw new Error('GOOGLE_APPLICATION_CREDENTIALS file is not valid JSON.');
    }
    if (parsed && parsed.project_id === PRODUCTION_PROJECT_ID) {
      throw new Error('Production Firebase credential files are strictly forbidden.');
    }
    if (parsed && parsed.type === 'service_account') {
      if (parsed.project_id && parsed.project_id !== config.projectId) {
        throw new Error(`Credential project_id (${parsed.project_id}) does not match configured projectId (${config.projectId}).`);
      }
      return { kind: 'file-cert', certObj: parsed };
    }
    return { kind: 'adc-file', path: resolved };
  }

  for (const adcFile of defaultAdcCandidates(env)) {
    if (fs.existsSync(adcFile)) {
      return { kind: 'adc-default', path: adcFile };
    }
  }

  throw Object.assign(
    new Error(
      `Firebase Admin SDK credentials for ${config.projectId} are missing. Set GOOGLE_APPLICATION_CREDENTIALS to a staging-only service account JSON outside the repository or configure Application Default Credentials.`
    ),
    { code: 'ERR_MISSING_STAGING_ADC' }
  );
}

function assertSafeStagingTarget(config) {
  if (!config || config.projectId === PRODUCTION_PROJECT_ID || String(config.databaseUrl || '').includes(PRODUCTION_PROJECT_ID)) {
    throw new Error('Production Firebase project cs-database-42dd0 is strictly forbidden.');
  }
  if (config.mode === 'local-staging') {
    if (config.projectId !== STAGING_PROJECT_ID) {
      throw new Error(`Local staging Admin SDK requires project ${STAGING_PROJECT_ID}.`);
    }
    const parsedDb = new URL(config.databaseUrl);
    if (parsedDb.protocol !== 'https:' || parsedDb.origin !== STAGING_DATABASE_URL) {
      throw new Error(`Local staging Admin SDK requires database ${STAGING_DATABASE_URL}.`);
    }
  }
}

function createFirebaseAdminClient(config, deps = {}) {
  assertSafeStagingTarget(config);
  const env = deps.env || process.env;
  const credSource = deps.credentialOverride
    ? { kind: 'override', credential: deps.credentialOverride }
    : inspectCredentialSource(config, env);

  const appMod = deps.appModule || require('firebase-admin/app');
  const authMod = deps.authModule || require('firebase-admin/auth');
  const dbMod = deps.dbModule || require('firebase-admin/database');

  let credential;
  if (credSource.kind === 'override') {
    credential = credSource.credential;
  } else if (credSource.kind === 'inline-cert' || credSource.kind === 'file-cert') {
    credential = appMod.cert({ ...credSource.certObj });
  } else {
    credential = appMod.applicationDefault();
  }

  const appName = deps.appName || `gvc-staging-${config.projectId}-${crypto.randomUUID().slice(0, 8)}`;
  const app = appMod.initializeApp(
    {
      credential,
      projectId: config.projectId,
      databaseURL: config.databaseUrl
    },
    appName
  );
  const auth = authMod.getAuth(app);
  const db = dbMod.getDatabase(app);
  const localLocks = new Map();

  function cleanPath(pathName) {
    const clean = String(pathName || '').replace(/^\/+|\/+$/g, '');
    if (clean.includes('..')) throw new Error('Invalid database path.');
    return clean;
  }

  function refFor(pathName) {
    const clean = cleanPath(pathName);
    return clean ? db.ref(clean) : db.ref();
  }

  async function withKeyLock(key, fn) {
    const previous = localLocks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    const chain = previous.then(() => current);
    localLocks.set(key, chain);
    try {
      await previous;
      return await fn();
    } finally {
      release();
      if (localLocks.get(key) === chain) localLocks.delete(key);
    }
  }

  return {
    credentialKind: credSource.kind,
    async rtdbGet(pathName) {
      const snap = await refFor(pathName).once('value');
      return snap.val();
    },
    async rtdbPut(pathName, value) {
      await refFor(pathName).set(value);
      return value;
    },
    async rtdbPush(pathName, value) {
      const pushed = await refFor(pathName).push(value);
      if (!pushed || !pushed.key) throw new Error('RTDB push did not return a key.');
      return pushed.key;
    },
    async rtdbDelete(pathName) {
      await refFor(pathName).remove();
    },
    async rtdbCasTransaction(pathName, updateFn) {
      const clean = cleanPath(pathName);
      return withKeyLock(clean, async () => {
        const result = await refFor(clean).transaction((current) => updateFn(current), undefined, false);
        return {
          committed: Boolean(result && result.committed),
          value: result && result.snapshot ? result.snapshot.val() : null
        };
      });
    },
    async verifyIdToken(idToken) {
      if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) {
        throw new Error('Missing or malformed ID token.');
      }
      const decoded = await auth.verifyIdToken(idToken, true);
      return { uid: decoded.uid, claims: decoded };
    },
    async createCustomToken(uid, claims = undefined) {
      if (typeof uid !== 'string' || !uid || uid.length > 128) {
        throw new Error('Invalid UID for custom token.');
      }
      return claims && Object.keys(claims).length > 0
        ? auth.createCustomToken(uid, claims)
        : auth.createCustomToken(uid);
    },
    async getAuthUserByEmail(email) {
      return auth.getUserByEmail(email);
    },
    async createAuthUser(props) {
      return auth.createUser(props);
    },
    async deleteAuthUser(uid) {
      await auth.deleteUser(uid);
    },
    async close() {
      try { db.goOffline(); } catch (_) {}
      await appMod.deleteApp(app).catch(() => {});
    }
  };
}

module.exports = {
  inspectCredentialSource,
  assertSafeStagingTarget,
  createFirebaseAdminClient
};
