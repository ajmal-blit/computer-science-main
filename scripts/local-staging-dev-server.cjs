#!/usr/bin/env node
'use strict';

/*
 * Local staging portal + trusted backend server bound strictly to 127.0.0.1.
 * Targets ONLY Firebase staging project `grace-valley-cs-staging` over HTTPS
 * with Firebase Admin SDK credentials via GOOGLE_APPLICATION_CREDENTIALS or ADC.
 * Never modifies checked-in security.js or vercel.json and strictly forbids cs-database-42dd0.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { PRODUCTION_PROJECT_ID, STAGING_PROJECT_ID, STAGING_DATABASE_URL } = require('../backend/config.cjs');
const { createBackendApp } = require('../backend/server.js');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_STAGING_WEB_CONFIG = Object.freeze({
  apiKey: 'AIzaSyAuL5OI-Llz7iNohpvre4EwC2WuRhWnY1k',
  authDomain: 'grace-valley-cs-staging.firebaseapp.com',
  databaseURL: STAGING_DATABASE_URL,
  projectId: STAGING_PROJECT_ID,
  storageBucket: 'grace-valley-cs-staging.firebasestorage.app',
  messagingSenderId: '391838713996',
  appId: '1:391838713996:web:3e9b40908cf7bfe34653a9'
});

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
});

function resolveStagingWebConfig(env = process.env) {
  const projectId = String(env.STAGING_FIREBASE_PROJECT_ID || DEFAULT_STAGING_WEB_CONFIG.projectId).trim();
  const databaseURL = String(env.STAGING_FIREBASE_DATABASE_URL || DEFAULT_STAGING_WEB_CONFIG.databaseURL).trim();
  if (projectId === PRODUCTION_PROJECT_ID || databaseURL.includes(PRODUCTION_PROJECT_ID)) {
    throw new Error('Production Firebase web configuration is strictly forbidden in local staging server.');
  }
  if (projectId !== STAGING_PROJECT_ID || new URL(databaseURL).origin !== STAGING_DATABASE_URL) {
    throw new Error(`Local staging server requires project ${STAGING_PROJECT_ID} and ${STAGING_DATABASE_URL}.`);
  }
  return Object.freeze({
    apiKey: String(env.STAGING_FIREBASE_API_KEY || DEFAULT_STAGING_WEB_CONFIG.apiKey).trim(),
    authDomain: String(env.STAGING_FIREBASE_AUTH_DOMAIN || DEFAULT_STAGING_WEB_CONFIG.authDomain).trim(),
    databaseURL: STAGING_DATABASE_URL,
    projectId: STAGING_PROJECT_ID,
    storageBucket: String(env.STAGING_FIREBASE_STORAGE_BUCKET || DEFAULT_STAGING_WEB_CONFIG.storageBucket).trim(),
    messagingSenderId: String(env.STAGING_FIREBASE_MESSAGING_SENDER_ID || DEFAULT_STAGING_WEB_CONFIG.messagingSenderId).trim(),
    appId: String(env.STAGING_FIREBASE_APP_ID || DEFAULT_STAGING_WEB_CONFIG.appId).trim()
  });
}

function buildLocalStagingCsp(vercelConfig, { port = 5500, host = '127.0.0.1' } = {}) {
  const prodCsp = vercelConfig.headers
    .flatMap((entry) => entry.headers || [])
    .find((h) => h.key === 'Content-Security-Policy')?.value || '';

  return prodCsp
    .split('https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app')
    .join(STAGING_DATABASE_URL)
    .replace(
      'connect-src ',
      `connect-src http://${host}:${port} `
    )
    .replace(/;\s*upgrade-insecure-requests\b/i, '');
}

function patchSecurityForLocalStaging(securitySource, stagingWebConfig) {
  const configPattern = /const productionFirebaseConfig = Object\.freeze\(\{[\s\S]*?\}\);/;
  const envBranchPattern = /if \(requestedMode && requestedMode !== 'emulator'\)/;
  const sessionCheckPattern = /if \(selectedMode !== 'emulator'\)/;
  const returnBlockPattern = /return \{\s*mode: 'emulator',\s*config: Object\.freeze\(\{[\s\S]*?\}\)\s*\};/;

  if (
    !configPattern.test(securitySource) ||
    !envBranchPattern.test(securitySource) ||
    !sessionCheckPattern.test(securitySource) ||
    !returnBlockPattern.test(securitySource)
  ) {
    throw new Error('Could not locate expected security.js markers for local staging isolation.');
  }

  let patched = securitySource
    .replace(
      configPattern,
      `const productionFirebaseConfig = Object.freeze({ disabled: true });\n  const stagingFirebaseConfig = Object.freeze(${JSON.stringify(stagingWebConfig, null, 2)});`
    )
    .replace("const PRODUCTION_HOSTS = new Set(['csdept2026.vercel.app']);", 'const PRODUCTION_HOSTS = new Set([]);')
    .replace(
      envBranchPattern,
      "if (requestedMode && requestedMode !== 'staging')"
    )
    .replace(
      "if (requestedMode === 'emulator') {",
      "if (requestedMode === 'staging') {"
    )
    .replace(
      "window.sessionStorage.setItem('cs_firebase_environment', 'emulator')",
      "window.sessionStorage.setItem('cs_firebase_environment', 'staging')"
    )
    .replace(
      sessionCheckPattern,
      "if (selectedMode !== 'staging')"
    )
    .replace(
      'throw new Error(\'Local Firebase is disabled. Select ?firebaseEnv=emulator to use loopback emulators.\');',
      'throw new Error(\'Local staging Firebase is disabled. Select ?firebaseEnv=staging to use grace-valley-cs-staging.\');'
    )
    .replace(
      returnBlockPattern,
      "return { mode: 'staging', config: stagingFirebaseConfig };"
    );

  if (patched.includes(PRODUCTION_PROJECT_ID) || patched.includes('csdept2026.vercel.app')) {
    throw new Error('Patched staging security.js still references production configuration.');
  }
  return patched;
}

function createLocalStagingHandler({
  port = 5500,
  host = '127.0.0.1',
  env = process.env,
  backendOverride = null
} = {}) {
  if (host !== '127.0.0.1') {
    throw new Error('Local staging dev server must bind strictly to 127.0.0.1.');
  }
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const stagingWebConfig = resolveStagingWebConfig(env);
  const stagingCsp = buildLocalStagingCsp(vercelConfig, { port, host });
  const patchedSecurityJs = patchSecurityForLocalStaging(
    fs.readFileSync(path.join(ROOT, 'security.js'), 'utf8'),
    stagingWebConfig
  );

  const backend = backendOverride || createBackendApp({
    ...env,
    LOCAL_STAGING_MODE: 'true',
    FIREBASE_EMULATOR_MODE: 'false',
    FIREBASE_PROJECT_ID: STAGING_PROJECT_ID,
    FIREBASE_DATABASE_URL: STAGING_DATABASE_URL,
    HOST: '127.0.0.1',
    ALLOWED_CORS_ORIGINS: `http://${host}:${port}`
  });

  const handleRequest = async (req, res) => {
    const rawHost = String((req.headers && req.headers.host) || '').trim();
    let hostName = '';
    try { hostName = rawHost ? new URL(`http://${rawHost}`).hostname.toLowerCase() : ''; } catch (_) {}
    if (hostName !== '127.0.0.1') {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { code: 'host/invalid-host', message: 'Host header must be 127.0.0.1.' } }));
      return;
    }
    const reqUrl = new URL(req.url || '/', `http://${host}:${port}`);
    if (reqUrl.pathname === '/api' || reqUrl.pathname.startsWith('/api/')) {
      await backend.routeRequest(req, res);
      return;
    }

    let relPath = decodeURIComponent(reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname);
    if (relPath.endsWith('/')) relPath += 'index.html';
    const filePath = path.resolve(ROOT, '.' + relPath);
    if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const baseName = path.basename(filePath);
    if (
      relPath.startsWith('/api/') ||
      relPath.startsWith('/backend/') ||
      relPath.startsWith('/functions/') ||
      relPath.startsWith('/node_modules/') ||
      relPath.startsWith('/scripts/') ||
      relPath.startsWith('/tests/') ||
      baseName.startsWith('.')
    ) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    if (relPath === '/security.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': stagingCsp
      });
      res.end(patchedSecurityJs);
      return;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        'Content-Security-Policy': stagingCsp,
        ...(ext === '.html' ? { 'Cache-Control': 'no-store' } : {})
      };
      if (baseName === 'manifest.json') {
        headers['Content-Type'] = 'application/manifest+json; charset=utf-8';
      }
      res.writeHead(200, headers);
      res.end(content);
    });
  };

  return { handleRequest, backend, stagingCsp };
}

function startLocalStagingServer(options = {}) {
  const port = options.port ?? 5500;
  const host = options.host || '127.0.0.1';
  const { handleRequest, backend, stagingCsp } = createLocalStagingHandler(options);
  const server = http.createServer(handleRequest);
  return new Promise((resolve) => {
    server.listen(port, host, () => resolve({ server, backend, port, host, stagingCsp }));
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 5500);
  startLocalStagingServer({ port }).then(({ host, port: boundPort }) => {
    console.log(`Local staging portal (${STAGING_PROJECT_ID}) + API broker running at http://${host}:${boundPort}`);
  }).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = {
  resolveStagingWebConfig,
  buildLocalStagingCsp,
  patchSecurityForLocalStaging,
  createLocalStagingHandler,
  startLocalStagingServer
};
