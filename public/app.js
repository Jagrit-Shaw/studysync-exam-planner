const state = {
  token: localStorage.getItem('studysync_token') || '',
  user: null,
  dashboard: null,
  planMinutes: 180,
  timerDurationSec: 25 * 60,
  timerRemainingSec: 25 * 60,
  timerInterval: null,
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, isError = false) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  const res = await fetch(path, { ...options, headers });
  if (res.status === 401 && state.token) {
    logout();
    throw new Error('Session expired. Please sign in again.');
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Request failed');
  }
  return data;
}

function setAuth(user, token) {
  state.user = user;
  state.token = token;
  localStorage.setItem('studysync_token', token);
}

function logout() {
  stopTimer();
  state.user = null;
  state.token = '';
  state.dashboard = null;
  localStorage.removeItem('studysync_token');
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('auth-view').classList.remove('hidden');
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

async function enterApp() {
  document.getElementById('auth-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('user-name').textContent = state.user.name;
  await loadDashboard();
}

async function loadDashboard() {
  const data = await api(`/api/dashboard?minutes=${state.planMinutes}`);
  state.dashboard = data;
  renderDashboard();
}

function renderDashboard() {
  const d = state.dashboard;
  if (!d) return;

  // KPIs
  document.getElementById('kpi-today').textContent = `${d.metrics.todayMinutes} min`;
  document.getElementById('kpi-goal-sub').textContent = `Daily Goal: ${d.metrics.dailyGoalMinutes} min`;
  document.getElementById('kpi-streak').textContent = `${d.metrics.streakDays} day(s)`;

  const totalTopics = d.topics.length;
  const mastered = d.topics.filter((t) => t.confidence === 'Mastered').length;
  const avgReadiness = d.subjects.length
    ? Math.round(d.subjects.reduce((acc, s) => acc + s.readinessPct, 0) / d.subjects.length)
    : 0;
  document.getElementById('kpi-readiness').textContent = `${avgReadiness}%`;
  document.getElementById('kpi-topics-summary').textContent = `${mastered} / ${totalTopics} mastered`;

  if (d.subjects.length > 0) {
    const next = d.subjects[0];
    document.getElementById('kpi-next-exam').textContent = `${next.daysLeft} day(s)`;
    document.getElementById('kpi-next-subject').textContent = `${next.name} (${next.exam_date})`;
  } else {
    document.getElementById('kpi-next-exam').textContent = '—';
    document.getElementById('kpi-next-subject').textContent = 'Add a subject';
  }

  // Daily Plan
  const planEl = document.getElementById('daily-plan-list');
  if (d.dailyPlan.blocks.length === 0) {
    planEl.innerHTML = '<div class="list-row"><span>Add subjects &amp; syllabus topics to generate your prioritized study queue.</span></div>';
  } else {
    planEl.innerHTML = d.dailyPlan.blocks
      .map(
        (b) => `
      <div class="list-row">
        <div>
          <div>
            <span class="dot" style="background:${esc(b.subjectColor)}"></span>
            <strong>${esc(b.topicTitle)}</strong>
          </div>
          <div class="topic-meta">
            ${esc(b.subjectName)} · ${esc(b.reason)} · Priority ${b.priorityScore}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="badge">${b.recommendedMinutes}m</span>
          <button type="button" class="btn btn-secondary btn-sm focus-block-btn"
            data-sub="${b.subjectId}" data-top="${b.topicId}" data-mins="${b.recommendedMinutes}">
            Focus
          </button>
        </div>
      </div>`
      )
      .join('');
    planEl.querySelectorAll('.focus-block-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        loadBlockIntoTimer(Number(btn.dataset.sub), Number(btn.dataset.top), Number(btn.dataset.mins));
      });
    });
  }

  // Subjects
  const subList = document.getElementById('subjects-list');
  if (d.subjects.length === 0) {
    subList.innerHTML = '<div class="list-row"><span>No subjects added yet.</span></div>';
  } else {
    subList.innerHTML = d.subjects
      .map(
        (s) => `
      <div class="list-row" style="display:block;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div>
            <span class="dot" style="background:${esc(s.color)}"></span>
            <strong>${esc(s.name)}</strong> ${s.code ? `<span class="badge">${esc(s.code)}</span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="topic-meta">${s.daysLeft}d left · ${s.readinessPct}% ready</span>
            <button type="button" class="btn btn-ghost btn-sm del-sub-btn" data-id="${s.id}">&times;</button>
          </div>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${s.readinessPct}%;background:${esc(s.color)};"></div>
        </div>
        <div class="topic-meta" style="margin-top:6px;">
          ${(s.loggedMinutes / 60).toFixed(1)}h / ${s.target_hours}h target · ${s.masteredCount}/${s.topicCount} topics mastered
        </div>
      </div>`
      )
      .join('');

    subList.querySelectorAll('.del-sub-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await api(`/api/subjects/${btn.dataset.id}`, { method: 'DELETE' });
        state.dashboard = res.dashboard;
        showToast('Subject deleted');
        renderDashboard();
      });
    });
  }

  // 7-day chart
  const chart = document.getElementById('week-chart');
  const maxMins = Math.max(30, ...d.metrics.last7Days.map((x) => x.minutes));
  chart.innerHTML = d.metrics.last7Days
    .map((day) => {
      const h = Math.max(4, Math.round((day.minutes / maxMins) * 86));
      const label = day.date.slice(5);
      return `
      <div class="week-col">
        <span class="week-mins">${day.minutes}m</span>
        <div class="week-bar" style="height:${h}px"></div>
        <span class="week-label">${esc(label)}</span>
      </div>`;
    })
    .join('');

  // Recent Sessions
  const sesEl = document.getElementById('sessions-list');
  if (d.recentSessions.length === 0) {
    sesEl.innerHTML = '<div class="topic-meta">No focus sessions logged yet.</div>';
  } else {
    sesEl.innerHTML = d.recentSessions
      .slice(0, 5)
      .map(
        (ss) => `
      <div class="list-row">
        <div>
          <span class="dot" style="background:${esc(ss.subject_color)}"></span>
          <strong>${esc(ss.subject_name)}</strong>${ss.topic_title ? ` — ${esc(ss.topic_title)}` : ''}
          <div class="topic-meta">${esc(ss.studied_on)} · ${esc(ss.session_type)}${ss.notes ? ` · ${esc(ss.notes)}` : ''}</div>
        </div>
        <strong>${ss.duration_minutes} min</strong>
      </div>`
      )
      .join('');
  }

  populateSubjectSelects();
  renderTopicsList();
}

function populateSubjectSelects() {
  const { subjects } = state.dashboard;
  const subOpts = subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');

  ['timer-subject', 'top-subject', 'ses-subject'].forEach((id) => {
    const sel = document.getElementById(id);
    const prev = sel.value;
    sel.innerHTML = subOpts || '<option value="">No subjects</option>';
    if (subjects.some((s) => String(s.id) === prev)) sel.value = prev;
  });

  const filterSel = document.getElementById('topic-filter-subject');
  const prevFilter = filterSel.value;
  filterSel.innerHTML = '<option value="all">All Subjects</option>' + subOpts;
  if (prevFilter === 'all' || subjects.some((s) => String(s.id) === prevFilter)) {
    filterSel.value = prevFilter;
  }

  syncTopicDropdown('timer-subject', 'timer-topic');
  syncTopicDropdown('ses-subject', 'ses-topic');
}

function syncTopicDropdown(subjectSelectId, topicSelectId) {
  const sid = Number(document.getElementById(subjectSelectId).value);
  const topics = (state.dashboard?.topics || []).filter((t) => t.subject_id === sid);
  const sel = document.getElementById(topicSelectId);
  sel.innerHTML =
    '<option value="">General Study</option>' +
    topics.map((t) => `<option value="${t.id}">${esc(t.title)}</option>`).join('');
}

function renderTopicsList() {
  if (!state.dashboard) return;
  const filterVal = document.getElementById('topic-filter-subject').value;
  const topics =
    filterVal === 'all'
      ? state.dashboard.topics
      : state.dashboard.topics.filter((t) => String(t.subject_id) === filterVal);

  const el = document.getElementById('topics-list');
  if (topics.length === 0) {
    el.innerHTML = '<div class="topic-meta">No topics found for this selection.</div>';
    return;
  }

  const levels = ['Not Started', 'Learning', 'Confident', 'Mastered'];
  el.innerHTML = topics
    .map(
      (t) => `
    <div class="topic-row">
      <div>
        <div>
          <span class="dot" style="background:${esc(t.subject_color)}"></span>
          <strong>${esc(t.title)}</strong>
          <span class="badge">${esc(t.subject_name)}</span>
        </div>
        <div class="topic-meta">
          Difficulty ${t.difficulty}/5 · Weight ${t.weightage}% · Priority ${t.priorityScore} · Exam in ${t.daysLeft}d
        </div>
      </div>
      <div class="topic-controls">
        <select class="conf-select" data-topic-id="${t.id}">
          ${levels
            .map((lvl) => `<option value="${lvl}" ${lvl === t.confidence ? 'selected' : ''}>${lvl}</option>`)
            .join('')}
        </select>
        <button type="button" class="btn btn-ghost btn-sm del-topic-btn" data-id="${t.id}">Delete</button>
      </div>
    </div>`
    )
    .join('');

  el.querySelectorAll('.conf-select').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const res = await api(`/api/topics/${sel.dataset.topicId}`, {
        method: 'PATCH',
        body: JSON.stringify({ confidence: sel.value }),
      });
      state.dashboard = res.dashboard;
      showToast('Confidence updated & plan recalculated');
      renderDashboard();
    });
  });

  el.querySelectorAll('.del-topic-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await api(`/api/topics/${btn.dataset.id}`, { method: 'DELETE' });
      state.dashboard = res.dashboard;
      showToast('Topic deleted');
      renderDashboard();
    });
  });
}

// Timer Logic
function renderTimer() {
  const mins = Math.floor(state.timerRemainingSec / 60);
  const secs = state.timerRemainingSec % 60;
  document.getElementById('timer-display').textContent =
    `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function stopTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  document.getElementById('timer-toggle').textContent = 'Start Focus';
}

function setTimerMinutes(mins) {
  stopTimer();
  state.timerDurationSec = mins * 60;
  state.timerRemainingSec = mins * 60;
  renderTimer();
}

function loadBlockIntoTimer(subjectId, topicId, mins) {
  document.getElementById('timer-subject').value = String(subjectId);
  syncTopicDropdown('timer-subject', 'timer-topic');
  document.getElementById('timer-topic').value = String(topicId);
  setTimerMinutes(mins);
  showToast(`Loaded ${mins}m focus block into timer`);
}

async function logTimerSession(minutes) {
  const subjectId = Number(document.getElementById('timer-subject').value);
  if (!subjectId) {
    showToast('Add a subject before logging a study session', true);
    return;
  }
  const topicVal = document.getElementById('timer-topic').value;
  const res = await api('/api/sessions', {
    method: 'POST',
    body: JSON.stringify({
      subjectId,
      topicId: topicVal ? Number(topicVal) : null,
      durationMinutes: minutes,
      sessionType: 'Focus',
      notes: 'Pomodoro timer session',
    }),
  });
  state.dashboard = res.dashboard;
  renderDashboard();
  showToast(`Logged ${minutes} minute focus session!`);
}

// Event Wiring
document.getElementById('tab-login').addEventListener('click', () => {
  document.getElementById('tab-login').classList.add('active');
  document.getElementById('tab-register').classList.remove('active');
  document.getElementById('login-form').classList.remove('hidden');
  document.getElementById('register-form').classList.add('hidden');
});

document.getElementById('tab-register').addEventListener('click', () => {
  document.getElementById('tab-register').classList.add('active');
  document.getElementById('tab-login').classList.remove('active');
  document.getElementById('register-form').classList.remove('hidden');
  document.getElementById('login-form').classList.add('hidden');
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value,
      }),
    });
    setAuth(data.user, data.token);
    await enterApp();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('reg-name').value,
        email: document.getElementById('reg-email').value,
        password: document.getElementById('reg-password').value,
        dailyGoalMinutes: Number(document.getElementById('reg-goal').value),
      }),
    });
    setAuth(data.user, data.token);
    await enterApp();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('demo-login-btn').addEventListener('click', async () => {
  try {
    const data = await api('/api/auth/demo', { method: 'POST' });
    setAuth(data.user, data.token);
    await enterApp();
    showToast('Welcome to StudySync demo workspace!');
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('logout-btn').addEventListener('click', logout);
document.getElementById('open-subject-modal').addEventListener('click', () => {
  const future = new Date();
  future.setDate(future.getDate() + 10);
  document.getElementById('sub-exam-date').value = future.toISOString().slice(0, 10);
  openModal('subject-modal');
});
document.getElementById('open-topic-modal').addEventListener('click', () => openModal('topic-modal'));
document.getElementById('open-session-modal').addEventListener('click', () => openModal('session-modal'));

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});

document.getElementById('plan-budget').addEventListener('change', async (e) => {
  state.planMinutes = Number(e.target.value);
  await loadDashboard();
});

document.getElementById('topic-filter-subject').addEventListener('change', renderTopicsList);
document.getElementById('timer-subject').addEventListener('change', () => syncTopicDropdown('timer-subject', 'timer-topic'));
document.getElementById('ses-subject').addEventListener('change', () => syncTopicDropdown('ses-subject', 'ses-topic'));

document.querySelectorAll('.timer-preset').forEach((btn) => {
  btn.addEventListener('click', () => setTimerMinutes(Number(btn.dataset.mins)));
});

document.getElementById('timer-toggle').addEventListener('click', () => {
  if (state.timerInterval) {
    stopTimer();
    return;
  }
  document.getElementById('timer-toggle').textContent = 'Pause';
  state.timerInterval = setInterval(async () => {
    if (state.timerRemainingSec <= 1) {
      const completedMins = Math.max(1, Math.round(state.timerDurationSec / 60));
      setTimerMinutes(completedMins);
      await logTimerSession(completedMins);
      return;
    }
    state.timerRemainingSec -= 1;
    renderTimer();
  }, 1000);
});

document.getElementById('timer-reset').addEventListener('click', () => {
  setTimerMinutes(Math.round(state.timerDurationSec / 60));
});

document.getElementById('timer-save').addEventListener('click', async () => {
  const elapsedSec = state.timerDurationSec - state.timerRemainingSec;
  const mins = Math.max(1, Math.round((elapsedSec > 30 ? elapsedSec : state.timerDurationSec) / 60));
  stopTimer();
  setTimerMinutes(Math.round(state.timerDurationSec / 60));
  await logTimerSession(mins);
});

document.getElementById('subject-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/subjects', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('sub-name').value,
        code: document.getElementById('sub-code').value,
        color: document.getElementById('sub-color').value,
        examDate: document.getElementById('sub-exam-date').value,
        targetHours: Number(document.getElementById('sub-hours').value),
      }),
    });
    state.dashboard = res.dashboard;
    closeModal('subject-modal');
    e.target.reset();
    showToast('Subject added');
    renderDashboard();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('topic-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const sid = Number(document.getElementById('top-subject').value);
    const res = await api(`/api/subjects/${sid}/topics`, {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('top-title').value,
        difficulty: Number(document.getElementById('top-diff').value),
        weightage: Number(document.getElementById('top-weight').value),
        estimatedMinutes: Number(document.getElementById('top-est').value),
        confidence: document.getElementById('top-conf').value,
      }),
    });
    state.dashboard = res.dashboard;
    closeModal('topic-modal');
    e.target.reset();
    showToast('Topic added to syllabus');
    renderDashboard();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('session-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const topicVal = document.getElementById('ses-topic').value;
    const res = await api('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({
        subjectId: Number(document.getElementById('ses-subject').value),
        topicId: topicVal ? Number(topicVal) : null,
        durationMinutes: Number(document.getElementById('ses-mins').value),
        sessionType: document.getElementById('ses-type').value,
        notes: document.getElementById('ses-notes').value,
      }),
    });
    state.dashboard = res.dashboard;
    closeModal('session-modal');
    e.target.reset();
    showToast('Study session logged!');
    renderDashboard();
  } catch (err) {
    showToast(err.message, true);
  }
});

// Boot
renderTimer();
(async function init() {
  if (!state.token) return;
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
    await enterApp();
  } catch {
    logout();
  }
})();
