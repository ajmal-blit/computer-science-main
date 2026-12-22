'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('large event videos do not enter the initial page request queue', () => {
  const html = read('events.html');
  const videos = [...html.matchAll(/<video\\b[\\s\\S]*?<\\/video>/gi)].map((match) => match[0]);
  assert.equal(videos.length, 2, 'both existing event videos remain present');
  for (const video of videos) {
    assert.match(video, /preload="none"/i);
    assert.match(video, /data-lazy-video/i);
    assert.match(video, /<source\\s+data-src="assets\\/(?:video|website-video)\\.mp4"/i);
    assert.doesNotMatch(video, /<source\\s+src=/i, 'video source must not load before intersection');
  }
  assert.match(read('final-polish.js'), /IntersectionObserver/);
});

test('Firebase and authentication bootstrap scripts are deferred on HTML pages', () => {
  const pages = fs.readdirSync(ROOT).filter((file) => file.endsWith('.html'));
  for (const page of pages) {
    const html = read(page);
    for (const match of html.matchAll(/<script\\b[^>]*\\bsrc=["']([^"']+)["']/gi)) {
      if (/firebasejs|security\\.js|auth-page-guard\\.js/.test(match[1])) {
        assert.match(match[0], /\\bdefer\\b/, page + ' must defer ' + match[1]);
      }
    }
  }
});

test('Vercel caches static JS and CSS while keeping HTML and API responses uncached', () => {
  const config = JSON.parse(read('vercel.json'));
  const rule = (source) => config.headers.find((entry) => entry.source === source);
  for (const source of ['/(.*).js', '/(.*).css']) {
    const cache = rule(source)?.headers.find((header) => header.key === 'Cache-Control')?.value || '';
    assert.match(cache, /public/);
    assert.match(cache, /stale-while-revalidate/);
  }
  assert.equal(rule('/(.*).html')?.headers.find((header) => header.key === 'Cache-Control')?.value, 'no-store');
  assert.equal(rule('/api/(.*)')?.headers.find((header) => header.key === 'Cache-Control')?.value, 'no-store');
});
