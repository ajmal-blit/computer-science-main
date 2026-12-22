document.addEventListener('DOMContentLoaded', async () => {
  const panel = document.getElementById('home-student-count-panel');
  const value = document.getElementById('home-student-count');
  if (!panel || !value || !window.CSAuth) return;
  try {
    const session = await window.CSAuth.getSessionAsync();
    if (!session) return;
    const db = window.CSAuth.initFirebase();
    const snapshot = await db.ref('publicStudentInsights').once('value');
    const published = snapshot.val() || {};
    const counts = ['semester2', 'semester1'].map((key) => {
      const rows = published[key];
      if (Array.isArray(rows)) return rows.filter(row => row && typeof row.name === 'string').length;
      if (rows && typeof rows === 'object') return Object.values(rows).filter(row => row && typeof row.name === 'string').length;
      return 0;
    });
    const count = Math.max(...counts);
    value.textContent = count ? String(count) : '—';
    panel.hidden = false;
    if (!count) panel.querySelector('span').textContent = 'Batch count not published yet';
  } catch (error) {
    console.warn('Homepage batch count is unavailable:', error);
    value.textContent = '—';
    panel.hidden = false;
    panel.querySelector('span').textContent = 'Student count unavailable';
  }
});
