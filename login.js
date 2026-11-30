document.addEventListener('DOMContentLoaded', () => {
  'use strict';

  let database;
  try {
    database = CSAuth.initFirebase();
  } catch (err) {
    console.warn("Firebase not ready immediately, will init on submit");
  }

  const loginForm = document.getElementById('loginForm');
  const submitBtn = document.getElementById('submitBtn');
  const errorMessage = document.getElementById('errorMessage');
  const regInput = document.getElementById('regInput');
  const passInput = document.getElementById('passInput');

  if (errorMessage) {
    errorMessage.style.display = 'none';
    errorMessage.textContent = '';
  }

  if (regInput) {
    regInput.addEventListener('input', () => {
      if (errorMessage) errorMessage.style.display = 'none';
    });
  }
  if (passInput) {
    passInput.addEventListener('input', () => {
      if (errorMessage) errorMessage.style.display = 'none';
    });
  }

  const FAIL_KEY = 'cs_login_failures';
  const LOCK_KEY = 'cs_login_locked_until';
  const MAX_FAILS = 5;
  const LOCK_MS = 5 * 60 * 1000;

  function showError(message) {
    errorMessage.style.display = 'block';
    errorMessage.textContent = message;
  }

  function resetButton(text) {
    submitBtn.innerText = text;
    submitBtn.disabled = false;
    passInput.value = '';
  }

  function isLocked() {
    try {
      const lockedUntil = Number(sessionStorage.getItem(LOCK_KEY) || '0');
      return lockedUntil && lockedUntil > Date.now();
    } catch (e) {
      return false;
    }
  }

  function recordFailure() {
    try {
      const fails = Number(sessionStorage.getItem(FAIL_KEY) || '0') + 1;
      sessionStorage.setItem(FAIL_KEY, String(fails));
      if (fails >= MAX_FAILS) {
        sessionStorage.setItem(LOCK_KEY, String(Date.now() + LOCK_MS));
        sessionStorage.setItem(FAIL_KEY, '0');
      }
    } catch (e) {
      console.warn('Storage blocked:', e);
    }
  }

  function clearFailures() {
    try {
      sessionStorage.removeItem(FAIL_KEY);
      sessionStorage.removeItem(LOCK_KEY);
    } catch (e) {
      console.warn('Storage blocked:', e);
    }
  }

  loginForm.addEventListener('submit', (e) => {
    e.preventDefault();
    errorMessage.style.display = 'none';

    if (isLocked()) {
      showError('Too many failed attempts. Please wait a few minutes and try again.');
      return;
    }

    function tryFallbackAuth() {
      if (window.CSLocalData && typeof CSLocalData.verifyFallbackLogin === 'function') {
        const fallbackStudent = CSLocalData.verifyFallbackLogin(regNo, password);
        if (fallbackStudent) {
          clearFailures();
          submitBtn.innerText = 'Loading .....';
          CSAuth.createSession({
            regNo: fallbackStudent.regNo,
            name: fallbackStudent.name || fallbackStudent.regNo,
            role: 'Student'
          });
          setTimeout(() => { window.location.href = 'index.html'; }, 500);
          return true;
        }
      }
      return false;
    }

    if (!database) {
      try {
        database = CSAuth.initFirebase();
      } catch (err) {
        console.warn('Firebase init failed, checking local credentials fallback...');
        if (tryFallbackAuth()) return;
        showError('Firebase SDK is blocked or offline. Fallback: use your Reg No as passcode (e.g. GVAZSCS002).');
        return;
      }
    }

    const regNo = CSAuth.normalizeRegNo(regInput.value);
    const password = String(passInput.value || '').trim();

    if (!CSAuth.isValidRegNo(regNo) || password.length < 3 || password.length > 64) {
      recordFailure();
      showError('Invalid Registration Number or Password.');
      return;
    }

    const originalText = submitBtn.innerText;
    submitBtn.innerText = 'Authenticating...';
    submitBtn.disabled = true;

    database.ref('globalStudentDB/' + regNo).once('value').then((snapshot) => {
      const userData = snapshot.val();
      if (userData && String(userData.password || '') === password) {
        clearFailures();
        submitBtn.innerText = 'Loading .....';
        CSAuth.createSession({
          regNo,
          name: userData.name || regNo,
          role: userData.role || (regNo === 'ADMIN' ? 'Admin' : 'Student')
        });
        setTimeout(() => { window.location.href = 'index.html'; }, 500);
      } else if (tryFallbackAuth()) {
        // Fallback matched
      } else {
        recordFailure();
        showError('Invalid Registration Number or Password.');
        resetButton(originalText);
      }
    }).catch((error) => {
      console.error('Firebase Login Error:', error);
      if (tryFallbackAuth()) {
        // Succeeded via fallback
        return;
      }
      if (error && error.code === 'PERMISSION_DENIED') {
        showError('Database read restricted. Try logging in with your Reg No as Passcode.');
      } else {
        showError('Connection failed. If offline, try your Reg No as Passcode.');
      }
      resetButton(originalText);
    });
  });
});
