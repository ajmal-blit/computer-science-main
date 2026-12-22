// Shared interactive polish: flat event slider, mobile table labels, gallery lightbox, and code copy.
document.addEventListener('DOMContentLoaded', () => {
  const hasNavUpgrade = Boolean(document.querySelector('script[src*="nav-upgrade.js"]'));

  if (!hasNavUpgrade) {
    const navLinks = document.querySelector('.site-nav,.nav-links');
    const menuBtn = document.querySelector('.menu-toggle,.hamburger');
    if (menuBtn && navLinks) {
      menuBtn.setAttribute('type', 'button');
      menuBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        navLinks.classList.toggle('active');
      };
    }

    document.querySelectorAll('.nav-dropdown-trigger').forEach((trigger) => {
      trigger.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const parent = trigger.closest('.nav-dropdown');
        if (parent) {
          const wasOpen = parent.classList.contains('open');
          document.querySelectorAll('.nav-dropdown.open').forEach((d) => d.classList.remove('open'));
          if (!wasOpen) parent.classList.add('open');
        }
      });
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.nav-dropdown')) {
        document.querySelectorAll('.nav-dropdown.open').forEach((d) => d.classList.remove('open'));
      }
      const nav = document.querySelector('.site-nav,.nav-links');
      if (nav && nav.classList.contains('active') && !e.target.closest('.masthead,.nav,.site-nav,.nav-links,.menu-toggle,.hamburger')) {
        nav.classList.remove('active');
      }
    });
  }

  // Add labels to SGPA table cells if a browser drops them during dynamic render.
  function labelInsightRows() {
    const labels = ['Rank', 'Name', 'SGPA'];
    document.querySelectorAll('.sgpa-table tbody tr').forEach((row) => {
      row.querySelectorAll('td').forEach((td, i) => {
        if (!td.getAttribute('data-label')) td.setAttribute('data-label', labels[i] || 'Info');
      });
    });
  }
  labelInsightRows();
  const insightBody = document.querySelector('.sgpa-table tbody');
  if (insightBody) new MutationObserver(labelInsightRows).observe(insightBody, { childList: true, subtree: true });

  // Replace the old barrel with a clean flat sideways slider while preserving id/semantics.
  document.querySelectorAll('.barrel-section, .event-slide-section').forEach((rail) => {
    if (rail.classList.contains('event-flat-slider')) return;

    const slider = document.createElement('section');
    if (rail.id) slider.id = rail.id;
    slider.className = 'event-flat-slider';
    slider.innerHTML = `
      <div class="event-flat-copy">
        <p class="eyebrow green">Conducted Events</p>
        <h2>Event Slide Rail.</h2>
        <p>Explore workshops, portal launches, and student-led milestones across the department.</p>
        <div class="slider-controls" aria-label="Event slider controls">
          <button type="button" class="event-prev" aria-label="Previous event">‹</button>
          <button type="button" class="event-next" aria-label="Next event">›</button>
        </div>
      </div>
      <div class="event-slider-wrap">
        <div class="event-track" tabindex="0" aria-label="Sideways event cards">
          <a class="event-card-flat" href="events.html#web-forge"><small>13 OCT 2025 · COMPUTER LAB</small><h3>WEB FORGE</h3><p>2-hour HTML &amp; CSS development program with hands-on practice.</p></a>
          <a class="event-card-flat" href="events.html#website-launch"><small>31 MAR 2026 · SMART ROOM</small><h3>WEBSITE LAUNCH</h3><p>Department website launch and student portal reveal.</p></a>
          <a class="event-card-flat" href="events.html#buildify"><small>06 OCT 2026 · SMART ROOM</small><h3>BUILDIFY</h3><p>2-hour PPT &amp; Presentation Design Workshop using AI.</p></a>
          <a class="event-card-flat" href="events.html#coordinators"><small>STUDENT TEAM</small><h3>COORDINATORS</h3><p>Ajmal NT, Muhammed Aflah A, Shelshal Jubin KC, Muhammed Shaheer.</p></a>
          <a class="event-card-flat" href="events.html#thanks"><small>SPECIAL THANKS</small><h3>FACULTY SUPPORT</h3><p>Principal, Seetha Miss, Suhani Miss, and the faculty team.</p></a>
        </div>
      </div>`;

    rail.replaceWith(slider);

    const track = slider.querySelector('.event-track');
    const step = () => Math.max(260, Math.floor(track.clientWidth * 0.82));
    slider.querySelector('.event-next').addEventListener('click', () => track.scrollBy({ left: step(), behavior: 'smooth' }));
    slider.querySelector('.event-prev').addEventListener('click', () => track.scrollBy({ left: -step(), behavior: 'smooth' }));

    let paused = false;
    ['mouseenter', 'focusin', 'touchstart', 'pointerdown'].forEach((evt) => track.addEventListener(evt, () => { paused = true; }, { passive: true }));
    ['mouseleave', 'focusout'].forEach((evt) => track.addEventListener(evt, () => { paused = false; }, { passive: true }));
    setInterval(() => {
      if (paused || document.hidden) return;
      const nearEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 12;
      track.scrollTo({ left: nearEnd ? 0 : track.scrollLeft + step(), behavior: 'smooth' });
    }, 3600);
  });

  // Defer the two large event videos until they are close to the viewport.
  // Their source URLs stay out of the initial request queue on page load.
  const lazyEventVideos = document.querySelectorAll('video[data-lazy-video]');
  const loadEventVideo = (video) => {
    video.querySelectorAll('source[data-src]').forEach((source) => {
      source.src = source.dataset.src;
      delete source.dataset.src;
    });
    video.removeAttribute('data-lazy-video');
    video.load();
    if (video.autoplay && typeof video.play === 'function') {
      const playback = video.play();
      if (playback && typeof playback.catch === 'function') playback.catch(() => {});
    }
  };
  if ('IntersectionObserver' in window) {
    const videoObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        loadEventVideo(entry.target);
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '320px 0px' });
    lazyEventVideos.forEach((video) => videoObserver.observe(video));
  } else {
    lazyEventVideos.forEach(loadEventVideo);
  }

  // Gallery lightbox on Events page
  const closeLightbox = () => {
    const box = document.getElementById('imageLightbox');
    if (box) box.style.display = 'none';
  };
  document.querySelectorAll('.gallery-img').forEach((img) => {
    img.addEventListener('click', () => {
      const box = document.getElementById('imageLightbox');
      if (!box) return;
      const modalImg = box.querySelector('#lightboxImg');
      if (modalImg) {
        modalImg.src = img.src;
        modalImg.alt = img.alt || 'Department event photo';
      }
      box.style.display = 'flex';
    });
  });
  const existingBox = document.getElementById('imageLightbox');
  if (existingBox) {
    existingBox.addEventListener('click', (e) => {
      if (e.target === existingBox || e.target.id === 'closeLightbox') closeLightbox();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && existingBox.style.display === 'flex') closeLightbox();
    });
  }

  // Copy buttons for C lab programs
  document.querySelectorAll('.program-card').forEach((card) => {
    const codeBlock = card.querySelector('.code-block');
    if (!codeBlock || card.querySelector('.copy-code-btn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'copy-code-btn';
    btn.textContent = 'Copy C code';
    btn.addEventListener('click', async () => {
      const text = codeBlock.textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied';
      } catch (_) {
        btn.textContent = 'Copy unavailable';
      }
      setTimeout(() => { btn.textContent = 'Copy C code'; }, 1800);
    });
    codeBlock.parentNode.insertBefore(btn, codeBlock);
  });
});
