// --- State ---
let state = {
  user: null,
  config: {
    categories: [],
    regions: ['India', 'worldwide'],
    newsCount: 10,
    minScore: 75,
    lookbackHours: 72,
    autoEmail: true,
    autoSheet: true
  },
  articles: [],
  schedules: [],
  status: {},
  activeTab: 'feed',
  activeCategoryTab: 'All',
  feedCategory: 'All',
  searchQuery: '',
  editingScheduleId: null
};

// --- Elements ---
const el = {
  userEmailBadge: document.getElementById('userEmailBadge'),
  sheetDot: document.getElementById('sheetDot'),
  sheetStatusText: document.getElementById('sheetStatusText'),
  sheetLink: document.getElementById('sheetLink'),
  sheetsStatus: document.getElementById('sheetsStatus'),
  syncBtn: document.getElementById('syncBtn'),
  queueCount: document.getElementById('queueCount'),
  emailNowBtn: document.getElementById('emailNowBtn'),
  scanBtn: document.getElementById('scanBtn'),
  logoutBtn: document.getElementById('logoutBtn'),
  loadingBanner: document.getElementById('loadingBanner'),
  loadingText: document.getElementById('loadingText'),

  // Tabs
  workspaceTabs: document.querySelectorAll('.workspace-tab'),
  tabFeed: document.getElementById('tabFeed'),
  tabAlarms: document.getElementById('tabAlarms'),
  tabKeywords: document.getElementById('tabKeywords'),
  activeAlarmsBadge: document.getElementById('activeAlarmsBadge'),

  // Parameters & stats
  newsCountInput: document.getElementById('newsCountInput'),
  minScoreInput: document.getElementById('minScoreInput'),
  lookbackHoursInput: document.getElementById('lookbackHoursInput'),
  autoEmailInput: document.getElementById('autoEmailInput'),
  autoSheetInput: document.getElementById('autoSheetInput'),
  saveParamsBtn: document.getElementById('saveParamsBtn'),
  statKeywords: document.getElementById('statKeywords'),
  statArticles: document.getElementById('statArticles'),
  statNextAlarm: document.getElementById('statNextAlarm'),
  statNextAlarmSub: document.getElementById('statNextAlarmSub'),
  statDelivery: document.getElementById('statDelivery'),
  statScheduleSub: document.getElementById('statScheduleSub'),

  // Keywords
  categoryTabs: document.getElementById('categoryTabs'),
  keywordsTags: document.getElementById('keywordsTags'),
  addKeywordForm: document.getElementById('addKeywordForm'),
  addKeywordCategory: document.getElementById('addKeywordCategory'),
  newKeywordInput: document.getElementById('newKeywordInput'),
  newCategoryBtn: document.getElementById('newCategoryBtn'),
  resetKeywordsBtn: document.getElementById('resetKeywordsBtn'),
  categoryModal: document.getElementById('categoryModal'),
  categoryForm: document.getElementById('categoryForm'),
  newCategoryNameInput: document.getElementById('newCategoryNameInput'),
  newCategoryKeywordsInput: document.getElementById('newCategoryKeywordsInput'),
  categoryModalError: document.getElementById('categoryModalError'),
  closeCategoryModalBtn: document.getElementById('closeCategoryModalBtn'),
  cancelCategoryModalBtn: document.getElementById('cancelCategoryModalBtn'),
  saveCategoryBtn: document.getElementById('saveCategoryBtn'),

  // Feed
  searchInput: document.getElementById('searchInput'),
  feedCategorySelect: document.getElementById('feedCategorySelect'),
  refreshBtn: document.getElementById('refreshBtn'),
  resultsCount: document.getElementById('resultsCount'),
  articlesList: document.getElementById('articlesList'),

  // Alarms
  newAlarmBtn: document.getElementById('newAlarmBtn'),
  alarmsGrid: document.getElementById('alarmsGrid'),
  alarmModal: document.getElementById('alarmModal'),
  alarmModalTitle: document.getElementById('alarmModalTitle'),
  closeAlarmModalBtn: document.getElementById('closeAlarmModalBtn'),
  cancelAlarmModalBtn: document.getElementById('cancelAlarmModalBtn'),
  alarmForm: document.getElementById('alarmForm'),
  alarmLabelInput: document.getElementById('alarmLabelInput'),
  alarmTimeInput: document.getElementById('alarmTimeInput'),
  alarmTimezoneSelect: document.getElementById('alarmTimezoneSelect'),
  alarmCategorySelect: document.getElementById('alarmCategorySelect'),
  alarmDaysPicker: document.getElementById('alarmDaysPicker'),
  alarmDurationInput: document.getElementById('alarmDurationInput'),
  alarmNewsCountInput: document.getElementById('alarmNewsCountInput'),
  alarmMinScoreInput: document.getElementById('alarmMinScoreInput'),
  alarmLookbackInput: document.getElementById('alarmLookbackInput'),
  alarmCustomKeywordsInput: document.getElementById('alarmCustomKeywordsInput'),
  alarmAutoEmailInput: document.getElementById('alarmAutoEmailInput'),
  alarmAutoSheetInput: document.getElementById('alarmAutoSheetInput'),
  saveAlarmBtn: document.getElementById('saveAlarmBtn'),

  // Sheet Modal
  sheetModal: document.getElementById('sheetModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  doneModalBtn: document.getElementById('doneModalBtn'),
  oauthSheetBox: document.getElementById('oauthSheetBox'),
  connectGoogleBox: document.getElementById('connectGoogleBox'),
  autoCreateSheetBtn: document.getElementById('autoCreateSheetBtn'),
  targetSheetUrlInput: document.getElementById('targetSheetUrlInput'),
  saveSheetUrlBtn: document.getElementById('saveSheetUrlBtn'),
  serviceEmailInput: document.getElementById('serviceEmailInput'),
  copyEmailBtn: document.getElementById('copyEmailBtn'),
  modalSheetLink: document.getElementById('modalSheetLink'),
  modalAlert: document.getElementById('modalAlert'),
  verifySheetBtn: document.getElementById('verifySheetBtn'),

  toast: document.getElementById('toast')
};

function showToast(text) {
  el.toast.textContent = text;
  el.toast.style.display = 'block';
  setTimeout(() => {
    el.toast.style.display = 'none';
  }, 4000);
}

function handleUnauthorized(res) {
  if (res.status === 401) {
    window.location.href = '/login.html';
    return true;
  }
  return false;
}

function format12Hour(hhmm = '08:00') {
  const [hStr, mStr] = String(hhmm).split(':');
  const h = Number(hStr) || 0;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, '0')}:${mStr || '00'} ${period}`;
}

function formatDaysLabel(daysOfWeek) {
  if (!daysOfWeek || daysOfWeek === '*') return 'Every Day';
  if (daysOfWeek === '1,2,3,4,5') return 'Mon – Fri';
  if (daysOfWeek === '0,6') return 'Weekends';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return daysOfWeek.split(',').map(d => names[Number(d)] || d).join(', ');
}

function switchWorkspaceTab(tabName) {
  state.activeTab = tabName;
  el.workspaceTabs.forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  el.tabFeed.style.display = tabName === 'feed' ? 'flex' : 'none';
  el.tabAlarms.style.display = tabName === 'alarms' ? 'flex' : 'none';
  el.tabKeywords.style.display = tabName === 'keywords' ? 'flex' : 'none';
}

function updateDashboardStats() {
  if (el.statKeywords) {
    const totalKw = (state.config.categories || []).reduce((acc, c) => acc + (c.keywords?.length || 0), 0);
    el.statKeywords.textContent = String(totalKw);
  }
  if (el.statArticles) {
    el.statArticles.textContent = String(state.status.totalStored ?? state.articles.length ?? 0);
  }

  const activeAlarms = (state.schedules || []).filter(s => s.enabled);
  if (el.activeAlarmsBadge) {
    el.activeAlarmsBadge.textContent = `${activeAlarms.length}`;
  }
  if (el.statNextAlarm && el.statNextAlarmSub) {
    if (activeAlarms.length > 0) {
      const next = activeAlarms[0];
      el.statNextAlarm.textContent = format12Hour(next.timeHhmm);
      const daysTxt = next.durationDays ? `${next.daysRemaining}d left` : 'Ongoing';
      el.statNextAlarmSub.textContent = `${next.category === 'All' ? 'All News' : next.category} • ${next.newsCount} news • ${daysTxt}`;
    } else {
      el.statNextAlarm.textContent = 'Not set';
      el.statNextAlarmSub.textContent = 'Create an alarm in Scheduled Alarms';
    }
  }

  if (el.statDelivery) {
    const channels = [];
    if (state.config.autoEmail !== false) channels.push('Gmail');
    if (state.config.autoSheet !== false) channels.push('Sheet');
    el.statDelivery.textContent = channels.length ? channels.join(' & ') : 'Dashboard Only';
  }
  if (el.statScheduleSub && state.status.schedule) {
    el.statScheduleSub.textContent = `${activeAlarms.length} active personal alarm${activeAlarms.length === 1 ? '' : 's'}`;
  }
}

// --- Auth & Status ---
async function fetchMeAndStatus() {
  try {
    const res = await fetch('/api/status');
    if (handleUnauthorized(res)) return false;
    const data = await res.json();
    state.status = data;
    state.user = data.user;
    if (Array.isArray(data.schedules)) {
      state.schedules = data.schedules;
      renderAlarms();
    }

    if (data.user) {
      el.userEmailBadge.textContent = `${data.user.name} (${data.user.email})`;
    }

    el.queueCount.textContent = data.queueCount || 0;

    if (data.sheetsConnected && data.sheetUrl) {
      el.sheetDot.className = 'status-dot online';
      el.sheetStatusText.textContent = 'My Sheet: Connected';
      el.sheetLink.style.display = 'inline';
      el.sheetLink.href = data.sheetUrl;
      el.modalSheetLink.href = data.sheetUrl;
      el.modalSheetLink.textContent = data.sheetUrl;
    } else {
      el.sheetDot.className = 'status-dot warning';
      el.sheetStatusText.textContent = 'My Sheet: Setup';
      el.sheetLink.style.display = 'none';
      el.modalSheetLink.href = '#';
      el.modalSheetLink.textContent = 'Not linked yet';
    }

    el.serviceEmailInput.value = data.serviceAccount || '';

    if (data.user?.hasGoogleSheetToken) {
      el.oauthSheetBox.style.display = 'flex';
      el.connectGoogleBox.style.display = 'none';
    } else if (data.googleOAuthEnabled) {
      el.oauthSheetBox.style.display = 'none';
      el.connectGoogleBox.style.display = 'flex';
    } else {
      el.oauthSheetBox.style.display = 'none';
      el.connectGoogleBox.style.display = 'none';
    }

    updateDashboardStats();
    return true;
  } catch (err) {
    console.warn('Status error:', err.message);
    return true;
  }
}

// --- Keywords & Parameters API ---
function applyPreferencesToInputs() {
  el.newsCountInput.value = state.config.newsCount || 10;
  el.minScoreInput.value = state.config.minScore ?? 75;
  el.lookbackHoursInput.value = state.config.lookbackHours || 72;
  el.autoEmailInput.checked = state.config.autoEmail !== false;
  el.autoSheetInput.checked = state.config.autoSheet !== false;
  updateDashboardStats();
}

function readParametersFromInputs() {
  const parsedCount = Number(el.newsCountInput.value);
  const parsedScore = Number(el.minScoreInput.value);
  const parsedLookback = Number(el.lookbackHoursInput.value);
  return {
    newsCount: Number.isFinite(parsedCount) && parsedCount > 0 ? Math.max(1, Math.min(50, Math.round(parsedCount))) : 10,
    minScore: el.minScoreInput.value.trim() !== '' && Number.isFinite(parsedScore) ? Math.max(0, Math.min(100, Math.round(parsedScore))) : 75,
    lookbackHours: Number.isFinite(parsedLookback) && parsedLookback > 0 ? Math.max(6, Math.min(168, Math.round(parsedLookback))) : 72,
    autoEmail: el.autoEmailInput.checked,
    autoSheet: el.autoSheetInput.checked
  };
}

async function fetchKeywords() {
  try {
    const res = await fetch('/api/keywords');
    if (handleUnauthorized(res)) return;
    const data = await res.json();
    state.config = data;
    applyPreferencesToInputs();
    renderCategoryTabs();
    renderKeywordsTags();
    updateCategoryDropdowns();
  } catch (err) {
    showToast('Could not load keywords: ' + err.message);
  }
}

function cloneConfig(cfg) {
  return JSON.parse(JSON.stringify(cfg));
}

async function saveKeywords(extraParams = {}, successToast = 'Parameters & keywords saved') {
  const snapshot = cloneConfig(state.config);
  try {
    const payload = {
      ...state.config,
      ...readParametersFromInputs(),
      ...extraParams
    };
    const res = await fetch('/api/keywords', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (handleUnauthorized(res)) return false;
    const data = await res.json();
    if (res.ok && data.success) {
      state.config = data.config;
      applyPreferencesToInputs();
      renderCategoryTabs();
      renderKeywordsTags();
      updateCategoryDropdowns();
      if (successToast) showToast(successToast);
      return true;
    }
    state.config = snapshot;
    renderCategoryTabs();
    renderKeywordsTags();
    updateCategoryDropdowns();
    showToast(data.error || 'Failed to save');
    return false;
  } catch {
    state.config = snapshot;
    renderCategoryTabs();
    renderKeywordsTags();
    updateCategoryDropdowns();
    showToast('Failed to save parameters');
    return false;
  }
}

function openCategoryModal() {
  el.categoryModalError.style.display = 'none';
  el.newCategoryNameInput.value = '';
  el.newCategoryKeywordsInput.value = '';
  el.categoryModal.style.display = 'flex';
  setTimeout(() => el.newCategoryNameInput.focus(), 40);
}

function closeCategoryModal() {
  el.categoryModal.style.display = 'none';
}

async function deleteCurrentCategory() {
  if (state.activeCategoryTab === 'All') return;
  const cat = state.activeCategoryTab;
  if (!confirm(`Delete the "${cat}" category and all its keywords?`)) return;

  const prevTab = state.activeCategoryTab;
  state.config.categories = (state.config.categories || []).filter(c => c.name !== cat);
  state.activeCategoryTab = 'All';
  if (state.feedCategory === cat) {
    state.feedCategory = 'All';
  }
  renderCategoryTabs();
  renderKeywordsTags();
  updateCategoryDropdowns();

  const ok = await saveKeywords({}, `Category "${cat}" deleted`);
  if (!ok) {
    state.activeCategoryTab = prevTab;
    renderCategoryTabs();
    renderKeywordsTags();
    updateCategoryDropdowns();
  } else {
    await fetchArticles();
  }
}

function renderCategoryTabs() {
  const container = el.categoryTabs;
  container.innerHTML = '';

  const allBtn = document.createElement('button');
  allBtn.className = `cat-tab ${state.activeCategoryTab === 'All' ? 'active' : ''}`;
  allBtn.textContent = 'All Keywords';
  allBtn.addEventListener('click', () => {
    state.activeCategoryTab = 'All';
    renderCategoryTabs();
    renderKeywordsTags();
    updateCategoryDropdowns();
  });
  container.appendChild(allBtn);

  (state.config.categories || []).forEach(cat => {
    const btn = document.createElement('button');
    btn.className = `cat-tab ${state.activeCategoryTab === cat.name ? 'active' : ''}`;
    btn.textContent = `${cat.name} (${cat.keywords.length})`;
    btn.addEventListener('click', () => {
      state.activeCategoryTab = cat.name;
      renderCategoryTabs();
      renderKeywordsTags();
      updateCategoryDropdowns();
    });
    container.appendChild(btn);
  });

  const addTab = document.createElement('button');
  addTab.className = 'cat-tab';
  addTab.style.border = '1px dashed var(--border)';
  addTab.style.color = 'var(--text-muted)';
  addTab.textContent = '+ New Category';
  addTab.addEventListener('click', openCategoryModal);
  container.appendChild(addTab);
}

function renderKeywordsTags() {
  const container = el.keywordsTags;
  container.innerHTML = '';

  let keywordsToShow = [];
  if (state.activeCategoryTab === 'All') {
    (state.config.categories || []).forEach(c => {
      c.keywords.forEach(kw => keywordsToShow.push({ category: c.name, keyword: kw }));
    });
  } else {
    const cat = (state.config.categories || []).find(c => c.name === state.activeCategoryTab);
    if (cat) {
      cat.keywords.forEach(kw => keywordsToShow.push({ category: cat.name, keyword: kw }));
    }
  }

  keywordsToShow.forEach(({ category, keyword }) => {
    const pill = document.createElement('span');
    pill.className = 'tag-pill';
    pill.innerHTML = `
      <span>${escapeHtml(keyword)}</span>
      <button class="remove-x" title="Delete keyword">&times;</button>
    `;

    pill.querySelector('.remove-x').addEventListener('click', (e) => {
      e.stopPropagation();
      const catObj = (state.config.categories || []).find(c => c.name === category);
      if (catObj) {
        catObj.keywords = catObj.keywords.filter(k => k !== keyword);
        renderCategoryTabs();
        renderKeywordsTags();
        saveKeywords({}, `Removed "${keyword}"`);
      }
    });

    container.appendChild(pill);
  });

  if (keywordsToShow.length === 0) {
    container.innerHTML = '<span style="color: var(--text-muted); font-size: 0.8rem;">No keywords in this category. Type a keyword below to add.</span>';
  }

  if (state.activeCategoryTab !== 'All') {
    const delWrap = document.createElement('div');
    delWrap.style.width = '100%';
    delWrap.style.marginTop = '6px';
    delWrap.innerHTML = `<button type="button" class="btn-text" style="color: #EF4444; font-size: 0.76rem; cursor: pointer; text-decoration: underline;">Delete "${escapeHtml(state.activeCategoryTab)}" Category</button>`;
    delWrap.querySelector('button').addEventListener('click', deleteCurrentCategory);
    container.appendChild(delWrap);
  }
}

function updateCategoryDropdowns() {
  const prevAddCat = el.addKeywordCategory.value;
  el.addKeywordCategory.innerHTML = '';
  (state.config.categories || []).forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat.name;
    opt.textContent = cat.name;
    if (state.activeCategoryTab !== 'All' && cat.name === state.activeCategoryTab) {
      opt.selected = true;
    } else if (state.activeCategoryTab === 'All' && prevAddCat && cat.name === prevAddCat) {
      opt.selected = true;
    }
    el.addKeywordCategory.appendChild(opt);
  });

  const current = el.feedCategorySelect.value;
  el.feedCategorySelect.innerHTML = '<option value="All">All Categories</option>';
  (state.config.categories || []).forEach(cat => {
    const opt = document.createElement('option');
    opt.value = cat.name;
    opt.textContent = cat.name;
    if (cat.name === current) opt.selected = true;
    el.feedCategorySelect.appendChild(opt);
  });

  if (el.alarmCategorySelect) {
    const prevAlarmCat = el.alarmCategorySelect.value;
    el.alarmCategorySelect.innerHTML = '<option value="All">All Categories</option>';
    (state.config.categories || []).forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat.name;
      opt.textContent = cat.name;
      if (cat.name === prevAlarmCat) opt.selected = true;
      el.alarmCategorySelect.appendChild(opt);
    });
  }
}

// --- Scheduled Alarms API & UI ---
async function fetchSchedules() {
  try {
    const res = await fetch('/api/schedules');
    if (handleUnauthorized(res)) return;
    const data = await res.json();
    state.schedules = data.schedules || [];
    renderAlarms();
    updateDashboardStats();
  } catch {
    showToast('Failed to load scheduled alarms');
  }
}

function renderAlarms() {
  if (!el.alarmsGrid) return;
  const container = el.alarmsGrid;
  container.innerHTML = '';

  if (!state.schedules || state.schedules.length === 0) {
    container.innerHTML = `
      <div class="empty-msg" style="grid-column: 1 / -1;">
        <p style="font-weight: 600; color: var(--text);">No news alarms scheduled yet</p>
        <p style="margin-top: 4px;">Create your first alarm to automatically receive news on Gmail &amp; Google Sheets at your preferred time for any number of days.</p>
        <p style="margin-top: 12px;"><button type="button" id="emptyAlarmBtn" class="btn btn-primary btn-glow">+ Create First Alarm</button></p>
      </div>
    `;
    const btn = document.getElementById('emptyAlarmBtn');
    if (btn) btn.addEventListener('click', () => openAlarmModal());
    return;
  }

  state.schedules.forEach((sched, idx) => {
    const card = document.createElement('div');
    card.className = `alarm-card ${sched.enabled ? '' : 'alarm-disabled'}`;
    card.style.animationDelay = `${Math.min(idx * 50, 300)}ms`;

    const time12 = format12Hour(sched.timeHhmm);
    const repeatLabel = formatDaysLabel(sched.daysOfWeek);

    let progressHtml = '';
    if (sched.durationDays) {
      const pct = Math.min(100, Math.round((sched.runsCompleted / sched.durationDays) * 100));
      progressHtml = `
        <div class="alarm-progress-wrap">
          <div class="alarm-progress-meta">
            <span>Day ${sched.runsCompleted} of ${sched.durationDays}</span>
            <span>${sched.daysRemaining} day${sched.daysRemaining === 1 ? '' : 's'} left</span>
          </div>
          <div class="alarm-progress-bar">
            <div class="alarm-progress-fill" style="width: ${pct}%;"></div>
          </div>
        </div>
      `;
    } else {
      progressHtml = `
        <div class="alarm-progress-wrap">
          <div class="alarm-progress-meta">
            <span>Ongoing Daily Schedule</span>
            <span>${sched.runsCompleted} run${sched.runsCompleted === 1 ? '' : 's'}</span>
          </div>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="alarm-card-top">
        <div>
          <div class="alarm-time">${escapeHtml(time12)}</div>
          <div class="alarm-tz">${escapeHtml(sched.timezone)} • ${escapeHtml(repeatLabel)}</div>
        </div>
        <label class="switch" title="${sched.enabled ? 'Turn off alarm' : 'Turn on alarm'}">
          <input type="checkbox" class="alarm-toggle" ${sched.enabled ? 'checked' : ''}>
          <span class="slider"></span>
        </label>
      </div>

      <div class="alarm-title">${escapeHtml(sched.label)}</div>

      <div class="article-key-info">
        <span class="info-chip category">${escapeHtml(sched.category === 'All' ? 'All Domains' : sched.category)}</span>
        <span class="info-chip">${sched.newsCount} News</span>
        <span class="info-chip">Score ${sched.minScore}+</span>
        <span class="info-chip">${sched.lookbackHours}h</span>
        ${sched.autoEmail ? '<span class="info-chip status-ok">Gmail ✓</span>' : ''}
        ${sched.autoSheet ? '<span class="info-chip status-ok">Sheet ✓</span>' : ''}
      </div>

      ${sched.customKeywords ? `<div class="alarm-kw-note">Keywords: ${escapeHtml(sched.customKeywords)}</div>` : ''}

      ${progressHtml}

      <div class="alarm-status-line">
        ${sched.lastStatus
          ? `Last run (${escapeHtml(sched.lastRunDate || formatTimeAgo(sched.lastRunAt))}): <strong>${escapeHtml(sched.lastStatus)}</strong>`
          : 'Waiting for next scheduled trigger'}
      </div>

      <div class="alarm-actions">
        <button type="button" class="btn btn-outline alarm-run-btn">Run Now</button>
        <div class="alarm-actions-right">
          <button type="button" class="btn btn-ghost alarm-edit-btn">Edit</button>
          <button type="button" class="btn btn-ghost alarm-del-btn" style="color: #DC2626;">Delete</button>
        </div>
      </div>
    `;

    const toggleInput = card.querySelector('.alarm-toggle');
    toggleInput.addEventListener('change', async () => {
      const enabled = toggleInput.checked;
      try {
        const res = await fetch(`/api/schedules/${sched.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled })
        });
        if (handleUnauthorized(res)) return;
        const data = await res.json();
        if (data.success) {
          showToast(`Alarm "${sched.label}" turned ${enabled ? 'ON' : 'OFF'}`);
          await fetchSchedules();
        }
      } catch {
        showToast('Could not update alarm');
      }
    });

    const runBtn = card.querySelector('.alarm-run-btn');
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      runBtn.textContent = 'Running...';
      try {
        const res = await fetch(`/api/schedules/${sched.id}/run`, { method: 'POST' });
        if (handleUnauthorized(res)) return;
        const data = await res.json();
        if (data.success) {
          const emailNote = data.emailResult?.sent
            ? ' • Emailed'
            : data.emailResult?.error
              ? ` • Email error: ${data.emailResult.error}`
              : '';
          showToast(`"${sched.label}": Found ${data.acceptedCount} news${emailNote}`);
          await Promise.all([fetchSchedules(), fetchArticles(), fetchMeAndStatus()]);
        } else {
          showToast(data.error || 'Run failed');
        }
      } catch {
        showToast('Failed to run alarm');
      } finally {
        runBtn.disabled = false;
        runBtn.textContent = 'Run Now';
      }
    });

    card.querySelector('.alarm-edit-btn').addEventListener('click', () => openAlarmModal(sched));

    card.querySelector('.alarm-del-btn').addEventListener('click', async () => {
      if (!confirm(`Delete alarm "${sched.label}"?`)) return;
      try {
        const res = await fetch(`/api/schedules/${sched.id}`, { method: 'DELETE' });
        if (handleUnauthorized(res)) return;
        const data = await res.json();
        if (data.success) {
          showToast('Alarm deleted');
          await fetchSchedules();
        }
      } catch {
        showToast('Delete failed');
      }
    });

    container.appendChild(card);
  });
}

function setSelectedAlarmDays(daysStr) {
  const checkboxes = el.alarmDaysPicker.querySelectorAll('input[type="checkbox"]');
  const set = daysStr === '*' ? null : new Set(String(daysStr).split(',').map(s => s.trim()));
  checkboxes.forEach(cb => {
    cb.checked = set === null ? true : set.has(cb.value);
  });
}

function getSelectedAlarmDays() {
  const checkboxes = el.alarmDaysPicker.querySelectorAll('input[type="checkbox"]');
  const checked = [...checkboxes].filter(cb => cb.checked).map(cb => cb.value);
  if (checked.length === 0 || checked.length === 7) return '*';
  return checked.join(',');
}

function openAlarmModal(sched = null) {
  state.editingScheduleId = sched ? sched.id : null;
  el.alarmModalTitle.textContent = sched ? 'Edit News Alarm' : 'Create News Alarm';

  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
  if (![...el.alarmTimezoneSelect.options].some(o => o.value === browserTz)) {
    const opt = document.createElement('option');
    opt.value = browserTz;
    opt.textContent = browserTz;
    el.alarmTimezoneSelect.appendChild(opt);
  }

  el.alarmLabelInput.value = sched ? sched.label : 'Daily Industry Brief';
  el.alarmTimeInput.value = sched ? sched.timeHhmm : '08:00';
  el.alarmTimezoneSelect.value = sched ? sched.timezone : browserTz;
  el.alarmCategorySelect.value = sched ? sched.category : 'All';
  setSelectedAlarmDays(sched ? sched.daysOfWeek : '*');
  el.alarmDurationInput.value = sched && sched.durationDays ? String(sched.durationDays) : '';
  el.alarmNewsCountInput.value = sched ? sched.newsCount : (state.config.newsCount || 5);
  el.alarmMinScoreInput.value = sched ? sched.minScore : (state.config.minScore ?? 75);
  el.alarmLookbackInput.value = sched ? sched.lookbackHours : 24;
  el.alarmCustomKeywordsInput.value = sched ? (sched.customKeywords || '') : '';
  el.alarmAutoEmailInput.checked = sched ? sched.autoEmail : true;
  el.alarmAutoSheetInput.checked = sched ? sched.autoSheet : true;

  el.alarmModal.style.display = 'flex';
}

function closeAlarmModal() {
  el.alarmModal.style.display = 'none';
  state.editingScheduleId = null;
}

// --- Articles API ---
async function fetchArticles() {
  try {
    const params = new URLSearchParams();
    if (state.feedCategory && state.feedCategory !== 'All') {
      params.append('category', state.feedCategory);
    }
    if (state.searchQuery) {
      params.append('q', state.searchQuery);
    }
    params.append('minScore', String(state.config.minScore ?? 75));

    const res = await fetch(`/api/articles?${params.toString()}`);
    if (handleUnauthorized(res)) return;
    const data = await res.json();
    state.articles = data.articles || [];
    updateDashboardStats();
    renderArticles();
  } catch {
    showToast('Failed to load articles');
  }
}

function renderArticles() {
  const container = el.articlesList;
  container.innerHTML = '';

  const total = state.articles.length;
  el.resultsCount.textContent = `Showing ${total} article${total === 1 ? '' : 's'} for your account`;

  if (total === 0) {
    container.innerHTML = `
      <div class="empty-msg">
        <p>No articles found yet for your parameters.</p>
        <p style="margin-top: 8px;"><button id="emptyScanBtn" class="btn btn-secondary" style="margin: 8px auto;">Find Latest News</button></p>
      </div>
    `;
    const btn = document.getElementById('emptyScanBtn');
    if (btn) btn.addEventListener('click', triggerScan);
    return;
  }

  state.articles.forEach((item, idx) => {
    const a = item.article || item;
    const e = item.evaluation || {};

    const row = document.createElement('div');
    row.className = 'article-item';
    row.style.animationDelay = `${Math.min(idx * 45, 360)}ms`;

    const sourceName = a.source || 'News Source';
    const timeAgo = formatTimeAgo(a.publishedAt);
    const category = e.category || a.categoryHint || 'Industry News';
    const dealValue = e.dealValue && e.dealValue !== 'Not reported' ? e.dealValue : null;
    const location = e.location && e.location !== 'Not reported' ? e.location : null;
    const companies = e.companies && e.companies !== 'Unknown' ? e.companies : null;
    const score = e.score ?? 0;
    const scoreClass = score >= 85 ? 'score-high' : 'score-good';

    row.innerHTML = `
      <div class="article-top-row">
        <div class="article-byline">
          <span class="article-source">${escapeHtml(sourceName)}</span>
          <span>•</span>
          <span>${escapeHtml(timeAgo)}</span>
        </div>
        <span class="score-badge ${scoreClass}">AI Score ${score}/100</span>
      </div>

      <h3 class="article-headline">
        <a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(a.title)}</a>
      </h3>

      <p class="article-desc">${escapeHtml(e.summary || a.description || '')}</p>

      <div class="article-key-info">
        <span class="info-chip category">${escapeHtml(category)}</span>
        ${dealValue ? `<span class="info-chip deal">Value: ${escapeHtml(dealValue)}</span>` : ''}
        ${location ? `<span class="info-chip">Location: ${escapeHtml(location)}</span>` : ''}
        ${companies ? `<span class="info-chip">Company: ${escapeHtml(companies)}</span>` : ''}
        ${item.emailedAt ? '<span class="info-chip status-ok">Emailed ✓</span>' : ''}
        ${item.sheetSynced ? '<span class="info-chip status-ok">In My Sheet ✓</span>' : ''}
      </div>

      <div class="article-actions-row">
        <span></span>
        <button class="btn btn-outline save-sheet-btn">${item.sheetSynced ? '✓ Saved in Sheet' : 'Save to My Sheet'}</button>
      </div>
    `;

    const saveBtn = row.querySelector('.save-sheet-btn');
    if (item.sheetSynced) {
      saveBtn.style.color = 'var(--success)';
      saveBtn.style.borderColor = 'var(--success)';
    }

    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        const res = await fetch('/api/articles/push', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ item })
        });
        if (handleUnauthorized(res)) return;
        const resData = await res.json();
        if (resData.success) {
          saveBtn.textContent = '✓ Saved in Sheet';
          saveBtn.style.color = 'var(--success)';
          saveBtn.style.borderColor = 'var(--success)';
          showToast('Saved to your personal Google Sheet');
          await fetchMeAndStatus();
        } else {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save to My Sheet';
          showToast(resData.error || 'Failed to save');
        }
      } catch {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save to My Sheet';
        showToast('Error saving to sheet');
      }
    });

    container.appendChild(row);
  });
}

// --- Scan, Email & Sync ---
async function triggerScan() {
  const params = readParametersFromInputs();
  await saveKeywords(params);

  el.scanBtn.disabled = true;
  el.loadingBanner.style.display = 'flex';

  let scanCategory = null;
  if (state.feedCategory && state.feedCategory !== 'All') {
    scanCategory = state.feedCategory;
  } else if (state.activeCategoryTab && state.activeCategoryTab !== 'All') {
    scanCategory = state.activeCategoryTab;
  }

  el.loadingText.textContent = `Finding up to ${params.newsCount} news updates${scanCategory ? ` for ${scanCategory}` : ''}...`;

  try {
    const payload = { ...params };
    if (scanCategory) payload.category = scanCategory;

    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (handleUnauthorized(res)) return;
    const data = await res.json();

    if (data.success) {
      const parts = [`Found ${data.acceptedCount} news`];
      if (data.sheetsSynced > 0) parts.push(`${data.sheetsSynced} saved to Sheet`);
      if (data.emailResult?.sent) parts.push('emailed to Gmail');
      else if (data.emailResult?.error) parts.push(`Email failed: ${data.emailResult.error}`);
      showToast(parts.join(' • '));
      await Promise.all([fetchArticles(), fetchMeAndStatus()]);
    } else {
      showToast('Scan error: ' + (data.error || ''));
    }
  } catch {
    showToast('Failed to complete scan');
  } finally {
    el.scanBtn.disabled = false;
    el.loadingBanner.style.display = 'none';
  }
}

async function triggerEmailDigest() {
  el.emailNowBtn.disabled = true;
  el.emailNowBtn.textContent = 'Sending...';
  try {
    const params = readParametersFromInputs();
    const res = await fetch('/api/articles/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newsCount: params.newsCount })
    });
    if (handleUnauthorized(res)) return;
    const data = await res.json();
    if (data.success) {
      showToast(data.message);
      await fetchArticles();
    } else {
      showToast(data.error || 'Email failed');
    }
  } catch (err) {
    showToast('Email failed: ' + err.message);
  } finally {
    el.emailNowBtn.disabled = false;
    el.emailNowBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg><span>Email Me</span>`;
  }
}

async function triggerSync() {
  el.syncBtn.disabled = true;
  el.syncBtn.textContent = 'Syncing...';
  try {
    const res = await fetch('/api/sync', { method: 'POST' });
    if (handleUnauthorized(res)) return;
    const data = await res.json();
    if (data.success) {
      showToast(data.message);
      await Promise.all([fetchMeAndStatus(), fetchArticles()]);
    } else {
      showToast(data.error || 'Sync failed');
    }
  } catch (err) {
    showToast('Sync failed: ' + err.message);
  } finally {
    el.syncBtn.disabled = false;
    el.syncBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg><span>Sync (${state.status.queueCount || 0})</span>`;
  }
}

// --- Helpers ---
function formatTimeAgo(dateStr) {
  if (!dateStr) return 'Recently';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'Recently';
  const diffMs = Date.now() - d.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// --- Events ---
function setupEvents() {
  // Workspace tabs
  el.workspaceTabs.forEach(tab => {
    tab.addEventListener('click', () => switchWorkspaceTab(tab.dataset.tab));
  });

  el.saveParamsBtn.addEventListener('click', () => saveKeywords());

  el.addKeywordCategory.addEventListener('change', () => {
    if (state.activeCategoryTab !== 'All') {
      state.activeCategoryTab = el.addKeywordCategory.value;
      renderCategoryTabs();
      renderKeywordsTags();
    }
  });

  el.addKeywordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const catName = el.addKeywordCategory.value;
    const rawInput = el.newKeywordInput.value.trim();
    if (!rawInput) return;

    const catObj = (state.config.categories || []).find(c => c.name === catName);
    if (!catObj) {
      showToast('Please create a category first');
      openCategoryModal();
      return;
    }

    const incoming = rawInput.split(',').map(s => s.trim()).filter(Boolean);
    const existingLower = new Set(catObj.keywords.map(k => k.toLowerCase()));
    const added = [];
    for (const kw of incoming) {
      if (!existingLower.has(kw.toLowerCase())) {
        existingLower.add(kw.toLowerCase());
        catObj.keywords.push(kw);
        added.push(kw);
      }
    }

    if (added.length === 0) {
      showToast('Keyword already exists in this category');
      return;
    }

    el.newKeywordInput.value = '';
    renderCategoryTabs();
    renderKeywordsTags();
    await saveKeywords({}, `Added ${added.length} keyword${added.length === 1 ? '' : 's'} to ${catObj.name}`);
  });

  if (el.newCategoryBtn) {
    el.newCategoryBtn.addEventListener('click', openCategoryModal);
  }
  el.closeCategoryModalBtn.addEventListener('click', closeCategoryModal);
  el.cancelCategoryModalBtn.addEventListener('click', closeCategoryModal);

  el.categoryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.categoryModalError.style.display = 'none';

    const cleanName = el.newCategoryNameInput.value.trim();
    if (!cleanName || cleanName.toLowerCase() === 'all' || cleanName.toLowerCase() === 'all categories') {
      el.categoryModalError.textContent = 'Please enter a valid category name (cannot be empty or "All").';
      el.categoryModalError.style.display = 'block';
      return;
    }

    const initialKeywords = [...new Set(
      el.newCategoryKeywordsInput.value
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    )];

    const existing = (state.config.categories || []).find(
      c => c.name.toLowerCase() === cleanName.toLowerCase()
    );

    let toastMsg = `Category "${cleanName}" created`;
    if (existing) {
      const seenLower = new Set(existing.keywords.map(k => k.toLowerCase()));
      let mergedCount = 0;
      for (const kw of initialKeywords) {
        if (!seenLower.has(kw.toLowerCase())) {
          seenLower.add(kw.toLowerCase());
          existing.keywords.push(kw);
          mergedCount++;
        }
      }
      state.activeCategoryTab = existing.name;
      toastMsg = mergedCount > 0
        ? `Added ${mergedCount} keyword(s) to existing "${existing.name}"`
        : `Switched to existing category "${existing.name}"`;
    } else {
      if (!Array.isArray(state.config.categories)) state.config.categories = [];
      state.config.categories.push({ name: cleanName, keywords: initialKeywords });
      state.activeCategoryTab = cleanName;
      if (initialKeywords.length > 0) {
        toastMsg = `Category "${cleanName}" created with ${initialKeywords.length} keyword(s)`;
      }
    }

    el.saveCategoryBtn.disabled = true;
    el.saveCategoryBtn.textContent = 'Saving...';
    const ok = await saveKeywords({}, toastMsg);
    el.saveCategoryBtn.disabled = false;
    el.saveCategoryBtn.textContent = 'Create Category';

    if (ok) {
      closeCategoryModal();
    } else {
      el.categoryModalError.textContent = 'Could not save category. Please try again.';
      el.categoryModalError.style.display = 'block';
    }
  });

  el.resetKeywordsBtn.addEventListener('click', async () => {
    if (confirm('Reset your keywords back to default settings?')) {
      try {
        const res = await fetch('/api/keywords/reset', { method: 'POST' });
        if (handleUnauthorized(res)) return;
        const data = await res.json();
        if (data.success) {
          state.config = data.config;
          renderCategoryTabs();
          renderKeywordsTags();
          updateCategoryDropdowns();
          showToast('Keywords reset to defaults');
        }
      } catch {
        showToast('Reset failed');
      }
    }
  });

  el.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    fetchArticles();
  });

  el.feedCategorySelect.addEventListener('change', (e) => {
    state.feedCategory = e.target.value;
    fetchArticles();
  });

  el.refreshBtn.addEventListener('click', fetchArticles);
  el.scanBtn.addEventListener('click', triggerScan);
  el.emailNowBtn.addEventListener('click', triggerEmailDigest);
  el.syncBtn.addEventListener('click', triggerSync);

  el.logoutBtn.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login.html';
  });

  // Alarm Modal events
  el.newAlarmBtn.addEventListener('click', () => openAlarmModal());
  el.closeAlarmModalBtn.addEventListener('click', closeAlarmModal);
  el.cancelAlarmModalBtn.addEventListener('click', closeAlarmModal);

  document.querySelectorAll('#alarmModal .chip-btn[data-days]:not(.duration-preset)').forEach(btn => {
    btn.addEventListener('click', () => setSelectedAlarmDays(btn.dataset.days));
  });

  document.querySelectorAll('#alarmModal .duration-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      el.alarmDurationInput.value = btn.dataset.days;
    });
  });

  el.alarmForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.saveAlarmBtn.disabled = true;
    el.saveAlarmBtn.textContent = 'Saving...';

    const durVal = el.alarmDurationInput.value.trim();
    const payload = {
      label: el.alarmLabelInput.value.trim(),
      timeHhmm: el.alarmTimeInput.value,
      timezone: el.alarmTimezoneSelect.value,
      category: el.alarmCategorySelect.value,
      daysOfWeek: getSelectedAlarmDays(),
      durationDays: durVal === '' ? null : Number(durVal),
      newsCount: Number(el.alarmNewsCountInput.value) || 5,
      minScore: Number(el.alarmMinScoreInput.value) || 75,
      lookbackHours: Number(el.alarmLookbackInput.value) || 24,
      customKeywords: el.alarmCustomKeywordsInput.value.trim(),
      autoEmail: el.alarmAutoEmailInput.checked,
      autoSheet: el.alarmAutoSheetInput.checked
    };

    try {
      const isEdit = Boolean(state.editingScheduleId);
      const url = isEdit ? `/api/schedules/${state.editingScheduleId}` : '/api/schedules';
      const method = isEdit ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (handleUnauthorized(res)) return;
      const data = await res.json();
      if (data.success) {
        showToast(isEdit ? 'Alarm updated' : 'News alarm created!');
        closeAlarmModal();
        await fetchSchedules();
      } else {
        showToast(data.error || 'Could not save alarm');
      }
    } catch {
      showToast('Failed to save alarm');
    } finally {
      el.saveAlarmBtn.disabled = false;
      el.saveAlarmBtn.textContent = 'Save Alarm';
    }
  });

  // Sheet Modal events
  el.sheetsStatus.addEventListener('click', () => {
    el.targetSheetUrlInput.value = state.status.sheetUrl || '';
    el.modalAlert.style.display = 'none';
    el.sheetModal.style.display = 'flex';
  });

  const closeModal = () => { el.sheetModal.style.display = 'none'; };
  el.closeModalBtn.addEventListener('click', closeModal);
  el.doneModalBtn.addEventListener('click', closeModal);

  el.copyEmailBtn.addEventListener('click', () => {
    el.serviceEmailInput.select();
    navigator.clipboard.writeText(el.serviceEmailInput.value);
    el.copyEmailBtn.textContent = 'Copied';
    setTimeout(() => { el.copyEmailBtn.textContent = 'Copy Email'; }, 2000);
    showToast('Service account email copied');
  });

  el.autoCreateSheetBtn.addEventListener('click', async () => {
    el.autoCreateSheetBtn.disabled = true;
    el.autoCreateSheetBtn.textContent = 'Creating Sheet...';
    el.modalAlert.style.display = 'none';
    try {
      const res = await fetch('/api/sheet/create', { method: 'POST' });
      if (handleUnauthorized(res)) return;
      const data = await res.json();
      await fetchMeAndStatus();
      if (data.success) {
        el.targetSheetUrlInput.value = data.sheetUrl || '';
        el.modalAlert.style.display = 'block';
        el.modalAlert.style.background = '#DCFCE7';
        el.modalAlert.style.color = '#15803D';
        el.modalAlert.textContent = data.message;
        showToast('Personal Google Sheet created!');
      } else {
        el.modalAlert.style.display = 'block';
        el.modalAlert.style.background = '#FEE2E2';
        el.modalAlert.style.color = '#B91C1C';
        el.modalAlert.textContent = data.error || 'Could not create sheet';
      }
    } catch (err) {
      showToast('Failed to create sheet: ' + err.message);
    } finally {
      el.autoCreateSheetBtn.disabled = false;
      el.autoCreateSheetBtn.textContent = 'Auto-Create My Google Sheet';
    }
  });

  const updateSheetConfig = async () => {
    const url = el.targetSheetUrlInput.value.trim();
    if (!url) {
      showToast('Please enter a Google Sheet URL or ID');
      return;
    }
    el.verifySheetBtn.disabled = true;
    el.verifySheetBtn.textContent = 'Connecting & Syncing...';
    el.saveSheetUrlBtn.disabled = true;
    el.modalAlert.style.display = 'none';

    try {
      const res = await fetch('/api/sheet/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sheetUrl: url })
      });
      if (handleUnauthorized(res)) return;
      const data = await res.json();
      await Promise.all([fetchMeAndStatus(), fetchArticles()]);

      if (data.connected) {
        el.modalAlert.style.display = 'block';
        el.modalAlert.style.background = '#DCFCE7';
        el.modalAlert.style.color = '#15803D';
        el.modalAlert.textContent = data.message;
        showToast('Personal Google Sheet connected!');
      } else {
        el.modalAlert.style.display = 'block';
        el.modalAlert.style.background = '#FEE2E2';
        el.modalAlert.style.color = '#B91C1C';
        el.modalAlert.textContent = data.error || 'Access denied. Share the sheet with the service account email as Editor.';
      }
    } catch (err) {
      showToast('Error updating sheet: ' + err.message);
    } finally {
      el.verifySheetBtn.disabled = false;
      el.verifySheetBtn.textContent = 'Verify & Sync News';
      el.saveSheetUrlBtn.disabled = false;
    }
  };

  el.saveSheetUrlBtn.addEventListener('click', updateSheetConfig);
  el.verifySheetBtn.addEventListener('click', updateSheetConfig);
}

// --- Init ---
async function init() {
  const params = new URLSearchParams(window.location.search);
  const mailerParam = params.get('mailer');
  if (mailerParam) {
    window.history.replaceState({}, '', '/');
  }
  setupEvents();
  const ok = await fetchMeAndStatus();
  if (!ok) return;
  if (mailerParam === 'connected') {
    showToast('Gmail API HTTPS mailer connected!');
  } else if (mailerParam === 'wrong_account') {
    showToast('Please sign in with the bot sender Gmail (newsmonitor.isoftnix@gmail.com) for bot mailer.');
  }
  await fetchKeywords();
  await Promise.all([fetchArticles(), fetchSchedules()]);
  setInterval(fetchMeAndStatus, 30000);
}

document.addEventListener('DOMContentLoaded', init);
