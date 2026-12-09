'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'security.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8'));

function loadAuth({
  hostname = 'localhost',
  protocol = '',
  port = '',
  search = '?firebaseEnv=emulator',
  mapping = null,
  currentUser = null,
  validPassword = 'synthetic-password',
  brokerResponse = null,
  asyncAuthUser = undefined,
  authPending = false,
  stallSdkMapping = false
} = {}) {
  const calls = {
    app: [],
    authEmulator: [],
    databaseEmulator: [],
    brokerCalls: [],
    signInWithCustomToken: [],
    signOut: 0,
    refs: [],
    authListeners: 0,
    unsubscribes: 0,
    fetchCalls: []
  };
  const storage = new Map([['isLoggedIn', 'true'], ['loggedUserReg', 'ADMIN']]);
  const classes = new Set(authPending ? ['auth-pending'] : []);
  const database = {
    ref(pathName) {
      calls.refs.push(pathName);
      const targetUid = authApi.currentUser?.uid || asyncAuthUser?.uid || 'synthetic-student-uid';
      return {
        once: async (event) => {
          if (stallSdkMapping) {
            return new Promise(() => {});
          }
          return { val: () => (event === 'value' && pathName === `authUsers/${targetUid}` ? mapping : null) };
        }
      };
    },
    useEmulator(host, emulatorPort) { calls.databaseEmulator.push([host, emulatorPort]); }
  };
  const authApi = {
    currentUser,
    useEmulator(url) { calls.authEmulator.push(url); },
    onAuthStateChanged(callback) {
      calls.authListeners += 1;
      if (asyncAuthUser !== undefined) {
        setTimeout(() => {
          authApi.currentUser = asyncAuthUser;
          callback(asyncAuthUser);
        }, 10);
      } else {
        callback(this.currentUser);
      }
      return () => { calls.unsubscribes += 1; };
    },
    async signInWithCustomToken(token) {
      calls.signInWithCustomToken.push(token);
      if (!token || token === 'bad-token') {
        const error = new Error('Invalid custom token');
        error.code = 'auth/invalid-custom-token';
        throw error;
      }
      this.currentUser = {
        uid: 'synthetic-student-uid',
        async getIdToken() { return 'synthetic-id-token'; }
      };
      return { user: this.currentUser };
    },
    async signOut() { calls.signOut += 1; this.currentUser = null; asyncAuthUser = null; }
  };
  const firebase = {
    apps: [],
    initializeApp(config) { calls.app.push(config); const app = { options: config }; this.apps.push(app); return app; },
    app() { return this.apps[0]; },
    auth() { return authApi; },
    database() { return database; }
  };
  const docListeners = {};
  const fetchMock = async (url, options = {}) => {
    calls.fetchCalls.push({ url: String(url), options });
    if (String(url).endsWith('/api/auth/login')) {
      const payload = JSON.parse(options.body || '{}');
      calls.brokerCalls.push(payload);
      if (brokerResponse) {
        return {
          ok: brokerResponse.status >= 200 && brokerResponse.status < 300,
          status: brokerResponse.status,
          async json() { return brokerResponse.body; }
        };
      }
      if (payload.password !== validPassword) {
        return {
          ok: false,
          status: 401,
          async json() {
            return { error: { code: 'auth/invalid-login-credentials', message: 'Invalid registration number or password.' } };
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async json() { return { customToken: `synthetic-custom-token:${payload.regNo}` }; }
      };
    }
    if (String(url).includes('/authUsers/') && String(url).includes('.json')) {
      return {
        ok: true,
        status: 200,
        async json() { return mapping; }
      };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  };
  const window = {
    firebase,
    location: { hostname, protocol, port, search, replacements: [], replace(url) { this.replacements.push(url); } },
    sessionStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    localStorage: { getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) }
  };
  const document = {
    addEventListener(event, handler) { docListeners[event] = handler; },
    documentElement: {
      classList: {
        contains: (name) => classes.has(name),
        remove: (name) => classes.delete(name)
      }
    }
  };
  vm.runInNewContext(
    source,
    { window, document, firebase, fetch: fetchMock, URL, URLSearchParams, Set, String, Object, Promise, Error, console, setTimeout, clearTimeout },
    { filename: 'security.js' }
  );
  return { auth: window.CSAuth, calls, storage, location: window.location, authApi, classes, docListeners };
}

test('sign-in uses non-bypassable Auth broker + Custom Token + trusted UID mapping, never reads password records', async () => {
  const mapping = { regNo: 'GVAZSCS998', name: 'Synthetic Student', role: 'student' };
  const app = loadAuth({ mapping });
  const session = await app.auth.signIn(' gvazscs998 ', 'synthetic-password');
  assert.deepEqual(JSON.parse(JSON.stringify(session)), { uid: 'synthetic-student-uid', regNo: 'GVAZSCS998', name: 'Synthetic Student', role: 'student' });
  assert.deepEqual(app.calls.brokerCalls[0], { regNo: 'GVAZSCS998', password: 'synthetic-password' });
  assert.deepEqual(app.calls.signInWithCustomToken, ['synthetic-custom-token:GVAZSCS998']);
  assert.equal(app.calls.app[0].databaseURL, 'http://127.0.0.1:9000/?ns=demo-cs-dept-local-default-rtdb');
  assert.deepEqual(app.calls.authEmulator, ['http://127.0.0.1:9099']);
  assert.deepEqual(app.calls.databaseEmulator, [['127.0.0.1', 9000]]);
  assert.deepEqual(app.calls.refs, ['authUsers/synthetic-student-uid']);
  assert.equal(app.storage.get('isLoggedIn'), 'true', 'legacy browser storage is left untouched and unused');
});

test('invalid broker credentials and server 429 throttles fail without querying Realtime Database', async () => {
  const app = loadAuth();
  await assert.rejects(app.auth.signIn('GVAZSCS998', 'wrong-password'), (error) => error.code === 'auth/invalid-login-credentials');
  assert.deepEqual(app.calls.refs, []);
  assert.equal(app.calls.signOut, 0);

  const throttled = loadAuth({
    brokerResponse: {
      status: 429,
      body: { error: { code: 'auth/too-many-requests', message: 'Too many login attempts.' } }
    }
  });
  await assert.rejects(throttled.auth.signIn('GVAZSCS998', 'synthetic-password'), (error) => error.code === 'auth/too-many-requests');
  assert.equal(throttled.calls.signInWithCustomToken.length, 0);
  assert.deepEqual(throttled.calls.refs, []);

  // Missing backend URL (503) and unavailable backend (502) fail safely without creating a session.
  for (const [status, code] of [[503, 'backend-unconfigured'], [502, 'backend-unavailable']]) {
    const down = loadAuth({
      brokerResponse: { status, body: { error: { code, message: 'Unavailable' } } }
    });
    await assert.rejects(down.auth.signIn('GVAZSCS998', 'synthetic-password'), (error) => error.code === code);
    assert.equal(down.auth.getSession(), null);
    assert.equal(down.calls.signInWithCustomToken.length, 0);
  }

  // Empty credentials and malformed/invalid custom token are rejected without granting a session.
  await assert.rejects(app.auth.signIn('', 'synthetic-password'), /Invalid registration number/);
  await assert.rejects(app.auth.signIn('GVAZSCS998', ''), /Enter a valid registration number and password/);
  const badTokenApp = loadAuth({
    brokerResponse: { status: 200, body: { customToken: 'bad-token' } },
    mapping: { regNo: 'GVAZSCS998', name: 'Synthetic Student', role: 'student' }
  });
  await assert.rejects(badTokenApp.auth.signIn('GVAZSCS998', 'synthetic-password'), (error) => error.code === 'auth/invalid-login-credentials');
  assert.equal(badTokenApp.auth.getSession(), null);

  // Teacher sign-in preserves teacher role and does not elevate to admin.
  const teacherApp = loadAuth({
    mapping: { regNo: 'GVAZSCS995', name: 'Synthetic Teacher', role: 'teacher' }
  });
  const teacherSession = await teacherApp.auth.signIn('GVAZSCS995', 'synthetic-password');
  assert.equal(teacherSession.role, 'teacher');
});

test('an absent or mismatched trusted mapping signs out and grants no session', async () => {
  const missing = loadAuth({ mapping: null });
  await assert.rejects(missing.auth.signIn('GVAZSCS998', 'synthetic-password'), (error) => error.code === 'auth/user-mapping-missing');
  assert.equal(missing.calls.signOut, 1);
  assert.equal(missing.auth.getSession(), null);

  const mismatch = loadAuth({ mapping: { regNo: 'GVAZSCS997', name: 'Synthetic Student', role: 'admin' } });
  await assert.rejects(mismatch.auth.signIn('GVAZSCS998', 'synthetic-password'), (error) => error.code === 'auth/user-mapping-missing');
  assert.equal(mismatch.calls.signOut, 1);
  assert.equal(mismatch.auth.getSession(), null);
});

test('restored session derives role from authUsers mapping, not client storage', async () => {
  const user = { uid: 'synthetic-student-uid' };
  const app = loadAuth({ currentUser: user, mapping: { regNo: 'GVAZSCS998', name: 'Synthetic Student', role: 'student' } });
  const session = await app.auth.getSessionAsync();
  assert.equal(session.role, 'student');
  assert.equal(session.regNo, 'GVAZSCS998');
  assert.equal(app.calls.refs[0], 'authUsers/synthetic-student-uid');

  const unauthenticated = loadAuth();
  assert.equal(await unauthenticated.auth.getSessionAsync(), null);
  assert.equal(unauthenticated.auth.getSession(), null, 'legacy isLoggedIn/admin values do not create a session');
  assert.equal(unauthenticated.storage.get('isLoggedIn'), 'true', 'existing user storage is not cleared');
});

test('canonical HTTPS production host works while pending, legacy, HTTP, and unknown hosts fail closed', () => {
  const httpsProd = loadAuth({ hostname: 'csdept2026.vercel.app', protocol: 'https:', search: '' });
  assert.equal(httpsProd.auth.resolveFirebaseEnvironment().mode, 'production');

  const httpProd = loadAuth({ hostname: 'csdept2026.vercel.app', protocol: 'http:', search: '' });
  assert.throws(() => httpProd.auth.initFirebase(), /requires HTTPS/);
  assert.equal(httpProd.calls.app.length, 0);

  const nonStdPortProd = loadAuth({ hostname: 'csdept2026.vercel.app', protocol: 'https:', port: '8443', search: '' });
  assert.throws(() => nonStdPortProd.auth.initFirebase(), /standard HTTPS port/);

  const app = loadAuth({ hostname: 'gvc-cs.vercel.app', protocol: 'https:', search: '' });
  assert.equal(app.auth.pendingProductionHost, 'gvc-cs.vercel.app');
  assert.throws(() => app.auth.initFirebase(), /Firebase is disabled on this host/);
  assert.equal(app.calls.app.length, 0, 'no Firebase app is initialized for the pending candidate');
  assert.equal(app.calls.brokerCalls.length, 0);

  const legacyAlias = loadAuth({ hostname: 'computer-science-main.vercel.app', protocol: 'https:', search: '' });
  assert.throws(() => legacyAlias.auth.initFirebase(), /Firebase is disabled on this host/);
  assert.equal(legacyAlias.calls.app.length, 0);
});

test('unknown Vercel preview hostname fails closed without initializing Firebase', () => {
  const app = loadAuth({ hostname: 'feature-123-example.vercel.app', search: '' });
  assert.throws(() => app.auth.initFirebase(), /Firebase is disabled on this host/);
  assert.equal(app.calls.app.length, 0, 'unknown preview hosts do not initialize production Firebase');
});

test('logout signs out Firebase Auth without clearing unrelated browser storage', async () => {
  const app = loadAuth({ currentUser: { uid: 'synthetic-student-uid' } });
  app.auth.initFirebase();
  await app.auth.logout(true);
  assert.equal(app.calls.signOut, 1);
  assert.equal(app.location.replacements[0], 'login.html');
  assert.equal(app.storage.get('isLoggedIn'), 'true');
});

test('browser authentication uses broker + custom token and has no direct password Auth or localStorage session path', () => {
  assert.match(source, /signInWithCustomToken/);
  assert.match(source, /\/auth\/login/);
  assert.doesNotMatch(source, /signInWithEmailAndPassword/);
  assert.doesNotMatch(source, /globalStudentDB|record\.password|localStorage|isLoggedIn|loggedUserReg|cs_session_v2|cs_session_expires/);
});

test('CSP securitypolicyviolation on .lp enables REST mapping fallback without hanging in auth-pending', async () => {
  const app = loadAuth({
    currentUser: {
      uid: 'synthetic-student-uid',
      async getIdToken() { return 'synthetic-id-token'; }
    },
    mapping: { regNo: 'GVAZSCS998', name: 'REST Fallback Student', role: 'student' },
    stallSdkMapping: true
  });
  app.docListeners.securitypolicyviolation({
    blockedURI: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app/.lp?start=t'
  });
  assert.equal(app.auth.isCspFallbackDetected(), true);
  const session = await app.auth.requireAuth({ redirect: false });
  assert.equal(session.regNo, 'GVAZSCS998');
  assert.ok(app.calls.fetchCalls.some((c) => c.url.includes('/authUsers/synthetic-student-uid.json')));
});

test('forum admin UI follows only the trusted mapped admin role', async () => {
  const adminAuth = loadAuth({ mapping: { regNo: 'GVAZSCS997', name: 'Synthetic Admin', role: 'admin' } });
  const session = await adminAuth.auth.signIn('GVAZSCS997', 'synthetic-password');
  assert.equal(session.role, 'admin');
  const forumSource = fs.readFileSync(path.join(__dirname, '..', 'forum.js'), 'utf8');
  const adminExpression = forumSource.match(/const isAdmin = ([^;]+);/)?.[1];
  assert.ok(adminExpression, 'forum derives its admin UI gate from a session expression');
  assert.equal(vm.runInNewContext(adminExpression, { session }), true);
  assert.equal(vm.runInNewContext(adminExpression, { session: { regNo: 'ADMIN', role: 'student' } }), false);
  assert.doesNotMatch(forumSource, /session\.regNo\s*===\s*['"]ADMIN['"]/);
});

test('database rules isolate serverPrivate, restrict forum audit to admin, and disable direct student forum writes', () => {
  const studentRules = rules.rules.globalStudentDB;
  assert.match(studentRules['.read'], /auth\s*!=\s*null/);
  assert.match(studentRules['$regNo']['.read'], /auth\s*!=\s*null/);
  assert.match(studentRules['$regNo']['.read'], /authUsers/);
  assert.match(studentRules['$regNo']['.read'], /regNo/);
  assert.match(rules.rules.authUsers['$uid']['.read'], /auth\.uid\s*===\s*\$uid/);

  assert.deepEqual(rules.rules.serverPrivate, { '.read': false, '.write': false });
  assert.equal(rules.rules.cs_department_forum_audit['.write'], false);
  assert.match(rules.rules.cs_department_forum_audit['.read'], /role'\)\.val\(\) === 'admin'/);

  const forumRules = rules.rules.cs_department_forum_queries_global;
  assert.equal(
    forumRules['$queryId']['.write'],
    "auth != null && root.child('authUsers').child(auth.uid).child('role').val() === 'admin'"
  );
  assert.equal(
    forumRules['$queryId'].answers['$answerId']['.write'],
    "auth != null && root.child('authUsers').child(auth.uid).child('role').val() === 'admin'"
  );
  assert.equal(forumRules['$queryId']['.validate'], "newData.hasChildren(['author', 'role', 'text', 'timestamp'])");
});

test('registration number normalization and email alias generation support student and ADMIN formats', async () => {
  const app = loadAuth({ mapping: { regNo: 'ADMIN', name: 'Department Admin', role: 'admin' } });
  assert.equal(app.auth.normalizeRegNo('  gvazs cs 001 '), 'GVAZSCS001');
  assert.equal(app.auth.normalizeRegNo(' admin '), 'ADMIN');
  assert.equal(app.auth.isValidRegNo('gvazscs001'), true);
  assert.equal(app.auth.isValidRegNo('ADMIN'), true);
  assert.equal(app.auth.isValidRegNo('GVAZSCS01'), false);
  assert.equal(app.auth.isValidRegNo('GVAZSADMIN1'), false);
  assert.equal(app.auth.getEmailAlias(' gvazscs002 '), 'gvazscs002@demo-cs-dept-local.test');
  assert.equal(app.auth.getEmailAlias(' admin '), 'admin@demo-cs-dept-local.test');

  const adminSession = await app.auth.signIn(' admin ', 'synthetic-password');
  assert.equal(adminSession.role, 'admin');
  assert.equal(adminSession.regNo, 'ADMIN');
  assert.equal(app.calls.brokerCalls[0].regNo, 'ADMIN');

  const prodApp = loadAuth({
    hostname: 'csdept2026.vercel.app',
    protocol: 'https:',
    search: '',
    mapping: { regNo: 'GVAZSCS002', name: 'Prod Student', role: 'student' }
  });
  assert.equal(prodApp.auth.getEmailAlias(' gvazscs002 '), 'gvazscs002@cs-database-42dd0.firebaseapp.com');
  assert.equal(prodApp.auth.getEmailAlias('admin'), 'admin@cs-database-42dd0.firebaseapp.com');
  await prodApp.auth.signIn(' gvazscs002 ', 'synthetic-password');
  assert.equal(prodApp.calls.brokerCalls[0].regNo, 'GVAZSCS002');
});

test('admin and student session restoration, logout, and requireAuth protected-page authorization', async () => {
  const unauthApp = loadAuth({ authPending: true });
  const deniedSession = await unauthApp.auth.requireAuth();
  assert.equal(deniedSession, null);
  assert.equal(unauthApp.location.replacements[0], 'login.html?reason=login-required');
  assert.equal(unauthApp.classes.has('auth-pending'), false);

  const adminApp = loadAuth({
    currentUser: { uid: 'synthetic-admin-uid' },
    mapping: { regNo: 'ADMIN', name: 'Department Admin', role: 'admin' },
    authPending: true
  });
  const restoredAdmin = await adminApp.auth.requireAuth();
  assert.deepEqual(JSON.parse(JSON.stringify(restoredAdmin)), {
    uid: 'synthetic-admin-uid',
    regNo: 'ADMIN',
    name: 'Department Admin',
    role: 'admin'
  });
  assert.equal(adminApp.location.replacements.length, 0);
  assert.equal(adminApp.classes.has('auth-pending'), false);

  await adminApp.auth.logout(true);
  assert.equal(adminApp.auth.getSession(), null);
  assert.equal(adminApp.calls.signOut, 1);
  assert.equal(adminApp.location.replacements[0], 'login.html');
});

test('waitForAuthState unsubscribes immediately even when onAuthStateChanged fires synchronously', async () => {
  const app = loadAuth({
    currentUser: null,
    mapping: { regNo: 'GVAZSCS998', name: 'Sync Callback Student', role: 'student' }
  });
  app.authApi.onAuthStateChanged = (callback) => {
    app.calls.authListeners += 1;
    app.authApi.currentUser = { uid: 'synthetic-student-uid' };
    callback(app.authApi.currentUser);
    return () => { app.calls.unsubscribes += 1; };
  };
  const session = await app.auth.getSessionAsync();
  assert.equal(session.regNo, 'GVAZSCS998');
  assert.equal(app.calls.authListeners, 1);
  assert.equal(app.calls.unsubscribes, 1, 'listener must be unsubscribed after synchronous callback');
});

test('concurrent and same-page getSessionAsync calls avoid redundant Auth and database reads', async () => {
  const app = loadAuth({
    currentUser: null,
    asyncAuthUser: { uid: 'synthetic-student-uid' },
    mapping: { regNo: 'GVAZSCS998', name: 'Concurrent Student', role: 'student' }
  });

  const [s1, s2, s3] = await Promise.all([
    app.auth.getSessionAsync(),
    app.auth.getSessionAsync(),
    app.auth.getSessionAsync()
  ]);
  assert.equal(s1.regNo, 'GVAZSCS998');
  assert.equal(s2, s1);
  assert.equal(s3, s1);
  assert.equal(app.calls.authListeners, 1, 'concurrent callers share one Auth listener');
  assert.equal(app.calls.refs.length, 1, 'concurrent callers share one authUsers read');

  const s4 = await app.auth.getSessionAsync();
  assert.equal(s4, s1);
  assert.equal(app.calls.refs.length, 1, 'subsequent same-user check reuses verified session');

  const s5 = await app.auth.getSessionAsync({ refresh: true });
  assert.equal(s5.regNo, 'GVAZSCS998');
  assert.equal(app.calls.refs.length, 2, 'explicit refresh re-reads authUsers');

  await app.auth.logout(false);
  assert.equal(await app.auth.getSessionAsync(), null);
  assert.equal(app.auth.getSession(), null);
});

test('login.js handles broker outage codes and does not impose a client-side sessionStorage lockout across retries', async () => {
  const loginSource = fs.readFileSync(path.join(ROOT, 'login.js'), 'utf8');
  let domContentLoadedHandler = null;
  let submitHandler = null;
  const sessionStore = new Map([
    ['cs_login_failures', '5'],
    ['cs_login_locked_until', String(Date.now() + 300000)]
  ]);
  const elements = {
    loginForm: {
      addEventListener(type, fn) {
        if (type === 'submit') submitHandler = fn;
      }
    },
    submitBtn: { textContent: 'Authenticate →', disabled: false, dataset: {} },
    errorMessage: { textContent: '', style: { display: 'none' } },
    regInput: { value: 'GVAZSCS998', addEventListener() {} },
    passInput: { value: '', addEventListener() {} }
  };
  const replacements = [];
  const nextBehavior = [];

  vm.runInNewContext(loginSource, {
    document: {
      addEventListener(type, fn) {
        if (type === 'DOMContentLoaded') domContentLoadedHandler = fn;
      },
      getElementById(id) {
        return elements[id] || null;
      }
    },
    sessionStorage: {
      removeItem(k) { sessionStore.delete(k); },
      getItem(k) { return sessionStore.has(k) ? sessionStore.get(k) : null; },
      setItem(k, v) { sessionStore.set(k, String(v)); }
    },
    location: { search: '' },
    window: {
      location: {
        replace(url) { replacements.push(url); }
      }
    },
    URLSearchParams,
    CSAuth: {
      normalizeRegNo: (v) => String(v || '').trim().toUpperCase(),
      isValidRegNo: (v) => /^GVAZSCS\d{3}$/.test(v),
      async signIn() {
        const action = nextBehavior.shift();
        if (action.errorCode) {
          const err = new Error(action.errorCode);
          err.code = action.errorCode;
          throw err;
        }
        return action.session;
      }
    },
    console: { warn() {} }
  });

  domContentLoadedHandler();
  assert.equal(sessionStore.has('cs_login_failures'), false);
  assert.equal(sessionStore.has('cs_login_locked_until'), false);

  for (const errorCode of [
    'backend-unconfigured',
    'backend-unavailable',
    'backend-auth-unavailable',
    'internal-error',
    'proxy/untrusted-origin',
    'auth/broker-error'
  ]) {
    nextBehavior.push({ errorCode });
    elements.passInput.value = 'Attempt1!';
    await submitHandler({ preventDefault() {} });
    assert.match(elements.errorMessage.textContent, /Authentication service is temporarily unavailable/);
    assert.equal(elements.submitBtn.disabled, false);
    assert.equal(elements.passInput.value, '');
  }

  for (let i = 0; i < 6; i += 1) {
    nextBehavior.push({ errorCode: 'auth/too-many-requests' });
    elements.passInput.value = 'Attempt2!';
    await submitHandler({ preventDefault() {} });
    assert.match(elements.errorMessage.textContent, /Too many failed attempts/);
  }
  assert.equal(sessionStore.has('cs_login_locked_until'), false);

  nextBehavior.push({ session: { role: 'student' } });
  elements.passInput.value = 'Recovered1!';
  await submitHandler({ preventDefault() {} });
  assert.equal(replacements[0], 'index.html');
});
