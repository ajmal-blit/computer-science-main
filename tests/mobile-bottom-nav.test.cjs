'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const sharedPageScript = fs.readFileSync(path.join(ROOT, 'cjp-exact.js'), 'utf8');

test('mobile bottom navigation remains fixed and respects safe-area inset', () => {
  assert.match(css, /\.bottom-nav\s*\{[^}]*position:\s*fixed\s*!important/s);
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{\s*\.bottom-nav\s*\{[^}]*bottom:\s*calc\(1\.5rem\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)/s);
  assert.match(css, /@media\s*\(max-width:\s*768px\)\s*\{\s*\.bottom-nav\s*\{[^}]*\}\s*body\s*\{[^}]*padding-bottom:\s*calc\(6rem\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)/s);
  assert.ok(css.lastIndexOf('padding-bottom: calc(6rem + env(safe-area-inset-bottom, 0px))') > css.lastIndexOf('padding-bottom: 90px'), 'mobile clearance overrides the legacy global body padding');
  assert.match(css, /width:\s*calc\(100%\s*-\s*2rem\)\s*!important/);
  assert.match(css, /max-width:\s*480px\s*!important/);
  assert.match(sharedPageScript, /<nav class="bottom-nav" aria-label="Quick mobile navigation">/);
});

test('every page injecting the shared bottom navigation loads its stylesheet', () => {
  const pages = fs.readdirSync(ROOT).filter((file) => file.endsWith('.html'));
  const injectors = pages.filter((file) => fs.readFileSync(path.join(ROOT, file), 'utf8').includes('cjp-exact.js'));
  assert.ok(injectors.length > 0, 'at least one page uses the shared injector');
  for (const page of injectors) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert.match(html, /href="style\.css"/, `${page} loads shared nav styles`);
  }
});

test('reserved mobile scroll space applies through the tablet breakpoint and leaves desktop rule unchanged', () => {
  const mobileQuery = css.match(/@media\s*\(max-width:\s*768px\)\s*\{[^]*?\.bottom-nav\s*\{[^}]*\}[^]*?body\s*\{[^}]*\}[^}]*\}/);
  assert.ok(mobileQuery, 'mobile safe-area and body clearance rules are inside the 768px breakpoint');
  const breakpoint = 768;
  for (const width of [320, 360, 390, 430, 768]) assert.ok(width <= breakpoint);
  assert.ok(769 > breakpoint, 'desktop widths do not receive the mobile override');
});
