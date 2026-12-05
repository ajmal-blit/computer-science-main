document.addEventListener('DOMContentLoaded', () => {
  'use strict';

  const loginForm = document.getElementById('loginForm');
  const setupForm = document.getElementById('setupForm');
  const toggleSetup = document.getElementById('toggleSetup');
  const submitBtn = document.getElementById('submitBtn');
  const setupBtn = document.getElementById('setupBtn');
  const errorMessage = document.getElementById('errorMessage');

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
  function setBusy(button, busy, label) {
    if (!button) return;
    if (busy) {
      button.dataset.originalText = button.textContent;
      button.textContent = label;
      button.disabled = true;
    } else {
      button.textContent = button.dataset.originalText || button.textContent;
      button.disabled = false;
    }
  }
  function firebaseMessage(error) {
    const code = error && error.code;
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found' || code === 'auth/invalid-email') {
      return 'The registration number or password is incorrect.';
    }
    if (code === 'auth/too-many-requests') return 'Too many attempts. Wait a little before trying again.';
    if (code === 'auth/network-request-failed') return 'Connection failed. Check your internet and try again.';
    if (code === 'auth/weak-password') return 'Choose a stronger password with at least 10 characters.';
    if (code === 'auth/email-already-in-use') return 'An account already exists for this registration number. Sign in or complete activation with the same password and invitation code.';
    return error && error.message ? error.message : 'Authentication failed. Please try again.';
  }

  if (toggleSetup && setupForm) {
    toggleSetup.addEventListener('click', () => {
      clearError();
      setupForm.hidden = !setupForm.hidden;
      toggleSetup.textContent = setupForm.hidden ? 'First time here? Activate your account' : 'Back to existing account login';
    });
  }

  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearError();
      const regNo = CSAuth.normalizeRegNo(document.getElementById('regInput').value);
      const password = document.getElementById('passInput').value || '';
      if (!CSAuth.isValidRegNo(regNo) || password.length < 1 || password.length > 128) {
        showError('Enter a valid registration number and password.');
        return;
      }
      setBusy(submitBtn, true, 'Authenticating…');
      try {
        const session = await CSAuth.signIn(regNo, password);
        setBusy(submitBtn, false);
        submitBtn.textContent = 'Access granted';
        window.location.replace(session.regNo === 'ADMIN' ? 'dashboard.html' : 'index.html');
      } catch (error) {
        console.error('Firebase sign-in failed:', error);
        showError(firebaseMessage(error));
        setBusy(submitBtn, false);
        const passwordInput = document.getElementById('passInput');
        if (passwordInput) passwordInput.value = '';
      }
    });
  }

  if (setupForm) {
    setupForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearError();
      const regNo = CSAuth.normalizeRegNo(document.getElementById('setupRegInput').value);
      const code = document.getElementById('inviteCodeInput').value || '';
      const password = document.getElementById('newPassInput').value || '';
      const confirmPassword = document.getElementById('confirmPassInput').value || '';
      if (!CSAuth.isValidRegNo(regNo)) {
        showError('Enter a valid registration number.');
        return;
      }
      if (password.length < 10) {
        showError('Create a password with at least 10 characters.');
        return;
      }
      if (password !== confirmPassword) {
        showError('The passwords do not match.');
        return;
      }
      setBusy(setupBtn, true, 'Activating…');
      try {
        const session = await CSAuth.enroll(regNo, code, password);
        setupForm.reset();
        setBusy(setupBtn, false);
        setupBtn.textContent = 'Account activated';
        window.location.replace(session.regNo === 'ADMIN' ? 'dashboard.html' : 'index.html');
      } catch (error) {
        console.error('Account activation failed:', error);
        showError(firebaseMessage(error));
        setBusy(setupBtn, false);
      }
    });
  }

  const params = new URLSearchParams(window.location.search);
  if (params.get('reason') === 'account-unlinked') {
    showError('Your Firebase account is not linked to a student record. Use the one-time activation code or contact the administrator.');
    if (setupForm) setupForm.hidden = false;
    if (toggleSetup) toggleSetup.textContent = 'Back to existing account login';
  } else if (params.get('reason') === 'account-check') {
    showError('We could not validate your account record. Check your connection or contact the administrator.');
  }
});
