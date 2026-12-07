/* CS Department PWA Client Controller */
(function () {
  'use strict';

  let deferredPrompt = null;
  let updateApproved = false;
  let reloadStarted = false;
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  function updateInstallButtons(available, installed = false) {
    document.querySelectorAll('.pwa-install-btn').forEach((btn) => {
      if (installed || isStandalone) {
        btn.textContent = 'App installed';
        btn.disabled = true;
        btn.classList.add('installed');
      } else if (available) {
        btn.textContent = 'Install app';
        btn.disabled = false;
        btn.classList.remove('disabled');
      }
    });
  }

  function showUpdateNotice(registration) {
    if (!registration.waiting || document.getElementById('pwa-update-notice')) return;

    const notice = document.createElement('section');
    notice.id = 'pwa-update-notice';
    notice.setAttribute('role', 'status');
    notice.setAttribute('aria-live', 'polite');
    notice.innerHTML = '<p>A new version is ready. Save any work, then reload when convenient.</p>' +
      '<button type="button" data-pwa-update>Reload to update</button>' +
      '<button type="button" data-pwa-dismiss>Later</button>';

    Object.assign(notice.style, {
      position: 'fixed',
      zIndex: '10000',
      right: 'max(1rem, env(safe-area-inset-right))',
      bottom: 'max(1rem, env(safe-area-inset-bottom))',
      width: 'min(24rem, calc(100vw - 2rem))',
      boxSizing: 'border-box',
      padding: '1rem',
      border: '2px solid #17372d',
      background: '#fff',
      color: '#17372d',
      boxShadow: '0 8px 28px rgba(0,0,0,.2)',
      font: '500 1rem/1.45 system-ui, sans-serif'
    });
    notice.querySelectorAll('button').forEach((button) => {
      Object.assign(button.style, {
        minHeight: '44px',
        margin: '.35rem .5rem .1rem 0',
        padding: '.6rem .85rem',
        border: '1px solid #17372d',
        background: button.hasAttribute('data-pwa-update') ? '#17372d' : '#fff',
        color: button.hasAttribute('data-pwa-update') ? '#fff' : '#17372d',
        font: 'inherit',
        fontWeight: '700',
        cursor: 'pointer'
      });
    });

    notice.querySelector('[data-pwa-dismiss]').addEventListener('click', () => notice.remove());
    notice.querySelector('[data-pwa-update]').addEventListener('click', () => {
      if (!registration.waiting) return;
      updateApproved = true;
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    });
    document.body.appendChild(notice);
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) ||
        !(location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) return;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateApproved && !reloadStarted) {
        reloadStarted = true;
        window.location.reload();
      }
    });

    navigator.serviceWorker.register('./sw.js').then((registration) => {
      const checkForWaitingWorker = () => showUpdateNotice(registration);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            checkForWaitingWorker();
          }
        });
      });

      // Handle an update that finished before this page attached listeners.
      checkForWaitingWorker();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') registration.update().catch(() => {});
      });
    }).catch((error) => {
      console.warn('CS Dept PWA service worker registration failed:', error);
    });
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    window.csPwaDeferredPrompt = event;
    updateInstallButtons(true);
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    window.csPwaDeferredPrompt = null;
    updateInstallButtons(false, true);
  });

  window.installPWA = async function () {
    const promptEvent = deferredPrompt || window.csPwaDeferredPrompt;
    if (promptEvent) {
      promptEvent.prompt();
      await promptEvent.userChoice;
      deferredPrompt = null;
      window.csPwaDeferredPrompt = null;
      updateInstallButtons(false);
      return;
    }

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    if (isIOS) {
      window.alert('To install on iPhone or iPad, tap Share in Safari, then choose “Add to Home Screen.”');
    } else {
      window.alert('Open your browser menu and choose “Install app” or “Add to Home screen” when available.');
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    updateInstallButtons(!!deferredPrompt, isStandalone);
    document.querySelectorAll('.pwa-install-btn').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        window.installPWA();
      });
    });
  });

  window.addEventListener('load', registerServiceWorker, { once: true });
}());
