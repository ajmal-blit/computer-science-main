document.addEventListener('DOMContentLoaded', () => {
  'use strict';
  const loginForm = document.getElementById('loginForm');
  const submitBtn = document.getElementById('submitBtn');
  const errorMessage = document.getElementById('errorMessage');
  const regInput = document.getElementById('regInput');
  const passInput = document.getElementById('passInput');

  function showError(message) {
    if (!errorMessage) return;
    errorMessage.textContent = message;
    errorMessage.style.display = 'block';
  }
  function clearError() {
    if (!errorMessage) return;
    errorMessage.textContent = '';
    errorMessage.style.display = 'none';
  }
  function setBusy(busy) {
    if (!submitBtn) return;
    if (busy) {
      submitBtn.dataset.originalText = submitBtn.textContent;
      submitBtn.textContent = 'Authenticating…';
      submitBtn.disabled = true;
    } else {
      submitBtn.textContent = submitBtn.dataset.originalText || 'Authenticate →';
      submitBtn.disabled = false;
    }
  }
  function friendlyError(error) {
    const code = error && error.code;
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found' || code === 'auth/invalid-email') return 'The registration number or password is incorrect.';
    if (code === 'auth/too-many-requests') return 'Too many attempts. Wait a little before trying again.';
    if (code === 'auth/network-request-failed') return 'Connection failed. Check your internet and try again.';
    if (code === 'auth/user-disabled') return 'This account has been disabled. Contact the department administrator.';
    if (code === 'auth/operation-not-allowed') return 'Firebase Email/Password sign-in is not enabled. Enable it in Firebase Console → Authentication → Sign-in method.';
    if (code === 'auth/unauthorized-domain') return 'This website domain is not authorised in Firebase. Add this site domain under Firebase Console → Authentication → Settings → Authorized domains.';
    if (code === 'auth/invalid-api-key') return 'Firebase rejected the project API key. Check the Firebase project configuration.';
    if (error && error.message && /not linked|trusted profile|authUsers/i.test(error.message)) return 'Your Firebase account exists but is not linked to a student record. An administrator must add its UID under authUsers.';
    if (code === 'PERMISSION_DENIED' || code === 'database/permission-denied') return 'Firebase sign-in worked, but the database denied your account mapping. Check authUsers/<UID> and the Realtime Database rules.';
    return 'Sign-in failed' + (code ? ' (' + code + ')' : '') + '. Check Firebase Authentication settings and the account mapping, then contact the administrator.';
  }

  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearError();
      const regNo = CSAuth.normalizeRegNo(regInput.value);
      const password = passInput.value || '';
      if (!CSAuth.isValidRegNo(regNo) || password.length < 1 || password.length > 128) {
        showError('Enter your valid registration number and password.');
        return;
      }
      setBusy(true);
      try {
        const session = await CSAuth.signIn(regNo, password);
        submitBtn.textContent = 'Access granted';
        window.location.replace(session.role === 'admin' ? 'dashboard.html' : 'index.html');
      } catch (error) {
        console.error('Firebase sign-in failed:', error);
        showError(friendlyError(error));
        setBusy(false);
        passInput.value = '';
      }
    });
  }

  const params = new URLSearchParams(window.location.search);
  if (params.get('reason') === 'account-unlinked') showError('Your Firebase account is not linked to a student record. Contact the department administrator.');
  if (params.get('reason') === 'account-check') showError('We could not validate your account. Check your connection or contact the administrator.');
});
