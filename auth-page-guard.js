(function () {
  'use strict';
  if (window.CSAuth && typeof window.CSAuth.requireAuth === 'function') {
    window.CSAuth.requireAuth();
    return;
  }
  document.documentElement.classList.remove('auth-pending');
  window.location.replace('login.html?reason=login-required');
}());
