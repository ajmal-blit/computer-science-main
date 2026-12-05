/* Firebase Authentication + trusted profile mapping for the CS Department portal. */
(function () {
  'use strict';

  const SESSION_KEY = 'cs_session_v3';
  const AUTH_EMAIL_DOMAIN = 'cs-database-42dd0.firebaseapp.com';
  const firebaseConfig = Object.freeze({
    apiKey: 'AIzaSyDz7PWoH4vbObyhYXhXNqi2Cr5uwbJdwJY',
    authDomain: 'cs-database-42dd0.firebaseapp.com',
    databaseURL: 'https://cs-database-42dd0-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'cs-database-42dd0',
    storageBucket: 'cs-database-42dd0.firebasestorage.app',
    messagingSenderId: '265634068059',
    appId: '1:265634068059:web:4437f49f445c18d574717e'
  });

  let sessionCache = null;
  const sessionPromises = new Map();

  function normalizeRegNo(value) { return String(value || '').replace(/\s+/g, '').toUpperCase(); }
  function cleanText(value, maxLen = 120) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }
  function isValidRegNo(value) {
    const reg = normalizeRegNo(value);
    return reg === 'ADMIN' || /^GVAZSCS\d{3}$/.test(reg);
  }
  function initApp() {
    if (!window.firebase) throw new Error('Firebase SDK is not loaded.');
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    return firebase.app();
  }
  function initAuth() {
    initApp();
    if (typeof firebase.auth !== 'function') throw new Error('Firebase Authentication SDK is not loaded.');
    return firebase.auth();
  }
  function initFirebase() {
    initApp();
    if (typeof firebase.database !== 'function') throw new Error('Firebase Realtime Database SDK is not loaded.');
    return firebase.database();
  }
  function loginEmail(regNo) {
    const reg = normalizeRegNo(regNo);
    if (!isValidRegNo(reg)) throw new Error('Invalid registration number.');
    const localPart = reg === 'ADMIN' ? 'admin' : reg.toLowerCase();
    return localPart + '@' + AUTH_EMAIL_DOMAIN;
  }
  function waitForAuthState() {
    const auth = initAuth();
    if (auth.currentUser) return Promise.resolve(auth.currentUser);
    return new Promise((resolve, reject) => {
      let unsubscribe = null;
      unsubscribe = auth.onAuthStateChanged((user) => {
        if (unsubscribe) unsubscribe();
        resolve(user || null);
      }, (error) => {
        if (unsubscribe) unsubscribe();
        reject(error);
      });
    });
  }
  async function readSessionForUser(user) {
    if (!user) return null;
    if (sessionPromises.has(user.uid)) return sessionPromises.get(user.uid);
    const task = (async () => {
      const snapshot = await initFirebase().ref('authUsers/' + user.uid).once('value');
      const mapping = snapshot.val();
      if (!mapping) return null;
      const regNo = normalizeRegNo(mapping.regNo);
      const role = cleanText(mapping.role || 'student', 20).toLowerCase();
      if (!isValidRegNo(regNo)) return null;
      if (regNo === 'ADMIN' && role !== 'admin') return null;
      if (regNo !== 'ADMIN' && role !== 'student' && role !== 'teacher') return null;
      const session = {
        uid: user.uid,
        email: user.email || '',
        regNo,
        name: cleanText(mapping.name || (regNo === 'ADMIN' ? 'Department Admin' : 'Student'), 100),
        role,
        issuedAt: Date.now()
      };
      sessionCache = session;
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (_) {}
      return session;
    })();
    sessionPromises.set(user.uid, task);
    try { return await task; } catch (error) {
      sessionPromises.delete(user.uid);
      throw error;
    }
  }
  async function getSessionAsync() {
    const user = await waitForAuthState();
    return readSessionForUser(user);
  }
  function getSession() {
    if (sessionCache && initAuth().currentUser && sessionCache.uid === initAuth().currentUser.uid) return sessionCache;
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      const user = initAuth().currentUser;
      if (saved && user && saved.uid === user.uid && isValidRegNo(saved.regNo)) return saved;
    } catch (_) {}
    return null;
  }
  async function requireAuth(options = {}) {
    const redirect = options.redirect !== false;
    try {
      const session = await getSessionAsync();
      if (!session) {
        if (redirect) window.location.replace('login.html?reason=login-required');
        document.documentElement.classList.remove('auth-pending');
        return null;
      }
      document.documentElement.classList.remove('auth-pending');
      return session;
    } catch (error) {
      console.error('Unable to validate the Firebase account:', error);
      document.documentElement.classList.remove('auth-pending');
      if (redirect) window.location.replace('login.html?reason=account-check');
      return null;
    }
  }
  async function signIn(regNo, password) {
    const auth = initAuth();
    await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
    const credential = await auth.signInWithEmailAndPassword(loginEmail(regNo), String(password || ''));
    const session = await readSessionForUser(credential.user);
    if (!session || session.regNo !== normalizeRegNo(regNo)) {
      await auth.signOut();
      throw new Error('This account has not been linked to that registration number. Complete first-time activation with your invitation code.');
    }
    return session;
  }
  async function enroll(regNo, invitationCode, password) {
    const normalized = normalizeRegNo(regNo);
    if (!isValidRegNo(normalized)) throw new Error('Enter a valid registration number.');
    if (!String(invitationCode || '').trim()) throw new Error('Enter the one-time invitation code issued by the department administrator.');
    if (String(password || '').length < 10) throw new Error('Choose a password with at least 10 characters.');
    const auth = initAuth();
    const database = initFirebase();
    await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);
    let user;
    try {
      const credential = await auth.createUserWithEmailAndPassword(loginEmail(normalized), String(password));
      user = credential.user;
    } catch (error) {
      if (error.code !== 'auth/email-already-in-use') throw error;
      const credential = await auth.signInWithEmailAndPassword(loginEmail(normalized), String(password));
      user = credential.user;
    }
    const uid = user.uid;
    try {
      await database.ref('enrollmentClaimRequests/' + uid).set({
        regNo: normalized,
        code: String(invitationCode).trim()
      });
      await database.ref('authUsers/' + uid).set({
        regNo: normalized,
        name: normalized === 'ADMIN' ? 'Department Admin' : 'Student',
        role: normalized === 'ADMIN' ? 'admin' : 'student',
        createdAt: firebase.database.ServerValue.TIMESTAMP
      });
      try { await database.ref('enrollmentClaimRequests/' + uid).remove(); } catch (_) {}
      try { await database.ref('enrollmentCodes/' + normalized).remove(); } catch (_) {}
      sessionPromises.delete(uid);
      const session = await readSessionForUser(user);
      if (!session) throw new Error('Firebase accepted the account but did not return its trusted profile mapping. Ask the administrator to check database rules.');
      return session;
    } catch (error) {
      console.error('First-time account activation failed:', error);
      throw new Error(error.code === 'PERMISSION_DENIED'
        ? 'Invitation code or account mapping was rejected. Check the code and ask the administrator to confirm the security rules.'
        : (error.message || 'Account activation failed. Please try again.'));
    }
  }
  async function logout(redirect = true) {
    try { await initAuth().signOut(); } catch (error) { console.warn('Firebase sign-out:', error); }
    sessionCache = null;
    sessionPromises.clear();
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem('isLoggedIn');
      localStorage.removeItem('loggedUserName');
      localStorage.removeItem('loggedUserReg');
      localStorage.removeItem('cs_session_expires');
    } catch (_) {}
    if (redirect) window.location.replace('login.html');
  }
  function setText(element, value) {
    if (element) element.textContent = cleanText(value, 500);
  }

  window.CSAuth = Object.freeze({
    firebaseConfig, loginEmail, signIn, enroll, getSession, getSessionAsync,
    requireAuth, logout, initAuth, initFirebase, cleanText, normalizeRegNo,
    isValidRegNo, setText
  });
}());
