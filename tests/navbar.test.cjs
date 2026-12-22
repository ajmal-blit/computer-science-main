'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const navSource = fs.readFileSync(path.join(ROOT, 'nav-upgrade.js'), 'utf8');

class FakeClassList {
  constructor(initial = '') { this.values = new Set(initial.split(/\s+/).filter(Boolean)); }
  add(name) { this.values.add(name); }
  remove(name) { this.values.delete(name); }
  contains(name) { return this.values.has(name); }
  toggle(name, force) {
    const add = force === undefined ? !this.contains(name) : force;
    if (add) this.add(name); else this.remove(name);
    return add;
  }
}

function simpleMatches(element, selector) {
  const bits = selector.split('.').slice(1).filter(Boolean);
  const tag = selector.startsWith('.') ? '' : selector.split('.')[0].toLowerCase();
  if (tag && element.tagName !== tag) return false;
  return bits.every((name) => element.classList.contains(name));
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toLowerCase();
    this.ownerDocument = ownerDocument;
    this.classList = new FakeClassList();
    this.attributes = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.dataset = {};
    this.textContent = '';
    this.href = '';
    this.type = '';
    this.hidden = false;
  }
  set className(value) { this.classList = new FakeClassList(value); }
  get className() { return [...this.classList.values].join(' '); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  append(...children) {
    for (const child of children) {
      child.parentNode = this;
      this.children.push(child);
    }
  }
  appendChild(child) { this.append(child); return child; }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  contains(element) {
    for (let node = element; node; node = node.parentNode) if (node === this) return true;
    return false;
  }
  matches(selector) {
    const parts = selector.trim().split(/\s+/);
    if (!simpleMatches(this, parts[parts.length - 1])) return false;
    let ancestor = this.parentNode;
    for (let index = parts.length - 2; index >= 0; index -= 1) {
      while (ancestor && !simpleMatches(ancestor, parts[index])) ancestor = ancestor.parentNode;
      if (!ancestor) return false;
      ancestor = ancestor.parentNode;
    }
    return true;
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    const selectors = selector.split(',').map((part) => part.trim());
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (selectors.some((part) => child.matches(part))) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  focus() { this.ownerDocument.activeElement = this; }
}

function createNavigation(session = null, supportsMouseHover = false) {
  const timers = [];
  let nextTimerId = 1;
  const documentListeners = {};
  const document = {
    activeElement: null,
    listeners: documentListeners,
    documentElement: new FakeElement('html', null),
    createElement(tag) { return new FakeElement(tag, document); },
    querySelector(selector) { return selector === '.masthead' ? header : null; },
    querySelectorAll() { return []; },
    addEventListener(type, listener) { (documentListeners[type] ||= []).push(listener); }
  };
  document.documentElement.ownerDocument = document;
  const header = new FakeElement('header', document);
  header.classList.add('masthead');
  const nav = new FakeElement('nav', document);
  nav.classList.add('site-nav');
  const login = new FakeElement('button', document);
  login.classList.add('login-pill');
  const menuButton = new FakeElement('button', document);
  menuButton.classList.add('menu-toggle');
  header.append(nav, login, menuButton);
  header.querySelector = (selector) => {
    if (selector === '.site-nav') return nav;
    if (selector === '.login-pill, .logout-btn') return login;
    if (selector === '.menu-toggle') return menuButton;
    return header.querySelectorAll(selector)[0] || null;
  };
  const location = { pathname: '/index.html', href: '' };
  let logoutCalled = false;
  const window = {
    CSAuth: session === null ? { getSessionAsync: async () => null } : {
      getSessionAsync: async () => session,
      logout: () => { logoutCalled = true; }
    },
    matchMedia: () => ({ matches: supportsMouseHover }),
    setTimeout: (callback, delay) => {
      const timer = { id: nextTimerId++, callback, delay };
      timers.push(timer);
      return timer.id;
    },
    clearTimeout: (id) => {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index >= 0) timers.splice(index, 1);
    }
  };
  const context = { document, window, location, console };
  new vm.Script(navSource, { filename: 'nav-upgrade.js' }).runInNewContext(context);

  const dispatch = (target, type, extra = {}) => {
    const event = {
      target,
      key: extra.key,
      detail: extra.detail,
      pointerType: extra.pointerType,
      relatedTarget: extra.relatedTarget,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; }
    };
    if (type === 'click' && typeof target.onclick === 'function') target.onclick(event);
    for (let node = target; node && !event.stopped; node = node.parentNode) {
      for (const listener of node.listeners[type] || []) listener(event);
    }
    for (const listener of documentListeners[type] || []) listener(event);
    if (type === 'click' && target.closest('a') === target && !event.defaultPrevented) location.href = target.href;
    return event;
  };
  const ready = documentListeners.DOMContentLoaded[0]();
  return {
    ready, document, header, nav, login, menuButton, location, timers,
    dispatch,
    flushTimers() { for (const timer of timers.splice(0)) timer.callback(); },
    timerDelays() { return timers.map((timer) => timer.delay); },
    logoutCalled: () => logoutCalled
  };
}

test('shared navigation pages all load the shared navbar controller', () => {
  const pages = fs.readdirSync(ROOT).filter((file) => file.endsWith('.html') && !file.startsWith('google'));
  const shared = pages.filter((file) => /class="site-nav"/.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  assert.ok(shared.length >= 10);
  for (const page of shared) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    assert.match(html, /nav-upgrade\.js/, `${page} loads shared navigation`);
    assert.match(html, /class="masthead"/, `${page} has shared header`);
    assert.match(html, /phase4\.css/, `${page} loads shared navigation behavior styles`);
    assert.match(html, /phase6\.css/, `${page} loads shared navigation presentation styles`);
  }
});

test('homepage navigation destinations are rendered as native anchors', async () => {
  const app = createNavigation();
  await app.ready;
  const menus = app.nav.querySelectorAll('.nav-dropdown');
  const linksFor = (menu) => menu.querySelectorAll('.nav-dropdown-menu a').map((link) => [link.textContent, link.href]);
  const allLinks = app.nav.querySelectorAll('a').map((link) => link.href);
  assert.deepEqual(linksFor(menus[0]), [
    ['About', 'index.html#about-section'],
    ['Faculty Board', 'index.html#faculties-section'],
    ['Student Community', 'index.html#students-section'],
    ['Developers', 'about-developers.html']
  ]);
  assert.deepEqual(linksFor(menus[1]), [
    ['Student Insights', 'insights.html'],
    ['Dashboard', 'dashboard.html'],
    ['Discussion Forum', 'forum.html'],
    ['Department Memories', 'hope.html']
  ]);
  for (const destination of ['index.html', 'resources.html', 'events.html', 'download.html', 'https://time-table-cs.vercel.app/']) {
    assert.ok(allLinks.includes(destination), 'homepage navigation includes ' + destination);
  }
});

test('authenticated and administrator portal destinations remain present', async () => {
  const student = createNavigation({ role: 'student' });
  await student.ready;
  let portal = student.nav.querySelectorAll('.nav-dropdown')[1];
  let destinations = portal.querySelectorAll('.nav-dropdown-menu a').map((link) => link.href);
  assert.ok(destinations.includes('my-card.html'));

  const admin = createNavigation({ role: 'admin' });
  await admin.ready;
  portal = admin.nav.querySelectorAll('.nav-dropdown')[2];
  destinations = portal.querySelectorAll('.nav-dropdown-menu a').map((link) => link.href);
  assert.ok(destinations.includes('my-card.html'));
  assert.ok(destinations.includes('my-card.html?manage=1'));
});

test('dropdown toggles prevent default, anchor activation runs before deferred menu close', async () => {
  const app = createNavigation();
  await app.ready;
  const department = app.nav.querySelectorAll('.nav-dropdown')[0];
  const trigger = department.querySelector('.nav-dropdown-trigger');
  const link = department.querySelectorAll('.nav-dropdown-menu a')[0];

  const toggleEvent = app.dispatch(trigger, 'click');
  assert.equal(toggleEvent.defaultPrevented, true);
  assert.equal(department.classList.contains('open'), true);
  assert.equal(app.location.href, '', 'toggle is not treated as navigation');

  const linkEvent = app.dispatch(link, 'click');
  assert.equal(linkEvent.defaultPrevented, false, 'anchor default action remains available');
  assert.equal(app.location.href, 'index.html#about-section', 'browser default navigation fires while the menu is still open');
  assert.equal(department.classList.contains('open'), true, 'menu remains visible through native activation');
  app.flushTimers();
  assert.equal(department.classList.contains('open'), false);
});

test('desktop mouse hover opens, click stays open, and pointer-leave closes after a grace delay', async () => {
  const app = createNavigation(null, true);
  await app.ready;
  const wrap = app.nav.querySelectorAll('.nav-dropdown')[0];
  const trigger = wrap.querySelector('.nav-dropdown-trigger');

  app.dispatch(wrap, 'pointerenter', { pointerType: 'mouse' });
  assert.equal(wrap.classList.contains('open'), true);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');

  app.dispatch(trigger, 'pointerdown', { pointerType: 'mouse' });
  app.dispatch(trigger, 'click', { detail: 1 });
  app.document.activeElement = trigger;
  assert.equal(wrap.classList.contains('open'), true, 'mouse click does not undo hover opening');

  app.dispatch(wrap, 'pointerleave', { pointerType: 'mouse' });
  assert.deepEqual(app.timerDelays(), [180]);
  assert.equal(wrap.classList.contains('open'), true, 'menu remains open during grace delay');
  app.dispatch(wrap, 'pointerenter', { pointerType: 'mouse' });
  app.flushTimers();
  assert.equal(wrap.classList.contains('open'), true, 're-entry cancels the pending close');

  app.dispatch(wrap, 'pointerleave', { pointerType: 'mouse' });
  app.flushTimers();
  assert.equal(wrap.classList.contains('open'), false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
});

test('touch input ignores hover and tap toggles exactly one dropdown at a time', async () => {
  const app = createNavigation(null, false);
  await app.ready;
  const menus = app.nav.querySelectorAll('.nav-dropdown');
  const firstTrigger = menus[0].querySelector('.nav-dropdown-trigger');
  const secondTrigger = menus[1].querySelector('.nav-dropdown-trigger');

  app.dispatch(menus[0], 'pointerenter', { pointerType: 'touch' });
  assert.equal(menus[0].classList.contains('open'), false, 'touch pointerenter does not emulate hover');
  app.dispatch(firstTrigger, 'pointerdown', { pointerType: 'touch' });
  app.document.activeElement = firstTrigger;
  app.dispatch(firstTrigger, 'focusin');
  assert.equal(menus[0].classList.contains('open'), false, 'touch focus does not pre-open before the tap');
  app.dispatch(firstTrigger, 'click', { detail: 1 });
  assert.equal(menus[0].classList.contains('open'), true);

  app.dispatch(secondTrigger, 'pointerdown', { pointerType: 'touch' });
  app.document.activeElement = secondTrigger;
  app.dispatch(secondTrigger, 'focusin');
  app.dispatch(secondTrigger, 'click', { detail: 1 });
  assert.equal(menus[0].classList.contains('open'), false);
  assert.equal(firstTrigger.getAttribute('aria-expanded'), 'false');
  assert.equal(menus[1].classList.contains('open'), true);
  assert.equal(secondTrigger.getAttribute('aria-expanded'), 'true');

  app.dispatch(secondTrigger, 'pointerdown', { pointerType: 'touch' });
  app.dispatch(secondTrigger, 'click', { detail: 1 });
  assert.equal(menus[1].classList.contains('open'), false, 'second tap toggles the same menu closed');
});

test('every dropdown anchor preserves its destination and native click activation', async () => {
  const app = createNavigation();
  await app.ready;
  const menus = app.nav.querySelectorAll('.nav-dropdown');
  const links = menus.flatMap((wrap) => wrap.querySelectorAll('.nav-dropdown-menu a'));
  for (const link of links) {
    const trigger = link.closest('.nav-dropdown').querySelector('.nav-dropdown-trigger');
    app.dispatch(trigger, 'click');
    const click = app.dispatch(link, 'click');
    assert.equal(click.defaultPrevented, false, `${link.textContent} keeps native navigation`);
    assert.equal(app.location.href, link.href, `${link.textContent} destination`);
    app.flushTimers();
  }
});

test('outside click and Escape close dropdown/mobile menu and Escape restores focus', async () => {
  const app = createNavigation();
  await app.ready;
  const outside = new FakeElement('main', app.document);
  const department = app.nav.querySelectorAll('.nav-dropdown')[0];
  const trigger = department.querySelector('.nav-dropdown-trigger');
  app.dispatch(trigger, 'click');
  const homeLink = app.nav.querySelector('a');
  app.dispatch(homeLink, 'click');
  assert.equal(department.classList.contains('open'), false, 'tapping a navbar item outside the dropdown closes it');

  app.dispatch(trigger, 'click');
  app.dispatch(app.menuButton, 'click');
  assert.equal(app.nav.classList.contains('active'), true);
  app.dispatch(outside, 'click');
  assert.equal(department.classList.contains('open'), false);
  assert.equal(app.nav.classList.contains('active'), false);

  app.dispatch(trigger, 'click');
  app.dispatch(trigger, 'keydown', { key: 'ArrowDown' });
  assert.equal(app.document.activeElement.textContent, 'About');
  app.dispatch(app.document.activeElement, 'keydown', { key: 'Escape' });
  assert.equal(department.classList.contains('open'), false);
  assert.equal(app.document.activeElement, trigger);
  app.dispatch(trigger, 'focusin');
  assert.equal(department.classList.contains('open'), false, 'restoring focus does not reopen after Escape');
  app.flushTimers();
});

test('keyboard focus opens dropdown; mobile drawer stays open until link activation then closes', async () => {
  const app = createNavigation();
  await app.ready;
  const department = app.nav.querySelectorAll('.nav-dropdown')[0];
  const trigger = department.querySelector('.nav-dropdown-trigger');
  app.document.activeElement = trigger;
  app.dispatch(trigger, 'focusin');
  assert.equal(department.classList.contains('open'), true);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');

  app.dispatch(app.menuButton, 'click');
  assert.equal(app.nav.classList.contains('active'), true, 'drawer remains open while submenu is used');
  const link = department.querySelectorAll('.nav-dropdown-menu a')[0];
  app.dispatch(link, 'click');
  assert.equal(app.location.href, link.href);
  assert.equal(app.nav.classList.contains('active'), true, 'close is deferred until native navigation');
  app.flushTimers();
  assert.equal(app.nav.classList.contains('active'), false);
});

test('dropdown arrow keys move through links; Login and Logout retain their routes', async () => {
  const app = createNavigation();
  await app.ready;
  const department = app.nav.querySelectorAll('.nav-dropdown')[0];
  const trigger = department.querySelector('.nav-dropdown-trigger');
  app.dispatch(trigger, 'keydown', { key: 'ArrowDown' });
  const links = department.querySelectorAll('.nav-dropdown-menu a');
  assert.equal(app.document.activeElement, links[0]);
  app.dispatch(links[0], 'keydown', { key: 'ArrowDown' });
  assert.equal(app.document.activeElement, links[1]);
  app.dispatch(links[1], 'keydown', { key: 'End' });
  assert.equal(app.document.activeElement, links[links.length - 1]);

  app.login.onclick();
  assert.equal(app.location.href, 'login.html');

  const signedIn = createNavigation({ role: 'student' });
  await signedIn.ready;
  signedIn.login.onclick();
  assert.equal(signedIn.logoutCalled(), true);
});

test('navigation CSS preserves desktop/mobile behavior and pointer hit testing', () => {
  const phase4 = fs.readFileSync(path.join(ROOT, 'phase4.css'), 'utf8');
  const phase6 = fs.readFileSync(path.join(ROOT, 'phase6.css'), 'utf8');
  const global = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.match(phase4, /@media\s*\(max-width:\s*1200px\)/);
  assert.match(global, /@media\s*\(max-width:\s*1100px\)/);
  assert.match(phase6, /\.masthead\s*\{\s*z-index:\s*9500\s*!important/);
  assert.match(phase6, /\.nav-dropdown\.open \.nav-dropdown-menu[\s\S]*?pointer-events:\s*auto\s*!important/);
  assert.match(phase6, /\.nav-dropdown-menu\s*\{\s*z-index:\s*9600\s*!important;\s*pointer-events:\s*none\s*!important;/);
  assert.match(phase6, /\.nav-dropdown:not\(\.open\):not\(:focus-within\) \.nav-dropdown-menu\s*\{[\s\S]*?display:\s*none\s*!important/);
});
