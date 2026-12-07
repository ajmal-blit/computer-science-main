document.addEventListener('DOMContentLoaded', async () => {
  const nav = document.querySelector('.site-nav');
  const header = document.querySelector('.masthead');
  if (!nav || !header) return;
  if (!nav.id) nav.id = 'siteNav';

  let session = null;
  try {
    session = await window.CSAuth.getSessionAsync();
  } catch (error) {
    console.error('Could not resolve the department session:', error);
  }

  document.querySelectorAll('.portal-entry-link').forEach(link => {
    link.hidden = Boolean(session);
  });
  document.documentElement.classList.add('auth-ready');

  const current = location.pathname.split('/').pop() || 'index.html';
  const makeLink = (label, href, active = false, external = false) => {
    const link = document.createElement('a');
    link.textContent = label;
    link.href = href;
    if (active) {
      link.classList.add('active');
      link.setAttribute('aria-current', 'page');
    }
    if (external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    return link;
  };
  const makeDropdown = (label, entries, id) => {
    const dropdown = document.createElement('div');
    dropdown.className = 'nav-dropdown';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'nav-dropdown-trigger';
    trigger.textContent = label;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', id);
    const menu = document.createElement('div');
    menu.className = 'nav-dropdown-menu';
    menu.id = id;
    entries.forEach(([text, href, active]) => menu.appendChild(makeLink(text, href, active)));
    dropdown.append(trigger, menu);
    return dropdown;
  };

  nav.replaceChildren();
  nav.setAttribute('aria-label', 'Main navigation');
  nav.appendChild(makeLink('Home', 'index.html', current === 'index.html'));
  nav.appendChild(makeDropdown('Department', [
    ['About', 'index.html#about-section'],
    ['Faculty Board', 'index.html#faculties-section'],
    ['Student Community', 'index.html#students-section']
  ], 'department-menu'));
  nav.appendChild(makeLink('Resources', 'resources.html', current === 'resources.html'));
  nav.appendChild(makeLink('Events', 'events.html', current === 'events.html'));
  nav.appendChild(makeDropdown('Portals', [
    ['Insights', 'insights.html', current === 'insights.html'],
    ['Dashboard', 'dashboard.html', current === 'dashboard.html'],
    ['Forum', 'forum.html', current === 'forum.html'],
    ['Memories', 'hope.html', current === 'hope.html'],
    ...(session ? [['My Card', 'my-card.html', current === 'my-card.html']] : [])
  ], 'portals-menu'));
  nav.appendChild(makeLink('App', 'download.html', current === 'download.html'));
  nav.appendChild(makeLink('Timetable', 'https://time-table-cs.vercel.app/', false, true));

  const authButton = header.querySelector('.login-pill, .logout-btn');
  if (authButton) {
    authButton.textContent = session ? 'Log Out' : 'Login';
    authButton.onclick = async () => {
      if (!session) {
        location.href = 'login.html';
        return;
      }
      try {
        await window.CSAuth.logout(true);
      } catch (error) {
        console.error('Sign-out failed:', error);
        window.alert('Could not sign out. Please check your connection and try again.');
      }
    };
  }

  const dropdowns = [...nav.querySelectorAll('.nav-dropdown')];
  const closeDropdowns = () => dropdowns.forEach(dropdown => {
    dropdown.classList.remove('open');
    dropdown.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded', 'false');
  });
  dropdowns.forEach(dropdown => {
    const trigger = dropdown.querySelector('.nav-dropdown-trigger');
    trigger.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const shouldOpen = !dropdown.classList.contains('open');
      closeDropdowns();
      dropdown.classList.toggle('open', shouldOpen);
      trigger.setAttribute('aria-expanded', String(shouldOpen));
    });
  });

  const menu = header.querySelector('.menu-toggle');
  const setMenuOpen = open => {
    nav.classList.toggle('active', open);
    menu?.classList.toggle('is-open', open);
    menu?.setAttribute('aria-expanded', String(open));
  };
  if (menu) {
    menu.onclick = null;
    menu.setAttribute('aria-expanded', 'false');
    menu.setAttribute('aria-controls', nav.id || 'siteNav');
    menu.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(!nav.classList.contains('active'));
    });
  }

  nav.addEventListener('click', event => {
    if (event.target.closest('.nav-dropdown') && !event.target.closest('a')) return;
    closeDropdowns();
    setMenuOpen(false);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.nav-dropdown')) closeDropdowns();
    if (!event.target.closest('.masthead')) setMenuOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeDropdowns();
      setMenuOpen(false);
    }
  });
});
