'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('home student count uses only authenticated published insight data', () => {
  const home = read('index.html');
  const script = read('home-stats.js');
  assert.match(home, /id="home-student-count-panel"[^>]*hidden/);
  assert.match(home, /id="home-student-count"/);
  assert.match(home, /home-stats\.js/);
  assert.match(script, /getSessionAsync\(\)/);
  assert.match(script, /publicStudentInsights/);
  assert.doesNotMatch(script, /globalStudentDB/);
});

test('every page uses the homepage navigation labels and shared department branding', () => {
  const nav = read('nav-upgrade.js');
  for (const label of ["makeLink('Home'", "makeMenu('Department'", "makeLink('Resources'", "makeLink('Events'", "makeMenu('Portals'", "makeLink('App'", "makeLink('Timetable'"]) {
    assert.ok(nav.includes(label), 'shared navigation includes ' + label);
  }
  assert.match(nav, /brand\.classList\.add\('brand-text-lockup'\)/);
  for (const page of ['index.html', 'resources.html', 'events.html', 'my-card.html', 'python-programs.html', 'dbms-workbench.html', 'network-workbench.html']) {
    assert.match(read(page), /nav-upgrade\.js/, page + ' loads the shared navigation');
  }
});

test('resource downloads are marked Coming soon and workbenches have separate pages', () => {
  const resources = read('resources.html');
  assert.match(resources, /Coming soon/);
  assert.match(resources, /href="python-programs\.html"/);
  assert.match(resources, /href="dbms-workbench\.html"/);
  assert.match(resources, /href="network-workbench\.html"/);
  assert.match(read('download.html'), /Android APK/);
  assert.match(read('download.html'), /Coming soon/);
});

test('new workbench pages declare their document titles inside the head', () => {
  for (const page of ['python-programs.html', 'dbms-workbench.html', 'network-workbench.html']) {
    const html = read(page);
    const head = html.slice(0, html.indexOf('</head>'));
    assert.match(head, /<title>[^<]+<\/title>/, page + ' has a title in the document head');
  }
});

test('Python examples include source, sample output, and safe prime handling', () => {
  const python = read('python-programs.html');
  assert.match(python, /10 BEGINNER EXERCISES/);
  assert.match(python, /Sample output/);
  assert.match(python, /if is_prime:/);
  assert.match(python, /prime number/i);
});

test('DBMS and network workbenches are educational examples, not connected production tools', () => {
  const dbms = read('dbms-workbench.html');
  const network = read('network-workbench.html');
  assert.match(dbms, /not connected to a live student database/i);
  for (const keyword of ['PRIMARY KEY', 'SELECT', 'INNER JOIN', 'ACID']) assert.ok(dbms.includes(keyword));
  assert.match(network, /subnet calculator/i);
  assert.match(network, /OSI model/i);
  assert.match(network, /does not scan networks/i);
  assert.match(read('workbench.js'), /subnet-form/);
});

test('student card keeps private fields and provides structured profile guidance', () => {
  const page = read('my-card.html');
  const css = read('my-card-upgrade.css');
  assert.match(page, /auth-pending/);
  assert.match(page, /Register Number/);
  assert.match(page, /SGPA/);
  assert.match(page, /Understanding your card/);
  assert.match(css, /student-id-card/);
  assert.match(css, /\[hidden\]/);
});
