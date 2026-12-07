/* Legacy registration-number/password login with expiring browser session.
   This preserves the original login flow; it is not server-verified authentication. */
(function () {
  'use strict';
  const SESSION_KEY = 'cs_session_v2';
  const MAX_SESSION_AGE_MS = 8 * 60 * 60 * 1000;
  const firebaseConfig = Object.freeze({
    apiKey: 'AIzaSyDz7PWoH4vbObyhYXhXNqi2Cr5uwjBdwJY',
    authDomain: 'cs-database-42dd0.firebaseapp.com',
    databaseURL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'cs-database-42dd0',
    storageBucket: 'cs-database-42dd0.firebasestorage.app',
    messagingSenderId: '265634068059',
    appId: '1:265634068059:web:4437f49f445c18d574717e'
  });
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
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    return firebase.database();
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
    firebaseConfig, createSession, signIn, getSession, getSessionAsync, requireAuth,
    logout, initFirebase, cleanText, normalizeRegNo, isValidRegNo, setText
  });
}());
