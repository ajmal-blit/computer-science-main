document.addEventListener('DOMContentLoaded', async () => {
  'use strict';
  const session = await CSAuth.requireAuth();
  if (!session) return;

  const reg = CSAuth.normalizeRegNo(session.regNo);
  const isAdmin = String(session.role || '').toLowerCase() === 'admin';
  const status = document.getElementById('load-status');
  const adminTools = document.getElementById('admin-tools');
  const editor = document.getElementById('student-editor');
  const selector = document.getElementById('card-student-select');
  let root;
  let selected = reg;
  let records = {};

  const $ = (id) => document.getElementById(id);
  const safe = (value, max=120) => CSAuth.cleanText(value || '', max);
  function setText(id, value) {
    const node = $(id);
    if (node) node.textContent = value === undefined || value === null || value === '' ? 'Not added' : String(value);
  }
  function showPhoto(data, name) {
    const image = $('card-photo');
    const fallback = $('card-photo-fallback');
    const photo = String(data.photoData || '').trim();
    if (photo.startsWith('data:image/jpeg;base64,') || photo.startsWith('data:image/png;base64,') || photo.startsWith('data:image/webp;base64,')) {
      image.src = photo;
      image.hidden = false;
      fallback.hidden = true;
      image.onerror = () => { image.hidden = true; fallback.hidden = false; };
    } else {
      image.removeAttribute('src');
      image.hidden = true;
      fallback.hidden = false;
      fallback.textContent = safe(name,100).split(/\s+/).filter(Boolean).slice(0,2).map(part => part[0]).join('').toUpperCase() || 'CS';
    }
  }
  function showProfile(data, id) {
    data = data || {};
    const name = safe(data.name || session.name || 'Student',100);
    setText('card-name', name);
    setText('card-reg', id);
    setText('card-age', data.age);
    setText('card-semester', data.semester);
    setText('card-programme', data.programme || 'B.Sc. Computer Science');
    setText('card-role', data.role || (id === 'ADMIN' ? 'Admin' : 'Student'));
    setText('card-sgpa', data.sgpa !== undefined && data.sgpa !== null && data.sgpa !== '' ? Number(data.sgpa).toFixed(3) : undefined);
    setText('card-attendance', data.attendance !== undefined && data.attendance !== null ? String(data.attendance) + '%' : undefined);
    setText('card-extra', data.additionalDetails);
    showPhoto(data, name);
    if (isAdmin) fillEditor(data);
  }
  function fillEditor(data) {
    $('edit-name').value = data.name || '';
    $('edit-age').value = data.age ?? '';
    $('edit-semester').value = data.semester ?? '';
    $('edit-sgpa').value = data.sgpa ?? '';
    $('edit-attendance').value = data.attendance ?? '';
    $('edit-photo').value = '';
    $('edit-programme').value = data.programme || 'B.Sc. Computer Science';
    $('edit-extra').value = data.additionalDetails || '';
  }
  function renderAdminOptions() {
    selector.replaceChildren();
    const ids = Object.keys(records).filter(id => id !== 'ADMIN').sort();
    ids.forEach(id => {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = safe(records[id]?.name || id,100) + ' · ' + id;
      selector.appendChild(option);
    });
    if (!ids.includes(selected)) selected = ids[0] || '';
    selector.value = selected;
    selector.disabled = ids.length === 0;
  }
  async function loadSelected() {
    if (!selected) {
      status.textContent = 'No student records are available yet.';
      showProfile({}, '—');
      return;
    }
    try {
      const snapshot = await root.child(selected).once('value');
      const data = snapshot.val();
      if (!data) {
        status.textContent = 'No student profile exists for this registration number yet.';
        showProfile({}, selected);
        return;
      }
      records[selected] = data;
      showProfile(data, selected);
      status.textContent = '';
    } catch (error) {
      console.error('Admin profile read failed:', error);
      status.textContent = 'Unable to load this profile. Check administrator database permissions.';
    }
  }
  function compressPhoto(file) {
    if (!file) return Promise.resolve(null);
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return Promise.reject(new Error('Choose a JPG, PNG or WebP image.'));
    if (file.size > 8 * 1024 * 1024) return Promise.reject(new Error('Choose an image smaller than 8 MB.'));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('The selected image could not be read.'));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error('The selected image is not valid.'));
        image.onload = () => {
          const max = 640;
          const scale = Math.min(1, max / Math.max(image.width, image.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext('2d');
          if (!context) return reject(new Error('Image processing is unavailable in this browser.'));
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          if (dataUrl.length > 500000) return reject(new Error('The compressed photo is still too large. Choose a smaller image.'));
          resolve(dataUrl);
        };
        image.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  try {
    root = CSAuth.initFirebase().ref('globalStudentDB');
  } catch (error) {
    status.textContent = 'Could not connect to the student database. Please try again later.';
    return;
  }

  if (isAdmin) {
    adminTools.hidden = false;
    editor.hidden = false;
    try {
      const keys = await CSAuth.getShallowKeys('globalStudentDB');
      const studentIds = keys.filter((id) => id !== 'ADMIN');
      const nameSnapshots = await Promise.all(
        studentIds.map((id) => root.child(id).child('name').once('value'))
      );
      records = {};
      studentIds.forEach((id, idx) => {
        records[id] = { name: nameSnapshots[idx].val() || id };
      });
      renderAdminOptions();
      await loadSelected();
    } catch (error) {
      status.textContent = 'Admin access is not available. Check the Firebase admin mapping and database rules.';
      return;
    }
    selector.addEventListener('change', async () => {
      selected = selector.value;
      await loadSelected();
    });
    $('save-card').addEventListener('click', async () => {
      const age = $('edit-age').value;
      const semester = $('edit-semester').value;
      const sgpa = $('edit-sgpa').value;
      const attendance = $('edit-attendance').value;
      if (age && (+age < 1 || +age > 100)) { $('card-status').textContent = 'Enter an age between 1 and 100.'; return; }
      if (semester && (+semester < 1 || +semester > 12)) { $('card-status').textContent = 'Enter a semester between 1 and 12.'; return; }
      if (sgpa && (+sgpa < 0 || +sgpa > 10)) { $('card-status').textContent = 'SGPA must be between 0 and 10.'; return; }
      if (attendance && (+attendance < 0 || +attendance > 100)) { $('card-status').textContent = 'Attendance must be between 0 and 100.'; return; }
      if (!selected || selected === 'ADMIN') { $('card-status').textContent = 'Select a student record before saving.'; return; }
      $('save-card').disabled = true;
      $('card-status').textContent = 'Saving…';
      try {
        const file = $('edit-photo').files && $('edit-photo').files[0];
        const photoData = file ? await compressPhoto(file) : (records[selected]?.photoData || null);
        const patch = {
          name: safe($('edit-name').value,100),
          age: age ? Number(age) : null,
          semester: semester ? Number(semester) : null,
          sgpa: sgpa ? Number(sgpa) : null,
          attendance: attendance ? Number(attendance) : null,
          photoData,
          programme: safe($('edit-programme').value,100),
          additionalDetails: safe($('edit-extra').value,250)
        };
        await root.child(selected).update(patch);
        records[selected] = { ...(records[selected] || {}), ...patch };
        showProfile(records[selected], selected);
        $('card-status').textContent = 'Student card updated successfully.';
      } catch (error) {
        console.error('Student card save failed:', error);
        $('card-status').textContent = error.message || 'Save failed. Check Firebase database permissions.';
      } finally {
        $('save-card').disabled = false;
      }
    });
  } else {
    if (reg === 'ADMIN') {
      status.textContent = 'The administrator account does not have a student card.';
      return;
    }
    try {
      const snapshot = await root.child(reg).once('value');
      const data = snapshot.val();
      if (!data) {
        status.textContent = 'Your student profile is not available yet. Ask an administrator to create it.';
        showProfile({ name: session.name }, reg);
        return;
      }
      showProfile(data, reg);
      status.textContent = 'This card is loaded from your own protected student record.';
    } catch (error) {
      console.error('Private student profile read failed:', error);
      status.textContent = 'Unable to load your card. Check your connection and database permissions.';
    }
  }
});
