document.addEventListener('DOMContentLoaded', () => {
  'use strict';
  const form = document.getElementById('loginForm');
  const button = document.getElementById('submitBtn');
  const errorBox = document.getElementById('errorMessage');
  const regInput = document.getElementById('regInput');
  const passInput = document.getElementById('passInput');
  const togglePassBtn = document.getElementById('togglePassBtn');
  const FAIL_KEY = 'cs_login_failures';
  const LOCK_KEY = 'cs_login_locked_until';
  const MAX_FAILS = 5;
  const LOCK_MS = 5 * 60 * 1000;

  // Warm the serverless auth route while the user reads the form. This avoids
  // making the first click pay the entire cold-start cost when the route sleeps.
  const warmAuthService = () => {
    fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'application/json' }
    }).catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warmAuthService, { timeout: 1400 });
  } else {
    window.setTimeout(warmAuthService, 700);
  }

  togglePassBtn?.addEventListener('click', () => {
    if (!passInput) return;
    const showing = passInput.type === 'text';
    passInput.type = showing ? 'password' : 'text';
    togglePassBtn.textContent = showing ? 'Show' : 'Hide';
    togglePassBtn.setAttribute('aria-pressed', String(!showing));
    togglePassBtn.setAttribute('aria-label', showing ? 'Show passcode' : 'Hide passcode');
  });

  function showError(message) {
    if (!errorBox) return;
    errorBox.textContent = message;
    errorBox.style.display = 'block';
  }
  function clearError() {
    if (!errorBox) return;
    errorBox.textContent = '';
    errorBox.style.display = 'none';
  }
  function setBusy(busy) {
    if (!button) return;
    if (busy) {
      button.dataset.originalText = button.textContent;
      button.textContent = 'Authenticating…';
      button.disabled = true;
    } else {
      button.textContent = button.dataset.originalText || 'Authenticate →';
      button.disabled = false;
    }
  }
  function isLocked() {
    try { return Number(sessionStorage.getItem(LOCK_KEY) || 0) > Date.now(); }
    catch (_) { return false; }
  }
  function recordFailure() {
    try {
      const count = Number(sessionStorage.getItem(FAIL_KEY) || 0) + 1;
      if (count >= MAX_FAILS) {
        sessionStorage.setItem(LOCK_KEY, String(Date.now() + LOCK_MS));
        sessionStorage.setItem(FAIL_KEY, '0');
      } else sessionStorage.setItem(FAIL_KEY, String(count));
    } catch (_) {}
  }
  function clearFailures() {
    try { sessionStorage.removeItem(FAIL_KEY); sessionStorage.removeItem(LOCK_KEY); } catch (_) {}
  }
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    clearError();
    if (isLocked()) {
      showError('Too many failed attempts. Please wait a few minutes and try again.');
      return;
    }
    const regNo = CSAuth.normalizeRegNo(regInput.value);
    const password = String(passInput.value || '');
    if (!CSAuth.isValidRegNo(regNo) || password.length < 1 || password.length > 128) {
      recordFailure();
      showError('Enter a valid registration number and password.');
      return;
    }
    setBusy(true);
    try {
      const session = await CSAuth.signIn(regNo, password);
      clearFailures();
      button.textContent = 'Access granted';
      window.location.replace(session.role === 'admin' ? 'dashboard.html' : 'index.html');
    } catch (error) {
      console.warn('Firebase sign-in failed:', String(error?.code || 'unknown'));
      recordFailure();
      if (error?.code === 'auth/too-many-requests') {
        showError('Too many failed attempts. Please wait a few minutes and try again.');
      } else if (error?.code === 'auth/invalid-login-credentials') {
        showError('Invalid Registration Number or Password.');
      } else if (error?.code === 'auth/user-disabled') {
        showError('This account has been disabled. Contact the department administrator.');
      } else if (error?.code === 'auth/operation-not-allowed') {
        showError('Sign-in service is unavailable: the department auth broker is not deployed (HTTP 404) and Email/Password sign-in is disabled. Contact the department administrator.');
      } else if (error?.code === 'auth/unauthorized-domain') {
        showError('This domain is not authorized in Firebase Authentication. Contact the department administrator.');
      } else if (error?.code === 'auth/user-mapping-missing') {
        showError('This account is not linked to a student portal profile. Contact the department administrator.');
      } else if (error?.code === 'PERMISSION_DENIED' || error?.code === 'database/permission-denied') {
        showError('Your authenticated account could not access its trusted portal mapping. Contact the department administrator.');
      } else if (error?.code === 'auth/network-request-failed') {
        showError('Connection failed. Check your internet connection and try again.');
      } else if (String(error?.message || '').includes('Local Firebase is disabled')) {
        showError('Local emulator environment is not selected. Open this page with ?firebaseEnv=emulator to sign in locally.');
      } else if (String(error?.message || '').includes('Firebase is disabled on this host')) {
        showError('Sign-in is unavailable on this domain. Contact the department administrator.');
      } else if (error?.status === 404) {
        showError('The department sign-in service could not be found (HTTP 404). The administrator needs to check the portalApi deployment and its /api/auth/login route.');
      } else if ([500, 502, 503, 504].includes(Number(error?.status))) {
        showError(`The department sign-in service is currently unavailable (HTTP ${error.status}). Please try again later or contact the department administrator.`);
      } else if (error?.status) {
        showError(`The sign-in service returned HTTP ${error.status}. Contact the department administrator with this status code.`);
      } else {
        showError('Unable to reach the department sign-in service. Check your connection, then try again. If the issue continues, contact the department administrator.');
      }
      setBusy(false);
      passInput.value = '';
    }
  });
  [regInput, passInput].forEach(input => input?.addEventListener('input', clearError));
  const params = new URLSearchParams(location.search);
  if (params.get('reason') === 'login-required') showError('Please sign in to access this page.');
});
