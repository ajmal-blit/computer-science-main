/* Phase 6 shared navigation. Uses the existing CSAuth session API; does not alter login. */
document.addEventListener('DOMContentLoaded', async () => {
  const header = document.querySelector('.masthead');
  const nav = header?.querySelector('.site-nav');
  // Render the header without waiting for Firebase or a database round-trip.
  let session = null;
  try { session = window.CSAuth?.getSession?.() || null; } catch (_) {}

  document.documentElement.classList.add('auth-ready');
  document.documentElement.dataset.authState = session ? 'signed-in' : 'signed-out';
  document.querySelectorAll('.portal-entry-link').forEach(link => {
    link.hidden = Boolean(session);
    link.setAttribute('aria-hidden', String(Boolean(session)));
  });

  if (!header || !nav) return;

  const current = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  let admin = String(session?.role || '').toLowerCase() === 'admin';
  const makeLink = (label, href, options = {}) => {
    const link = document.createElement('a');
    link.textContent = label;
    link.href = href;
    if (options.active) {
      link.classList.add('active');
      link.setAttribute('aria-current', 'page');
    }
    if (options.external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    return link;
  };
  const makeMenu = (label, id, entries) => {
    const wrap = document.createElement('div');
    wrap.className = 'nav-dropdown';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'nav-dropdown-trigger';
    trigger.textContent = label;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', id);
    const menu = document.createElement('div');
    menu.className = 'nav-dropdown-menu';
    menu.id = id;
    entries.forEach(([name, href, external]) => {
      const active = !external && current === href.split('#')[0].toLowerCase();
      menu.appendChild(makeLink(name, href, { active, external }));
    });
    wrap.append(trigger, menu);
    return wrap;
  };

  nav.replaceChildren();
  nav.setAttribute('aria-label', 'Main navigation');
  const brand = header.querySelector('.brand');
  if (brand) {
    brand.href = 'index.html';
    brand.classList.add('brand-text-lockup');
    brand.setAttribute('aria-label', 'Grace Valley College Computer Science Department');
    const brandTitle = document.createElement('span');
    brandTitle.textContent = 'COMPUTER SCIENCE';
    const brandSubtitle = document.createElement('small');
    brandSubtitle.textContent = 'Grace Valley College · Maravattam';
    brand.replaceChildren(brandTitle, brandSubtitle);
  }

  nav.appendChild(makeLink('Home', 'index.html', { active: current === 'index.html' }));
  nav.appendChild(makeMenu('Department', 'departmentMenu', [
    ['About', 'index.html#about-section'],
    ['Faculty Board', 'index.html#faculties-section'],
    ['Student Community', 'index.html#students-section'],
    ['Developers', 'about-developers.html']
  ]));
  nav.appendChild(makeLink('Resources', 'resources.html', {
    active: ['resources.html', 'python-programs.html', 'dbms-workbench.html', 'network-workbench.html', 'c-programs.html'].includes(current)
  }));
  nav.appendChild(makeLink('Events', 'events.html', { active: current === 'events.html' }));
  const portalItems = [
    ['Student Insights', 'insights.html'],
    ['Dashboard', 'dashboard.html'],
    ['Discussion Forum', 'forum.html'],
    ['Department Memories', 'hope.html']
  ];
  const portalMenu = makeMenu('Portals', 'portalMenu', portalItems);
  const portalList = portalMenu.querySelector('.nav-dropdown-menu');
  nav.appendChild(portalMenu);
  nav.appendChild(makeLink('App', 'download.html', { active: current === 'download.html' }));
  nav.appendChild(makeLink('Timetable', 'https://time-table-cs.vercel.app/', { external: true }));

  const loginButton = header.querySelector('.login-pill, .logout-btn');
  const applySession = nextSession => {
    session = nextSession || null;
    admin = String(session?.role || '').toLowerCase() === 'admin';
    document.documentElement.dataset.authState = session ? 'signed-in' : 'signed-out';
    document.querySelectorAll('.portal-entry-link').forEach(link => {
      link.hidden = Boolean(session);
      link.setAttribute('aria-hidden', String(Boolean(session)));
    });

    if (session && portalList && !portalList.querySelector('a[href="my-card.html"]')) {
      portalList.appendChild(makeLink('My Card', 'my-card.html'));
    }
    if (admin && portalList && !portalList.querySelector('a[href="my-card.html?manage=1"]')) {
      portalList.appendChild(makeLink('Manage Student Cards', 'my-card.html?manage=1'));
    }
    if (loginButton) {
      loginButton.textContent = session ? 'Log out' : 'Student Login';
      loginButton.setAttribute('aria-label', session ? 'Log out of student portal' : 'Open student login');
      loginButton.onclick = () => {
        if (session) window.CSAuth?.logout?.(true);
        else location.href = 'login.html';
      };
    }
  };
  applySession(session);

  const menuButton = header.querySelector('.menu-toggle');
  const supportsMouseHover = typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const closeTimers = new Map();
  const mouseInside = new Set();
  let lastPointerType = '';
  let lastInputModality = 'keyboard';
  let suppressFocusOpen = false;

  const clearCloseTimer = (wrap) => {
    const timer = closeTimers.get(wrap);
    if (timer !== undefined) window.clearTimeout(timer);
    closeTimers.delete(wrap);
  };
  const closeDropdown = (wrap) => {
    clearCloseTimer(wrap);
    wrap.classList.remove('open');
    wrap.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
  };
  const closeDropdowns = (except = null) => {
    nav.querySelectorAll('.nav-dropdown.open').forEach((wrap) => {
      if (wrap !== except) closeDropdown(wrap);
    });
  };
  const openDropdown = (wrap) => {
    clearCloseTimer(wrap);
    closeDropdowns(wrap);
    wrap.classList.add('open');
    wrap.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'true');
  };
  const toggleDropdown = (wrap) => {
    if (wrap.classList.contains('open')) closeDropdown(wrap);
    else openDropdown(wrap);
  };
  const closeMobileNavigation = () => {
    nav.classList.remove('active');
    menuButton?.classList.remove('is-open');
    menuButton?.setAttribute('aria-expanded', 'false');
    menuButton?.setAttribute('aria-label', 'Open navigation menu');
  };
  const scheduleClose = (wrap, delay = 180) => {
    clearCloseTimer(wrap);
    const timer = window.setTimeout(() => {
      closeTimers.delete(wrap);
      if (lastInputModality === 'keyboard' && wrap.contains(document.activeElement)) return;
      if (mouseInside.has(wrap)) return;
      closeDropdown(wrap);
    }, delay);
    closeTimers.set(wrap, timer);
  };

  if (menuButton) {
    menuButton.type = 'button';
    menuButton.setAttribute('aria-controls', 'siteNav');
    menuButton.setAttribute('aria-expanded', 'false');
    menuButton.setAttribute('aria-label', 'Open navigation menu');
    menuButton.onclick = event => {
      event.preventDefault();
      const open = nav.classList.toggle('active');
      menuButton.classList.toggle('is-open', open);
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
      if (!open) closeDropdowns();
    };
  }

  nav.querySelectorAll('.nav-dropdown').forEach((wrap) => {
    const trigger = wrap.querySelector('.nav-dropdown-trigger');
    wrap.addEventListener('pointerdown', (event) => {
      lastPointerType = event.pointerType || '';
      lastInputModality = event.pointerType === 'mouse' ? 'mouse' : 'touch';
    });
    wrap.addEventListener('pointerenter', (event) => {
      if (!supportsMouseHover || event.pointerType !== 'mouse') return;
      lastInputModality = 'mouse';
      mouseInside.add(wrap);
      openDropdown(wrap);
    });
    wrap.addEventListener('pointerleave', (event) => {
      if (!supportsMouseHover || event.pointerType !== 'mouse') return;
      mouseInside.delete(wrap);
      scheduleClose(wrap);
    });
    wrap.addEventListener('focusin', () => {
      if (lastInputModality === 'keyboard' && !suppressFocusOpen) openDropdown(wrap);
    });
    wrap.addEventListener('focusout', (event) => {
      if (event.relatedTarget && wrap.contains(event.relatedTarget)) return;
      scheduleClose(wrap, 120);
    });

    trigger.addEventListener('click', event => {
      event.preventDefault();
      const mouseClick = supportsMouseHover && lastPointerType === 'mouse' && event.detail > 0;
      const keyboardClick = lastInputModality === 'keyboard' && event.detail === 0;
      lastPointerType = '';
      // Pointer hover already opened the menu. Avoid making the same mouse
      // click close it; touch taps toggle, while keyboard activation keeps a
      // focused dropdown available for subsequent Tab/arrow navigation.
      if (mouseClick || (keyboardClick && wrap.classList.contains('open'))) openDropdown(wrap);
      else toggleDropdown(wrap);
    });
  });

  nav.addEventListener('keydown', event => {
    const trigger = event.target.closest('.nav-dropdown-trigger');
    if (trigger && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const parent = trigger.closest('.nav-dropdown');
      openDropdown(parent);
      const links = parent.querySelectorAll('.nav-dropdown-menu a');
      if (links.length) links[event.key === 'ArrowDown' ? 0 : links.length - 1].focus();
      return;
    }

    if (!event.target.closest('.nav-dropdown-menu a')) return;
    const links = Array.from(event.target.closest('.nav-dropdown-menu').querySelectorAll('a'));
    const currentIndex = links.indexOf(event.target.closest('a'));
    let nextIndex = currentIndex;
    if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % links.length;
    else if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + links.length) % links.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = links.length - 1;
    else return;
    event.preventDefault();
    links[nextIndex]?.focus();
  });

  nav.addEventListener('click', event => {
    if (event.target.closest('a')) {
      // Let the browser perform the anchor's native activation before hiding
      // its parent menu. Hiding it in this click dispatch caused flaky links.
      window.setTimeout(() => {
        closeDropdowns();
        closeMobileNavigation();
      }, 0);
    }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.nav-dropdown')) lastPointerType = '';
    if (!event.target.closest('.nav-dropdown')) closeDropdowns();
    if (!event.target.closest('.masthead')) {
      closeMobileNavigation();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') {
      lastInputModality = 'keyboard';
      lastPointerType = '';
    }
    if (event.key === 'Escape') {
      const openTrigger = nav.querySelector('.nav-dropdown.open .nav-dropdown-trigger');
      if (!openTrigger && !nav.classList.contains('active')) return;
      event.preventDefault();
      closeDropdowns();
      closeMobileNavigation();
      const focusTarget = openTrigger || menuButton;
      if (focusTarget) {
        suppressFocusOpen = true;
        focusTarget.focus();
        window.setTimeout(() => { suppressFocusOpen = false; }, 0);
      }
    }
  });

  async function loadAuthScript(src) {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Unable to load authentication runtime.'));
      document.head.appendChild(script);
    });
  }

  async function restoreSessionInBackground() {
    try {
      if (!window.CSAuth) {
        await loadAuthScript('https://www.gstatic.com/firebasejs/9.22.1/firebase-app-compat.js');
        await loadAuthScript('https://www.gstatic.com/firebasejs/9.22.1/firebase-auth-compat.js');
        await loadAuthScript('https://www.gstatic.com/firebasejs/9.22.1/firebase-database-compat.js');
        await loadAuthScript('security.js');
      }
      const restored = await window.CSAuth.getSessionAsync();
      applySession(restored);
      if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('cs:session-restored', { detail: { session: restored } }));
      }
    } catch (error) {
      console.warn('Session could not be restored for navigation:', error);
      applySession(window.CSAuth?.getSession?.() || null);
    }
  }

  const beginSessionRestore = () => { void restoreSessionInBackground(); };
  if (window.CSAuth) {
    await restoreSessionInBackground();
  } else if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(beginSessionRestore, { timeout: 2200 });
  } else {
    window.setTimeout(beginSessionRestore, 900);
  }
});
