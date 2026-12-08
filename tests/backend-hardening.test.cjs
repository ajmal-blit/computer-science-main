'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const securitySource = fs.readFileSync(path.join(ROOT, 'security.js'), 'utf8');
const dashboardSource = fs.readFileSync(path.join(ROOT, 'dashboard-secure.js'), 'utf8');
const insightsSource = fs.readFileSync(path.join(ROOT, 'insights-secure.js'), 'utf8');
const myCardSource = fs.readFileSync(path.join(ROOT, 'my-card.js'), 'utf8');

function createEl(tag = 'div', id = '') {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    textContent: '',
    disabled: false,
    hidden: false,
    readOnly: false,
    options: [],
    dataset: {},
    style: {},
    parentNode: null,
    children,
    get firstChild() { return children[0] || null; },
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c)))
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    appendChild(child) { child.parentNode = el; children.push(child); if (tag === 'select' && child.tagName === 'OPTION') el.options.push(child); return child; },
    append(...nodes) { nodes.forEach((n) => el.appendChild(n)); },
    insertBefore(newNode, refNode) {
      newNode.parentNode = el;
      const idx = children.indexOf(refNode);
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      return newNode;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      if (tag === 'select') {
        const oidx = el.options.indexOf(child);
        if (oidx >= 0) el.options.splice(oidx, 1);
      }
      return child;
    },
    replaceChildren(...nodes) { children.length = 0; el.options.length = 0; nodes.forEach((n) => el.appendChild(n)); },
    addEventListener(evt, fn) { if (!listeners.has(evt)) listeners.set(evt, []); listeners.get(evt).push(fn); },
    async trigger(evt, eventObj = {}) {
      for (const fn of listeners.get(evt) || []) await fn(eventObj);
    }
  };
  return el;
}

test('CSAuth.getShallowKeys queries ?shallow=true&auth= without fetching records and rejects invalid paths', async () => {
  const fetchCalls = [];
  const firebase = {
    apps: [],
    initializeApp(config) { const app = { options: config }; this.apps.push(app); return app; },
    app() { return this.apps[0]; },
    auth() {
      return {
        currentUser: { uid: 'adm-uid', async getIdToken() { return 'synth-id-token'; } },
        useEmulator() {},
        onAuthStateChanged(cb) { cb(this.currentUser); return () => {}; }
      };
    },
    database() { return { useEmulator() {} }; }
  };
  const window = {
    firebase,
    location: { hostname: 'localhost', search: '?firebaseEnv=emulator' },
    sessionStorage: { getItem: () => null, setItem() {} }
  };
  const context = vm.createContext({
    window,
    firebase,
    URL,
    URLSearchParams,
    Set,
    String,
    Object,
    Promise,
    Error,
    console,
    fetch: async (href) => {
      fetchCalls.push(href);
      if (href.includes('denied')) return { ok: false, status: 401, async json() { return { error: 'Permission denied' }; } };
      return { ok: true, status: 200, async json() { return { GVAZSCS002: true, ADMIN: true, GVAZSCS001: true }; } };
    },
    document: { documentElement: { classList: { contains: () => false, remove() {} } } }
  });
  vm.runInContext(securitySource, context, { filename: 'security.js' });

  const keys = await window.CSAuth.getShallowKeys('globalStudentDB');
  assert.deepEqual(keys, ['ADMIN', 'GVAZSCS001', 'GVAZSCS002']);
  assert.equal(fetchCalls[0], 'http://127.0.0.1:9000/globalStudentDB.json?ns=demo-cs-dept-local-default-rtdb&shallow=true&auth=synth-id-token');

  await assert.rejects(window.CSAuth.getShallowKeys('../secret'), /Invalid database path/);
  await assert.rejects(window.CSAuth.getShallowKeys('denied'), (err) => err.code === 'PERMISSION_DENIED');
});

test('dashboard-secure avoids full globalStudentDB root and photoData reads and handles task transaction failures', async () => {
  const refCalls = [];
  let transactionBehavior = 'reject';
  const ids = {
    'admin-section': createEl('section', 'admin-section'),
    'student-select': createEl('select', 'student-select'),
    'task-input': createEl('input', 'task-input'),
    'push-task-btn': createEl('button', 'push-task-btn'),
    'user-name': createEl('h2', 'user-name'),
    'user-reg': createEl('p', 'user-reg'),
    'user-sgpa': createEl('strong', 'user-sgpa'),
    'user-attendance': createEl('strong', 'user-attendance'),
    'subject-container': createEl('div', 'subject-container'),
    'task-container': createEl('div', 'task-container')
  };
  const taskCardWrap = createEl('div');
  taskCardWrap.appendChild(ids['task-container']);

  const byId = new Map(Object.entries(ids));
  let domReady = null;
  const document = {
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const node = createEl(tag);
      return new Proxy(node, {
        set(target, prop, val) {
          target[prop] = val;
          if (prop === 'id' && val) byId.set(val, target);
          return true;
        }
      });
    },
    createTextNode: (t) => ({ nodeType: 3, textContent: t, parentNode: null }),
    querySelectorAll: () => [],
    addEventListener: (evt, fn) => { if (evt === 'DOMContentLoaded') domReady = fn; }
  };

  function makeRef(pathName) {
    return {
      child(seg) { return makeRef(`${pathName}/${seg}`); },
      async once(evt) {
        refCalls.push(pathName);
        if (evt !== 'value') return { val: () => null };
        if (pathName === 'globalStudentDB/ADMIN/name') return { val: () => 'Dept Admin' };
        if (pathName === 'globalStudentDB/GVAZSCS991/name') return { val: () => 'Student One' };
        return { val: () => null };
      },
      on(evt, cb) {
        refCalls.push(pathName);
        if (pathName === 'globalStudentDB/GVAZSCS991/tasks') {
          cb({ val: () => [{ text: 'Lab 1', status: 'pending' }] });
        }
      },
      async transaction(updater) {
        if (transactionBehavior === 'reject') throw new Error('PERMISSION_DENIED');
        if (transactionBehavior === 'abort') return { committed: false, snapshot: null };
        const next = updater([{ text: 'Lab 1', status: 'pending' }]);
        return { committed: true, snapshot: { val: () => next } };
      }
    };
  }

  const window = {
    CSAuth: {
      requireAuth: async () => ({ uid: 'adm-uid', regNo: 'ADMIN', name: 'Dept Admin', role: 'admin' }),
      normalizeRegNo: (v) => String(v || '').replace(/\s+/g, '').toUpperCase(),
      isValidRegNo: (v) => v === 'ADMIN' || /^GVAZSCS\d{3}$/.test(v),
      cleanText: (v, max = 120) => String(v || '').trim().slice(0, max),
      setText: (el, v) => { if (el) el.textContent = String(v || ''); },
      initFirebase: () => ({ ref: (p) => makeRef(p) }),
      getShallowKeys: async () => ['ADMIN', 'GVAZSCS991']
    }
  };
  const context = vm.createContext({
    window,
    CSAuth: window.CSAuth,
    document,
    Set,
    Array,
    Number,
    String,
    Object,
    Promise,
    console,
    confirm: () => true,
    alert: () => { throw new Error('alert should not be called'); },
    setTimeout,
    clearTimeout,
    IntersectionObserver: function () { return { observe() {} }; }
  });
  vm.runInContext(dashboardSource, context, { filename: 'dashboard-secure.js' });
  await domReady();

  assert.equal(refCalls.includes('globalStudentDB'), false, 'admin dashboard must not read globalStudentDB root');
  assert.equal(refCalls.some((p) => p === 'globalStudentDB/GVAZSCS991'), false, 'admin dashboard must not fetch full student record with photoData');
  assert.equal(refCalls.some((p) => p.includes('photoData')), false);
  assert.equal(refCalls.includes('globalStudentDB/GVAZSCS991/tasks'), true);

  ids['student-select'].value = 'GVAZSCS991';
  ids['task-input'].value = 'Submit assignment';
  const failedOk = await window.pushTask();
  assert.equal(failedOk, false);
  assert.equal(ids['task-input'].value, 'Submit assignment', 'failed pushTask must preserve typed text');
  assert.match(ids['task-container'].parentNode.children[0].textContent, /Could not assign task/);

  transactionBehavior = 'abort';
  const abortedOk = await window.toggleStatus('GVAZSCS991', 0);
  assert.equal(abortedOk, false);
  assert.match(ids['task-container'].parentNode.children[0].textContent, /not applied/);

  transactionBehavior = 'commit';
  const committedOk = await window.pushTask();
  assert.equal(committedOk, true);
  assert.equal(ids['task-input'].value, '');
  assert.equal(byId.get('dashboard-notice').dataset.txState, 'committed');
  assert.equal(ids['push-task-btn'].disabled, false);
  assert.equal(ids['push-task-btn'].textContent, 'PUSH NEW TASK');
});

test('dashboard-secure handles offline queued transactions, reconnection, duplicate clicks, and control restoration', async () => {
  const windowListeners = new Map();
  let connectedCb = null;
  let pendingResolve = null;
  let txCount = 0;

  const ids = {
    'admin-section': createEl('section', 'admin-section'),
    'student-select': createEl('select', 'student-select'),
    'task-input': createEl('input', 'task-input'),
    'push-task-btn': createEl('button', 'push-task-btn'),
    'user-name': createEl('h2', 'user-name'),
    'user-reg': createEl('p', 'user-reg'),
    'user-sgpa': createEl('strong', 'user-sgpa'),
    'user-attendance': createEl('strong', 'user-attendance'),
    'subject-container': createEl('div', 'subject-container'),
    'task-container': createEl('div', 'task-container')
  };
  const taskCardWrap = createEl('div');
  taskCardWrap.appendChild(ids['task-container']);

  const byId = new Map(Object.entries(ids));
  let domReady = null;
  const document = {
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const node = createEl(tag);
      return new Proxy(node, {
        set(target, prop, val) {
          target[prop] = val;
          if (prop === 'id' && val) byId.set(val, target);
          return true;
        }
      });
    },
    createTextNode: (t) => ({ nodeType: 3, textContent: t, parentNode: null }),
    querySelectorAll: (sel) => {
      if (sel === '#task-container .btn-status, #task-container .btn-remove') {
        const buttons = [];
        const walk = (n) => {
          if (n.className && (n.className.includes('btn-status') || n.className.includes('btn-remove'))) buttons.push(n);
          (n.children || []).forEach(walk);
        };
        walk(ids['task-container']);
        return buttons;
      }
      return [];
    },
    addEventListener: (evt, fn) => { if (evt === 'DOMContentLoaded') domReady = fn; }
  };

  function makeRef(pathName) {
    return {
      child(seg) { return makeRef(`${pathName}/${seg}`); },
      async once() {
        if (pathName === 'globalStudentDB/ADMIN/name') return { val: () => 'Dept Admin' };
        if (pathName === 'globalStudentDB/GVAZSCS991/name') return { val: () => 'Student One' };
        return { val: () => null };
      },
      on(evt, cb) {
        if (pathName === '.info/connected') { connectedCb = cb; cb({ val: () => true }); }
        if (pathName === 'globalStudentDB/GVAZSCS991/tasks') cb({ val: () => [{ text: 'Lab 1', status: 'pending' }] });
      },
      transaction(updater) {
        txCount += 1;
        updater([{ text: 'Lab 1', status: 'pending' }]);
        return new Promise((resolve) => { pendingResolve = resolve; });
      }
    };
  }

  const navigatorObj = { onLine: true };
  const window = {
    addEventListener(evt, fn) { if (!windowListeners.has(evt)) windowListeners.set(evt, []); windowListeners.get(evt).push(fn); },
    CSAuth: {
      requireAuth: async () => ({ uid: 'adm-uid', regNo: 'ADMIN', name: 'Dept Admin', role: 'admin' }),
      normalizeRegNo: (v) => String(v || '').replace(/\s+/g, '').toUpperCase(),
      isValidRegNo: (v) => v === 'ADMIN' || /^GVAZSCS\d{3}$/.test(v),
      cleanText: (v, max = 120) => String(v || '').trim().slice(0, max),
      setText: (el, v) => { if (el) el.textContent = String(v || ''); },
      initFirebase: () => ({ ref: (p) => makeRef(p) }),
      getShallowKeys: async () => ['ADMIN', 'GVAZSCS991']
    }
  };
  const context = vm.createContext({
    window,
    CSAuth: window.CSAuth,
    navigator: navigatorObj,
    document,
    Set,
    Array,
    Number,
    String,
    Object,
    Promise,
    console,
    confirm: () => true,
    alert: () => {},
    setTimeout,
    clearTimeout,
    IntersectionObserver: function () { return { observe() {} }; }
  });
  vm.runInContext(dashboardSource, context, { filename: 'dashboard-secure.js' });
  await domReady();

  const notice = () => byId.get('dashboard-notice');
  ids['student-select'].value = 'GVAZSCS991';
  ids['task-input'].value = 'Queued offline task';

  // Transition offline before submitting
  navigatorObj.onLine = false;
  windowListeners.get('offline').forEach((fn) => fn());
  connectedCb({ val: () => false });
  assert.equal(notice().dataset.txState, 'idle');
  assert.match(notice().textContent, /offline/i);

  // Start transaction while offline -> must enter waiting_for_connection, preserve input, and disable controls
  const firstPushPromise = window.pushTask();
  assert.equal(txCount, 1);
  assert.equal(notice().dataset.txState, 'waiting_for_connection');
  assert.match(notice().textContent, /Waiting for connection/);
  assert.equal(ids['task-input'].value, 'Queued offline task');
  assert.equal(ids['push-task-btn'].disabled, true);
  assert.equal(ids['push-task-btn'].textContent, 'WAITING FOR CONNECTION…');
  assert.equal(document.querySelectorAll('#task-container .btn-status, #task-container .btn-remove').every((b) => b.disabled), true);

  // Duplicate click while queued must be rejected without starting a second transaction
  const duplicateOk = await window.pushTask();
  assert.equal(duplicateOk, false);
  assert.equal(txCount, 1, 'duplicate click must not start a second transaction');

  // Reconnect -> transitions to submitting until Firebase resolves
  navigatorObj.onLine = true;
  windowListeners.get('online').forEach((fn) => fn());
  connectedCb({ val: () => true });
  assert.equal(notice().dataset.txState, 'submitting');
  assert.match(notice().textContent, /Connection restored/);
  assert.equal(ids['task-input'].value, 'Queued offline task', 'input stays preserved until committed');

  // Resolve queued Firebase transaction with committed: true
  pendingResolve({ committed: true, snapshot: { val: () => [] } });
  const finalOk = await firstPushPromise;
  assert.equal(finalOk, true);
  assert.equal(notice().dataset.txState, 'committed');
  assert.match(notice().textContent, /Task assigned/);
  assert.equal(ids['task-input'].value, '', 'input clears only after committed === true');
  assert.equal(ids['push-task-btn'].disabled, false);
  assert.equal(ids['push-task-btn'].textContent, 'PUSH NEW TASK');
  assert.equal(document.querySelectorAll('#task-container .btn-status, #task-container .btn-remove').every((b) => !b.disabled), true);
});

test('insights-secure blocks publishing when existing publicStudentInsights fails to load and avoids photoData reads', async () => {
  const refCalls = [];
  const updateCalls = [];
  const statusNode = createEl('p', 'insights-status');
  const statusWrap = createEl('div');
  statusWrap.appendChild(statusNode);

  const ids = {
    'leaderboard-body': createEl('tbody', 'leaderboard-body'),
    'searchInput': createEl('input', 'searchInput'),
    'sortSelect': createEl('select', 'sortSelect'),
    'insights-status': statusNode,
    'total-students-stat': createEl('strong'),
    'batch-avg-stat': createEl('strong'),
    'top-first-stat': createEl('strong'),
    'top-second-stat': createEl('strong'),
    'semester-title': createEl('h2')
  };

  async function runInsights({ insightsError = false, existingInsights = null } = {}) {
    refCalls.length = 0;
    updateCalls.length = 0;
    statusWrap.children.length = 0;
    statusWrap.appendChild(statusNode);
    let domReady = null;
    const document = {
      getElementById: (id) => ids[id] || null,
      createElement: (tag) => createEl(tag),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: (evt, fn) => { if (evt === 'DOMContentLoaded') domReady = fn; }
    };
    const window = {
      CSAuth: {
        requireAuth: async () => ({ uid: 'adm', regNo: 'ADMIN', name: 'Admin', role: 'admin' }),
        cleanText: (v, max = 100) => String(v || '').trim().slice(0, max),
        getShallowKeys: async () => ['ADMIN', 'GVAZSCS991'],
        initFirebase: () => ({
          ref(pathName) {
            refCalls.push(pathName);
            return {
              async once() {
                if (pathName === 'publicStudentInsights') {
                  if (insightsError) throw new Error('Transient read failure');
                  return { val: () => existingInsights };
                }
                if (pathName === 'globalStudentDB/GVAZSCS991/name') return { val: () => 'Alice' };
                if (pathName === 'globalStudentDB/GVAZSCS991/sgpa') return { val: () => 9.1 };
                return { val: () => null };
              },
              async update(payload) { updateCalls.push(payload); }
            };
          }
        })
      }
    };
    const context = vm.createContext({
      window,
      CSAuth: window.CSAuth,
      document,
      Array,
      Map,
      Math,
      Number,
      String,
      Object,
      Promise,
      console
    });
    vm.runInContext(insightsSource, context, { filename: 'insights-secure.js' });
    await domReady();
    return statusWrap.children.find((node) => node.tagName === 'BUTTON');
  }

  // Case 1: Transient error reading publicStudentInsights must disable publishing and not overwrite semester1.
  const disabledBtn = await runInsights({ insightsError: true });
  assert.equal(refCalls.includes('globalStudentDB'), false, 'insights must not read globalStudentDB root');
  assert.equal(refCalls.includes('globalStudentDB/GVAZSCS991/name'), true);
  assert.equal(refCalls.includes('globalStudentDB/GVAZSCS991/sgpa'), true);
  assert.equal(disabledBtn.disabled, true);
  assert.match(statusNode.textContent, /Publishing is disabled to protect existing Semester 1 results/);
  await disabledBtn.trigger('click');
  assert.equal(updateCalls.length, 0, 'click must not overwrite publicStudentInsights when read failed');

  // Case 2: Valid existing Semester 1 data is preserved on publish.
  const activeBtn = await runInsights({
    insightsError: false,
    existingInsights: { semester1: [{ name: 'Alice', sgpa: 8.85 }] }
  });
  assert.equal(activeBtn.disabled, false);
  await activeBtn.trigger('click');
  assert.equal(updateCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(updateCalls[0])), {
    semester1: [{ name: 'Alice', sgpa: 8.85 }],
    semester2: [{ name: 'Alice', sgpa: 9.1 }]
  });
});

test('my-card admin loads only shallow keys and names before fetching the selected student card', async () => {
  const refCalls = [];
  const ids = {
    'load-status': createEl('p'),
    'admin-tools': createEl('div'),
    'student-editor': createEl('div'),
    'card-student-select': createEl('select'),
    'save-card': createEl('button'),
    'card-status': createEl('p'),
    'card-name': createEl('h2'),
    'card-reg': createEl('strong'),
    'card-age': createEl('strong'),
    'card-semester': createEl('strong'),
    'card-programme': createEl('strong'),
    'card-role': createEl('strong'),
    'card-sgpa': createEl('strong'),
    'card-attendance': createEl('strong'),
    'card-extra': createEl('strong'),
    'card-photo': createEl('img'),
    'card-photo-fallback': createEl('div'),
    'edit-name': createEl('input'),
    'edit-age': createEl('input'),
    'edit-semester': createEl('input'),
    'edit-sgpa': createEl('input'),
    'edit-attendance': createEl('input'),
    'edit-photo': createEl('input'),
    'edit-programme': createEl('input'),
    'edit-extra': createEl('input')
  };
  let domReady = null;
  const document = {
    getElementById: (id) => ids[id] || null,
    createElement: (tag) => createEl(tag),
    addEventListener: (evt, fn) => { if (evt === 'DOMContentLoaded') domReady = fn; }
  };
  function makeRef(pathName) {
    return {
      child(seg) { return makeRef(`${pathName}/${seg}`); },
      async once() {
        refCalls.push(pathName);
        if (pathName === 'globalStudentDB/GVAZSCS991/name') return { val: () => 'Student One' };
        if (pathName === 'globalStudentDB/GVAZSCS992/name') return { val: () => 'Student Two' };
        if (pathName === 'globalStudentDB/GVAZSCS991') return { val: () => ({ name: 'Student One', sgpa: 8.5, photoData: 'data:image/png;base64,AAA' }) };
        return { val: () => null };
      }
    };
  }
  const window = {
    CSAuth: {
      requireAuth: async () => ({ uid: 'adm', regNo: 'ADMIN', name: 'Admin', role: 'admin' }),
      normalizeRegNo: (v) => String(v || '').trim().toUpperCase(),
      cleanText: (v, max = 120) => String(v || '').trim().slice(0, max),
      getShallowKeys: async () => ['ADMIN', 'GVAZSCS991', 'GVAZSCS992'],
      initFirebase: () => ({ ref: (p) => makeRef(p) })
    }
  };
  const context = vm.createContext({ window, CSAuth: window.CSAuth, document, Object, String, Number, Promise, console });
  vm.runInContext(myCardSource, context, { filename: 'my-card.js' });
  await domReady();

  assert.equal(refCalls.includes('globalStudentDB'), false, 'my-card admin must not read full globalStudentDB root');
  assert.equal(refCalls.includes('globalStudentDB/GVAZSCS991'), true, 'loads only selected student card');
  assert.equal(refCalls.includes('globalStudentDB/GVAZSCS992'), false, 'does not download unselected student photoData');
});
