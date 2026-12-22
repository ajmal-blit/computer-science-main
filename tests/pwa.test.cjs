'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const workerSource = read('sw.js');

function pngSize(file) {
  const data = fs.readFileSync(path.join(ROOT, file));
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} must be PNG`);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function createWorker(fetchImpl) {
  const listeners = {};
  const putCalls = [];
  const precached = [];
  const deletedCaches = [];
  const offlineResponse = new Response('offline fallback', { status: 200 });
  const cache = {
    addAll: async (urls) => { precached.push(...urls); },
    put: async (request, response) => { putCalls.push({ request, response }); }
  };
  const cacheStorage = {
    open: async () => cache,
    match: async (key) => String(key).includes('offline.html') ? offlineResponse : undefined,
    keys: async () => ['csdept-portal-cache-v11', 'another-app-cache'],
    delete: async (key) => { deletedCaches.push(key); return true; }
  };
  let skipWaitingCalls = 0;
  const self = {
    location: { origin: 'https://pwa.test' },
    addEventListener: (type, listener) => { listeners[type] = listener; },
    skipWaiting: async () => { skipWaitingCalls += 1; },
    clients: { claim: async () => {} }
  };
  const context = { self, caches: cacheStorage, fetch: fetchImpl, URL, Headers, Response, Promise, console };
  new vm.Script(workerSource, { filename: 'sw.js' }).runInNewContext(context);
  return { listeners, putCalls, precached, deletedCaches, offlineResponse, skipWaitingCalls: () => skipWaitingCalls };
}

test('manifest metadata and icon declarations reference the existing PNGs', () => {
  assert.ok(manifest.name);
  assert.ok(manifest.short_name);
  assert.equal(manifest.start_url, './index.html');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color.toUpperCase(), '#0F3B2E');
  const icons = new Map(manifest.icons.map((icon) => [icon.src, icon]));
  for (const [asset, size, purpose] of [
    ['assets/icon-192.png', '192x192', 'any'],
    ['assets/icon-512.png', '512x512', 'any'],
    ['assets/icon-maskable.png', '512x512', 'maskable'],
    ['assets/apple-touch-icon.png', '180x180', 'any']
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, asset)), `${asset} exists`);
    assert.equal(icons.get(asset)?.sizes, size);
    assert.equal(icons.get(asset)?.purpose, purpose);
    const image = pngSize(asset);
    const expected = Number(size.split('x')[0]);
    assert.deepEqual(image, { width: expected, height: expected });
  }
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `${icon.src} exists`);
  for (const shortcut of manifest.shortcuts || []) {
    for (const icon of shortcut.icons || []) assert.ok(fs.existsSync(path.join(ROOT, icon.src)), `${icon.src} exists`);
  }
});

test('service worker compiles and precaches only existing public static resources', async () => {
  const worker = createWorker(async () => new Response('unused'));
  const installEvent = { waitUntil: (promise) => { installEvent.promise = promise; } };
  worker.listeners.install(installEvent);
  await installEvent.promise;
  assert.ok(worker.precached.includes('./offline.html'));
  for (const url of worker.precached) {
    assert.ok(url.startsWith('./'));
    assert.ok(fs.existsSync(path.join(ROOT, url.slice(2))), `${url} exists`);
    assert.doesNotMatch(url, /dashboard|forum|login|student-data|security\.js|globalStudentDB|authUsers/i, `${url} is not a sensitive page/data resource`);
  }
  assert.match(workerSource, /csdept-portal-cache-v14/);
});

test('service worker cleanup deletes only older caches owned by this app', async () => {
  const worker = createWorker(async () => new Response('unused'));
  let activation;
  worker.listeners.activate({ waitUntil: (promise) => { activation = promise; } });
  await activation;
  assert.deepEqual(worker.deletedCaches, ['csdept-portal-cache-v11']);
});

test('service worker does not cache navigation responses and returns public offline fallback', async () => {
  const worker = createWorker(async () => new Response('private account HTML', {
    status: 200,
    headers: { 'Cache-Control': 'private' }
  }));
  let navigationResponse;
  worker.listeners.fetch({
    request: { method: 'GET', mode: 'navigate', url: 'https://pwa.test/dashboard.html', headers: new Headers() },
    respondWith: (promise) => { navigationResponse = promise; }
  });
  assert.equal((await navigationResponse).status, 200);
  assert.equal(worker.putCalls.length, 0, 'navigation response is never cached');

  const offlineWorker = createWorker(async () => { throw new Error('offline'); });
  let fallbackResponse;
  offlineWorker.listeners.fetch({
    request: { method: 'GET', mode: 'navigate', url: 'https://pwa.test/forum.html', headers: new Headers() },
    respondWith: (promise) => { fallbackResponse = promise; }
  });
  assert.equal(await (await fallbackResponse).text(), 'offline fallback');
});

test('service worker caches only safe allowlisted static responses and waits for user update approval', async () => {
  let privateMode = false;
  const worker = createWorker(async (request) => {
    if (privateMode) return new Response('private style', { headers: { 'Cache-Control': 'private' } });
    return new Response('static style', { headers: { 'Cache-Control': 'public, max-age=300' } });
  });
  assert.equal(worker.skipWaitingCalls(), 0, 'installation does not force activation');

  let staticResponse;
  worker.listeners.fetch({
    request: { method: 'GET', mode: 'cors', url: 'https://pwa.test/style.css', headers: new Headers() },
    respondWith: (promise) => { staticResponse = promise; }
  });
  await staticResponse;
  assert.equal(worker.putCalls.length, 1, 'public allowlisted CSS may be cached');

  privateMode = true;
  let privateStaticResponse;
  worker.listeners.fetch({
    request: { method: 'GET', mode: 'cors', url: 'https://pwa.test/style.css', headers: new Headers() },
    respondWith: (promise) => { privateStaticResponse = promise; }
  });
  await privateStaticResponse;
  assert.equal(worker.putCalls.length, 1);

  let privateResponse;
  worker.listeners.fetch({
    request: { method: 'GET', mode: 'cors', url: 'https://pwa.test/private.json', headers: new Headers() },
    respondWith: (promise) => { privateResponse = promise; }
  });
  assert.equal(privateResponse, undefined, 'unlisted data request bypasses the worker cache');

  const messageEvent = { data: { type: 'SKIP_WAITING' } };
  worker.listeners.message(messageEvent);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(worker.skipWaitingCalls(), 1, 'skipWaiting is called only after the explicit client message');
});

test('PWA update UI requires user approval before activating and reloading a new worker', () => {
  const client = read('pwa-client.js');
  assert.match(client, /registration\.waiting\.postMessage\(\{ type: 'SKIP_WAITING' \}\)/);
  assert.match(client, /if \(updateApproved && !reloadStarted\)[\s\S]*window\.location\.reload\(\)/);
  assert.match(client, /data-pwa-dismiss[\s\S]*notice\.remove\(\)/);
  assert.match(client, /Reload to update[\s\S]*Later/);
});

test('application HTML pages have mobile viewport and manifest metadata', () => {
  const pages = fs.readdirSync(ROOT).filter((name) => name.endsWith('.html') && !['googleaeb8e3d9f39368da.html', 'offline.html'].includes(name));
  assert.ok(pages.length >= 12);
  for (const page of pages) {
    const html = read(page);
    assert.match(html, /<meta[^>]+name=["']viewport["'][^>]*>/i, `${page} viewport`);
    assert.match(html, /<link[^>]+rel=["']manifest["'][^>]+href=["']manifest\.json["']/i, `${page} manifest`);
    assert.match(html, /<script\s+src=["']pwa-client\.js["']><\/script>/i, `${page} loads pwa-client.js`);
  }
  assert.match(read('phase6.css'), /@media\s*\(max-width:\s*680px\)/i);
  assert.match(read('phase6.css'), /min-height:\s*44px\s*!important/);
  assert.match(read('phase4.css'), /:focus-visible/);
  const nav = read('nav-upgrade.js');
  assert.match(nav, /aria-expanded/);
  assert.match(nav, /aria-controls/);
});

test('download page offers no unverified APK link or unsupported offline claims; APK artifact remains untouched', () => {
  const download = read('download.html');
  assert.doesNotMatch(download, /href=["'][^"']+\.apk|malware-free|Works completely offline|Offline Syllabus/i);
  assert.match(download, /Android APK[\s\S]*Coming soon/i);
  assert.match(download, /Add the website to your home screen/i);
  assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'csdept-portal.apk')));
});
