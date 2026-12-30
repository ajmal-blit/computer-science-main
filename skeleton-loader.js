/* Lightweight visual loading states for the CS Department portal. */
(function () {
  'use strict';

  const root = document.documentElement;
  const startedAt = (window.performance && performance.now) ? performance.now() : Date.now();
  const minimumVisibleMs = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 0
    : 180;

  function revealPage() {
    const now = (window.performance && performance.now) ? performance.now() : Date.now();
    const remaining = Math.max(0, minimumVisibleMs - (now - startedAt));
    window.setTimeout(() => {
      const reveal = () => root.classList.remove('cs-skeleton-loading');
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(reveal);
      } else {
        reveal();
      }
    }, remaining);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', revealPage, { once: true });
  } else {
    revealPage();
  }
}());
