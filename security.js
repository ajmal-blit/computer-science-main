/* Registration-number login backed by Firebase Authentication and trusted
   authUsers mappings. Private database access remains governed by Firebase rules. */
(function () {
  'use strict';
  const firebaseConfig = Object.freeze({
    apiKey: 'AIzaSyDz7PWo4HvbObyhYXhXNqi2Cr5uwjBdwJY',
    authDomain: 'cs-database-42dd0.firebaseapp.com',
    databaseURL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'cs-database-42dd0',
    storageBucket: 'cs-database-42dd0.firebasestorage.app',
    messagingSenderId: '265634068059',
    appId: '1:265634068059:web:4437f49f445c18d574717e'
  });
  const EMAIL_DOMAIN = 'cs-database-42dd0.firebaseapp.com';
  let cachedSession = null;
  let sessionPromise = null;

  function normalizeRegNo(value) {
    return String(value || '').replace(/\s+/g, '').toUpperCase();
  }
  function cleanText(value, maxLen = 120) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }
  function isValidRegNo(value) {
    const reg = normalizeRegNo(value);
    return reg === 'ADMIN' || /^GVAZSCS\d{3}$/.test(reg);
  }
  function initFirebase() {
    if (!window.firebase || !firebase.auth) throw new Error('Firebase Authentication SDK is not loaded.');
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    return firebase.database();
  }
  function authClient() {
    initFirebase();
    return firebase.auth();
  }
  function waitForUser(auth) {
    return new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      unsubscribe = auth.onAuthStateChanged(
        user => { unsubscribe(); resolve(user); },
        error => { unsubscribe(); reject(error); }
      );
    });
  }
  function clearLegacySession() {
    try {
      ['isLoggedIn', 'loggedUserName', 'loggedUserReg', 'cs_session_expires'].forEach(key => localStorage.removeItem(key));
    } catch (error) {
      console.warn('Could not clear obsolete session storage:', error);
    }
  }
  async function sessionForUser(user) {
    if (!user) {
      cachedSession = null;
      return null;
    }
    if (cachedSession && cachedSession.uid === user.uid) return cachedSession;

    const snapshot = await initFirebase().ref('authUsers/' + user.uid).once('value');
    const mapping = snapshot.val();
    const regNo = normalizeRegNo(mapping && mapping.regNo);
    const role = String(mapping && mapping.role || '').trim().toLowerCase();
    if (!isValidRegNo(regNo) || !['admin', 'student', 'teacher'].includes(role)) {
      await authClient().signOut();
      cachedSession = null;
      const error = new Error('This account is not mapped to an active department profile.');
      error.code = 'auth/invalid-user-mapping';
      throw error;
    }

    cachedSession = Object.freeze({
      uid: user.uid,
      regNo,
      name: cleanText(mapping.name || regNo, 100),
      role
    });
    clearLegacySession();
    return cachedSession;
  }
  async function getSessionAsync() {
    if (!sessionPromise) {
      sessionPromise = (async () => {
        const auth = authClient();
        const user = auth.currentUser || await waitForUser(auth);
        return sessionForUser(user);
      })().finally(() => { sessionPromise = null; });
    }
    return sessionPromise;
  }
  function getSession() {
    return cachedSession;
  }
  async function requireAuth(options = {}) {
    try {
      const session = await getSessionAsync();
      if (!session && options.redirect !== false) window.location.replace('login.html?reason=login-required');
      return session;
    } finally {
      if (document.documentElement.classList.contains('auth-pending')) document.documentElement.classList.remove('auth-pending');
    }
  }
  async function signIn(regNo, password) {
    const reg = normalizeRegNo(regNo);
    if (!isValidRegNo(reg)) throw new Error('Invalid registration number.');
    const auth = authClient();
    await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    const alias = (reg === 'ADMIN' ? 'admin' : reg.toLowerCase()) + '@' + EMAIL_DOMAIN;
    const credential = await auth.signInWithEmailAndPassword(alias, String(password || ''));
    const session = await sessionForUser(credential.user);
    if (!session || session.regNo !== reg) {
      await auth.signOut();
      cachedSession = null;
      const error = new Error('The signed-in account does not match that registration number.');
      error.code = 'auth/registration-mismatch';
      throw error;
    }
    return session;
  }
  async function logout(redirect = true) {
    cachedSession = null;
    await authClient().signOut();
    clearLegacySession();
    if (redirect) window.location.replace('login.html');
  }
  function setText(element, value) {
    if (element) element.textContent = cleanText(value, 500);
  }
  window.CSAuth = Object.freeze({
    firebaseConfig, signIn, getSession, getSessionAsync, requireAuth, logout,
    initFirebase, cleanText, normalizeRegNo, isValidRegNo, setText
  });
}());
