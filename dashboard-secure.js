document.addEventListener('DOMContentLoaded', async () => {
  'use strict';

  const session = await CSAuth.requireAuth();
  if (!session) return;
  const regNo = CSAuth.normalizeRegNo(session.regNo);

  let database = null;
  let dbRef = null;
  let studentDB = {};
  let currentUser = null;
  let isAdmin = false;
  let firebaseReady = false;
  let taskMutationInFlight = false;
  let txState = 'idle';
  let browserOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  let rtdbConnected = null;
  let connectivityBound = false;
  let counterTimer = null;

  const adminSection = document.getElementById('admin-section');
  const studentSelect = document.getElementById('student-select');
  const taskInput = document.getElementById('task-input');
  const pushTaskBtn = document.getElementById('push-task-btn');

  const allowedStatus = new Set(['pending', 'submitted']);
  const STUDENT_FIELDS = ['name', 'sgpa', 'attendance', 'grades', 'tasks'];

  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function safeTaskText(value) { return CSAuth.cleanText(value, 250); }

  function ensureNoticeNode() {
    const tasks = document.getElementById('task-container');
    if (!tasks || !tasks.parentNode) return null;
    let notice = document.getElementById('dashboard-notice');
    if (!notice) {
      notice = el('p', 'profile-status', '');
      notice.id = 'dashboard-notice';
      notice.setAttribute('role', 'status');
      notice.style.color = 'var(--muted)';
      notice.style.marginBottom = '12px';
      tasks.parentNode.insertBefore(notice, tasks);
    }
    return notice;
  }

  function isOffline() {
    return !browserOnline || rtdbConnected === false;
  }

  function syncTaskControls() {
    if (pushTaskBtn) {
      pushTaskBtn.disabled = taskMutationInFlight;
      if (taskMutationInFlight) {
        pushTaskBtn.textContent = txState === 'waiting_for_connection' ? 'WAITING FOR CONNECTION…' : 'SAVING…';
      } else {
        pushTaskBtn.textContent = 'PUSH NEW TASK';
      }
    }
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('#task-container .btn-status, #task-container .btn-remove').forEach((btn) => {
        btn.disabled = taskMutationInFlight;
      });
    }
  }

  function showDashboardNotice(message, state = txState) {
    const notice = ensureNoticeNode();
    if (!notice) return;
    notice.dataset.txState = state;
    notice.textContent = message || '';
    notice.hidden = !message;
  }

  function clearDashboardNotice() {
    txState = 'idle';
    const notice = document.getElementById('dashboard-notice');
    if (notice) {
      notice.dataset.txState = 'idle';
      notice.textContent = '';
      notice.hidden = true;
    }
  }

  function setTxState(nextState, message) {
    txState = nextState;
    showDashboardNotice(message, nextState);
    syncTaskControls();
  }

  function bindConnectivityListeners(db) {
    if (connectivityBound) return;
    connectivityBound = true;
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('offline', () => {
        browserOnline = false;
        if (taskMutationInFlight) {
          setTxState('waiting_for_connection', 'Waiting for connection — your task update is queued by Firebase and will commit automatically once reconnected.');
        } else if (isAdmin) {
          setTxState('idle', 'You are offline. Task changes will wait for connection before saving.');
        }
      });
      window.addEventListener('online', () => {
        browserOnline = true;
        if (taskMutationInFlight && txState === 'waiting_for_connection') {
          setTxState('submitting', 'Connection restored — completing queued task update…');
        } else if (!taskMutationInFlight && txState === 'idle' && rtdbConnected !== false) {
          clearDashboardNotice();
        }
      });
    }
    try {
      const connRef = db.ref('.info/connected');
      if (connRef && typeof connRef.on === 'function') {
        connRef.on('value', (snap) => {
          rtdbConnected = Boolean(snap.val());
          if (!rtdbConnected) {
            if (taskMutationInFlight) {
              setTxState('waiting_for_connection', 'Waiting for connection — your task update is queued by Firebase and will commit automatically once reconnected.');
            } else if (isAdmin && txState === 'idle') {
              setTxState('idle', browserOnline
                ? 'Waiting for Firebase connection. Task updates will queue until reconnected.'
                : 'You are offline. Task changes will wait for connection before saving.');
            }
          } else if (taskMutationInFlight && txState === 'waiting_for_connection') {
            setTxState('submitting', 'Connection restored — completing queued task update…');
          } else if (!taskMutationInFlight && txState === 'idle' && browserOnline) {
            clearDashboardNotice();
          }
        });
      }
    } catch (_) {
      /* .info/connected listener is optional in restricted environments */
    }
  }

  function setInitialUserUI(data) {
    const fallback = { name: session.name || 'Student', sgpa: 0, attendance: 0, grades: [], tasks: [] };
    const user = data || fallback;
    CSAuth.setText(document.getElementById('user-name'), user.name || session.name || 'Student');
    CSAuth.setText(document.getElementById('user-reg'), 'Reg No: ' + (regNo || 'N/A'));

    const sgpaCounter = document.getElementById('user-sgpa');
    const attendanceCounter = document.getElementById('user-attendance');
    if (sgpaCounter) sgpaCounter.setAttribute('data-target', Number(user.sgpa || 0));
    if (attendanceCounter) attendanceCounter.setAttribute('data-target', Number(user.attendance || 0));

    const subBox = document.getElementById('subject-container');
    clear(subBox);
    const grades = Array.isArray(user.grades) ? user.grades : [];
    if (!grades.length && subBox) {
      subBox.appendChild(el('div', 'list-item', 'No semester result data added yet.'));
    }
    grades.forEach((item) => {
      const row = el('div', 'list-item');
      row.appendChild(el('span', '', CSAuth.cleanText(item?.s, 80)));
      const gradeText = String(item?.g || '').toLowerCase() === 'null' ? 'Pending' : CSAuth.cleanText(item?.g || 'Pending', 20);
      const pill = el('span', 'grade-pill ' + getGradeStyle(item?.g), gradeText);
      row.appendChild(pill);
      subBox.appendChild(row);
    });
    window.renderTasks();
    startCounters();
  }

  function loadLocalDashboard() {
    currentUser = null;
    firebaseReady = false;
    studentDB = {};
    isAdmin = String(session.role || '').toLowerCase() === 'admin';
    if (adminSection) adminSection.style.display = 'none';
    setInitialUserUI({ name: session.name || 'Student', sgpa: 0, attendance: 0, grades: [], tasks: [] });
    showDashboardNotice('Secure student data is unavailable. Check Firebase Authentication and database rules; local fallback data is disabled.');
  }

  async function initAdminDashboard() {
    if (adminSection) adminSection.style.display = 'flex';
    const [adminNameSnap, keys] = await Promise.all([
      dbRef.child(regNo).child('name').once('value').catch(() => null),
      CSAuth.getShallowKeys('globalStudentDB')
    ]);
    const studentIds = keys.filter((id) => id !== 'ADMIN');
    const nameSnapshots = await Promise.all(
      studentIds.map((studentID) => dbRef.child(studentID).child('name').once('value'))
    );
    studentDB = {};
    studentIds.forEach((studentID, idx) => {
      studentDB[studentID] = { name: nameSnapshots[idx].val() || studentID, tasks: [] };
    });
    currentUser = {
      name: (adminNameSnap && adminNameSnap.val()) || session.name || 'Department Admin',
      role: 'admin'
    };
    populateAdminStudentSelect();
    setInitialUserUI(currentUser);

    if (!studentIds.length) {
      showDashboardNotice('No student records found yet.');
      return;
    }

    if (isOffline()) {
      setTxState('idle', 'You are offline. Task changes will wait for connection before saving.');
    } else {
      clearDashboardNotice();
    }
    studentIds.forEach((studentID) => {
      dbRef.child(studentID).child('tasks').on('value', (snapshot) => {
        if (!studentDB[studentID]) studentDB[studentID] = { name: studentID };
        studentDB[studentID].tasks = snapshot.val() || [];
        window.renderTasks();
      }, (error) => {
        console.error('Admin task read denied:', error);
        showDashboardNotice('Unable to refresh one or more student task lists. Check administrator permissions.');
      });
    });
  }

  function initStudentDashboard() {
    if (adminSection) adminSection.style.display = 'none';
    const recordState = {};
    const seenFields = new Set();

    STUDENT_FIELDS.forEach((field) => {
      dbRef.child(regNo).child(field).on('value', (snapshot) => {
        recordState[field] = snapshot.val();
        seenFields.add(field);
        if (seenFields.size < STUDENT_FIELDS.length) return;

        const hasAnyField = STUDENT_FIELDS.some((key) => recordState[key] !== null && recordState[key] !== undefined);
        if (!hasAnyField) {
          currentUser = null;
          studentDB = {};
          setInitialUserUI({ name: session.name || 'Student', sgpa: 0, attendance: 0, grades: [], tasks: [] });
          showDashboardNotice('Your student record is not available yet. Ask the administrator to complete your profile.');
          return;
        }

        clearDashboardNotice();
        currentUser = { ...recordState };
        studentDB = { [regNo]: currentUser };
        setInitialUserUI(currentUser);
      }, (error) => {
        console.error('Student dashboard read denied:', error);
        loadLocalDashboard();
      });
    });
  }

  async function initFirebaseDashboard() {
    try {
      database = CSAuth.initFirebase();
      dbRef = database.ref('globalStudentDB');
      firebaseReady = true;
    } catch (error) {
      console.warn('Firebase dashboard unavailable:', error);
      loadLocalDashboard();
      return;
    }

    isAdmin = String(session.role || '').toLowerCase() === 'admin';
    bindConnectivityListeners(database);
    if (isAdmin) {
      try {
        await initAdminDashboard();
      } catch (error) {
        console.error('Admin dashboard read denied:', error);
        loadLocalDashboard();
      }
      return;
    }
    initStudentDashboard();
  }

  function populateAdminStudentSelect() {
    if (!studentSelect || !isAdmin) return;
    const previous = studentSelect.value;
    clear(studentSelect);
    Object.keys(studentDB).sort().forEach((studentID) => {
      if (studentID === 'ADMIN') return;
      const student = studentDB[studentID] || {};
      const option = document.createElement('option');
      option.value = studentID;
      option.textContent = CSAuth.cleanText(student.name || studentID, 80);
      studentSelect.appendChild(option);
    });
    if ([...studentSelect.options].some((opt) => opt.value === previous)) studentSelect.value = previous;
  }

  function getGradeStyle(g) {
    const grade = String(g || '').toUpperCase();
    if (['O', 'A+', 'A'].includes(grade)) return grade === 'O' ? 'grade-o' : 'grade-ap';
    if (grade === 'F') return 'grade-f';
    return 'grade-default';
  }

  window.renderTasks = () => {
    const taskBox = document.getElementById('task-container');
    clear(taskBox);
    if (isAdmin) {
      let renderedCount = 0;
      Object.keys(studentDB).sort().forEach((studentID) => {
        if (studentID === 'ADMIN') return;
        const tasks = Array.isArray(studentDB[studentID]?.tasks) ? studentDB[studentID].tasks : [];
        tasks.forEach((task, idx) => {
          taskBox.appendChild(createTaskNode(task, studentID, idx, true));
          renderedCount += 1;
        });
      });
      if (!renderedCount && taskBox) taskBox.appendChild(el('div', 'list-item', 'No tasks assigned yet.'));
    } else {
      const tasks = Array.isArray(studentDB[regNo]?.tasks) ? studentDB[regNo].tasks : [];
      if (!tasks.length && taskBox) taskBox.appendChild(el('div', 'list-item', 'No tasks assigned yet.'));
      tasks.forEach((task, idx) => taskBox.appendChild(createTaskNode(task, regNo, idx, false)));
    }
  };

  function createTaskNode(task, ownerID, idx, isAdm) {
    const status = allowedStatus.has(task?.status) ? task.status : 'pending';
    const isSub = status === 'submitted';
    const row = el('div', 'list-item');
    const info = el('div', 'task-info');
    const textWrap = document.createElement('span');

    if (isAdm) {
      const owner = el('small', '', CSAuth.cleanText(studentDB[ownerID]?.name || ownerID, 80));
      owner.style.display = 'block';
      owner.style.color = 'var(--primary)';
      textWrap.appendChild(owner);
    }

    const bullet = document.createElement('span');
    bullet.style.color = isSub ? '#22c55e' : '#ef4444';
    bullet.textContent = '●';
    textWrap.appendChild(bullet);
    textWrap.appendChild(document.createTextNode(' ' + safeTaskText(task?.text || 'Untitled task')));
    info.appendChild(textWrap);

    const actions = el('div', 'task-actions');
    const statusLabel = document.createElement('span');
    statusLabel.style.fontSize = '0.6rem';
    statusLabel.style.padding = '2px 6px';
    statusLabel.style.border = '1px solid ' + (isSub ? '#22c55e' : '#ef4444');
    statusLabel.style.color = isSub ? '#22c55e' : '#ef4444';
    statusLabel.textContent = status.toUpperCase();
    actions.appendChild(statusLabel);

    if (isAdm) {
      const adminButtons = el('div', 'task-actions');
      const toggle = el('button', 'action-btn btn-status', 'TOGGLE');
      toggle.type = 'button';
      toggle.disabled = taskMutationInFlight;
      toggle.addEventListener('click', () => window.toggleStatus(ownerID, idx, toggle));
      const remove = el('button', 'action-btn btn-remove', 'REMOVE');
      remove.type = 'button';
      remove.disabled = taskMutationInFlight;
      remove.addEventListener('click', () => window.removeTask(ownerID, idx, remove));
      adminButtons.append(toggle, remove);
      actions.appendChild(adminButtons);
    }

    row.append(info, actions);
    return row;
  }

  function ensureAdmin() {
    if (!isAdmin || !firebaseReady || !dbRef) {
      showDashboardNotice('Admin Firebase access required.');
      return false;
    }
    return true;
  }

  async function runTaskTransaction(safeID, updater, triggerButton, messages) {
    if (!ensureAdmin()) return false;
    if (!CSAuth.isValidRegNo(safeID) || safeID === 'ADMIN') {
      setTxState('failed', 'Select a valid student record before updating tasks.');
      return false;
    }
    if (taskMutationInFlight) {
      showDashboardNotice('A task update is already in progress. Please wait.');
      return false;
    }
    taskMutationInFlight = true;
    if (triggerButton) triggerButton.disabled = true;
    if (isOffline()) {
      setTxState('waiting_for_connection', 'Waiting for connection — your task update is queued by Firebase and will commit automatically once reconnected.');
    } else {
      setTxState('submitting', messages.pending || 'Saving task update…');
    }
    try {
      const result = await dbRef.child(safeID).child('tasks').transaction(updater);
      if (!result || result.committed !== true) {
        setTxState('failed', messages.aborted || 'Task update was not applied because the task no longer exists or was unchanged.');
        return false;
      }
      setTxState('committed', messages.success || 'Task updated.');
      return true;
    } catch (error) {
      console.error(messages.failure, error);
      setTxState('failed', (messages.failure || 'Could not update task.') + ' Check your connection and database permissions.');
      return false;
    } finally {
      taskMutationInFlight = false;
      if (triggerButton) triggerButton.disabled = false;
      syncTaskControls();
    }
  }

  window.pushTask = async () => {
    const target = CSAuth.normalizeRegNo(studentSelect?.value);
    const text = safeTaskText(taskInput?.value);
    if (!target || !text) {
      setTxState('failed', 'Select a student and enter task details before pushing.');
      return false;
    }
    const ok = await runTaskTransaction(
      target,
      (tasks) => {
        const list = Array.isArray(tasks) ? tasks.slice() : [];
        list.push({ text, status: 'pending' });
        return list.slice(-100);
      },
      pushTaskBtn,
      {
        pending: 'Assigning task…',
        success: 'Task assigned successfully.',
        aborted: 'Task assignment was not applied because the record changed concurrently.',
        failure: 'Could not assign task.'
      }
    );
    if (ok && taskInput) taskInput.value = '';
    return ok;
  };
  pushTaskBtn?.addEventListener('click', window.pushTask);

  window.toggleStatus = async (id, idx, triggerButton = null) => {
    const safeID = CSAuth.normalizeRegNo(id);
    if (!Number.isInteger(idx) || idx < 0) return false;
    return runTaskTransaction(
      safeID,
      (tasks) => {
        if (!Array.isArray(tasks) || idx >= tasks.length || !tasks[idx]) return;
        return tasks.map((item, i) => (
          i === idx
            ? { ...item, status: item.status === 'pending' ? 'submitted' : 'pending' }
            : item
        ));
      },
      triggerButton,
      {
        pending: 'Updating task status…',
        success: 'Task status updated.',
        aborted: 'Task update was not applied because the task no longer exists or was unchanged.',
        failure: 'Could not update task status.'
      }
    );
  };

  window.removeTask = async (id, idx, triggerButton = null) => {
    if (!ensureAdmin()) return false;
    if (!Number.isInteger(idx) || idx < 0) return false;
    if (!confirm('Delete task?')) return false;
    const safeID = CSAuth.normalizeRegNo(id);
    return runTaskTransaction(
      safeID,
      (tasks) => {
        if (!Array.isArray(tasks) || idx >= tasks.length) return;
        const next = tasks.slice();
        next.splice(idx, 1);
        return next;
      },
      triggerButton,
      {
        pending: 'Deleting task…',
        success: 'Task deleted.',
        aborted: 'Task deletion was not applied because the task no longer exists.',
        failure: 'Could not delete task.'
      }
    );
  };

  function startCounters() {
    if (counterTimer !== null) {
      clearTimeout(counterTimer);
      counterTimer = null;
    }
    const counters = [...document.querySelectorAll('.count-up')];
    const state = counters.map((counter) => ({
      counter,
      target: Number(counter.getAttribute('data-target') || 0),
      count: 0
    }));
    const tick = () => {
      let pending = false;
      state.forEach((item) => {
        if (item.count < item.target) {
          item.count += item.target / 40;
          if (item.count < item.target) {
            pending = true;
            item.counter.textContent = item.counter.id === 'user-sgpa' ? item.count.toFixed(3) : Math.ceil(item.count) + '%';
            return;
          }
        }
        item.counter.textContent = item.counter.id === 'user-sgpa' ? item.target.toFixed(3) : item.target + '%';
      });
      if (pending) counterTimer = setTimeout(tick, 20);
      else counterTimer = null;
    };
    tick();
  }

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => { if (entry.isIntersecting) entry.target.classList.add('reveal'); });
  }, { threshold: 0.01 });
  document.querySelectorAll('section').forEach((section) => {
    observer.observe(section);
    section.classList.add('reveal');
  });

  await initFirebaseDashboard();
});
