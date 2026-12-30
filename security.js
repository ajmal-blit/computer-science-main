/* Firebase Authentication client with trusted Realtime Database UID mappings. */
(function () {
  'use strict';
  // Keep the deployed production configuration intact. It is selected only on
  // the exact canonical production origin; local and preview hosts never inherit it.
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
  const LOCAL_DATABASE_NAMESPACE = `${LOCAL_PROJECT_ID}-default-rtdb`;
  const LOCAL_AUTH_HOST = '127.0.0.1';
  const LOCAL_AUTH_PORT = 9099;
  const LOCAL_DATABASE_HOST = '127.0.0.1';
  const LOCAL_DATABASE_PORT = 9000;
  const LOCAL_AUTH_EMAIL_DOMAIN = `${LOCAL_PROJECT_ID}.test`;
  // Candidate Vercel alias only. Keep it blocked until domain ownership and
  // redirect removal are verified and explicitly approved.
  const PENDING_PRODUCTION_HOST = 'gvc-cs.vercel.app';
  const PRODUCTION_HOSTS = new Set(['computer-science-main.vercel.app', 'csdept2026.vercel.app']);
  let localEmulatorsConnected = false;
  let activeSession = null;
  let pendingSessionPromise = null;
  let sessionGeneration = 0;
  let cspPollBlocked = false;

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('securitypolicyviolation', (event) => {
      const blocked = String((event && event.blockedURI) || '');
      if (blocked.includes('/.lp') || blocked.includes('firebasedatabase.app')) {
        cspPollBlocked = true;
      }
    });
  }

  function resolveFirebaseEnvironment() {
    const hostname = String(window.location.hostname || '').toLowerCase();
    const protocol = String(window.location.protocol || '').toLowerCase();
    const port = String(window.location.port || '');

    if (PRODUCTION_HOSTS.has(hostname)) {
      if (protocol && protocol !== 'https:') {
        throw new Error('Firebase requires HTTPS on production hosts.');
      }
      if (port && port !== '443') {
        throw new Error('Firebase requires standard HTTPS port on production hosts.');
      }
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
        databaseURL: `http://${LOCAL_DATABASE_HOST}:${LOCAL_DATABASE_PORT}/?ns=${LOCAL_DATABASE_NAMESPACE}`,
        projectId: LOCAL_PROJECT_ID,
        storageBucket: `${LOCAL_PROJECT_ID}.appspot.com`,
        messagingSenderId: '000000000000',
        appId: '1:000000000000:web:local-emulator'
      })
    };
  }
  function normalizeRegNo(value) { return String(value || '').replace(/\s+/g, '').toUpperCase(); }
  function cleanText(value, maxLen = 120) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }
  function isValidRegNo(value) {
    const reg = normalizeRegNo(value);
    return reg === 'ADMIN' || /^GVAZSCS\d{3}$/.test(reg);
  }
  function getEmailAlias(value) {
    const reg = normalizeRegNo(value);
    if (!isValidRegNo(reg)) throw new Error('Invalid registration number.');
    const environment = resolveFirebaseEnvironment();
    const emailDomain = environment.mode === 'emulator'
      ? LOCAL_AUTH_EMAIL_DOMAIN
      : `${environment.config.projectId}.firebaseapp.com`;
    const localPart = reg === 'ADMIN' ? 'admin' : reg.toLowerCase();
    return `${localPart}@${emailDomain}`;
  }
  function resolveApiUrl(pathName) {
    const cleanPath = String(pathName || '').startsWith('/') ? pathName : `/${pathName}`;
    const environment = resolveFirebaseEnvironment();
    if (environment.mode === 'emulator' && typeof window.CS_EMULATOR_API_BASE === 'string' && window.CS_EMULATOR_API_BASE) {
      const override = new URL(window.CS_EMULATOR_API_BASE);
      if (override.hostname !== '127.0.0.1' && override.hostname !== 'localhost') {
        throw new Error('Emulator backend API override must target loopback.');
      }
      return `${override.origin}${override.pathname.replace(/\/+$/, '')}${cleanPath}`;
    }
    return `/api${cleanPath}`;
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
  function getSession() { return activeSession; }
  function waitForAuthState(auth) {
    if (auth.currentUser) return Promise.resolve(auth.currentUser);
    return new Promise((resolve, reject) => {
      let settled = false;
      let unsubscribe = null;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        if (typeof unsubscribe === 'function') unsubscribe();
        fn(value);
      };
      const returnedUnsub = auth.onAuthStateChanged(
        (user) => finish(resolve, user || null),
        (error) => finish(reject, error)
      );
      if (typeof returnedUnsub === 'function') {
        if (settled) returnedUnsub();
        else unsubscribe = returnedUnsub;
      }
    });
  }
  async function fetchDatabaseJson(pathName, queryParams = {}, userOverride = null) {
    const cleanPath = String(pathName || '').replace(/^\/+|\/+$/g, '');
    if (!cleanPath || cleanPath.includes('..')) throw new Error('Invalid database path.');
    initFirebase();
    const environment = resolveFirebaseEnvironment();
    const auth = firebase.auth();
    const user = userOverride || auth.currentUser || await waitForAuthState(auth);
    if (!user || typeof user.getIdToken !== 'function') {
      throw new Error('Authentication required for database read.');
    }
    const idToken = await user.getIdToken();
    const url = new URL(environment.config.databaseURL);
    const basePath = url.pathname.replace(/\/+$/, '');
    const encoded = cleanPath.split('/').map(encodeURIComponent).join('/');
    url.pathname = `${basePath}/${encoded}.json`;
    for (const [key, value] of Object.entries(queryParams || {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    url.searchParams.set('auth', idToken);
    const response = await fetch(url.href, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) {
      const error = new Error(`Database request failed (HTTP ${response.status}).`);
      error.code = response.status === 401 || response.status === 403 ? 'PERMISSION_DENIED' : 'DATABASE_READ_FAILED';
      throw error;
    }
    return response.json();
  }
  async function restGet(pathName) {
    return fetchDatabaseJson(pathName, {});
  }
  async function readTrustedMapping(user, database) {
    const mappingPath = `authUsers/${user.uid}`;

    // Use a single authenticated HTTPS read first. The Realtime Database SDK
    // can wait on a websocket/long-poll fallback before returning a value,
    // which made login and protected-page restoration appear frozen.
    if (typeof user.getIdToken === 'function' && typeof fetch === 'function') {
      let timeoutId = null;
      try {
        const restRead = fetchDatabaseJson(mappingPath, {}, user);
        const timeout = new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Trusted mapping REST read timed out.')), 2500);
          if (timeoutId && typeof timeoutId.unref === 'function') timeoutId.unref();
        });
        return await Promise.race([restRead, timeout]);
      } catch (restError) {
        // If the SDK has already fallen back to blocked long-polling, do not
        // start another request that can leave auth-pending stuck indefinitely.
        if (cspPollBlocked) throw restError;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    }

    let sdkTimer = null;
    try {
      const sdkRead = database.ref(mappingPath).once('value');
      const timeout = new Promise((_, reject) => {
        sdkTimer = setTimeout(() => reject(new Error('Trusted mapping SDK read timed out.')), 2500);
        if (sdkTimer && typeof sdkTimer.unref === 'function') sdkTimer.unref();
      });
      const snapshot = await Promise.race([sdkRead, timeout]);
      return snapshot.val();
    } finally {
      if (sdkTimer) clearTimeout(sdkTimer);
    }
  }
  async function getTrustedSession(user, database) {
    if (!user || !user.uid) return null;
    const mapping = await readTrustedMapping(user, database);
    const regNo = normalizeRegNo(mapping && mapping.regNo);
    const role = String(mapping && mapping.role || '').toLowerCase();
    if (!mapping || !isValidRegNo(regNo) || !['student', 'teacher', 'admin'].includes(role)) return null;
    return {
      uid: user.uid,
      regNo,
      name: cleanText(mapping.name || regNo, 100),
      role
    };
  }
  async function getSessionAsync(options = {}) {
    const database = initFirebase();
    const auth = firebase.auth();
    const refresh = Boolean(options && options.refresh);
    if (!refresh && activeSession && auth.currentUser && activeSession.uid === auth.currentUser.uid) {
      return activeSession;
    }
    if (pendingSessionPromise) return pendingSessionPromise;

    const generation = sessionGeneration;
    const run = (async () => {
      const user = auth.currentUser || await waitForAuthState(auth);
      if (generation !== sessionGeneration) return activeSession;
      if (!user) {
        activeSession = null;
        return null;
      }
      const session = await getTrustedSession(user, database);
      if (generation !== sessionGeneration) return activeSession;
      activeSession = session;
      if (!activeSession) {
        await auth.signOut();
        return null;
      }
      return activeSession;
    })();
    pendingSessionPromise = run;
    try {
      return await run;
    } finally {
      if (pendingSessionPromise === run) pendingSessionPromise = null;
    }
  }
  async function requireAuth(options = {}) {
    let session = null;
    try { session = await getSessionAsync(); }
    catch (_) { activeSession = null; }
    if (!session && options.redirect !== false) window.location.replace('login.html?reason=login-required');
    if (document.documentElement.classList.contains('auth-pending')) document.documentElement.classList.remove('auth-pending');
    return session;
  }
  async function postBrokerLogin(regNo, password) {
    let response;
    try {
      response = await fetch(resolveApiUrl('/auth/login'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ regNo, password })
      });
    } catch (_) {
      const netErr = new Error('Connection failed. Check your internet connection and try again.');
      netErr.code = 'auth/network-request-failed';
      throw netErr;
    }
    let payload = null;
    try { payload = await response.json(); } catch (_) {}
    if (!response.ok) {
      const code = payload && payload.error && payload.error.code;
      if (response.status === 429 || code === 'auth/too-many-requests') {
        const throttled = new Error('Too many login attempts. Please wait and try again.');
        throttled.code = 'auth/too-many-requests';
        throttled.status = response.status;
        throw throttled;
      }
      if (response.status === 401 || code === 'auth/invalid-login-credentials') {
        const invalid = new Error('Invalid registration number or password.');
        invalid.code = 'auth/invalid-login-credentials';
        invalid.status = response.status;
        throw invalid;
      }
      const err = new Error((payload && payload.error && payload.error.message) || 'Authentication service error.');
      err.code = code || 'auth/broker-error';
      err.status = response.status;
      throw err;
    }
    if (!payload || typeof payload.customToken !== 'string' || !payload.customToken) {
      const malformed = new Error('Invalid authentication response.');
      malformed.code = 'auth/broker-error';
      malformed.status = response.status;
      throw malformed;
    }
    return payload.customToken;
  }
  function isBrokerUnavailableError(error) {
    const status = Number(error && error.status);
    return status === 404 || status === 502 || status === 503 || status === 504;
  }
  function normalizePasswordAuthError(error) {
    const code = String((error && error.code) || '');
    if (
      code === 'auth/user-not-found' ||
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/invalid-login-credentials'
    ) {
      const invalid = new Error('Invalid registration number or password.');
      invalid.code = 'auth/invalid-login-credentials';
      return invalid;
    }
    return error;
  }
  async function signIn(regNo, password) {
    const reg = normalizeRegNo(regNo);
    if (!isValidRegNo(reg)) throw new Error('Invalid registration number.');
    if (typeof password !== 'string' || password.length < 1 || password.length > 128) {
      throw new Error('Enter a valid registration number and password.');
    }
    sessionGeneration += 1;
    pendingSessionPromise = null;
    const database = initFirebase();
    const auth = firebase.auth();
    resolveFirebaseEnvironment();

    let credential = null;
    let customToken = null;
    try {
      customToken = await postBrokerLogin(reg, password);
    } catch (brokerError) {
      if (!isBrokerUnavailableError(brokerError) || typeof auth.signInWithEmailAndPassword !== 'function') {
        throw brokerError;
      }
      try {
        credential = await auth.signInWithEmailAndPassword(getEmailAlias(reg), password);
      } catch (passwordError) {
        activeSession = null;
        throw normalizePasswordAuthError(passwordError);
      }
    }

    if (!credential) {
      try {
        credential = await auth.signInWithCustomToken(customToken);
      } catch (error) {
        activeSession = null;
        if (error && error.code === 'auth/network-request-failed') throw error;
        const tokenErr = new Error('Invalid registration number or password.');
        tokenErr.code = 'auth/invalid-login-credentials';
        throw tokenErr;
      }
    }
    try {
      const session = await getTrustedSession(credential.user, database);
      if (!session || session.regNo !== reg) {
        const error = new Error('This Firebase account has no matching trusted student mapping.');
        error.code = 'auth/user-mapping-missing';
        throw error;
      }
      activeSession = session;
      return session;
    } catch (error) {
      activeSession = null;
      await auth.signOut();
      throw error;
    }
  }
  async function authorizedPost(pathName, body) {
    initFirebase();
    resolveFirebaseEnvironment();
    const auth = firebase.auth();
    const user = auth.currentUser || await waitForAuthState(auth);
    if (!user || typeof user.getIdToken !== 'function') {
      const authErr = new Error('Authentication required.');
      authErr.code = 'auth/unauthenticated';
      throw authErr;
    }
    const idToken = await user.getIdToken();
    const response = await fetch(resolveApiUrl(pathName), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify(body || {})
    });
    let payload = null;
    try { payload = await response.json(); } catch (_) {}
    if (!response.ok) {
      const err = new Error((payload && payload.error && payload.error.message) || `Request failed (HTTP ${response.status}).`);
      err.code = (payload && payload.error && payload.error.code) || (response.status === 429 ? 'rate-limited' : 'api-error');
      err.status = response.status;
      throw err;
    }
    return payload;
  }
  async function logout(redirect = true) {
    sessionGeneration += 1;
    pendingSessionPromise = null;
    activeSession = null;
    try {
      if (window.firebase && firebase.apps.length) await firebase.auth().signOut();
    } catch (error) {
      console.warn('Firebase sign-out failed:', String((error && error.code) || 'unknown'));
    } finally {
      if (redirect) window.location.replace('login.html');
    }
  }
  async function getShallowKeys(pathName) {
    const data = await fetchDatabaseJson(pathName, { shallow: 'true' });
    if (!data || typeof data !== 'object') return [];
    return Object.keys(data).sort();
  }
  function isCspFallbackDetected() { return cspPollBlocked; }
  function setText(element, value) { if (element) element.textContent = cleanText(value, 500); }
  window.CSAuth = Object.freeze({
    get firebaseConfig() { return resolveFirebaseEnvironment().config; },
    resolveFirebaseEnvironment, pendingProductionHost: PENDING_PRODUCTION_HOST,
    getEmailAlias, signIn, getSession, getSessionAsync, requireAuth,
    logout, initFirebase, getShallowKeys, restGet, authorizedPost,
    isCspFallbackDetected, cleanText, normalizeRegNo, isValidRegNo, setText
  });
}());
