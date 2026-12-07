/* Legacy registration-number/password login with expiring browser session.
   This preserves the original login flow; it is not server-verified authentication. */
(function () {
  'use strict';
  const SESSION_KEY = 'cs_session_v2';
  const MAX_SESSION_AGE_MS = 8 * 60 * 60 * 1000;
  // Keep the deployed production configuration intact. It is selected only on
  // the exact known production origin; local and preview hosts never inherit it.
  const productionFirebaseConfig = Object.freeze({
    apiKey: 'AIzaSyDz7PWoH4vbObyhYXhXNqi2Cr5uwjBdwJY',
    authDomain: 'cs-database-42dd0.firebaseapp.com',
    databaseURL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'cs-database-42dd0',
    storageBucket: 'cs-database-42dd0.firebasestorage.app',
    messagingSenderId: '265634068059',
    appId: '1:265634068059:web:4437f49f445c18d574717e'
  });
  const LOCAL_PROJECT_ID = 'demo-cs-dept-local';
  const LOCAL_AUTH_HOST = '127.0.0.1';
  const LOCAL_AUTH_PORT = 9099;
  const LOCAL_DATABASE_HOST = '127.0.0.1';
  const LOCAL_DATABASE_PORT = 9000;
  const PRODUCTION_HOSTS = new Set(['computer-science-main.vercel.app']);
  let localEmulatorsConnected = false;

  function resolveFirebaseEnvironment() {
    const hostname = String(window.location.hostname || '').toLowerCase();
    if (PRODUCTION_HOSTS.has(hostname)) {
      return { mode: 'production', config: productionFirebaseConfig };
    }

    const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1';
    if (!isLoopback) {
      throw new Error('Firebase is disabled on this host. Configure an approved environment explicitly.');
    }

    const params = new URLSearchParams(window.location.search || '');
    const requestedMode = params.get('firebaseEnv');
    let selectedMode = requestedMode;
    if (requestedMode && requestedMode !== 'emulator') {
      throw new Error('Unknown local Firebase environment.');
    }
    if (requestedMode === 'emulator') {
      try { window.sessionStorage.setItem('cs_firebase_environment', 'emulator'); }
      catch (_) { /* Current page remains explicit; later pages fail closed. */ }
    } else {
      try { selectedMode = window.sessionStorage.getItem('cs_firebase_environment'); }
      catch (_) { selectedMode = null; }
    }
    if (selectedMode !== 'emulator') {
      throw new Error('Local Firebase is disabled. Select ?firebaseEnv=emulator to use loopback emulators.');
    }

    return {
      mode: 'emulator',
      config: Object.freeze({
        apiKey: 'demo-api-key',
        authDomain: `${LOCAL_PROJECT_ID}.firebaseapp.com`,
        databaseURL: `http://${LOCAL_DATABASE_HOST}:${LOCAL_DATABASE_PORT}/?ns=${LOCAL_PROJECT_ID}`,
        projectId: LOCAL_PROJECT_ID,
        storageBucket: `${LOCAL_PROJECT_ID}.appspot.com`,
        messagingSenderId: '000000000000',
        appId: '1:000000000000:web:local-emulator'
      })
    };
  }
  function now() { return Date.now(); }
  function normalizeRegNo(value) { return String(value || '').replace(/\s+/g, '').toUpperCase(); }
  function cleanText(value, maxLen = 120) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }
  function isValidRegNo(value) {
    const reg = normalizeRegNo(value);
    return reg === 'ADMIN' || /^GVAZSCS\d{3}$/.test(reg);
  }
  function initFirebase() {
    if (!window.firebase) throw new Error('Firebase SDK is not loaded.');
    const environment = resolveFirebaseEnvironment();
    const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(environment.config);
    if (!app.options || app.options.projectId !== environment.config.projectId) {
      throw new Error('Existing Firebase app does not match the selected environment.');
    }

    const database = firebase.database();
    if (environment.mode === 'emulator' && !localEmulatorsConnected) {
      if (typeof firebase.auth !== 'function' || typeof firebase.auth().useEmulator !== 'function') {
        throw new Error('Firebase Auth SDK is required for explicit emulator mode.');
      }
      if (typeof database.useEmulator !== 'function') {
        throw new Error('Firebase Database SDK cannot connect to the configured emulator.');
      }
      firebase.auth().useEmulator(`http://${LOCAL_AUTH_HOST}:${LOCAL_AUTH_PORT}`);
      database.useEmulator(LOCAL_DATABASE_HOST, LOCAL_DATABASE_PORT);
      localEmulatorsConnected = true;
    }
    return database;
  }
  function createSession(user) {
    const regNo = normalizeRegNo(user.regNo);
    const name = cleanText(user.name || regNo || 'Student', 100);
    const role = cleanText(user.role || (regNo === 'ADMIN' ? 'admin' : 'student'), 20).toLowerCase();
    const issuedAt = now();
    const session = { regNo, name, role, issuedAt, expiresAt: issuedAt + MAX_SESSION_AGE_MS };
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      localStorage.setItem('isLoggedIn', 'true');
      localStorage.setItem('loggedUserName', name);
      localStorage.setItem('loggedUserReg', regNo);
      localStorage.setItem('cs_session_expires', String(session.expiresAt));
    } catch (error) { console.warn('Session storage unavailable:', error); }
    return session;
  }
  function getSession() {
    try {
      let raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw && localStorage.getItem('isLoggedIn') === 'true') {
        const expiresAt = Number(localStorage.getItem('cs_session_expires') || 0);
        const regNo = normalizeRegNo(localStorage.getItem('loggedUserReg'));
        if (expiresAt > now() && isValidRegNo(regNo)) {
          raw = JSON.stringify({
            regNo, name: cleanText(localStorage.getItem('loggedUserName') || regNo, 100),
            role: regNo === 'ADMIN' ? 'admin' : 'student',
            issuedAt: expiresAt - MAX_SESSION_AGE_MS, expiresAt
          });
          sessionStorage.setItem(SESSION_KEY, raw);
        }
      }
      if (!raw) return null;
      const session = JSON.parse(raw);
      if (!session || !isValidRegNo(session.regNo) || Number(session.expiresAt) <= now()) {
        logout(false); return null;
      }
      return session;
    } catch (_) { return null; }
  }
  async function getSessionAsync() { return getSession(); }
  async function requireAuth(options = {}) {
    const session = getSession();
    if (!session && options.redirect !== false) window.location.replace('login.html?reason=login-required');
    if (document.documentElement.classList.contains('auth-pending')) document.documentElement.classList.remove('auth-pending');
    return session;
  }
  async function signIn(regNo, password) {
    const reg = normalizeRegNo(regNo);
    if (!isValidRegNo(reg)) throw new Error('Invalid registration number.');
    const db = initFirebase();
    // Read only the credential and identity fields needed for sign-in.
    const snap = await db.ref('globalStudentDB/' + reg).once('value');
    const record = snap.val();
    if (!record || String(record.password || '') !== String(password || '')) {
      const error = new Error('Invalid Registration Number or Password.');
      error.code = 'auth/invalid-login-credentials';
      throw error;
    }
    return createSession({
      regNo: reg,
      name: record.name || reg,
      role: record.role || (reg === 'ADMIN' ? 'admin' : 'student')
    });
  }
  function logout(redirect = true) {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      ['isLoggedIn','loggedUserName','loggedUserReg','cs_session_expires'].forEach(key => localStorage.removeItem(key));
    } catch (_) {}
    if (redirect) window.location.replace('login.html');
  }
  function setText(element, value) { if (element) element.textContent = cleanText(value, 500); }
  window.CSAuth = Object.freeze({
    get firebaseConfig() { return resolveFirebaseEnvironment().config; },
    resolveFirebaseEnvironment,
    createSession, signIn, getSession, getSessionAsync, requireAuth,
    logout, initFirebase, cleanText, normalizeRegNo, isValidRegNo, setText
  });
}());
