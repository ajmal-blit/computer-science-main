document.addEventListener('DOMContentLoaded', () => {
  'use strict';
  const form = document.getElementById('loginForm');
  const button = document.getElementById('submitBtn');
  const errorBox = document.getElementById('errorMessage');
  const regInput = document.getElementById('regInput');
  const passInput = document.getElementById('passInput');
  const FAIL_KEY = 'cs_login_failures';
  const LOCK_KEY = 'cs_login_locked_until';
  const MAX_FAILS = 5;
  const LOCK_MS = 5 * 60 * 1000;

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
      console.error('Firebase sign-in failed:', error);
      recordFailure();
      if (error?.code === 'auth/network-request-failed') {
        showError('Connection failed. Check your internet connection and try again.');
      } else if (['auth/invalid-login-credentials', 'auth/invalid-credential', 'auth/user-not-found', 'auth/wrong-password'].includes(error?.code)) {
        showError('Invalid Registration Number or Password.');
      } else if (error?.code === 'auth/invalid-user-mapping' || error?.code === 'auth/registration-mismatch') {
        showError('This account is not correctly linked to a department profile. Please contact the department administrator.');
      } else {
        showError('Unable to sign in. Check your connection or contact the department administrator.');
      }
      setBusy(false);
      passInput.value = '';
    }
  });
  [regInput, passInput].forEach(input => input?.addEventListener('input', clearError));
  const params = new URLSearchParams(location.search);
  if (params.get('reason') === 'login-required') showError('Please sign in to access this page.');
});
