document.addEventListener('DOMContentLoaded', async () => {
  'use strict';
  const session = await CSAuth.requireAuth();
  if (!session) return;

  const tbody = document.getElementById('leaderboard-body');
  const searchInput = document.getElementById('searchInput');
  const sortSelect = document.getElementById('sortSelect');
  const status = document.getElementById('insights-status');
  const tabs = Array.from(document.querySelectorAll('.semester-tab'));
  let activeSemester = 2;
  let allRows = [];
  let filteredRows = [];

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function dataRows(value) {
    if (!value) return [];
    const rows = Array.isArray(value) ? value : Object.keys(value).sort((a,b) => Number(a)-Number(b)).map(key => value[key]);
    return rows.filter(row => row && typeof row.name === 'string' && Number.isFinite(Number(row.sgpa)))
      .map(row => ({ name: CSAuth.cleanText(row.name, 100), sgpa: Math.max(0, Math.min(10, Number(row.sgpa))) }));
  }
  function showStatus(message) {
    if (status) status.textContent = message || '';
  }
  function render(rows) {
    tbody.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = make('td', '', 'No results have been published for this semester yet.');
      td.colSpan = 3;
      td.style.textAlign = 'center';
      td.style.padding = '2rem';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    rows.forEach((student, index) => {
      const tr = document.createElement('tr');
      const rank = make('td', '', '');
      rank.dataset.label = 'Rank';
      const badge = make('span', 'rank-badge', '#' + (index + 1));
      badge.style.padding = '6px 12px';
      badge.style.fontWeight = 'bold';
      badge.style.background = index === 0 ? 'var(--red)' : (index === 1 ? 'var(--ink)' : 'var(--muted)');
      rank.appendChild(badge);

      const name = make('td', '', student.name);
      name.dataset.label = 'Name';

      const progress = make('td', '', '');
      progress.dataset.label = 'SGPA Progress';
      const cell = make('div', 'sgpa-cell', '');
      const value = make('span', 'sgpa-value', student.sgpa.toFixed(3));
      const bar = make('div', 'sgpa-bar-wrap', '');
      const fill = make('div', 'sgpa-bar-fill', '');
      fill.style.width = (student.sgpa * 10) + '%';
      bar.appendChild(fill);
      cell.append(value, bar);
      progress.appendChild(cell);
      tr.append(rank, name, progress);
      tbody.appendChild(tr);
    });
  }
  function updateStats() {
    const count = allRows.length;
    const total = allRows.reduce((sum, row) => sum + row.sgpa, 0);
    const top = allRows.length ? Math.max(...allRows.map(row => row.sgpa)) : 0;
    const totalNode = document.getElementById('total-students-stat');
    const avgNode = document.getElementById('batch-avg-stat');
    const topNode = document.getElementById(activeSemester === 1 ? 'top-first-stat' : 'top-second-stat');
    if (totalNode) totalNode.textContent = String(count);
    if (avgNode) avgNode.textContent = count ? (total / count).toFixed(3) : '—';
    if (topNode) topNode.textContent = count ? top.toFixed(3) : '—';
  }
  function applyFilterSort() {
    const query = String(searchInput?.value || '').trim().toLowerCase();
    const sort = sortSelect?.value || 'desc';
    filteredRows = allRows.filter(row => row.name.toLowerCase().includes(query));
    if (sort === 'asc') filteredRows.sort((a,b) => a.sgpa - b.sgpa || a.name.localeCompare(b.name));
    else if (sort === 'name_asc') filteredRows.sort((a,b) => a.name.localeCompare(b.name));
    else filteredRows.sort((a,b) => b.sgpa - a.sgpa || a.name.localeCompare(b.name));
    render(filteredRows);
  }
  function setSemester(semester) {
    activeSemester = semester;
    tabs.forEach(tab => {
      const active = Number(tab.dataset.semester) === semester;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
    const title = document.getElementById('semester-title');
    if (title) title.textContent = 'Semester ' + semester + ' Insights.';
    const coverKicker = document.querySelector('.page-cover .cover-kicker');
    if (coverKicker) coverKicker.textContent = 'Semester ' + semester + ' · Batch Performance';
    allRows = dataRows(window.__insightsData?.['semester' + semester]);
    updateStats();
    applyFilterSort();
    showStatus(allRows.length ? 'Showing authenticated batch results. Registration numbers are not displayed.' : 'No published data for Semester ' + semester + ' yet.');
  }

  try {
    const snapshot = await CSAuth.initFirebase().ref('publicStudentInsights').once('value');
    window.__insightsData = snapshot.val() || {};
    tabs.forEach(tab => tab.addEventListener('click', () => setSemester(Number(tab.dataset.semester))));
    if (searchInput) searchInput.addEventListener('input', applyFilterSort);
    if (sortSelect) sortSelect.addEventListener('change', applyFilterSort);
    setSemester(2);
  } catch (error) {
    console.error('Insights data could not be loaded:', error);
    showStatus('Unable to load results. Confirm you are signed in and the administrator has published the semester data.');
    render([]);
  }
});
