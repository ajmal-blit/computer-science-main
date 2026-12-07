/* Shared, accessible navigation. Keeps the existing legacy session flow. */
document.addEventListener('DOMContentLoaded', async () => {
  const nav = document.querySelector('.site-nav');
  const header = document.querySelector('.masthead');
  if (!nav || !header) return;

  let session = null;
  try { session = await window.CSAuth?.getSessionAsync?.(); } catch (_) { session = null; }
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
  deptBtn.setAttribute('aria-expanded','false');
  deptBtn.textContent = 'Department';
  const deptMenu = document.createElement('div');
  deptMenu.className = 'nav-dropdown-menu';
  [
    ['About the Department','index.html#about-section'],
    ['Faculty Board','index.html#faculties-section'],
    ['Student Community','index.html#students-section'],
    ['Events & Activities','events.html'],
    ['Learning Resources','resources.html']
  ].forEach(([label,href]) => deptMenu.appendChild(makeLink(label,href)));
  dept.append(deptBtn,deptMenu);
  nav.appendChild(dept);

  nav.appendChild(makeLink('Resources','resources.html',current === 'resources.html'));
  nav.appendChild(makeLink('Events','events.html',current === 'events.html'));

  const portals = document.createElement('div');
  portals.className = 'nav-dropdown';
  const portalBtn = document.createElement('button');
  portalBtn.type = 'button';
  portalBtn.className = 'nav-dropdown-trigger';
  portalBtn.setAttribute('aria-expanded','false');
  portalBtn.textContent = 'Portals';
  const portalMenu = document.createElement('div');
  portalMenu.className = 'nav-dropdown-menu';
  [['Insights','insights.html'],['Dashboard','dashboard.html'],['Forum','forum.html'],['Memories','hope.html'],['App','download.html']].forEach(([label,href]) => portalMenu.appendChild(makeLink(label,href)));
  if (session) portalMenu.appendChild(makeLink('My Card','my-card.html',current === 'my-card.html'));
  if (admin) portalMenu.appendChild(makeLink('Manage Student Cards','my-card.html?manage=1'));
  portals.append(portalBtn,portalMenu);
  nav.appendChild(portals);
  const schedule = makeLink('Timetable','https://time-table-cs.vercel.app/');
  schedule.target = '_blank';
  schedule.rel = 'noopener noreferrer';
  nav.appendChild(schedule);

  if (authButton) {
    authButton.textContent = session ? 'Log Out' : 'Login';
    authButton.onclick = () => session ? window.CSAuth.logout(true) : (location.href = 'login.html');
  }

  // The home-page portal invitation is only useful before sign-in.
  if (current === 'index.html' && session) {
    document.querySelectorAll('.section-head > a[href="login.html"], .community-portal-link').forEach(el => el.remove());
    const panel = document.querySelector('.public-community-panel');
    if (panel) panel.classList.add('is-session-active');
  }

  nav.querySelectorAll('.nav-dropdown-trigger').forEach(button => {
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const parent = button.closest('.nav-dropdown');
      const opening = !parent.classList.contains('open');
      nav.querySelectorAll('.nav-dropdown.open').forEach(item => {
        item.classList.remove('open');
        item.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded','false');
      });
      parent.classList.toggle('open', opening);
      button.setAttribute('aria-expanded', String(opening));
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
    if (!event.target.closest('.nav-dropdown')) {
      nav.querySelectorAll('.nav-dropdown.open').forEach(item => {
        item.classList.remove('open');
        item.querySelector('.nav-dropdown-trigger')?.setAttribute('aria-expanded','false');
      });
    }
    if (!event.target.closest('.masthead') && nav.classList.contains('active')) {
      nav.classList.remove('active');
      menu?.classList.remove('is-open');
      menu?.setAttribute('aria-expanded','false');
    }
  });

  if (!document.getElementById('cs-nav-responsive-fix')) {
    const style = document.createElement('style');
    style.id = 'cs-nav-responsive-fix';
    style.textContent = `
      .site-nav { min-width:0; }
      .site-nav > a, .site-nav .nav-dropdown-trigger { white-space:nowrap; }
      @media (max-width:1100px) {
        .masthead { position:relative; z-index:9500; display:flex; flex-wrap:wrap; align-items:center; gap:.65rem; }
        .masthead .brand { flex:1 1 auto; min-width:0; }
        .masthead .nav-actions { flex:0 0 auto; }
        .masthead .site-nav { position:absolute !important; top:calc(100% + 8px) !important; left:12px !important; right:12px !important; width:auto !important; max-width:none !important; display:none !important; flex-direction:column !important; align-items:stretch !important; gap:4px !important; max-height:calc(100dvh - 120px) !important; overflow-y:auto !important; overflow-x:hidden !important; padding:12px !important; border:1px solid var(--color-border) !important; border-radius:12px !important; background:#fff !important; box-shadow:0 16px 40px rgba(10,30,61,.18) !important; z-index:9600 !important; }
        .masthead .site-nav.active { display:flex !important; }
        .masthead .site-nav > a, .masthead .site-nav .nav-dropdown-trigger { display:flex !important; width:100% !important; min-height:44px !important; align-items:center !important; justify-content:space-between !important; padding:11px 13px !important; border-radius:7px !important; text-align:left !important; }
        .masthead .site-nav .nav-dropdown { width:100%; }
        .masthead .site-nav .nav-dropdown-menu { position:static !important; display:none !important; width:100% !important; min-width:0 !important; max-height:none !important; overflow:visible !important; padding:5px 8px 8px 16px !important; border:0 !important; box-shadow:none !important; background:#f8fafc !important; opacity:1 !important; visibility:visible !important; transform:none !important; }
        .masthead .site-nav .nav-dropdown.open .nav-dropdown-menu { display:block !important; }
        .masthead .site-nav .nav-dropdown-menu a { display:block !important; width:100% !important; padding:10px 12px !important; white-space:normal !important; }
        .masthead .menu-toggle { display:flex !important; flex-direction:column; gap:5px; }
        body { overflow-x:clip; }
      }
      @media (max-width:520px) {
        .masthead { padding:10px 12px !important; }
        .brand-logo-lockup { width:min(48vw,176px) !important; max-height:58px !important; }
        .masthead .nav-actions { gap:7px; }
        .masthead .login-pill { padding:9px 12px !important; font-size:.82rem !important; }
      }
      .public-community-panel.is-session-active { justify-content:flex-start; }
      .event-hero { display:block; width:100%; max-width:100%; height:auto; max-height: min(72vh,680px); object-fit:contain; object-position:center; margin-inline:auto; background:#111827; }
      @media(min-width:769px) { .page-events .event-hero { width:min(100%,1040px); max-height:680px; aspect-ratio:16/9; object-fit:contain; border:1px solid var(--color-border); } }
    `;
    document.head.appendChild(style);
  }
});