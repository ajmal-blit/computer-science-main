#!/usr/bin/env node
'use strict';

/*
 * Local-emulator static portal + trusted backend server.
 * Mirrors production vercel.json CSP and security headers adapted strictly
 * for the approved loopback demo emulators (127.0.0.1:9099 and 127.0.0.1:9000).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createBackendApp } = require('../backend/server.js');

const ROOT = path.resolve(__dirname, '..');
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

function buildEmulatorCsp(vercelConfig) {
  const prodCsp = vercelConfig.headers
    .flatMap((entry) => entry.headers || [])
    .find((h) => h.key === 'Content-Security-Policy')?.value || '';

  return prodCsp
    .replace(
      'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
      'http://127.0.0.1:9000'
    )
    .replace(
      'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
      'http://127.0.0.1:9000'
    )
    .replace(
      'connect-src ',
      'connect-src http://127.0.0.1:9099 http://127.0.0.1:9000 ws://127.0.0.1:9000 http://127.0.0.1:5500 '
    )
    .replace(/;\s*upgrade-insecure-requests\b/i, '');
}

function startLocalDevServer({
  port = 5500,
  host = '127.0.0.1',
  env = process.env
} = {}) {
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('Local dev server must bind strictly to loopback.');
  }
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const emulatorCsp = buildEmulatorCsp(vercelConfig);
  const backend = createBackendApp({
    ...env,
    FIREBASE_EMULATOR_MODE: 'true',
    FIREBASE_PROJECT_ID: 'demo-cs-dept-local',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
    FIREBASE_DATABASE_URL: 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb'
  });

  const server = http.createServer(async (req, res) => {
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
        'Content-Security-Policy': emulatorCsp,
        ...(ext === '.html' ? { 'Cache-Control': 'no-store' } : {})
      };
      if (baseName === 'manifest.json') {
        headers['Content-Type'] = 'application/manifest+json; charset=utf-8';
      }
      res.writeHead(200, headers);
      res.end(content);
    });
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => resolve({ server, backend, port, host, emulatorCsp }));
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 5500);
  startLocalDevServer({ port }).then(({ host, port: boundPort }) => {
    console.log(`Local emulator portal + API server running at http://${host}:${boundPort}`);
  }).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { startLocalDevServer, buildEmulatorCsp };
