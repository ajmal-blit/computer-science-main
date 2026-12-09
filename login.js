document.addEventListener('DOMContentLoaded', () => {
  'use strict';
  const form = document.getElementById('loginForm');
  const button = document.getElementById('submitBtn');
  const errorBox = document.getElementById('errorMessage');
  const regInput = document.getElementById('regInput');
  const passInput = document.getElementById('passInput');

  try {
    sessionStorage.removeItem('cs_login_failures');
    sessionStorage.removeItem('cs_login_locked_until');
  } catch (_) {}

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
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    clearError();
    const regNo = CSAuth.normalizeRegNo(regInput.value);
    const password = String(passInput.value || '');
    if (!CSAuth.isValidRegNo(regNo) || password.length < 1 || password.length > 128) {
      showError('Enter a valid registration number and password.');
      return;
    }
    setBusy(true);
    try {
      const session = await CSAuth.signIn(regNo, password);
      button.textContent = 'Access granted';
      window.location.replace(session.role === 'admin' ? 'dashboard.html' : 'index.html');
    } catch (error) {
      console.warn('Firebase sign-in failed:', String(error?.code || 'unknown'));
      if (error?.code === 'auth/too-many-requests') {
        showError('Too many failed attempts. Please wait a few minutes and try again.');
      } else if (error?.code === 'auth/invalid-login-credentials') {
        showError('Invalid Registration Number or Password.');
      } else if (error?.code === 'auth/user-mapping-missing') {
        showError('This account is not linked to a student portal profile. Contact the department administrator.');
      } else if (error?.code === 'PERMISSION_DENIED' || error?.code === 'database/permission-denied') {
        showError('Your authenticated account could not access its trusted portal mapping. Contact the department administrator.');
      } else if (error?.code === 'auth/network-request-failed') {
        showError('Connection failed. Check your internet connection and try again.');
      } else if (['backend-unconfigured', 'backend-unavailable', 'backend-auth-unavailable', 'internal-error', 'proxy/untrusted-origin', 'auth/broker-error'].includes(error?.code)) {
        showError('Authentication service is temporarily unavailable. Please try again later or contact the department administrator.');
      } else if (String(error?.message || '').includes('Firebase is disabled on this host')) {
        showError('Sign-in is unavailable on this domain. Contact the department administrator.');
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
