'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://computer-science-main.vercel.app';
const PUBLIC = [
  ['index.html', BASE + '/'],
  ['resources.html', BASE + '/resources.html'],
  ['events.html', BASE + '/events.html'],
  ['download.html', BASE + '/download.html']
];

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

function jsonLd(html, filename) {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  assert.ok(match, filename + ' has JSON-LD');
  return JSON.parse(match[1]);
}

test('public pages use absolute self-referential canonical URLs and unique descriptions', () => {
  for (const [filename, canonical] of PUBLIC) {
    const html = read(filename);
    assert.ok(html.includes('<link rel="canonical" href="' + canonical + '">'), filename + ' has the expected canonical');
    const description = html.match(/<meta name="description" content="([^"]+)">/i)?.[1] || '';
    assert.ok(description.length >= 90 && description.length <= 180, filename + ' has a useful meta description');
    assert.doesNotMatch(html, /<meta name="robots" content="noindex/i, filename + ' is intended to be indexable');
  }
});

test('homepage structured data describes the portal and department organization', () => {
  const graph = jsonLd(read('index.html'), 'index.html');
  assert.equal(graph['@context'], 'https://schema.org');
  assert.ok(Array.isArray(graph['@graph']));
  const types = graph['@graph'].map(item => item['@type']);
  assert.ok(types.includes('Organization'));
  assert.ok(types.includes('WebSite'));
  assert.ok(types.includes('WebPage'));
});

test('public content pages have valid WebPage or CollectionPage structured data', () => {
  for (const [filename] of PUBLIC.slice(1)) {
    const schema = jsonLd(read(filename), filename);
    assert.equal(schema['@context'], 'https://schema.org');
    assert.ok(['WebPage', 'CollectionPage'].includes(schema['@type']));
    assert.ok(schema.url.startsWith(BASE + '/'));
    assert.ok(schema.description.length > 40);
  }
});

test('sitemap contains only canonical public pages on the preferred host', () => {
  const sitemap = read('sitemap.xml');
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  const expected = PUBLIC.map(([, canonical]) => canonical);
  assert.deepEqual(urls, expected);
  assert.ok(!urls.some(url => /dashboard|forum|hope|insights|my-card|login|workbench/i.test(url)));
  assert.ok(read('robots.txt').includes('Sitemap: ' + BASE + '/sitemap.xml'));
});

test('key pages link to related public pages from their main body content', () => {
  for (const [filename, targets] of [
    ['index.html', ['resources.html', 'events.html', 'about-developers.html']],
    ['resources.html', ['events.html', 'download.html']],
    ['events.html', ['resources.html', 'download.html']],
    ['download.html', ['resources.html', 'events.html']]
  ]) {
    const html = read(filename);
    for (const target of targets) assert.ok(html.includes('href="' + target + '"'), filename + ' links to ' + target);
  }
  assert.match(read('resources.html'), /seo-related-links/);
  assert.match(read('events.html'), /seo-related-links/);
  assert.match(read('download.html'), /seo-related-links/);
});

test('llms.txt summarizes public pages and protects private student areas', () => {
  const llms = read('llms.txt');
  assert.match(llms, /^# Computer Science Department Portal/m);
  assert.ok(llms.includes(BASE));
  for (const target of ['resources.html', 'events.html', 'download.html']) assert.ok(llms.includes(target));
  assert.match(llms, /require sign-in/i);
  assert.match(llms, /does not currently publish a verified public department email/i);
});

test('llms.txt is served with an explicit text content type', () => {
  const config = JSON.parse(read('vercel.json'));
  const rule = config.headers.find(item => item.source === '/llms.txt');
  assert.ok(rule);
  assert.ok(rule.headers.some(header => header.key === 'Content-Type' && header.value.startsWith('text/plain')));
});

test('event copy uses clear, grammatical descriptions', () => {
  const events = read('events.html');
  assert.ok(events.includes('A two-hour web development workshop covering HTML and CSS.'));
  assert.ok(events.includes('The coordinators guided the session and supported the participants.'));
  assert.ok(!events.includes('The coordinators well handled the event.'));
  assert.ok(!events.includes('executed flawlessly'));
});
