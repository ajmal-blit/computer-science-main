/* Phase 6 shared navigation. Uses the existing CSAuth session API; does not alter login. */
document.addEventListener('DOMContentLoaded', async () => {
  const header = document.querySelector('.masthead');
  const nav = header?.querySelector('.site-nav');
  let session = null;

  try {
    if (window.CSAuth) {
      session = await window.CSAuth.getSessionAsync();
      if (!session && typeof window.CSAuth.getSession === 'function') {
        session = window.CSAuth.getSession();
      }
    }
  } catch (error) {
    console.warn('Session could not be restored for navigation:', error);
    try { session = window.CSAuth?.getSession?.() || null; } catch (_) {}
  }

  document.documentElement.classList.add('auth-ready');
  document.documentElement.dataset.authState = session ? 'signed-in' : 'signed-out';
  document.querySelectorAll('.portal-entry-link').forEach(link => {
    link.hidden = Boolean(session);
    link.setAttribute('aria-hidden', String(Boolean(session)));
  });

  if (!header || !nav) return;

  const current = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const admin = String(session?.role || '').toLowerCase() === 'admin';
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
  nav.appendChild(makeLink('Home', 'index.html', { active: current === 'index.html' }));
  nav.appendChild(makeMenu('Department', 'departmentMenu', [
    ['About', 'index.html#about-section'],
    ['Faculty Board', 'index.html#faculties-section'],
    ['Student Community', 'index.html#students-section'],
    ['Developers', 'about-developers.html']
  ]));
  nav.appendChild(makeMenu('Explore', 'exploreMenu', [
    ['Learning Resources', 'resources.html'],
    ['Events & Activities', 'events.html']
  ]));
  const portalItems = [
    ['Student Insights', 'insights.html'],
    ['Dashboard', 'dashboard.html'],
    ['Discussion Forum', 'forum.html'],
    ['Department Memories', 'hope.html'],
    ['Get the App', 'download.html']
  ];
  if (session) portalItems.push(['My Card', 'my-card.html']);
  if (admin) portalItems.push(['Manage Student Cards', 'my-card.html?manage=1']);
  nav.appendChild(makeMenu('Portals', 'portalMenu', portalItems));
  nav.appendChild(makeLink('Timetable', 'https://time-table-cs.vercel.app/', { external: true }));

  const loginButton = header.querySelector('.login-pill, .logout-btn');
  if (loginButton) {
    loginButton.textContent = session ? 'Log out' : 'Student Login';
    loginButton.setAttribute('aria-label', session ? 'Log out of student portal' : 'Open student login');
    loginButton.onclick = () => {
      if (session) window.CSAuth?.logout?.(true);
      else location.href = 'login.html';
    };
  }

  const menuButton = header.querySelector('.menu-toggle');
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
    };
  }

  nav.querySelectorAll('.nav-dropdown-trigger').forEach(trigger => {
    trigger.addEventListener('click', event => {
      event.preventDefault();
      const parent = trigger.closest('.nav-dropdown');
      const willOpen = !parent.classList.contains('open');
      nav.querySelectorAll('.nav-dropdown.open').forEach(item => {
        item.classList.remove('open');
        item.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        parent.classList.add('open');
        trigger.setAttribute('aria-expanded', 'true');
      }
    });
  });

  nav.addEventListener('click', event => {
    if (event.target.closest('a')) {
      nav.classList.remove('active');
      menuButton?.classList.remove('is-open');
      menuButton?.setAttribute('aria-expanded', 'false');
      nav.querySelectorAll('.nav-dropdown.open').forEach(item => {
        item.classList.remove('open');
        item.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
      });
    }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.masthead')) {
      nav.classList.remove('active');
      menuButton?.classList.remove('is-open');
      menuButton?.setAttribute('aria-expanded', 'false');
      nav.querySelectorAll('.nav-dropdown.open').forEach(item => {
        item.classList.remove('open');
        item.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
      });
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      nav.classList.remove('active');
      menuButton?.classList.remove('is-open');
      menuButton?.setAttribute('aria-expanded', 'false');
      nav.querySelectorAll('.nav-dropdown.open').forEach(item => {
        item.classList.remove('open');
        item.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
      });
    }
  });
});