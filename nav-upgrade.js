/* Shared, accessible navigation. Preserves the existing registration-number login/session flow. */
document.addEventListener('DOMContentLoaded', async () => {
  const nav = document.querySelector('.site-nav');
  const header = document.querySelector('.masthead');
  if (!nav || !header) return;

  let session = null;
  try {
    if (window.CSAuth && typeof window.CSAuth.getSessionAsync === 'function') {
      session = await window.CSAuth.getSessionAsync();
    } else if (window.CSAuth && typeof window.CSAuth.getSession === 'function') {
      session = window.CSAuth.getSession();
    }
  } catch (_) { session = null; }

  const current = location.pathname.split('/').pop() || 'index.html';
  const admin = !!session && String(session.role || '').toLowerCase() === 'admin';
  const authButton = header.querySelector('.login-pill,.logout-btn');
  const makeLink = (label, href, active = false, external = false) => {
    const a = document.createElement('a');
    a.textContent = label;
    a.href = href;
    if (active) a.classList.add('active');
    if (external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    return a;
  };

  nav.replaceChildren();
  nav.appendChild(makeLink('Home', 'index.html', current === 'index.html'));

  const dept = document.createElement('div');
  dept.className = 'nav-dropdown department-menu';
  const deptBtn = document.createElement('button');
  deptBtn.type = 'button';
  deptBtn.className = 'nav-dropdown-trigger';
  deptBtn.setAttribute('aria-expanded', 'false');
  deptBtn.textContent = 'Department';
  const deptMenu = document.createElement('div');
  deptMenu.className = 'nav-dropdown-menu';
  [
    ['About the Department', 'index.html#about-section'],
    ['Faculty Section', 'index.html#faculties-section'],
    ['Student Community', 'index.html#students-section'],
    ['Events Section', 'events.html'],
    ['Resources Section', 'resources.html'],
    ['Developers', 'about-developers.html']
  ].forEach(([label, href]) => deptMenu.appendChild(makeLink(label, href)));
  dept.append(deptBtn, deptMenu);
  nav.appendChild(dept);

  nav.appendChild(makeLink('Resources', 'resources.html', current === 'resources.html'));
  nav.appendChild(makeLink('Events', 'events.html', current === 'events.html'));
  nav.appendChild(makeLink('Timetable', 'https://time-table-cs.vercel.app/', false, true));

  const portals = document.createElement('div');
  portals.className = 'nav-dropdown';
  const portalBtn = document.createElement('button');
  portalBtn.type = 'button';
  portalBtn.className = 'nav-dropdown-trigger';
  portalBtn.setAttribute('aria-expanded', 'false');
  portalBtn.textContent = 'Portals';
  const portalMenu = document.createElement('div');
  portalMenu.className = 'nav-dropdown-menu';
  [
    ['Insights', 'insights.html'],
    ['Dashboard', 'dashboard.html'],
    ['Forum', 'forum.html'],
    ['Memories', 'hope.html'],
    ['App', 'download.html']
  ].forEach(([label, href]) => portalMenu.appendChild(makeLink(label, href, current === href)));
  if (session) portalMenu.appendChild(makeLink('My Card', 'my-card.html', current === 'my-card.html'));
  if (admin) portalMenu.appendChild(makeLink('Manage Student Cards', 'my-card.html?manage=1'));
  portals.append(portalBtn, portalMenu);
  nav.appendChild(portals);

  if (current === 'index.html') {
    const studentBanner = document.querySelector('#students-section');
    if (studentBanner) studentBanner.hidden = !!session;
  }

  if (authButton) {
    authButton.textContent = session ? 'Log Out' : 'Login';
    authButton.setAttribute('aria-label', session ? 'Log out of student portal' : 'Log in to student portal');
    authButton.onclick = () => {
      if (session && window.CSAuth && typeof window.CSAuth.logout === 'function') window.CSAuth.logout(true);
      else location.href = 'login.html';
    };
  }

  const closeDropdowns = (except = null) => {
    nav.querySelectorAll('.nav-dropdown.open').forEach(item => {
      if (item !== except) {
        item.classList.remove('open');
        item.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
      }
    });
  };
  nav.querySelectorAll('.nav-dropdown-trigger').forEach(button => {
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const parent = button.closest('.nav-dropdown');
      const opening = !parent.classList.contains('open');
      closeDropdowns(parent);
      parent.classList.toggle('open', opening);
      button.setAttribute('aria-expanded', String(opening));
    });
  });

  const menu = header.querySelector('.menu-toggle');
  if (menu) {
    menu.type = 'button';
    menu.setAttribute('aria-controls', 'siteNav');
    menu.setAttribute('aria-expanded', 'false');
    menu.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      const opened = nav.classList.toggle('active');
      menu.classList.toggle('is-open', opened);
      menu.setAttribute('aria-expanded', String(opened));
      if (!opened) closeDropdowns();
    };
  }
  nav.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
    nav.classList.remove('active');
    menu?.classList.remove('is-open');
    menu?.setAttribute('aria-expanded', 'false');
    closeDropdowns();
  }));
  document.addEventListener('click', event => {
    if (!event.target.closest('.nav-dropdown')) closeDropdowns();
    if (!event.target.closest('.masthead') && nav.classList.contains('active')) {
      nav.classList.remove('active');
      menu?.classList.remove('is-open');
      menu?.setAttribute('aria-expanded', 'false');
      closeDropdowns();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      nav.classList.remove('active');
      menu?.classList.remove('is-open');
      menu?.setAttribute('aria-expanded', 'false');
      closeDropdowns();
      menu?.focus();
    }
  });
});
