document.addEventListener('DOMContentLoaded', () => {
  const hasNavUpgrade = Boolean(document.querySelector('script[src*="nav-upgrade.js"]'));
  normalizeLayout(hasNavUpgrade);
  setupDepartmentDrawer();
  if (!hasNavUpgrade) setupAuth();
  setupPopup();
  setupRail();
});

function normalizeLayout(hasNavUpgrade = false) {
  document.body.style.opacity = '1';
  let nav = document.querySelector('.masthead,.site-header,.nav');
  if (!document.querySelector('.top-strip')) {
    document.body.insertAdjacentHTML('afterbegin', '<div class="top-strip"><div class="strip-track"><span>Department Launch · Volume 1, Edition 1</span><span>Filed under: Computer Science</span><span>Sponsored by Students</span><span>HQ: Grace Valley College</span><span>Together We Learn</span><span>You cannot stop innovation</span></div></div>');
  }
  if (!nav) {
    nav = document.createElement('header');
    nav.className = 'masthead';
    document.body.insertBefore(nav, document.body.children[1] || null);
  }
  nav.classList.add('masthead');
  if (!nav.querySelector('.brand,.brand-mark,.head-nav')) {
    nav.insertAdjacentHTML('afterbegin', '<a class="brand" href="index.html"><img class="brand-logo-lockup" src="assets/logo-lockup.png" alt="Computer Science Department, Grace Valley College"></a>');
  }
  let links = nav.querySelector('.site-nav,.main-nav,.nav-links');
  if (!links) {
    links = document.createElement('nav');
    links.className = 'site-nav';
    nav.appendChild(links);
  }
  links.classList.add('site-nav');
  if (!hasNavUpgrade) {
    links.innerHTML = '<a href="index.html">Home</a><button class="department-trigger" type="button">Department</button><a href="resources.html">Resources</a><a href="events.html">Events</a><a href="insights.html">Insights</a><a href="dashboard.html">Dashboard</a><a href="forum.html">Forum</a><a href="hope.html">Memories</a><a href="download.html">App</a><button class="mobile-logout logout-btn" type="button">Login</button>';
  }
  let actions = nav.querySelector('.nav-actions');
  if (!actions) {
    actions = document.createElement('div');
    actions.className = 'nav-actions';
    nav.appendChild(actions);
  }
  let btn = actions.querySelector('.login-pill') || nav.querySelector('.login-pill');
  if (!btn) {
    btn = document.createElement('button');
    btn.className = 'login-pill logout-btn';
    btn.textContent = 'Login';
    actions.appendChild(btn);
  } else {
    btn.classList.add('login-pill', 'logout-btn');
    actions.prepend(btn);
  }
  let ham = nav.querySelector('.menu-toggle,.hamburger');
  if (!ham) {
    ham = document.createElement('button');
    ham.className = 'menu-toggle';
    ham.innerHTML = '<span></span><span></span><span></span>';
    actions.appendChild(ham);
  } else {
    ham.classList.add('menu-toggle');
    if (ham.children.length === 0) ham.innerHTML = '<span></span><span></span><span></span>';
  }
  const cur = location.pathname.split('/').pop() || 'index.html';
  links.querySelectorAll('a').forEach((a) => {
    if (a.getAttribute('href') === cur) a.classList.add('active');
  });
  if (!hasNavUpgrade) {
    ham.onclick = () => links.classList.toggle('active');
  }
}

function setupDepartmentDrawer() {
  const drawer = document.querySelector('.department-drawer');
  if (!drawer) return;
  const closeDrawer = () => {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    document.querySelectorAll('.department-trigger').forEach((t) => t.classList.remove('active'));
  };
  drawer.querySelector('.drawer-close')?.addEventListener('click', closeDrawer);
  drawer.querySelectorAll('a').forEach((a) => a.addEventListener('click', closeDrawer));
}

function setupAuth() {
  const auth = window.CSAuth;
  const buttons = [...document.querySelectorAll('.logout-btn,.login-pill,.btn-nav')];
  const welcome = document.getElementById('welcomeMessage');
  const render = (session) => {
    const logged = !!session;
    buttons.forEach((button) => {
      button.textContent = logged ? 'Log Out' : 'Login';
      button.onclick = () => {
        if (logged) auth.logout(true);
        else location.href = 'login.html';
      };
    });
    if (welcome) welcome.textContent = logged && session.name ? 'Welcome Back, ' + session.name + '!' : 'Welcome to CS Department';
  };
  if (!auth || typeof auth.getSessionAsync !== 'function') {
    render(null);
    return;
  }
  auth.getSessionAsync().then(render).catch(() => render(null));
}

function setupPopup() {
  document.querySelectorAll('.student-card').forEach((card) => {
    if (card.dataset.ready) return;
    card.dataset.ready = '1';
    card.onclick = () => {
      const p = document.getElementById('popup') || document.querySelector('.popup-modal,.popup');
      if (!p) return;
      const n = card.querySelector('h3')?.textContent || '';
      const r = card.querySelector('p')?.textContent || '';
      const ne = document.getElementById('popup-name');
      const re = document.getElementById('popup-reg');
      if (ne) ne.textContent = n;
      if (re) re.textContent = r;
      p.style.display = 'flex';
    };
  });
  document.querySelectorAll('.close-btn').forEach((b) => {
    b.onclick = () => {
      const p = document.getElementById('popup') || document.querySelector('.popup-modal,.popup');
      if (p) p.style.display = 'none';
    };
  });
  const p = document.getElementById('popup') || document.querySelector('.popup-modal,.popup');
  if (p && !p.dataset.ready) {
    p.dataset.ready = '1';
    p.addEventListener('click', (e) => {
      if (e.target === p) p.style.display = 'none';
    });
  }
}

function setupRail() {
  if (!document.body.classList.contains('page-index')) return;
  if (!document.querySelector('.floating-sections')) {
    document.body.insertAdjacentHTML('beforeend', '<nav class="floating-sections" aria-label="Section quick jump"><a href="#about-section">About</a><a href="#faculties-section">Teachers</a><a href="#students-section">Community</a><a href="events.html">Events</a></nav>');
  }
  const rail = document.querySelector('.floating-sections');
  if (!rail) return;
  const run = () => rail.classList.toggle('visible', window.scrollY > 360);
  window.addEventListener('scroll', run, { passive: true });
  run();
}

function injectEventBarrel() {
  const container = document.querySelector('.event-container');
  if (!container || document.querySelector('.barrel-section,.event-slide-section,.event-flat-slider')) return;
  const html = '<section class="event-slide-section barrel-section no-3d-events"><div class="event-slide-copy"><p class="eyebrow green">Live Events</p><h2>Event Slide Rail.</h2><p>A clean sideways sliding showcase that works smoothly on mobile and desktop.</p></div><div class="event-rail" aria-label="Department event slider"><a class="event-slide-card barrel-card" href="#web-forge"><small>13 OCT 2025 · COMPUTER LAB</small><h3>WEB FORGE</h3><p>2-hour HTML &amp; CSS development program.</p></a><a class="event-slide-card barrel-card" href="#website-launch"><small>31 MAR 2026 · SMART ROOM</small><h3>WEBSITE LAUNCH</h3><p>Department website launch and portal reveal.</p></a><a class="event-slide-card barrel-card" href="#buildify"><small>06 OCT 2026 · SMART ROOM</small><h3>BUILDIFY</h3><p>2-hour PPT &amp; Presentation Design Workshop using AI.</p></a><a class="event-slide-card barrel-card" href="#coordinators"><small>COORDINATORS</small><h3>STUDENT TEAM</h3><p>Ajmal NT, Muhammed Aflah A, Shelshal Jubin KC, Muhammed Shaheer.</p></a><a class="event-slide-card barrel-card" href="#thanks"><small>SPECIAL THANKS</small><h3>FACULTY</h3><p>Principal, Seetha Miss, Suhani Miss, and faculty support.</p></a></div></section>';
  const cover = container.querySelector('.page-cover');
  if (cover) cover.insertAdjacentHTML('afterend', html);
  else container.insertAdjacentHTML('afterbegin', html);
}

// Shared ticker duplication, mobile bottom nav, and scroll reveal
(function () {
  document.addEventListener('DOMContentLoaded', () => {
    const track = document.querySelector('.strip-track');
    if (track) {
      const base = track.innerHTML;
      while (track.children.length < 24 && base) track.insertAdjacentHTML('beforeend', base);
    }
    const midTicker = document.querySelector('.ticker div');
    if (midTicker) {
      const base = midTicker.innerHTML;
      while (midTicker.children.length < 24 && base) midTicker.insertAdjacentHTML('beforeend', base);
    }
    if (!document.querySelector('.bottom-nav')) {
      document.body.insertAdjacentHTML('beforeend', `<nav class="bottom-nav" aria-label="Quick mobile navigation">
        <a href="index.html">Home</a><a href="insights.html">Insights</a><a href="forum.html">Forum</a><a href="resources.html">Labs</a><a href="events.html">Events</a><a href="download.html">App</a>
      </nav>`);
    }
    const cur = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
    document.querySelectorAll('.bottom-nav a,.site-nav a').forEach((a) => {
      const target = (a.getAttribute('href') || '').toLowerCase();
      if (target === cur || (cur === 'c-programs.html' && target === 'resources.html')) {
        a.classList.add('active');
      }
    });
    document.addEventListener('click', (e) => {
      const drawer = document.querySelector('.department-drawer');
      if (drawer && drawer.classList.contains('open') && !e.target.closest('.department-drawer,.department-trigger')) {
        drawer.classList.remove('open');
        drawer.setAttribute('aria-hidden', 'true');
      }
    });
    const cards = document.querySelectorAll('.resource-section,.program-card,.showcase-card,.query-card,.student-card,.manifesto-list article,.stat-card-new,.highlight-box');
    cards.forEach((el, i) => {
      el.style.setProperty('--delay', `${Math.min(i * 35, 420)}ms`);
      el.classList.add('ultra-reveal');
    });
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add('is-visible');
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0.04 });
    cards.forEach((el) => io.observe(el));
  });
})();

document.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('sideways-barrel-ready');
  const drawer = document.querySelector('.department-drawer');
  const triggers = document.querySelectorAll('.department-trigger');
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
      triggers.forEach((t) => t.classList.remove('active'));
    }
  });
});
