/* Shared navigation refinement: keeps the site's existing palette and layout language. */
document.addEventListener('DOMContentLoaded', () => {
  const nav = document.querySelector('.site-nav');
  const header = document.querySelector('.masthead');
  if (!nav || !header) return;
  const session = window.CSAuth?.getSession?.() || null;
  const current = location.pathname.split('/').pop() || 'index.html';
  const admin = !!session && String(session.role || '').toLowerCase() === 'admin';
  const authButton = header.querySelector('.login-pill,.logout-btn');
  if (authButton) {
    authButton.textContent = session ? 'Log Out' : 'Login';
    authButton.onclick = () => session ? window.CSAuth.logout(true) : (location.href = 'login.html');
  }
  const links = [
    ['Home','index.html'], ['Department','#faculties-section'], ['Resources','resources.html'],
    ['Events','events.html'], ['Portals','insights.html'], ['My Card','my-card.html']
  ];
  nav.replaceChildren();
  const makeLink = (label, href, active=false) => {
    const a=document.createElement('a'); a.textContent=label; a.href=href;
    if(active) a.classList.add('active'); return a;
  };
  nav.appendChild(makeLink('Home','index.html',current==='index.html'));
  const dept=document.createElement('div'); dept.className='nav-dropdown department-menu';
  const deptBtn=document.createElement('button'); deptBtn.type='button'; deptBtn.className='nav-dropdown-trigger'; deptBtn.textContent='Department';
  const deptMenu=document.createElement('div'); deptMenu.className='nav-dropdown-menu';
  [['About','index.html#about-section'],['Faculty','index.html#faculties-section'],['Students','index.html#students-section'],['Forum','forum.html']].forEach(([n,h])=>deptMenu.appendChild(makeLink(n,h)));
  dept.append(deptBtn,deptMenu); nav.appendChild(dept);
  nav.appendChild(makeLink('Resources','resources.html',current==='resources.html'));
  nav.appendChild(makeLink('Events','events.html',current==='events.html'));
  const portals=document.createElement('div'); portals.className='nav-dropdown';
  const portalBtn=document.createElement('button'); portalBtn.type='button'; portalBtn.className='nav-dropdown-trigger'; portalBtn.textContent='Portals';
  const portalMenu=document.createElement('div'); portalMenu.className='nav-dropdown-menu';
  [['Insights','insights.html'],['Dashboard','dashboard.html'],['Forum','forum.html'],['Memories','hope.html'],['App','download.html']].forEach(([n,h])=>portalMenu.appendChild(makeLink(n,h)));
  if(session) portalMenu.appendChild(makeLink('My Card','my-card.html',current==='my-card.html'));
  portals.append(portalBtn,portalMenu); nav.appendChild(portals);
  if(current==='my-card.html') nav.querySelectorAll('a').forEach(a=>{if(a.getAttribute('href')===current)a.classList.add('active')});
  if(admin) portalMenu.appendChild(makeLink('Manage Cards','my-card.html?manage=1'));
  nav.querySelectorAll('.nav-dropdown-trigger').forEach(btn=>btn.addEventListener('click',e=>{
    e.preventDefault(); e.stopPropagation();
    const parent=btn.closest('.nav-dropdown'); const was=parent.classList.contains('open');
    nav.querySelectorAll('.nav-dropdown.open').forEach(x=>x.classList.remove('open'));
    if(!was) parent.classList.add('open');
  }));
  const menu=header.querySelector('.menu-toggle');
  if(menu){
    menu.onclick=null;
    menu.setAttribute('aria-expanded','false');
    menu.addEventListener('click',e=>{
      e.preventDefault(); const opened=nav.classList.toggle('active');
      menu.classList.toggle('is-open',opened); menu.setAttribute('aria-expanded',String(opened));
    });
  }
  document.addEventListener('click',e=>{
    if(!e.target.closest('.nav-dropdown')) nav.querySelectorAll('.nav-dropdown.open').forEach(x=>x.classList.remove('open'));
    if(!e.target.closest('.masthead') && nav.classList.contains('active')){
      nav.classList.remove('active'); menu?.classList.remove('is-open'); menu?.setAttribute('aria-expanded','false');
    }
  });
});
