#!/usr/bin/env node
'use strict';

/*
 * Builds an isolated static staging directory (dist-staging/) from the current
 * repository without modifying checked-in production security.js or vercel.json.
 * Production hostnames and cs-database-42dd0 are strictly rejected.
 */
const fs = require('node:fs');
const path = require('node:path');
const { PRODUCTION_PROJECT_ID } = require('../backend/config.cjs');

const ROOT = path.resolve(__dirname, '..');
const FORBIDDEN_HOSTS = new Set([
  'csdept2026.vercel.app',
  'computer-science-main.vercel.app',
  'gvc-cs.vercel.app'
]);
const PROD_RTDB_ORIGIN = 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app';

function validateStagingBuildConfig(env = process.env) {
  const stagingHost = String(env.STAGING_VERCEL_HOST || '').trim().toLowerCase();
  const projectId = String(env.STAGING_FIREBASE_PROJECT_ID || '').trim();
  const databaseUrl = String(env.STAGING_FIREBASE_DATABASE_URL || '').trim();
  const apiKey = String(env.STAGING_FIREBASE_API_KEY || '').trim();
  const authDomain = String(env.STAGING_FIREBASE_AUTH_DOMAIN || '').trim();
  const storageBucket = String(env.STAGING_FIREBASE_STORAGE_BUCKET || '').trim();
  const messagingSenderId = String(env.STAGING_FIREBASE_MESSAGING_SENDER_ID || '').trim();
  const appId = String(env.STAGING_FIREBASE_APP_ID || '').trim();

  if (
    !stagingHost ||
    stagingHost.includes('*') ||
    stagingHost.includes('/') ||
    stagingHost.includes(':') ||
    !/^[a-z0-9.-]+$/.test(stagingHost) ||
    !stagingHost.includes('.') ||
    FORBIDDEN_HOSTS.has(stagingHost) ||
    stagingHost.endsWith('.csdept2026.vercel.app')
  ) {
    throw new Error('STAGING_VERCEL_HOST must be an exact non-production hostname.');
  }
  if (stagingHost === 'localhost' || stagingHost === '127.0.0.1') {
    throw new Error('STAGING_VERCEL_HOST must be a hosted staging domain, not loopback.');
  }
  if (!projectId || projectId === PRODUCTION_PROJECT_ID || projectId === 'demo-cs-dept-local') {
    throw new Error('STAGING_FIREBASE_PROJECT_ID must be a dedicated non-production staging Firebase project.');
  }
  const parsedDb = new URL(databaseUrl);
  if (parsedDb.protocol !== 'https:' || parsedDb.origin === PROD_RTDB_ORIGIN) {
    throw new Error('STAGING_FIREBASE_DATABASE_URL must be a dedicated HTTPS staging RTDB URL.');
  }
  if (!apiKey || !authDomain || !storageBucket || !messagingSenderId || !appId) {
    throw new Error('All STAGING_FIREBASE_* Web App configuration fields are required.');
  }

  return Object.freeze({
    stagingHost,
    rtdbOrigin: parsedDb.origin,
    firebaseConfig: Object.freeze({
      apiKey,
      authDomain,
      databaseURL: parsedDb.origin,
      projectId,
      storageBucket,
      messagingSenderId,
      appId
    })
  });
}

function patchSecurityForStaging(securitySource, stagingSpec) {
  const configPattern = /const productionFirebaseConfig = Object\.freeze\(\{[\s\S]*?\}\);/;
  const hostsPattern = /const PRODUCTION_HOSTS = new Set\(\[[^\]]*\]\);/;
  if (!configPattern.test(securitySource) || !hostsPattern.test(securitySource)) {
    throw new Error('Could not locate production Firebase configuration markers in security.js.');
  }
  const configReplacement =
    `const productionFirebaseConfig = Object.freeze(${JSON.stringify(stagingSpec.firebaseConfig, null, 2)});`;
  const hostsReplacement =
    `const PRODUCTION_HOSTS = new Set([${JSON.stringify(stagingSpec.stagingHost)}]);`;

  const updated = securitySource
    .replace(configPattern, configReplacement)
    .replace(hostsPattern, hostsReplacement);

  if (
    updated.includes(PRODUCTION_PROJECT_ID) ||
    updated.includes('csdept2026.vercel.app') ||
    !updated.includes(stagingSpec.stagingHost) ||
    !updated.includes(stagingSpec.firebaseConfig.projectId)
  ) {
    throw new Error('Staging security.js build still contains production configuration or missed staging fields.');
  }
  return updated;
}

function patchVercelForStaging(vercelSource, stagingSpec) {
  if (!vercelSource.includes(PROD_RTDB_ORIGIN)) {
    throw new Error('Could not locate production RTDB CSP origin in vercel.json.');
  }
  const updated = vercelSource.split(PROD_RTDB_ORIGIN).join(stagingSpec.rtdbOrigin);
  if (updated.includes(PROD_RTDB_ORIGIN) || !updated.includes(stagingSpec.rtdbOrigin)) {
    throw new Error('Staging vercel.json still contains production RTDB origin.');
  }
  return updated;
}

function shouldSkipStagingEntry(name) {
  if (!name) return true;
  if (name.startsWith('.env') || name.endsWith('.log') || name.endsWith('.key') || name.endsWith('.pem')) {
    return true;
  }
  return false;
}

function copyDirRecursive(srcDir, destDir, skipNames) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (skipNames.has(entry.name) || shouldSkipStagingEntry(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, skipNames);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function prepareStagingClient({ env = process.env, outDir = path.join(ROOT, 'dist-staging') } = {}) {
  const spec = validateStagingBuildConfig(env);
  const skip = new Set([
    '.git',
    '.github',
    '.firebase',
    '.vercel',
    '.firebaserc',
    '.gitignore',
    'node_modules',
    'dist-staging',
    'backend',
    'functions',
    'scripts',
    'tests',
    'docs',
    'package.json',
    'package-lock.json',
    'firebase.json',
    'database.rules.json',
    'database-debug.log',
    'firebase-debug.log',
    'playwright-report',
    'test-results',
    'README.md'
  ]);
  fs.rmSync(outDir, { recursive: true, force: true });
  copyDirRecursive(ROOT, outDir, skip);

  const patchedSecurity = patchSecurityForStaging(fs.readFileSync(path.join(ROOT, 'security.js'), 'utf8'), spec);
  const patchedVercel = patchVercelForStaging(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'), spec);
  fs.writeFileSync(path.join(outDir, 'security.js'), patchedSecurity, 'utf8');
  fs.writeFileSync(path.join(outDir, 'vercel.json'), patchedVercel, 'utf8');

  const proxyFunctionPath = path.join(outDir, 'api', '[...path].js');
  if (!fs.existsSync(proxyFunctionPath)) {
    throw new Error('Staging build is missing api/[...path].js serverless function.');
  }

  return { outDir, stagingHost: spec.stagingHost, projectId: spec.firebaseConfig.projectId, rtdbOrigin: spec.rtdbOrigin };
}

if (require.main === module) {
  try {
    const result = prepareStagingClient();
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  validateStagingBuildConfig,
  patchSecurityForStaging,
  patchVercelForStaging,
  prepareStagingClient
};
