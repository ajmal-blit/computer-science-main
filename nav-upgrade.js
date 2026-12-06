/* Shared navigation refinement. Uses Firebase identity; the existing palette is preserved. */
document.addEventListener('DOMContentLoaded', async () => {
  const nav = document.querySelector('.site-nav');
  const header = document.querySelector('.masthead');
  if (!nav || !header) return;
  let session = null;
  try { session = await window.CSAuth.getSessionAsync(); } catch (_) { session = null; }
  const current = location.pathname.split('/').pop() || 'index.html';
  const admin = !!session && String(session.role || '').toLowerCase() === 'admin';
  const authButton = header.querySelector('.login-pill,.logout-btn');

  const makeLink = (label, href, active=false) => {
    const a = document.createElement('a');
    a.textContent = label;
    a.href = href;
    if (active) a.classList.add('active');
    return a;
  };

  nav.replaceChildren();
  nav.appendChild(makeLink('Home', 'index.html', current === 'index.html'));

  const dept = document.createElement('div');
  dept.className = 'nav-dropdown department-menu';
  const deptBtn = document.createElement('button');
  deptBtn.type = 'button';
  deptBtn.className = 'nav-dropdown-trigger';
  deptBtn.textContent = 'Department';
  const deptMenu = document.createElement('div');
  deptMenu.className = 'nav-dropdown-menu';
  [['About','index.html#about-section'],['Faculty Board (8)','index.html#faculties-section'],['Seetha Miss · HOD','index.html#faculties-section'],['Suhani Miss · DBMS','index.html#faculties-section'],['Varna Miss · CN','index.html#faculties-section'],['Hiba Miss · Python','index.html#faculties-section'],['Yoonus Sir · Arabic','index.html#faculties-section'],['Visalakshi Miss · Malayalam','index.html#faculties-section'],['Shahul Sir · English','index.html#faculties-section'],['Shaheen Sir · English','index.html#faculties-section'],['Student Community','index.html#students-section']].forEach(([label,href]) => deptMenu.appendChild(makeLink(label,href)));
  dept.append(deptBtn,deptMenu);
  nav.appendChild(dept);

  nav.appendChild(makeLink('Resources','resources.html',current === 'resources.html'));
  nav.appendChild(makeLink('Events','events.html',current === 'events.html'));

  const portals = document.createElement('div');
  portals.className = 'nav-dropdown';
  const portalBtn = document.createElement('button');
  portalBtn.type = 'button';
  portalBtn.className = 'nav-dropdown-trigger';
  portalBtn.textContent = 'Portals';
  const portalMenu = document.createElement('div');
  portalMenu.className = 'nav-dropdown-menu';
  [['Insights','insights.html'],['Dashboard','dashboard.html'],['Forum','forum.html'],['Memories','hope.html'],['App','download.html']].forEach(([label,href]) => portalMenu.appendChild(makeLink(label,href)));
  if (session) portalMenu.appendChild(makeLink('My Card','my-card.html',current === 'my-card.html'));
  if (admin) portalMenu.appendChild(makeLink('Manage Student Cards','my-card.html?manage=1'));
  portals.append(portalBtn,portalMenu);
  nav.appendChild(portals);

  if (authButton) {
    authButton.textContent = session ? 'Log Out' : 'Login';
    authButton.onclick = () => session ? window.CSAuth.logout(true) : (location.href = 'login.html');
  }

  nav.querySelectorAll('.nav-dropdown-trigger').forEach(button => {
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const parent = button.closest('.nav-dropdown');
      const wasOpen = parent.classList.contains('open');
      nav.querySelectorAll('.nav-dropdown.open').forEach(item => item.classList.remove('open'));
      if (!wasOpen) parent.classList.add('open');
    });
  });

  const menu = header.querySelector('.menu-toggle');
  if (menu) {
    menu.onclick = null;
    menu.setAttribute('aria-expanded','false');
    menu.addEventListener('click', event => {
      event.preventDefault();
      const opened = nav.classList.toggle('active');
      menu.classList.toggle('is-open',opened);
      menu.setAttribute('aria-expanded',String(opened));
    });
  }

  document.addEventListener('click', event => {
    if (!event.target.closest('.nav-dropdown')) nav.querySelectorAll('.nav-dropdown.open').forEach(item => item.classList.remove('open'));
    if (!event.target.closest('.masthead') && nav.classList.contains('active')) {
      nav.classList.remove('active');
      menu?.classList.remove('is-open');
      menu?.setAttribute('aria-expanded','false');
    }
  });
});
