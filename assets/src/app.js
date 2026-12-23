/**
 * Main UI controller for SXC Attendance Mini App.
 */
import {
  DAY_LABELS,
  DAY_SHORT,
  addDays,
  applyImportedRows,
  calcOverallStats,
  calcSubjectStats,
  createDefaultState,
  formatDateLong,
  getNextClassDayLabel,
  isDayLogged,
  loadState,
  markDayAll,
  parseDateKey,
  saveState,
  setPeriodStatus,
  syncReminders,
  syncSubjectsFromPortal,
  toDateKey,
} from './store.js';
import {
  fetchCaptchaBlobUrl,
  loadPortalForm,
  reloadSemestersForYear,
  submitPortalAttendance,
} from './portal.js';
import { extractMetaFromOcrText, parseAttendanceScreenshot, parseOcrOrPastedText } from './ocr.js';

const AG = window.AntiGem;

let state = loadState();
let currentTab = 'today';
let selectedDateKey = toDateKey(new Date());
let syncMode = 'portal'; // 'portal' | 'screenshot' | 'manual'

// Ephemeral state for Portal Sync & OCR Review
const portalUi = {
  loading: false,
  error: '',
  formState: null,
  captchaUrl: '',
  captchaText: '',
  previewResult: null,
};

const ocrUi = {
  busy: false,
  status: '',
  error: '',
  imageUrl: '',
  rows: null,
  meta: null,
  rawText: '',
  showPaste: false,
  pasteText: '',
};

const manualDraft = new Map();

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function statusColorHex(status) {
  if (status === 'safe') return '#16A34A';
  if (status === 'warning') return '#D97706';
  if (status === 'danger') return '#DC2626';
  return '#64748B';
}

function statusBadgeClass(status) {
  if (status === 'safe') return 'pct-safe';
  if (status === 'warning') return 'pct-warning';
  if (status === 'neutral') return 'pct-neutral';
  return 'pct-danger';
}

function statusAdviceClass(status) {
  if (status === 'safe') return 'advice-safe';
  if (status === 'warning') return 'advice-warning';
  if (status === 'neutral') return 'advice-neutral';
  return 'advice-danger';
}

function persistAndRender(alsoSyncReminders = false) {
  saveState(state);
  renderAll();
  if (alsoSyncReminders) {
    syncReminders(state).catch((e) => console.warn('Reminder sync failed:', e));
  }
}

function switchTab(tab, opts = {}) {
  currentTab = tab;
  if (opts.syncMode) syncMode = opts.syncMode;

  document.querySelectorAll('.ag-navbar-item').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.tab-view').forEach((sec) => {
    sec.classList.toggle('is-hidden', sec.id !== `view-${tab}`);
  });

  const titles = {
    today: ['Today', `College ${state.settings.collegeStart} – ${state.settings.collegeEnd}`],
    subjects: ['Subjects', `${state.settings.minPercent}% Mandatory • Safe Bunk Planner`],
    sync: ['Import & Update', 'Portal Sync, Screenshot OCR & Manual Entry'],
    options: ['Options', 'Morning Reminders & Rules'],
  };
  const [t, sub] = titles[tab] || titles.today;
  document.getElementById('appbar-title').textContent = t;
  document.getElementById('appbar-sub').textContent = sub;

  renderCurrentTab();
  if (tab === 'sync' && syncMode === 'portal' && !portalUi.formState && !portalUi.loading) {
    initPortalSession();
  }
}

function renderAll() {
  renderCurrentTab();
}

function renderCurrentTab() {
  if (currentTab === 'today') renderToday();
  else if (currentTab === 'subjects') renderSubjects();
  else if (currentTab === 'sync') renderSync();
  else if (currentTab === 'options') renderOptions();
}

/* ==================== TAB 1: TODAY ==================== */

function renderToday() {
  const container = document.getElementById('view-today');
  const todayKey = toDateKey(new Date());
  const isToday = selectedDateKey === todayKey;
  const dt = parseDateKey(selectedDateKey);
  const dow = dt.getDay();
  const periods = state.timetable[dow] || [];
  const dayLog = state.logs[selectedDateKey] || {};
  const logged = isDayLogged(state, selectedDateKey);

  const notifPerm = AG.permissions.query('notifications');
  const permCard =
    notifPerm !== 'granted'
      ? `
    <div class="ag-card ag-card-outlined" style="padding:12px 14px;">
      <div class="ag-row" style="justify-content:space-between;align-items:center;">
        <div style="flex:1;min-width:0;">
          <div style="font-weight:700;font-size:0.9rem;">Enable ${esc(state.settings.reminderTime)} Morning Reminder</div>
          <div class="ag-caption ag-muted">Get a daily prompt during your ${esc(state.settings.collegeStart)}–${esc(state.settings.collegeEnd)} college window.</div>
        </div>
        <button class="ag-btn ag-btn-sm" id="btn-grant-notif">Allow</button>
      </div>
    </div>`
      : '';

  const periodHtml =
    periods.length === 0
      ? `<div class="ag-card ag-card-filled ag-empty">
          <div class="ag-empty-title">No classes scheduled for ${esc(DAY_LABELS[dow])}</div>
          <p class="ag-muted">Tap "Edit Timetable" below if you have classes on this day.</p>
          <button class="ag-btn ag-btn-tonal" id="btn-open-timetable-empty">Edit ${esc(DAY_SHORT[dow])} Timetable</button>
        </div>`
      : periods
          .map((subId, idx) => {
            const sub = state.subjects.find((s) => s.id === subId);
            if (!sub) return '';
            const st = calcSubjectStats(sub, state.settings.minPercent);
            const entry = dayLog[idx];
            const cur = entry && (!entry.subjectId || entry.subjectId === subId) ? (entry.status || 'pending') : 'pending';
            const hint =
              st.status === 'neutral'
                ? 'No classes yet'
                : st.classesNeeded > 0
                ? `Need ${st.classesNeeded} in a row`
                : st.safeBunks > 0
                ? `${st.safeBunks} safe bunk${st.safeBunks > 1 ? 's' : ''}`
                : '0 safe bunks!';

            return `
          <div class="ag-card ag-card-filled period-card">
            <div class="period-num">${idx + 1}</div>
            <div class="period-info">
              <div class="period-name">${esc(sub.name)}</div>
              <div class="period-sub">${esc(sub.code)} • ${st.attended}/${st.delivered} (${st.pct.toFixed(1)}%) • ${esc(hint)}</div>
            </div>
            <div class="status-pills">
              <button class="status-pill ${cur === 'attended' ? 'is-attended' : ''}" data-period="${idx}" data-status="attended" title="Attended">✓</button>
              <button class="status-pill ${cur === 'missed' ? 'is-missed' : ''}" data-period="${idx}" data-status="missed" title="Missed">✕</button>
              <button class="status-pill ${cur === 'cancelled' ? 'is-cancelled' : ''}" data-period="${idx}" data-status="cancelled" title="Class Off">Off</button>
            </div>
          </div>`;
          })
          .join('');

  container.innerHTML = `
    ${permCard}
    <div class="ag-card ag-card-elevated" style="padding:12px 14px;">
      <div class="date-bar">
        <button class="ag-btn ag-btn-tonal ag-btn-sm" id="btn-prev-day">‹ Prev</button>
        <div class="date-center">
          <div class="date-title">${esc(formatDateLong(selectedDateKey))}</div>
          <div class="date-meta">
            ${isToday ? 'Today' : selectedDateKey} • ${periods.length} period${periods.length === 1 ? '' : 's'}
            ${periods.length > 0 ? (logged ? '• Logged ✓' : '• Pending') : ''}
          </div>
        </div>
        <button class="ag-btn ag-btn-tonal ag-btn-sm" id="btn-next-day">Next ›</button>
      </div>
    </div>

    ${
      periods.length > 0
        ? `<div class="quick-banner">
            <div class="quick-banner-head">
              <span class="quick-banner-title">Did you attend all periods ${isToday ? 'today' : 'on this day'}?</span>
              <button class="ag-btn ag-btn-text ag-btn-sm" id="btn-edit-timetable">Edit Timetable</button>
            </div>
            <div class="quick-actions">
              <button class="ag-btn" id="btn-mark-all-attended">Yes, Attended All</button>
              <button class="ag-btn ag-btn-outlined" id="btn-mark-all-missed">Didn't Go (Missed All)</button>
            </div>
          </div>`
        : ''
    }

    <div class="ag-stack">${periodHtml}</div>
  `;

  container.querySelector('#btn-grant-notif')?.addEventListener('click', requestNotificationPermissions);
  container.querySelector('#btn-prev-day')?.addEventListener('click', () => {
    selectedDateKey = addDays(selectedDateKey, -1);
    renderToday();
  });
  container.querySelector('#btn-next-day')?.addEventListener('click', () => {
    selectedDateKey = addDays(selectedDateKey, 1);
    renderToday();
  });
  container.querySelector('#btn-mark-all-attended')?.addEventListener('click', () => {
    markDayAll(state, selectedDateKey, 'attended');
    manualDraft.clear();
    AG.device.haptic('success');
    AG.ui.toast('Marked all periods attended');
    persistAndRender();
  });
  container.querySelector('#btn-mark-all-missed')?.addEventListener('click', () => {
    markDayAll(state, selectedDateKey, 'missed');
    manualDraft.clear();
    AG.device.haptic('warning');
    AG.ui.toast('Marked all periods missed');
    persistAndRender();
  });
  container.querySelector('#btn-edit-timetable')?.addEventListener('click', () => openTimetableSheet(dow));
  container.querySelector('#btn-open-timetable-empty')?.addEventListener('click', () => openTimetableSheet(dow));

  container.querySelectorAll('.status-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pIdx = Number(btn.dataset.period);
      const target = btn.dataset.status;
      const cur = (state.logs[selectedDateKey] || {})[pIdx]?.status || 'pending';
      const next = cur === target ? 'pending' : target;
      setPeriodStatus(state, selectedDateKey, pIdx, next);
      manualDraft.clear();
      AG.device.haptic('selection');
      persistAndRender();
    });
  });
}

/* ==================== TAB 2: SUBJECTS ==================== */

function renderSubjects() {
  const container = document.getElementById('view-subjects');
  const minPct = state.settings.minPercent || 75;
  const overall = calcOverallStats(state.subjects, minPct);
  const r = 38;
  const circ = 2 * Math.PI * r;
  const pctClamped = Math.min(100, Math.max(0, overall.pct));
  const dashOffset = circ * (1 - pctClamped / 100);
  const ringColor = statusColorHex(overall.status);

  const cardsHtml = state.subjects
    .map((sub) => {
      const st = calcSubjectStats(sub, minPct);
      const nextDay = getNextClassDayLabel(sub.id, state.timetable);
      const badgeCls = statusBadgeClass(st.status);
      const adviceCls = statusAdviceClass(st.status);
      const fillColor = statusColorHex(st.status);

      return `
      <div class="ag-card ag-card-filled subject-card">
        <div class="subject-head" data-detail-id="${esc(sub.id)}">
          <div class="subject-title-wrap">
            <div class="subject-name">${esc(sub.name)}</div>
            <div class="subject-code-row">
              <strong>${esc(sub.code)}</strong>
              <span>•</span>
              <span>${st.attended} / ${st.delivered} classes</span>
              <span>•</span>
              <span>Next: ${esc(nextDay)}</span>
            </div>
          </div>
          <span class="pct-badge ${badgeCls}">${st.pct.toFixed(1)}%</span>
        </div>

        <div class="meter-wrap">
          <div class="meter-fill" style="width:${Math.min(100, st.pct).toFixed(1)}%;background:${fillColor};"></div>
          <div class="meter-threshold" style="left:${minPct}%;" title="${minPct}% mandatory"></div>
        </div>

        <div class="advice-box ${adviceCls}">${esc(st.advice)}</div>

        <div class="subject-foot">
          <button class="ag-btn ag-btn-text ag-btn-sm" data-detail-id="${esc(sub.id)}">Monthly Details</button>
          <div class="subject-quick-btns">
            <button class="ag-btn ag-btn-tonal ag-btn-sm" data-quick-add="${esc(sub.id)}" data-type="attended">+1 Present</button>
            <button class="ag-btn ag-btn-outlined ag-btn-sm" data-quick-add="${esc(sub.id)}" data-type="missed">+1 Bunk</button>
          </div>
        </div>
      </div>`;
    })
    .join('');

  container.innerHTML = `
    <div class="ag-card ag-card-elevated hero-card">
      <div class="donut-wrap">
        <svg class="donut-svg" viewBox="0 0 96 96">
          <circle class="donut-track" cx="48" cy="48" r="${r}"></circle>
          <circle class="donut-fill" cx="48" cy="48" r="${r}" stroke="${ringColor}"
            stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}"></circle>
        </svg>
        <div class="donut-center">
          <span class="donut-pct">${overall.pct.toFixed(1)}%</span>
          <span class="donut-label">Overall</span>
        </div>
      </div>
      <div class="hero-stats">
        <div class="hero-headline">${overall.attended} of ${overall.delivered} attended</div>
        <div class="hero-line">${esc(overall.advice)}</div>
        <div class="hero-line">
          ${
            overall.dangerCount > 0
              ? `⚠ ${overall.dangerCount} subject${overall.dangerCount > 1 ? 's' : ''} below ${minPct}%`
              : overall.edgeCount > 0
              ? `⚡ ${overall.edgeCount} subject${overall.edgeCount > 1 ? 's' : ''} on ${minPct}% edge`
              : `✓ All subjects ≥ ${minPct}%`
          }
        </div>
        ${
          state.portal.asOnDate
            ? `<div class="ag-caption ag-muted">Portal snapshot: ${esc(state.portal.asOnDate)} • Roll ${esc(state.portal.rollNo)}</div>`
            : ''
        }
      </div>
    </div>

    <div class="ag-stack">${cardsHtml}</div>

    <div class="ag-card ag-card-outlined import-launcher">
      <div>
        <div style="font-weight:700;font-size:0.98rem;">Import & Manual Update</div>
        <div class="ag-caption ag-muted">Keep numbers synced with St. Xavier's portal or update manually anytime.</div>
      </div>
      <div class="import-grid">
        <button class="import-option-btn" data-open-sync="portal">
          <div>
            <strong>Portal Sync (Manual CAPTCHA)</strong>
            <span>Open SXC B.Com form, type the CAPTCHA yourself & auto-import all subjects</span>
          </div>
          <span>›</span>
        </button>
        <button class="import-option-btn" data-open-sync="screenshot">
          <div>
            <strong>Screenshot Upload (OCR)</strong>
            <span>Upload an AttendanceView screenshot to extract A/D counts & confirm</span>
          </div>
          <span>›</span>
        </button>
        <button class="import-option-btn" data-open-sync="manual">
          <div>
            <strong>Manual Entry</strong>
            <span>Edit Attended / Delivered counts per subject directly or add new subjects</span>
          </div>
          <span>›</span>
        </button>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-quick-add]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sub = state.subjects.find((s) => s.id === btn.dataset.quickAdd);
      if (!sub) return;
      sub.delivered += 1;
      if (btn.dataset.type === 'attended') {
        sub.attended += 1;
        AG.device.haptic('success');
      } else {
        AG.device.haptic('warning');
      }
      manualDraft.clear();
      persistAndRender();
    });
  });

  container.querySelectorAll('[data-detail-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const sub = state.subjects.find((s) => s.id === el.dataset.detailId);
      if (sub) openSubjectDetailSheet(sub);
    });
  });

  container.querySelectorAll('[data-open-sync]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab('sync', { syncMode: btn.dataset.openSync }));
  });
}

/* ==================== TAB 3: IMPORT & MANUAL UPDATE ==================== */

function renderSync() {
  const container = document.getElementById('view-sync');

  const switcher = `
    <div class="ag-segmented">
      <button class="${syncMode === 'portal' ? 'is-selected' : ''}" data-mode="portal">Portal Sync</button>
      <button class="${syncMode === 'screenshot' ? 'is-selected' : ''}" data-mode="screenshot">Screenshot</button>
      <button class="${syncMode === 'manual' ? 'is-selected' : ''}" data-mode="manual">Manual</button>
    </div>
  `;

  let bodyHtml = '';
  if (syncMode === 'portal') bodyHtml = renderPortalSyncBody();
  else if (syncMode === 'screenshot') bodyHtml = renderScreenshotBody();
  else bodyHtml = renderManualBody();

  container.innerHTML = `${switcher}${bodyHtml}`;

  container.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncMode = btn.dataset.mode;
      renderSync();
      if (syncMode === 'portal' && !portalUi.formState && !portalUi.loading) {
        initPortalSession();
      }
    });
  });

  if (syncMode === 'portal') bindPortalEvents(container);
  else if (syncMode === 'screenshot') bindScreenshotEvents(container);
  else bindManualEvents(container);
}

function renderPortalSyncBody() {
  const p = state.portal;
  const fs = portalUi.formState;

  const optHtml = (list, selectedVal, fallbackList = []) => {
    const items = list && list.length ? list : fallbackList.map((v) => ({ value: v, label: v }));
    return items
      .map((o) => `<option value="${esc(o.value)}" ${o.value === selectedVal ? 'selected' : ''}>${esc(o.label)}</option>`)
      .join('');
  };

  let previewHtml = '';
  if (portalUi.previewResult) {
    const res = portalUi.previewResult;
    const rowsHtml = res.subjects
      .map((r) => {
        const pct = r.delivered > 0 ? ((r.attended / r.delivered) * 100).toFixed(1) : '100.0';
        return `
        <div class="review-row" style="grid-template-columns:1fr auto;">
          <div>
            <div class="review-name">${esc(r.name)}</div>
            <div class="review-sub">${r.portalPerc != null ? `Portal: ${r.portalPerc}%` : ''}</div>
          </div>
          <div style="text-align:right;font-weight:700;">
            <div>${r.attended} / ${r.delivered}</div>
            <div class="review-sub">${pct}%</div>
          </div>
        </div>`;
      })
      .join('');

    previewHtml = `
      <div class="ag-card ag-card-elevated" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
        <div>
          <div style="font-weight:700;font-size:1rem;">Fetched Attendance (${esc(res.asOnDate || 'Latest')})</div>
          <div class="ag-caption ag-muted">${esc(res.studentName || p.studentName)} • Roll ${esc(res.rollNo || p.rollNo)}</div>
          <div class="ag-caption ag-muted" style="margin-top:4px;">Website is source of truth: applying replaces your subject list with these ${res.subjects.length} subjects.</div>
        </div>
        <div>${rowsHtml}</div>
        <div class="ag-row">
          <button class="ag-btn ag-grow" id="btn-apply-portal">Sync & Replace Subjects (${res.subjects.length})</button>
          <button class="ag-btn ag-btn-text" id="btn-discard-portal">Discard</button>
        </div>
      </div>`;
  }

  return `
    ${previewHtml}
    <div class="ag-card ag-card-filled" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
      <div>
        <div style="font-weight:700;font-size:0.98rem;">SXC Portal Sync</div>
        <div class="ag-caption ag-muted">Connects directly to online.sxccal.edu. Enter the CAPTCHA below yourself and tap Fetch.</div>
      </div>

      ${portalUi.error ? `<div class="advice-box advice-danger">${esc(portalUi.error)}</div>` : ''}

      <div class="form-grid-2">
        <div class="field-col">
          <label>Session</label>
          <select class="native-select" id="portal-session">${optHtml(fs?.sessions, p.session, ['2026-2027'])}</select>
        </div>
        <div class="field-col">
          <label>Stream</label>
          <select class="native-select" id="portal-stream">${optHtml(fs?.streams, p.stream, ['BCOM'])}</select>
        </div>
        <div class="field-col">
          <label>Current Year</label>
          <select class="native-select" id="portal-year">${optHtml(fs?.years, p.year, ['1', '2', '3', '4'])}</select>
        </div>
        <div class="field-col">
          <label>Semester</label>
          <select class="native-select" id="portal-semester">${optHtml(fs?.semesters, p.semester, ['Sem - I', 'Sem - II', 'Sem - III', 'Sem - IV', 'Sem - V', 'Sem - VI'])}</select>
        </div>
      </div>

      <div class="field-col">
        <label>Roll No</label>
        <input class="native-input" id="portal-roll" inputmode="numeric" value="${esc(p.rollNo)}" placeholder="e.g. 701">
      </div>

      <div class="field-col">
        <label>Enter the Word shown in CAPTCHA</label>
        <div class="captcha-row">
          <div class="captcha-img-box">
            ${
              portalUi.loading && !portalUi.captchaUrl
                ? '<span class="ag-spinner"></span>'
                : portalUi.captchaUrl
                ? `<img src="${esc(portalUi.captchaUrl)}" alt="CAPTCHA">`
                : '<span class="ag-caption ag-muted">Not loaded</span>'
            }
          </div>
          <button class="ag-btn ag-btn-tonal ag-btn-sm" id="btn-refresh-captcha" ${portalUi.loading ? 'disabled' : ''}>↻ Refresh</button>
        </div>
        <input class="native-input" id="portal-captcha" value="${esc(portalUi.captchaText)}" placeholder="Type CAPTCHA exactly (case-sensitive)" autocomplete="off" autocapitalize="none" style="margin-top:6px;">
      </div>

      <button class="ag-btn ag-btn-block" id="btn-fetch-portal" ${portalUi.loading ? 'disabled' : ''}>
        ${portalUi.loading ? 'Connecting to SXC Portal…' : 'Fetch Attendance from Portal'}
      </button>
    </div>
  `;
}

function bindPortalEvents(container) {
  const readFields = () => {
    state.portal.session = container.querySelector('#portal-session')?.value || state.portal.session;
    state.portal.stream = container.querySelector('#portal-stream')?.value || state.portal.stream;
    state.portal.year = container.querySelector('#portal-year')?.value || state.portal.year;
    state.portal.semester = container.querySelector('#portal-semester')?.value || state.portal.semester;
    state.portal.rollNo = container.querySelector('#portal-roll')?.value.trim() || state.portal.rollNo;
    portalUi.captchaText = container.querySelector('#portal-captcha')?.value || '';
  };

  container.querySelector('#portal-captcha')?.addEventListener('input', (e) => {
    portalUi.captchaText = e.target.value;
  });

  container.querySelector('#portal-roll')?.addEventListener('input', (e) => {
    state.portal.rollNo = e.target.value.trim();
    saveState(state);
  });

  ['#portal-session', '#portal-stream', '#portal-semester'].forEach((sel) => {
    container.querySelector(sel)?.addEventListener('change', () => {
      readFields();
      saveState(state);
    });
  });

  container.querySelector('#portal-year')?.addEventListener('change', async () => {
    readFields();
    if (!portalUi.formState) return initPortalSession();
    portalUi.loading = true;
    portalUi.error = '';
    renderSync();
    try {
      portalUi.formState = await reloadSemestersForYear(portalUi.formState, state.portal);
      if (portalUi.formState.semesters.length > 0) {
        const hasCur = portalUi.formState.semesters.some((s) => s.value === state.portal.semester);
        if (!hasCur) state.portal.semester = portalUi.formState.semesters[0].value;
      }
    } catch (e) {
      portalUi.error = e.message;
    } finally {
      portalUi.loading = false;
      renderSync();
    }
  });

  container.querySelector('#btn-refresh-captcha')?.addEventListener('click', () => {
    readFields();
    initPortalSession();
  });

  container.querySelector('#btn-fetch-portal')?.addEventListener('click', async () => {
    readFields();
    if (!state.portal.rollNo) {
      AG.ui.toast('Enter your Roll No');
      return;
    }
    if (!portalUi.captchaText.trim()) {
      AG.ui.toast('Enter the CAPTCHA shown in the image');
      return;
    }
    if (!portalUi.formState) {
      await initPortalSession();
      return;
    }

    portalUi.loading = true;
    portalUi.error = '';
    renderSync();

    try {
      const result = await submitPortalAttendance(portalUi.formState, {
        ...state.portal,
        captcha: portalUi.captchaText,
      });
      portalUi.previewResult = result;
      portalUi.captchaText = '';
      AG.device.haptic('success');
      AG.ui.toast(`Fetched ${result.subjects.length} subjects`);
    } catch (e) {
      portalUi.error = e.message || 'Portal fetch failed';
      portalUi.captchaText = '';
      if (e.formState) portalUi.formState = e.formState;
      try {
        if (portalUi.captchaUrl) URL.revokeObjectURL(portalUi.captchaUrl);
        portalUi.captchaUrl = await fetchCaptchaBlobUrl();
      } catch (_) {}
      AG.device.haptic('error');
    } finally {
      portalUi.loading = false;
      renderSync();
    }
  });

  container.querySelector('#btn-apply-portal')?.addEventListener('click', () => {
    const res = portalUi.previewResult;
    if (!res) return;
    const summary = syncSubjectsFromPortal(state, res.subjects, {
      asOnDate: res.asOnDate,
      studentName: res.studentName,
      rollNo: res.rollNo || state.portal.rollNo,
      session: state.portal.session,
      stream: res.stream || state.portal.stream,
      year: res.year || state.portal.year,
      semester: res.semester || state.portal.semester,
    });
    portalUi.previewResult = null;
    manualDraft.clear();
    saveState(state);
    AG.device.haptic('success');
    const extra = summary.removed > 0 ? ` (removed ${summary.removed} old)` : '';
    AG.ui.toast(`Synced ${summary.count} subjects from portal${extra}`);
    switchTab('subjects');
  });

  container.querySelector('#btn-discard-portal')?.addEventListener('click', () => {
    portalUi.previewResult = null;
    renderSync();
  });
}

async function initPortalSession() {
  const perm = await AG.permissions.request('network');
  if (perm !== 'granted') {
    portalUi.error = 'Allow network access to online.sxccal.edu to sync with the portal.';
    renderSync();
    return;
  }
  portalUi.loading = true;
  portalUi.error = '';
  if (portalUi.captchaUrl) {
    URL.revokeObjectURL(portalUi.captchaUrl);
    portalUi.captchaUrl = '';
  }
  renderSync();

  try {
    const { formState, captchaUrl } = await loadPortalForm(state.portal);
    portalUi.formState = formState;
    portalUi.captchaUrl = captchaUrl;
    if (formState.semesters.length > 0 && !formState.semesters.some((s) => s.value === state.portal.semester)) {
      state.portal.semester = formState.semesters[0].value;
    }
  } catch (e) {
    portalUi.error = e.message || 'Could not reach online.sxccal.edu';
  } finally {
    portalUi.loading = false;
    if (currentTab === 'sync' && syncMode === 'portal') renderSync();
  }
}

function renderScreenshotBody() {
  const reviewRows = ocrUi.rows && ocrUi.rows.length > 0
    ? ocrUi.rows
        .map(
          (r, i) => `
      <div class="review-row">
        <div>
          <input class="native-input" style="font-size:0.82rem;font-weight:700;padding:6px 8px;" data-ocr-name="${i}" value="${esc(r.name)}">
          <div class="review-sub">Detected from screenshot</div>
        </div>
        <input class="native-input num-box" type="number" min="0" data-ocr-idx="${i}" data-field="attended" value="${r.attended}">
        <input class="native-input num-box" type="number" min="0" data-ocr-idx="${i}" data-field="delivered" value="${r.delivered}">
      </div>`
        )
        .join('')
    : '';

  return `
    <div class="ag-card ag-card-filled" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
      <div>
        <div style="font-weight:700;font-size:0.98rem;">Upload Attendance Screenshot</div>
        <div class="ag-caption ag-muted">Pick a screenshot of AttendanceView.aspx. Offline OCR extracts A/D counts for review.</div>
      </div>

      ${ocrUi.error ? `<div class="advice-box advice-danger">${esc(ocrUi.error)}</div>` : ''}
      ${ocrUi.status ? `<div class="ag-caption" style="font-weight:600;">${esc(ocrUi.status)}</div>` : ''}

      <div class="ag-row">
        <button class="ag-btn ag-grow" id="btn-pick-screenshot" ${ocrUi.busy ? 'disabled' : ''}>
          ${ocrUi.busy ? 'Scanning Screenshot…' : 'Pick Screenshot'}
        </button>
        <button class="ag-btn ag-btn-tonal" id="btn-toggle-paste">Paste Text</button>
      </div>

      ${
        ocrUi.showPaste
          ? `<div class="field-col">
              <label>Paste copied table text from browser</label>
              <textarea class="native-textarea" id="paste-table-input" rows="4" placeholder="Paste rows copied from AttendanceView.aspx...">${esc(ocrUi.pasteText)}</textarea>
              <button class="ag-btn ag-btn-tonal ag-btn-sm" id="btn-parse-paste" style="align-self:flex-end;margin-top:4px;">Extract Numbers</button>
            </div>`
          : ''
      }

      ${ocrUi.imageUrl ? `<img class="preview-thumb" src="${esc(ocrUi.imageUrl)}" alt="Selected attendance screenshot">` : ''}
    </div>

    ${
      ocrUi.rows && ocrUi.rows.length > 0
        ? `<div class="ag-card ag-card-elevated" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
            <div class="ag-caption ag-muted">Website is source of truth: applying replaces your entire subject list with these ${ocrUi.rows.length} subjects.</div>
            <div style="display:grid;grid-template-columns:1fr 68px 68px;gap:8px;font-size:0.75rem;font-weight:700;color:var(--ag-on-surface-variant);">
              <span>Subject</span>
              <span style="text-align:center;">Attend</span>
              <span style="text-align:center;">Deliv</span>
            </div>
            <div>${reviewRows}</div>
            <div class="ag-row">
              <button class="ag-btn ag-grow" id="btn-apply-ocr">Sync & Replace Subjects (${ocrUi.rows.length})</button>
              <button class="ag-btn ag-btn-text" id="btn-clear-ocr">Clear</button>
            </div>
          </div>`
        : ''
    }
  `;
}

function bindScreenshotEvents(container) {
  container.querySelector('#btn-toggle-paste')?.addEventListener('click', () => {
    ocrUi.showPaste = !ocrUi.showPaste;
    renderSync();
  });

  container.querySelector('#paste-table-input')?.addEventListener('input', (e) => {
    ocrUi.pasteText = e.target.value;
  });

  container.querySelector('#btn-parse-paste')?.addEventListener('click', () => {
    if (!ocrUi.pasteText.trim()) {
      AG.ui.toast('Paste some table text first');
      return;
    }
    ocrUi.rows = parseOcrOrPastedText(ocrUi.pasteText, state.subjects);
    ocrUi.meta = extractMetaFromOcrText(ocrUi.pasteText);
    if (ocrUi.rows.length === 0) {
      ocrUi.error = 'No subject attendance rows detected in pasted text. Copy the full AttendanceView table and try again.';
      ocrUi.status = '';
    } else {
      ocrUi.status = `Detected ${ocrUi.rows.length} subjects — verify names/numbers and tap Sync & Replace.`;
      ocrUi.error = '';
    }
    renderSync();
  });

  container.querySelector('#btn-pick-screenshot')?.addEventListener('click', async () => {
    try {
      const picked = await AG.fs.pick({ accept: 'image/*', multiple: false });
      if (!picked || picked.length === 0) return;
      const url = AG.fs.url(picked[0].path);
      ocrUi.imageUrl = url;
      ocrUi.busy = true;
      ocrUi.error = '';
      ocrUi.status = 'Loading offline OCR engine…';
      renderSync();

      const res = await parseAttendanceScreenshot(url, state.subjects, (msg) => {
        ocrUi.status = msg;
        const cap = container.querySelector('.ag-caption[style*="font-weight:600"]');
        if (cap) cap.textContent = msg;
      });
      ocrUi.rows = res.rows;
      ocrUi.meta = res.meta || null;
      ocrUi.rawText = res.rawText;
      if (res.rows.length === 0) {
        ocrUi.error = 'Could not detect subject rows from this screenshot. Try Portal Sync or crop tighter around the table.';
        ocrUi.status = '';
      } else {
        ocrUi.status = `Detected ${res.rows.length} subjects — verify names & A/D counts, then tap Sync & Replace.`;
      }
      AG.device.haptic(res.rows.length > 0 ? 'success' : 'warning');
    } catch (e) {
      ocrUi.error = e.message || 'Could not read screenshot';
      ocrUi.status = '';
      AG.device.haptic('error');
    } finally {
      ocrUi.busy = false;
      renderSync();
    }
  });

  container.querySelectorAll('[data-ocr-name]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.ocrName);
      if (ocrUi.rows && ocrUi.rows[idx]) {
        ocrUi.rows[idx].name = inp.value;
      }
    });
  });

  container.querySelectorAll('[data-ocr-idx]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.ocrIdx);
      const field = inp.dataset.field;
      if (ocrUi.rows && ocrUi.rows[idx]) {
        ocrUi.rows[idx][field] = Math.max(0, parseInt(inp.value, 10) || 0);
      }
    });
  });

  container.querySelector('#btn-apply-ocr')?.addEventListener('click', () => {
    if (!ocrUi.rows || ocrUi.rows.length === 0) return;
    const summary = syncSubjectsFromPortal(state, ocrUi.rows, ocrUi.meta || {});
    ocrUi.rows = null;
    ocrUi.meta = null;
    ocrUi.status = '';
    manualDraft.clear();
    saveState(state);
    AG.device.haptic('success');
    const extra = summary.removed > 0 ? ` (removed ${summary.removed} old)` : '';
    AG.ui.toast(`Synced ${summary.count} subjects${extra}`);
    switchTab('subjects');
  });

  container.querySelector('#btn-clear-ocr')?.addEventListener('click', () => {
    ocrUi.rows = null;
    ocrUi.meta = null;
    ocrUi.imageUrl = '';
    ocrUi.status = '';
    ocrUi.error = '';
    renderSync();
  });
}

function renderManualBody() {
  for (const s of state.subjects) {
    if (!manualDraft.has(s.id)) {
      manualDraft.set(s.id, { attended: s.attended, delivered: s.delivered });
    }
  }

  const rowsHtml = state.subjects
    .map((s) => {
      const d = manualDraft.get(s.id) || { attended: s.attended, delivered: s.delivered };
      const st = calcSubjectStats(d, state.settings.minPercent);
      return `
      <div class="review-row">
        <div>
          <div class="review-name">${esc(s.name)}</div>
          <div class="review-sub" data-manual-preview="${esc(s.id)}">${esc(s.code)} • ${st.pct.toFixed(1)}% • ${st.classesNeeded > 0 ? `Need ${st.classesNeeded}` : `${st.safeBunks} safe`}</div>
        </div>
        <input class="native-input num-box" type="number" min="0" data-manual-id="${esc(s.id)}" data-field="attended" value="${d.attended}">
        <input class="native-input num-box" type="number" min="0" data-manual-id="${esc(s.id)}" data-field="delivered" value="${d.delivered}">
      </div>`;
    })
    .join('');

  return `
    <div class="ag-card ag-card-filled" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
      <div class="ag-row" style="justify-content:space-between;align-items:center;">
        <div>
          <div style="font-weight:700;font-size:0.98rem;">Manual Attendance Entry</div>
          <div class="ag-caption ag-muted">Edit Attended & Delivered counts directly.</div>
        </div>
        <button class="ag-btn ag-btn-tonal ag-btn-sm" id="btn-add-subject">+ Subject</button>
      </div>

      <div style="display:grid;grid-template-columns:1fr 68px 68px;gap:8px;font-size:0.75rem;font-weight:700;color:var(--ag-on-surface-variant);">
        <span>Subject</span>
        <span style="text-align:center;">Attend</span>
        <span style="text-align:center;">Deliv</span>
      </div>

      <div>${rowsHtml}</div>

      <button class="ag-btn ag-btn-block" id="btn-save-manual">Save Manual Counts</button>
    </div>
  `;
}

function bindManualEvents(container) {
  container.querySelectorAll('[data-manual-id]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const id = inp.dataset.manualId;
      const field = inp.dataset.field;
      const cur = manualDraft.get(id) || { attended: 0, delivered: 0 };
      cur[field] = Math.max(0, parseInt(inp.value, 10) || 0);
      manualDraft.set(id, cur);

      const sub = state.subjects.find((s) => s.id === id);
      const prevEl = container.querySelector(`[data-manual-preview="${CSS.escape(id)}"]`);
      if (sub && prevEl) {
        const st = calcSubjectStats(cur, state.settings.minPercent);
        prevEl.textContent = `${sub.code} • ${st.pct.toFixed(1)}% • ${st.classesNeeded > 0 ? `Need ${st.classesNeeded}` : `${st.safeBunks} safe`}`;
      }
    });
  });

  container.querySelector('#btn-save-manual')?.addEventListener('click', () => {
    for (const s of state.subjects) {
      const d = manualDraft.get(s.id);
      if (!d) continue;
      s.attended = Math.max(0, d.attended);
      s.delivered = Math.max(s.attended, d.delivered);
    }
    manualDraft.clear();
    saveState(state);
    AG.device.haptic('success');
    AG.ui.toast('Saved manual counts');
    switchTab('subjects');
  });

  container.querySelector('#btn-add-subject')?.addEventListener('click', async () => {
    const name = await AG.ui.prompt({ title: 'Add Subject', placeholder: 'e.g. FINANCIAL ACCOUNTING - 2' });
    if (!name || !name.trim()) return;
    const code = await AG.ui.prompt({ title: 'Short Code', value: name.trim().split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 5) });
    if (code === null) return;
    const id = 'sub_' + Date.now().toString(36);
    state.subjects.push({
      id,
      code: (code || 'SUB').toUpperCase(),
      name: name.trim().toUpperCase(),
      attended: 0,
      delivered: 0,
      months: {},
    });
    saveState(state);
    renderSync();
  });
}

/* ==================== TAB 4: OPTIONS ==================== */

function renderOptions() {
  const container = document.getElementById('view-options');
  const s = state.settings;
  const notifPerm = AG.permissions.query('notifications');
  const bgPerm = AG.permissions.query('background');

  const dayChips = DAY_SHORT.map((lbl, idx) => {
    const active = (s.activeDays || []).includes(idx);
    return `<button class="ag-chip ${active ? 'is-selected' : ''}" data-active-day="${idx}">${lbl}</button>`;
  }).join('');

  container.innerHTML = `
    <div class="ag-card ag-card-filled" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
      <div style="font-weight:700;font-size:0.98rem;">College Window & Reminders</div>

      ${
        notifPerm !== 'granted' || bgPerm !== 'granted'
          ? `<div class="advice-box advice-warning" style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <span>Permissions needed: Notifications (${notifPerm}), Background (${bgPerm})</span>
              <button class="ag-btn ag-btn-sm" id="btn-grant-all-perms">Grant</button>
            </div>`
          : ''
      }

      <div class="ag-row" style="justify-content:space-between;align-items:center;">
        <div>
          <div style="font-weight:600;">Daily Morning Reminder</div>
          <div class="ag-caption ag-muted">Prompts you during college (8:00–8:30 AM recommended)</div>
        </div>
        <input type="checkbox" class="ag-switch" id="opt-rem-enabled" ${s.reminderEnabled ? 'checked' : ''}>
      </div>

      <div class="ag-row" style="justify-content:space-between;align-items:center;">
        <div>
          <div style="font-weight:600;">Morning Reminder Time</div>
          <div class="ag-caption ag-muted">College span: ${esc(s.collegeStart)} – ${esc(s.collegeEnd)}</div>
        </div>
        <button class="ag-btn ag-btn-tonal ag-btn-sm" id="btn-pick-rem-time">${esc(s.reminderTime)}</button>
      </div>

      <div class="ag-row" style="justify-content:space-between;align-items:center;">
        <div>
          <div style="font-weight:600;">${esc(s.followUpTime || '10:05')} Follow-up Check</div>
          <div class="ag-caption ag-muted">Notifies after college ends only if today is still unlogged</div>
        </div>
        <input type="checkbox" class="ag-switch" id="opt-followup-enabled" ${s.followUpEnabled ? 'checked' : ''}>
      </div>

      <div>
        <div class="ag-caption ag-muted" style="margin-bottom:6px;">College Days</div>
        <div class="day-chips-row">${dayChips}</div>
      </div>

      <button class="ag-btn ag-btn-tonal" id="btn-test-notif">Send Test Reminder Notification Now</button>
    </div>

    <div class="ag-card ag-card-filled" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
      <div style="font-weight:700;font-size:0.98rem;">Attendance Rules & Student Info</div>
      <div class="form-grid-2">
        <div class="field-col">
          <label>Mandatory % Target</label>
          <input class="native-input" id="opt-min-pct" type="number" min="1" max="99" value="${s.minPercent}">
        </div>
        <div class="field-col">
          <label>Roll No</label>
          <input class="native-input" id="opt-roll" value="${esc(state.portal.rollNo)}">
        </div>
      </div>
      <button class="ag-btn ag-btn-outlined" id="btn-open-timetable-opt">Configure Weekly Timetable</button>
      <button class="ag-btn ag-btn-danger ag-btn-text" id="btn-reset-baseline">Reset to 10/12/2026 Baseline</button>
    </div>
  `;

  container.querySelector('#btn-grant-all-perms')?.addEventListener('click', requestNotificationPermissions);

  container.querySelector('#opt-rem-enabled')?.addEventListener('change', (e) => {
    state.settings.reminderEnabled = e.target.checked;
    persistAndRender(true);
  });

  container.querySelector('#opt-followup-enabled')?.addEventListener('change', (e) => {
    state.settings.followUpEnabled = e.target.checked;
    persistAndRender(true);
  });

  container.querySelector('#btn-pick-rem-time')?.addEventListener('click', async () => {
    const picked = await AG.ui.pickTime({ value: state.settings.reminderTime });
    if (!picked) return;
    state.settings.reminderTime = picked;
    AG.ui.toast(`Morning reminder set for ${picked}`);
    persistAndRender(true);
  });

  container.querySelectorAll('[data-active-day]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const d = Number(chip.dataset.activeDay);
      const set = new Set(state.settings.activeDays || []);
      if (set.has(d)) set.delete(d);
      else set.add(d);
      state.settings.activeDays = [...set].sort((a, b) => a - b);
      persistAndRender(true);
    });
  });

  container.querySelector('#opt-min-pct')?.addEventListener('change', (e) => {
    const val = Math.min(99, Math.max(1, parseInt(e.target.value, 10) || 75));
    state.settings.minPercent = val;
    persistAndRender(false);
  });

  container.querySelector('#opt-roll')?.addEventListener('change', (e) => {
    state.portal.rollNo = e.target.value.trim();
    persistAndRender(false);
  });

  container.querySelector('#btn-open-timetable-opt')?.addEventListener('click', () => {
    openTimetableSheet(new Date().getDay() || 1);
  });

  container.querySelector('#btn-test-notif')?.addEventListener('click', async () => {
    if (await AG.permissions.request('notifications') !== 'granted') {
      AG.ui.toast('Notification permission is required');
      return;
    }
    await AG.permissions.request('background').catch(() => {});
    await AG.notify.channel({
      id: 'attendance-reminders',
      name: 'Daily Attendance Reminders',
      importance: 'high',
      sound: true,
    });
    await AG.notify.show({
      id: 'sxc-test-reminder',
      channel: 'attendance-reminders',
      title: 'Did you attend college today?',
      body: `College window ${state.settings.collegeStart}–${state.settings.collegeEnd}. Tap "Yes, All Periods" to mark all classes attended.`,
      actions: [
        { id: 'attended_all', title: 'Yes, All Periods', open: false },
        { id: 'missed_some', title: 'Missed Some', open: true },
        { id: 'missed_all', title: "Didn't Go", open: false },
      ],
    });
    AG.ui.toast('Test notification sent!');
  });

  container.querySelector('#btn-reset-baseline')?.addEventListener('click', async () => {
    const ok = await AG.ui.confirm({
      title: 'Reset to 10/12/2026 baseline?',
      message: 'Restores the 6 subjects from your screenshot and clears daily log history.',
      ok: 'Reset',
      destructive: true,
    });
    if (!ok) return;
    state = createDefaultState();
    manualDraft.clear();
    portalUi.previewResult = null;
    ocrUi.rows = null;
    persistAndRender(true);
    AG.ui.toast('Restored baseline');
  });
}

/* ==================== IN-PAGE SHEETS ==================== */

function openSheet(html) {
  document.getElementById('sheet-body').innerHTML = html;
  document.getElementById('sheet-scrim').classList.add('is-open');
  document.getElementById('modal-sheet').classList.add('is-open');
}

function closeSheet() {
  document.getElementById('sheet-scrim').classList.remove('is-open');
  document.getElementById('modal-sheet').classList.remove('is-open');
}

function openSubjectDetailSheet(sub) {
  const st = calcSubjectStats(sub, state.settings.minPercent);
  const monthEntries = Object.entries(sub.months || {});
  const monthRows = monthEntries.length
    ? monthEntries
        .map(([m, val]) => `<div class="ag-row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--ag-outline-variant);"><span>${esc(m)}</span><strong>${esc(val)}</strong></div>`)
        .join('')
    : '<div class="ag-muted ag-body-s">No monthly breakdown stored yet — sync from Portal to populate.</div>';

  openSheet(`
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div>
        <div style="font-weight:800;font-size:1.05rem;">${esc(sub.name)}</div>
        <div class="ag-caption ag-muted">${esc(sub.code)} • ${st.attended}/${st.delivered} (${st.pct.toFixed(2)}%)</div>
      </div>
      <div class="advice-box ${statusAdviceClass(st.status)}">
        ${esc(st.advice)}
      </div>
      <div>
        <div style="font-weight:700;margin-bottom:6px;">Monthly Breakdown</div>
        ${monthRows}
      </div>
      <button class="ag-btn ag-btn-tonal" id="sheet-close-btn">Close</button>
    </div>
  `);
  document.getElementById('sheet-close-btn').onclick = closeSheet;
}

function openTimetableSheet(initialDow) {
  let activeDow = initialDow;

  const renderSheet = () => {
    const periods = state.timetable[activeDow] || [];
    const dayBtns = [1, 2, 3, 4, 5, 6, 0]
      .map((d) => `<button class="ag-chip ${d === activeDow ? 'is-selected' : ''}" data-tt-day="${d}">${DAY_SHORT[d]}</button>`)
      .join('');

    const periodRows = periods.length
      ? periods
          .map((subId, idx) => {
            const opts = state.subjects
              .map((s) => `<option value="${esc(s.id)}" ${s.id === subId ? 'selected' : ''}>${esc(s.code)} — ${esc(s.name)}</option>`)
              .join('');
            return `
            <div class="ag-row" style="align-items:center;gap:8px;margin-bottom:8px;">
              <strong style="width:22px;">${idx + 1}.</strong>
              <select class="native-select ag-grow" data-tt-idx="${idx}">${opts}</select>
              <button class="ag-btn ag-btn-text ag-btn-sm" data-tt-del="${idx}">✕</button>
            </div>`;
          })
          .join('')
      : '<p class="ag-muted ag-body-s">No classes on this day.</p>';

    openSheet(`
      <div style="display:flex;flex-direction:column;gap:12px;">
        <div style="font-weight:800;font-size:1.05rem;">Weekly Timetable</div>
        <div class="day-chips-row">${dayBtns}</div>
        <div>${periodRows}</div>
        <div class="ag-row">
          <button class="ag-btn ag-btn-tonal ag-grow" id="tt-add-period">+ Add Period</button>
          <button class="ag-btn" id="tt-done">Done</button>
        </div>
      </div>
    `);

    document.querySelectorAll('[data-tt-day]').forEach((b) => {
      b.onclick = () => {
        activeDow = Number(b.dataset.ttDay);
        renderSheet();
      };
    });
    document.querySelectorAll('[data-tt-idx]').forEach((sel) => {
      sel.onchange = () => {
        state.timetable[activeDow][Number(sel.dataset.ttIdx)] = sel.value;
        saveState(state);
      };
    });
    document.querySelectorAll('[data-tt-del]').forEach((btn) => {
      btn.onclick = () => {
        const delIdx = Number(btn.dataset.ttDel);
        state.timetable[activeDow].splice(delIdx, 1);
        // Re-index logged period entries for dates matching activeDow so indices stay aligned.
        if (state.logs && typeof state.logs === 'object') {
          for (const dateKey of Object.keys(state.logs)) {
            if (parseDateKey(dateKey).getDay() !== activeDow) continue;
            const oldLog = state.logs[dateKey] || {};
            const nextLog = {};
            for (const [k, v] of Object.entries(oldLog)) {
              const i = Number(k);
              if (i < delIdx) nextLog[i] = v;
              else if (i > delIdx) nextLog[i - 1] = v;
            }
            if (Object.keys(nextLog).length > 0) state.logs[dateKey] = nextLog;
            else delete state.logs[dateKey];
          }
        }
        saveState(state);
        renderSheet();
      };
    });
    document.getElementById('tt-add-period').onclick = () => {
      if (!state.timetable[activeDow]) state.timetable[activeDow] = [];
      if (state.subjects[0]) state.timetable[activeDow].push(state.subjects[0].id);
      saveState(state);
      renderSheet();
    };
    document.getElementById('tt-done').onclick = () => {
      closeSheet();
      renderAll();
    };
  };

  renderSheet();
}

async function requestNotificationPermissions() {
  const n = await AG.permissions.request('notifications');
  const b = await AG.permissions.request('background');
  if (n === 'granted') {
    await syncReminders(state);
    AG.ui.toast(`Morning reminder active for ${state.settings.reminderTime}`);
  } else {
    AG.ui.toast('Notifications denied');
  }
  if (b !== 'granted') {
    console.warn('Background permission not granted; button actions will queue until app opens.');
  }
  renderAll();
}

/* ==================== GLOBAL EVENTS & BOOT ==================== */

document.querySelectorAll('.ag-navbar-item').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('btn-quick-sync').addEventListener('click', () => {
  switchTab('sync', { syncMode: 'portal' });
});

document.getElementById('sheet-scrim').addEventListener('click', closeSheet);

AG.onBack(() => {
  const sheet = document.getElementById('modal-sheet');
  if (sheet.classList.contains('is-open')) {
    closeSheet();
    return true;
  }
  if (currentTab !== 'today') {
    switchTab('today');
    return true;
  }
  return false;
});

AG.on('notification', (ev) => {
  if (!ev) return;
  if (ev.action === 'missed_some') {
    selectedDateKey = toDateKey(new Date());
    switchTab('today');
    return;
  }
  if (ev.action === 'attended_all' || ev.action === 'missed_all') {
    if (!ev.queued) {
      const todayKey = toDateKey(new Date());
      markDayAll(state, todayKey, ev.action === 'attended_all' ? 'attended' : 'missed');
      saveState(state);
      AG.notify.dismiss(ev.id).catch(() => {});
    } else {
      state = loadState();
    }
    AG.ui.toast(ev.action === 'attended_all' ? 'Marked all periods attended' : 'Marked absent today');
    renderAll();
  }
});

AG.on('storage', () => {
  state = loadState();
  renderAll();
});

AG.on('resume', () => {
  if (currentTab === 'sync') return; // preserve in-progress CAPTCHA / manual draft / OCR review
  state = loadState();
  renderAll();
});

// Boot
syncReminders(state).catch(() => {});
switchTab('today');
