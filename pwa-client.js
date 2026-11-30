/* CS Department PWA Client Controller */
(function () {
  'use strict';

  let deferredPrompt = null;
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  // Register Service Worker
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').then((reg) => {
        console.log('CS Dept PWA Service Worker registered:', reg.scope);
      }).catch((err) => {
        console.warn('CS Dept PWA Service Worker registration skipped or failed:', err);
      });
    });
  }

  // Handle BeforeInstallPrompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    window.csPwaDeferredPrompt = e;
    updateInstallButtons(true);
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    window.csPwaDeferredPrompt = null;
    updateInstallButtons(false, true);
    console.log('CS Dept PWA was successfully installed.');
  });

  function updateInstallButtons(available, installed = false) {
    document.querySelectorAll('.pwa-install-btn').forEach((btn) => {
      if (installed || isStandalone) {
        btn.textContent = '✓ App Installed';
        btn.disabled = true;
        btn.classList.add('installed');
      } else if (available) {
        btn.textContent = '📲 Install App (PWA)';
        btn.disabled = false;
        btn.classList.remove('disabled');
      }
    });
  }

  window.installPWA = async function () {
    const promptEvent = deferredPrompt || window.csPwaDeferredPrompt;
    if (promptEvent) {
      promptEvent.prompt();
      const choiceResult = await promptEvent.userChoice;
      if (choiceResult.outcome === 'accepted') {
        console.log('User accepted the PWA install prompt');
      }
      deferredPrompt = null;
      window.csPwaDeferredPrompt = null;
      updateInstallButtons(false);
    } else {
      // Guide the user based on platform
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
      if (isIOS) {
        alert('To install on iPhone/iPad: Tap the Share button in Safari, then tap "Add to Home Screen" ➕');
      } else {
        alert('To install: Open browser menu (⋮ or ...) and select "Install app" or "Add to Home screen". Alternatively, download the direct APK below!');
      }
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    updateInstallButtons(!!deferredPrompt, isStandalone);
    // Wire all install triggers
    document.querySelectorAll('.pwa-install-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        window.installPWA();
      });
    });
  });
})();
