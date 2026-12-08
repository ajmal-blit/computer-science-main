document.addEventListener('DOMContentLoaded', async () => {
  'use strict';
  const session = await CSAuth.requireAuth();
  if (!session) return;

  const tbody = document.getElementById('leaderboard-body');
  const searchInput = document.getElementById('searchInput');
  const sortSelect = document.getElementById('sortSelect');
  const status = document.getElementById('insights-status');
  const tabs = Array.from(document.querySelectorAll('.semester-tab'));
  const isAdmin = String(session.role || '').toLowerCase() === 'admin';
  let activeSemester = 2;
  let allRows = [];
  let filteredRows = [];
  let publishedData = {};

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function dataRows(value) {
    if (!value) return [];
    const rows = Array.isArray(value) ? value : Object.keys(value).sort((a,b) => Number(a)-Number(b)).map(key => value[key]);
    return rows.filter(row => row && typeof row.name === 'string')
      .map(row => {
        const raw = row.sgpa;
        const hasMark = raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw));
        return {
          name: CSAuth.cleanText(row.name, 100),
          sgpa: hasMark ? Math.max(0, Math.min(10, Number(raw))) : null
        };
      });
  }
  function showStatus(message) {
    if (status) status.textContent = message || '';
  }
  function render(rows) {
    tbody.replaceChildren();
    if (!rows.length) {
      const tr = document.createElement('tr');
      const td = make('td', '', 'No student records are available for this semester yet.');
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
      const badge = make('span', 'rank-badge', student.sgpa === null ? '—' : '#' + (index + 1));
      badge.style.padding = '6px 12px';
      badge.style.fontWeight = 'bold';
      badge.style.background = student.sgpa === null ? 'var(--muted)' : (index === 0 ? 'var(--red)' : (index === 1 ? 'var(--ink)' : 'var(--muted)'));
      rank.appendChild(badge);

      const name = make('td', '', student.name);
      name.dataset.label = 'Name';

      const progress = make('td', '', '');
      progress.dataset.label = 'SGPA Progress';
      const cell = make('div', 'sgpa-cell', '');
      const value = make('span', 'sgpa-value', student.sgpa === null ? 'Pending' : student.sgpa.toFixed(3));
      cell.appendChild(value);
      if (student.sgpa !== null) {
        const bar = make('div', 'sgpa-bar-wrap', '');
        const fill = make('div', 'sgpa-bar-fill', '');
        fill.style.width = (student.sgpa * 10) + '%';
        bar.appendChild(fill);
        cell.appendChild(bar);
      }
      progress.appendChild(cell);
      tr.append(rank, name, progress);
      tbody.appendChild(tr);
    });
  }
  function updateStats() {
    const marked = allRows.filter(row => row.sgpa !== null);
    const total = marked.reduce((sum, row) => sum + row.sgpa, 0);
    const top = marked.length ? Math.max(...marked.map(row => row.sgpa)) : null;
    const totalNode = document.getElementById('total-students-stat');
    const avgNode = document.getElementById('batch-avg-stat');
    const topNode = document.getElementById(activeSemester === 1 ? 'top-first-stat' : 'top-second-stat');
    if (totalNode) totalNode.textContent = String(allRows.length);
    if (avgNode) avgNode.textContent = marked.length ? (total / marked.length).toFixed(3) : '—';
    if (topNode) topNode.textContent = top === null ? '—' : top.toFixed(3);
  }
  function applyFilterSort() {
    const query = String(searchInput?.value || '').trim().toLowerCase();
    const sort = sortSelect?.value || 'desc';
    filteredRows = allRows.filter(row => row.name.toLowerCase().includes(query));
    if (sort === 'asc') filteredRows.sort((a,b) => (a.sgpa ?? Infinity) - (b.sgpa ?? Infinity) || a.name.localeCompare(b.name));
    else if (sort === 'name_asc') filteredRows.sort((a,b) => a.name.localeCompare(b.name));
    else filteredRows.sort((a,b) => (b.sgpa ?? -Infinity) - (a.sgpa ?? -Infinity) || a.name.localeCompare(b.name));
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
    allRows = dataRows(publishedData['semester' + semester]);
    updateStats();
    applyFilterSort();
    const pending = allRows.filter(row => row.sgpa === null).length;
    showStatus(allRows.length
      ? (pending ? 'Showing ' + (allRows.length - pending) + ' published result(s); ' + pending + ' student result(s) pending.' : 'Showing published batch results. Registration numbers are not displayed.')
      : 'No student records have been published for Semester ' + semester + ' yet.');
  }

  try {
    const db = CSAuth.initFirebase();
    if (isAdmin) {
      let publishedStateVerified = false;
      const [keys, publishedOutcome] = await Promise.all([
        CSAuth.getShallowKeys('globalStudentDB'),
        db.ref('publicStudentInsights').once('value')
          .then((snapshot) => ({ ok: true, value: snapshot.val() }))
          .catch((error) => ({ ok: false, error }))
      ]);

      const studentIds = keys.filter((regNo) => regNo !== 'ADMIN');
      const fieldSnapshots = await Promise.all(
        studentIds.map((regNo) => Promise.all([
          db.ref(`globalStudentDB/${regNo}/name`).once('value'),
          db.ref(`globalStudentDB/${regNo}/sgpa`).once('value')
        ]))
      );
      const students = studentIds
        .map((regNo, idx) => ({
          name: fieldSnapshots[idx][0].val(),
          sgpa: fieldSnapshots[idx][1].val()
        }))
        .filter((student) => typeof student.name === 'string')
        .map((student) => ({ name: CSAuth.cleanText(student.name, 100), sgpa: student.sgpa }))
        .sort((a, b) => a.name.localeCompare(b.name));

      if (publishedOutcome.ok) {
        publishedStateVerified = true;
        publishedData = publishedOutcome.value || {};
      } else {
        console.error('Could not verify existing published insights:', publishedOutcome.error);
        publishedData = {};
      }

      // Semester 2 uses each student's existing sgpa field.
      publishedData.semester2 = students.map((student) => ({
        name: student.name,
        sgpa: student.sgpa !== null && student.sgpa !== undefined && student.sgpa !== '' && Number.isFinite(Number(student.sgpa))
          ? Number(student.sgpa) : null
      }));

      // Semester 1 remains explicitly pending only when existing published data was verified absent/pending.
      if (publishedStateVerified) {
        const oldSemester1 = dataRows(publishedData.semester1);
        const oldByName = new Map(oldSemester1.map((row) => [row.name.toLowerCase(), row.sgpa]));
        publishedData.semester1 = students.map((student) => ({
          name: student.name,
          sgpa: oldByName.has(student.name.toLowerCase()) ? oldByName.get(student.name.toLowerCase()) : null
        }));
      } else {
        delete publishedData.semester1;
      }

      const publishButton = make('button', 'login-pill', 'Publish / Update Results');
      publishButton.type = 'button';
      publishButton.style.margin = '0 0 1rem';
      publishButton.disabled = !publishedStateVerified;
      publishButton.addEventListener('click', async () => {
        if (!publishedStateVerified) {
          showStatus('Cannot publish results until existing published Semester 1 records are verified. Reload to retry.');
          return;
        }
        publishButton.disabled = true;
        showStatus('Publishing sanitized student names and SGPA values…');
        try {
          await db.ref('publicStudentInsights').update({
            semester1: publishedData.semester1,
            semester2: publishedData.semester2
          });
          showStatus('Results published. Semester 2 uses existing SGPA values; Semester 1 remains Pending until you enter actual results.');
        } catch (error) {
          console.error('Insights publish failed:', error);
          showStatus('Could not publish results. Firebase database rules denied the write or the connection failed. Check the browser console and database rules.');
        } finally {
          publishButton.disabled = !publishedStateVerified;
        }
      });
      status?.parentNode?.insertBefore(publishButton, status);
      tabs.forEach((tab) => tab.addEventListener('click', () => {
        setSemester(Number(tab.dataset.semester));
        if (!publishedStateVerified) {
          showStatus('Could not verify existing published insights due to a database read error. Publishing is disabled to protect existing Semester 1 results.');
        }
      }));
      if (searchInput) searchInput.addEventListener('input', applyFilterSort);
      if (sortSelect) sortSelect.addEventListener('change', applyFilterSort);
      setSemester(2);
      showStatus(publishedStateVerified
        ? 'Admin preview: Semester 2 is mapped from existing student SGPA. Click “Publish / Update Results” to make the sanitized leaderboard available to students.'
        : 'Could not verify existing published insights due to a database read error. Publishing is disabled to protect existing Semester 1 results. Reload to retry.');
    } else {
      const snapshot = await db.ref('publicStudentInsights').once('value');
      publishedData = snapshot.val() || {};
      tabs.forEach(tab => tab.addEventListener('click', () => setSemester(Number(tab.dataset.semester))));
      if (searchInput) searchInput.addEventListener('input', applyFilterSort);
      if (sortSelect) sortSelect.addEventListener('change', applyFilterSort);
      setSemester(2);
    }
  } catch (error) {
    console.error('Insights data could not be loaded:', error);
    showStatus('Unable to load results. Check your database connection and permissions. An administrator may need to publish the semester data.');
    render([]);
  }
});
