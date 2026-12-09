'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('CSP script sources match external scripts, permit only exact RTDB fallback origin, and disallow wildcards/inline scripts', () => {
  const config = JSON.parse(read('vercel.json'));
  const csp = config.headers.flatMap((entry) => entry.headers || [])
    .find((header) => header.key === 'Content-Security-Policy')?.value;
  assert.ok(csp, 'Vercel must define a Content-Security-Policy');
  const directives = Object.fromEntries(
    csp.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
      const idx = part.indexOf(' ');
      return idx === -1 ? [part, ''] : [part.slice(0, idx), part.slice(idx + 1)];
    })
  );
  const scriptSrc = `script-src ${directives['script-src']}`;
  assert.equal(
    scriptSrc,
    "script-src 'self' https://www.gstatic.com https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app"
  );
  assert.doesNotMatch(directives['script-src'], /\*|unsafe-inline|unsafe-eval|(?:^|\s)https:(?:\s|$)/, 'script-src must not contain wildcards, unsafe directives, or broad https:');
  assert.equal(
    `frame-src ${directives['frame-src']}`,
    "frame-src 'self' https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app"
  );
  assert.doesNotMatch(directives['frame-src'], /\*|unsafe-inline|unsafe-eval|(?:^|\s)https:(?:\s|$)/);
  assert.equal(directives['object-src'], "'none'");
  assert.equal(directives['base-uri'], "'self'");
  assert.equal(directives['frame-ancestors'], "'none'");
  assert.equal(directives['form-action'], "'self'");
  assert.match(directives['connect-src'], /wss:\/\/\*\.firebasedatabase\.app/);

  const externalHosts = new Set();
  const htmlFiles = fs.readdirSync(ROOT).filter((file) => file.endsWith('.html'));
  for (const file of htmlFiles) {
    const html = read(file);
    assert.doesNotMatch(html, /<script\b(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/i, `${file} has no inline script`);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${file} has no inline event handler`);
    for (const match of html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
      if (/^https?:\/\//i.test(match[1])) externalHosts.add(new URL(match[1]).origin);
    }
  }
  assert.deepEqual([...externalHosts], ['https://www.gstatic.com']);
  assert.match(csp, /style-src 'self' 'unsafe-inline'/, 'inline styles remain allowed until their separate inventory is addressed');
});

test('protected pages retain auth-pending behavior after inline guard migration', () => {
  const consumerPages = {
    'dashboard.html': 'dashboard-secure.js',
    'forum.html': 'forum.js',
    'insights.html': 'insights-secure.js',
    'my-card.html': 'my-card.js'
  };
  for (const [page, consumer] of Object.entries(consumerPages)) {
    assert.match(read(page), /<html\b[^>]*class="auth-pending"/i, `${page} starts hidden pending auth`);
    assert.ok(read(page).includes(consumer), `${page} loads its auth-guarded consumer`);
  }

  for (const page of ['c-programs.html', 'events.html', 'hope.html', 'resources.html']) {
    assert.match(read(page), /<html\b[^>]*class="auth-pending"/i, `${page} starts hidden pending auth`);
    assert.match(read(page), /<script src="auth-page-guard\.js"><\/script>/, `${page} uses the external auth guard`);
  }
});

test('external auth guard invokes trusted session check and fails closed if unavailable', () => {
  const source = read('auth-page-guard.js');
  let required = 0;
  const location = { replace: (url) => { location.redirectedTo = url; } };
  const document = { documentElement: { classList: { remove() {} } } };
  vm.runInNewContext(source, {
    window: { CSAuth: { requireAuth: () => { required += 1; } }, location },
    document
  });
  assert.equal(required, 1);
  assert.equal(location.redirectedTo, undefined);

  const fallback = { redirectedTo: null };
  vm.runInNewContext(source, {
    window: { location: { replace: (url) => { fallback.redirectedTo = url; } } },
    document
  });
  assert.equal(fallback.redirectedTo, 'login.html?reason=login-required');
});

test('offline retry remains a native reload submission without inline script', () => {
  const offline = read('offline.html');
  assert.match(offline, /<form method="get"><button type="submit">Try again<\/button><\/form>/);
  assert.doesNotMatch(offline, /\son[a-z]+\s*=/i);
});

test('PWA install button remains wired through the existing external controller', () => {
  const download = read('download.html');
  const client = read('pwa-client.js');
  assert.match(download, /class="[^"]*pwa-install-btn[^"]*"/);
  assert.match(download, /<script src="pwa-client\.js"><\/script>/);
  assert.match(client, /querySelectorAll\('\.pwa-install-btn'\)[\s\S]*button\.addEventListener\('click'[\s\S]*window\.installPWA\(\)/);
});

test('canonical SEO metadata aligns with https://csdept2026.vercel.app', () => {
  const sitemap = read('sitemap.xml');
  const robots = read('robots.txt');
  const readme = read('README.md');
  assert.match(robots, /^Sitemap: https:\/\/csdept2026\.vercel\.app\/sitemap\.xml\s*$/m);
  assert.doesNotMatch(sitemap, /computer-science-main\.vercel\.app/);
  assert.doesNotMatch(robots, /computer-science-main\.vercel\.app/);
  assert.doesNotMatch(readme, /computer-science-main\.vercel\.app/);
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length >= 8);
  for (const loc of locs) {
    assert.ok(loc.startsWith('https://csdept2026.vercel.app/'), `unexpected sitemap URL ${loc}`);
  }
});

test('Auth emulator integration harness is fixed to the approved demo project and loopback endpoints', () => {
  const integration = read('tests/auth-emulator.integration.cjs');
  assert.ok(integration.includes("const PROJECT_ID = 'demo-cs-dept-local';"));
  assert.ok(integration.includes("const AUTH_HOST = '127.0.0.1:9099';"));
  assert.ok(integration.includes("const DATABASE_HOST = '127.0.0.1:9000';"));
  assert.ok(integration.includes('FIREBASE_DATABASE_URL: `${DATABASE_BASE}/?ns=${DATABASE_NAMESPACE}`'));
  assert.match(integration, /!\['127\.0\.0\.1'\]\.includes\(parsed\.hostname\)/);
});
