'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const PAGES = [
  'index.html', 'resources.html', 'events.html', 'about-developers.html',
  'download.html', 'offline.html', 'c-programs.html', 'dashboard.html',
  'forum.html', 'hope.html', 'insights.html', 'my-card.html',
  'dbms-workbench.html', 'python-programs.html', 'network-workbench.html',
  'login.html'
];

test('every portal page opts into the shared skeleton loader', () => {
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert.match(html, /class=["'][^"']*cs-skeleton-loading/, page + ' starts in skeleton state');
    assert.match(html, /skeleton-loader\.js/, page + ' loads the shared loader');
  }
});

test('login page uses the same text lockup as the shared site header', () => {
  const html = fs.readFileSync(path.join(ROOT, 'login.html'), 'utf8');
  assert.match(html, /class="masthead login-masthead"/);
  assert.match(html, /class="brand brand-text-lockup"/);
  assert.match(html, /Grace Valley College · Maravattam/);
  assert.doesNotMatch(html, /class="login-brand"/);
});

test('skeleton styles include reduced-motion support and shared page card types', () => {
  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.match(css, /@keyframes csSkeletonShimmer/);
  assert.match(css, /\.resource-section/);
  assert.match(css, /\.wb-card/);
  assert.match(css, /\.login-card/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});

test('navigation renders before the asynchronous session restore begins', () => {
  const source = fs.readFileSync(path.join(ROOT, 'nav-upgrade.js'), 'utf8');
  const buildIndex = source.indexOf('nav.replaceChildren()');
  const restoreIndex = source.indexOf('await restoreSessionInBackground()');
  assert.ok(buildIndex >= 0);
  assert.ok(restoreIndex > buildIndex);
});

test('service worker caches the new loader and keeps API paths network-only', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.match(sw, /csdept-portal-cache-v15/);
  assert.match(sw, /\.\/skeleton-loader\.js/);
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
});
