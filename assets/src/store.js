/**
 * Core state store, 75% safe-bunk / recovery math, timetable helpers, and reminder scheduling.
 */
const AG = window.AntiGem;

export const STORAGE_KEYS = {
  STATE: 'sxc.attendance.state.v1',
};

export const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DEFAULT_SUBJECTS = [
  {
    id: 'bms',
    code: 'BMS',
    name: 'BUSINESS MATHEMATICS AND STATISTICS - 1',
    attended: 39,
    delivered: 50,
    months: { JULY: '15/19', AUGUST: '12/15', SEPTEMBER: '6/9', OCTOBER: '6/7' },
  },
  {
    id: 'cma2',
    code: 'CMA2',
    name: 'COST AND MANAGEMENT ACCOUNTING - 2',
    attended: 49,
    delivered: 58,
    months: { JULY: '11/14', AUGUST: '18/19', SEPTEMBER: '11/14', OCTOBER: '7/9', NOVEMBER: '2/2' },
  },
  {
    id: 'dtx',
    code: 'DTX',
    name: 'DIRECT TAXATION - 1',
    attended: 60,
    delivered: 74,
    months: { JULY: '16/21', AUGUST: '19/22', SEPTEMBER: '15/17', OCTOBER: '7/11', NOVEMBER: '3/3' },
  },
  {
    id: 'env',
    code: 'ENV',
    name: 'ENVIRONMENTAL EDUCATION - 1',
    attended: 10,
    delivered: 12,
    months: { JULY: '3/3', AUGUST: '4/4', SEPTEMBER: '2/3', OCTOBER: '1/2' },
  },
  {
    id: 'ieco',
    code: 'IECO',
    name: 'INDIAN ECONOMY',
    attended: 33,
    delivered: 41,
    months: { JULY: '11/13', AUGUST: '12/14', SEPTEMBER: '6/10', OCTOBER: '4/4' },
  },
  {
    id: 'itsb',
    code: 'ITSB',
    name: 'INFORMATION TECHNOLOGY SKILLS FOR BUSINESS',
    attended: 36,
    delivered: 48,
    months: { JULY: '14/16', AUGUST: '8/14', SEPTEMBER: '8/10', OCTOBER: '6/8' },
  },
];

export const DEFAULT_TIMETABLE = {
  0: [],
  1: ['bms', 'cma2', 'dtx', 'ieco'],
  2: ['bms', 'itsb', 'dtx', 'env'],
  3: ['cma2', 'ieco', 'itsb', 'bms'],
  4: ['cma2', 'cma2', 'dtx', 'dtx', 'dtx'],
  5: ['bms', 'ieco', 'itsb', 'cma2'],
  6: ['dtx', 'env', 'ieco'],
};

export function createDefaultState() {
  return {
    subjects: structuredClone(DEFAULT_SUBJECTS),
    timetable: structuredClone(DEFAULT_TIMETABLE),
    logs: {},
    portal: {
      session: '2026-2027',
      stream: 'BCOM',
      year: '2',
      semester: 'Sem - III',
      rollNo: '701',
      studentName: 'ANKIT SETH',
      lastSyncAt: null,
      asOnDate: '10/12/2026',
    },
    settings: {
      minPercent: 75,
      reminderEnabled: true,
      reminderTime: '08:15',
      followUpEnabled: true,
      followUpTime: '10:05',
      collegeStart: '06:00',
      collegeEnd: '10:00',
      activeDays: [1, 2, 3, 4, 5, 6],
    },
  };
}

export function loadState() {
  const saved = AG.storage.get(STORAGE_KEYS.STATE, null);
  if (!saved || !Array.isArray(saved.subjects)) {
    const fresh = createDefaultState();
    AG.storage.set(STORAGE_KEYS.STATE, fresh);
    return fresh;
  }
  const def = createDefaultState();
  return {
    subjects: saved.subjects,
    timetable: { ...def.timetable, ...(saved.timetable || {}) },
    logs: saved.logs || {},
    portal: { ...def.portal, ...(saved.portal || {}) },
    settings: { ...def.settings, ...(saved.settings || {}) },
  };
}

export function saveState(state) {
  AG.storage.set(STORAGE_KEYS.STATE, state);
}

export function toDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateKey, delta) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return toDateKey(dt);
}

export function parseDateKey(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function formatDateLong(dateKey) {
  const dt = parseDateKey(dateKey);
  return dt.toLocaleDateString('en-IN', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * Compute 75% (or custom minPercent) safe-bunk and recovery numbers.
 */
export function calcSubjectStats(subject, minPercent = 75) {
  const A = Math.max(0, Number(subject.attended) || 0);
  const D = Math.max(0, Number(subject.delivered) || 0);
  const R = Math.min(0.99, Math.max(0.01, (Number(minPercent) || 75) / 100));
  const pct = D > 0 ? (A / D) * 100 : 100;

  // Max future missed classes b such that A / (D + b) >= R
  const safeBunks = D === 0 ? 0 : Math.max(0, Math.floor((A - R * D) / R + 1e-9));

  // Min consecutive attended classes n such that (A + n) / (D + n) >= R
  const classesNeeded = pct + 1e-9 >= R * 100
    ? 0
    : Math.max(1, Math.ceil((R * D - A) / (1 - R) - 1e-9));

  // If currently safe with 0 bunks left, how many classes in a row to gain 1 safe bunk
  const classesToNextBuffer = safeBunks === 0 && pct + 1e-9 >= R * 100
    ? Math.max(1, Math.ceil((R * (D + 1) - A) / (1 - R) - 1e-9))
    : 0;

  let status = 'safe';
  let statusLabel = 'Safe';
  let advice = '';

  if (D === 0) {
    status = 'neutral';
    statusLabel = 'No data';
    advice = 'No classes recorded yet';
  } else if (classesNeeded > 0) {
    status = 'danger';
    statusLabel = 'Below ' + Math.round(R * 100) + '%';
    const nextPct = ((A + classesNeeded) / (D + classesNeeded)) * 100;
    advice = `Attend next ${classesNeeded} class${classesNeeded > 1 ? 'es' : ''} in a row (${A + classesNeeded}/${D + classesNeeded} = ${nextPct.toFixed(1)}%)`;
  } else if (safeBunks === 0) {
    status = 'warning';
    statusLabel = 'On edge';
    const ifMiss = (A / (D + 1)) * 100;
    advice = `0 safe bunks! Missing 1 drops to ${ifMiss.toFixed(1)}%. Attend ${classesToNextBuffer} for 1 safe bunk.`;
  } else {
    status = pct >= R * 100 + 5 ? 'safe' : 'warning';
    statusLabel = `${safeBunks} safe`;
    const afterBunkPct = (A / (D + safeBunks)) * 100;
    advice = `Can safely miss ${safeBunks} class${safeBunks > 1 ? 'es' : ''} (${A}/${D + safeBunks} = ${afterBunkPct.toFixed(1)}%)`;
  }

  return {
    attended: A,
    delivered: D,
    pct,
    safeBunks,
    classesNeeded,
    classesToNextBuffer,
    status,
    statusLabel,
    advice,
  };
}

export function calcOverallStats(subjects, minPercent = 75) {
  let attended = 0;
  let delivered = 0;
  let dangerCount = 0;
  let edgeCount = 0;
  let tightest = null;

  for (const s of subjects) {
    const st = calcSubjectStats(s, minPercent);
    attended += st.attended;
    delivered += st.delivered;
    if (st.status === 'danger') dangerCount += 1;
    else if (st.safeBunks === 0 && st.delivered > 0) edgeCount += 1;
    if (st.delivered > 0 && (!tightest || st.pct < tightest.pct)) {
      tightest = { subject: s, ...st };
    }
  }

  const base = calcSubjectStats({ attended, delivered }, minPercent);
  return {
    ...base,
    dangerCount,
    edgeCount,
    tightest,
  };
}

export function getNextClassDayLabel(subjectId, timetable, fromDate = new Date()) {
  const startDow = fromDate.getDay();
  for (let offset = 0; offset < 7; offset += 1) {
    const dow = (startDow + offset) % 7;
    const list = timetable[dow] || [];
    if (list.includes(subjectId)) {
      if (offset === 0) return 'Today';
      if (offset === 1) return 'Tomorrow';
      return DAY_LABELS[dow];
    }
  }
  return 'Not scheduled';
}

function statusContribution(status) {
  if (status === 'attended') return { a: 1, d: 1 };
  if (status === 'missed') return { a: 0, d: 1 };
  return { a: 0, d: 0 };
}

/**
 * Update a single period status and apply exact delta to the subject counters.
 */
export function setPeriodStatus(state, dateKey, periodIndex, newStatus) {
  const dt = parseDateKey(dateKey);
  const periods = state.timetable[dt.getDay()] || [];
  const subjectId = periods[periodIndex];
  if (!subjectId) return false;

  if (!state.logs[dateKey]) state.logs[dateKey] = {};
  const oldEntry = state.logs[dateKey][periodIndex];
  const oldStatus = oldEntry?.status || 'pending';
  if (oldStatus === newStatus) return false;

  const sub = state.subjects.find((s) => s.id === subjectId);
  if (sub) {
    const prev = statusContribution(oldStatus);
    const next = statusContribution(newStatus);
    sub.attended = Math.max(0, (Number(sub.attended) || 0) + (next.a - prev.a));
    sub.delivered = Math.max(0, (Number(sub.delivered) || 0) + (next.d - prev.d));
  }

  if (newStatus === 'pending') {
    delete state.logs[dateKey][periodIndex];
  } else {
    state.logs[dateKey][periodIndex] = { subjectId, status: newStatus, updatedAt: Date.now() };
  }
  return true;
}

/**
 * Bulk mark every period for a date as 'attended' or 'missed'.
 */
export function markDayAll(state, dateKey, targetStatus) {
  const dt = parseDateKey(dateKey);
  const periods = state.timetable[dt.getDay()] || [];
  let changed = 0;
  for (let i = 0; i < periods.length; i += 1) {
    if (setPeriodStatus(state, dateKey, i, targetStatus)) changed += 1;
  }
  return changed;
}

export function isDayLogged(state, dateKey) {
  const dt = parseDateKey(dateKey);
  const periods = state.timetable[dt.getDay()] || [];
  if (periods.length === 0) return true;
  const dayLog = state.logs[dateKey] || {};
  for (let i = 0; i < periods.length; i += 1) {
    const st = dayLog[i]?.status;
    if (!st || st === 'pending') return false;
  }
  return true;
}

/**
 * Fuzzy-match an imported subject name against existing subjects.
 */
export function findMatchingSubject(subjects, rawName) {
  const norm = (str) =>
    String(str || '')
      .toUpperCase()
      .replace(/[^A-Z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const target = norm(rawName);
  if (!target) return null;

  // Exact or code match
  for (const s of subjects) {
    if (norm(s.name) === target || norm(s.code) === target) return s;
  }
  // Substring or token overlap
  const targetTokens = new Set(target.split(' ').filter((w) => w.length > 2));
  let best = null;
  let bestScore = 0;
  for (const s of subjects) {
    const sNorm = norm(s.name);
    if (sNorm.includes(target) || target.includes(sNorm)) return s;
    const sTokens = sNorm.split(' ').filter((w) => w.length > 2);
    let hits = 0;
    for (const t of sTokens) {
      if (targetTokens.has(t)) hits += 1;
      else {
        // tolerate minor OCR typos (prefix match >= 4 chars)
        for (const tt of targetTokens) {
          if (t.length >= 4 && tt.length >= 4 && (t.startsWith(tt.slice(0, 4)) || tt.startsWith(t.slice(0, 4)))) {
            hits += 0.7;
            break;
          }
        }
      }
    }
    const score = hits / Math.max(1, sTokens.length);
    if (score > bestScore && score >= 0.45) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

export function makeCodeFromName(name) {
  const words = String(name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !['AND', 'OF', 'FOR', 'THE', 'IN'].includes(w));
  if (!words.length) return 'SUB';
  if (words.length === 1) return words[0].slice(0, 4);
  return words.map((w) => w[0]).join('').slice(0, 5);
}

function normSubjectName(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeUniqueCode(name, usedCodes) {
  const base = makeCodeFromName(name);
  if (!usedCodes.has(base)) {
    usedCodes.add(base);
    return base;
  }
  let n = 2;
  while (usedCodes.has(`${base}${n}`)) n += 1;
  const code = `${base}${n}`;
  usedCodes.add(code);
  return code;
}

/**
 * Portal Sync — treat the college website as the single source of truth.
 * Completely replaces state.subjects with the exact subjects, names, and
 * attendance returned by the portal so semester switches (e.g. Sem III -> IV)
 * and different students/streams (e.g. B.Com vs CS) leave zero stale subjects.
 */
export function syncSubjectsFromPortal(state, portalRows, meta = {}) {
  const oldSubjects = Array.isArray(state.subjects) ? state.subjects : [];
  const oldByNorm = new Map();
  for (const s of oldSubjects) {
    const key = normSubjectName(s.name);
    if (key && !oldByNorm.has(key)) oldByNorm.set(key, s);
  }

  const usedCodes = new Set();
  const usedIds = new Set();
  const nextSubjects = [];
  let matchedCount = 0;

  for (const row of portalRows) {
    const cleanName = String(row.name || '').replace(/\s+/g, ' ').trim().toUpperCase();
    if (!cleanName) continue;
    const A = Math.max(0, parseInt(row.attended, 10) || 0);
    const D = Math.max(A, parseInt(row.delivered, 10) || 0);
    const normKey = normSubjectName(cleanName);
    const existing = oldByNorm.get(normKey) || null;

    let id;
    let code;
    if (existing && !usedIds.has(existing.id)) {
      id = existing.id;
      code = existing.code && !usedCodes.has(existing.code)
        ? (usedCodes.add(existing.code), existing.code)
        : makeUniqueCode(cleanName, usedCodes);
      matchedCount += 1;
    } else {
      code = makeUniqueCode(cleanName, usedCodes);
      const idBase = code.toLowerCase().replace(/[^a-z0-9]/g, '') || 'sub';
      id = idBase;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${idBase}_${suffix}`;
        suffix += 1;
      }
    }
    usedIds.add(id);

    nextSubjects.push({
      id,
      code,
      name: cleanName,
      attended: A,
      delivered: D,
      months: row.months && Object.keys(row.months).length > 0 ? row.months : {},
    });
  }

  const prevRoll = String(state.portal?.rollNo || '').trim();
  const nextRoll = String(meta.rollNo || prevRoll).trim();
  const prevSem = String(state.portal?.semester || '').trim();
  const nextSem = String(meta.semester || prevSem).trim();
  const prevStream = String(state.portal?.stream || '').trim();
  const nextStream = String(meta.stream || prevStream).trim();

  const identityChanged =
    (nextRoll && prevRoll && nextRoll !== prevRoll) ||
    (nextSem && prevSem && nextSem !== prevSem) ||
    (nextStream && prevStream && nextStream !== prevStream);

  const removedCount = Math.max(0, oldSubjects.length - matchedCount);
  const validIds = new Set(nextSubjects.map((s) => s.id));

  // Replace subjects completely — old/removed semester subjects never remain.
  state.subjects = nextSubjects;

  // Prune any timetable slots referencing subjects that no longer exist.
  const nextTimetable = {};
  for (let d = 0; d < 7; d += 1) {
    const list = Array.isArray(state.timetable?.[d]) ? state.timetable[d] : [];
    nextTimetable[d] = identityChanged ? [] : list.filter((sid) => validIds.has(sid));
  }
  state.timetable = nextTimetable;

  // Reset stale period logs if student/semester/stream changed or subject set swapped completely.
  if (identityChanged || matchedCount === 0) {
    state.logs = {};
  } else if (state.logs && typeof state.logs === 'object') {
    for (const dateKey of Object.keys(state.logs)) {
      const dayLog = state.logs[dateKey] || {};
      for (const periodIdx of Object.keys(dayLog)) {
        if (!validIds.has(dayLog[periodIdx]?.subjectId)) {
          delete dayLog[periodIdx];
        }
      }
      if (Object.keys(dayLog).length === 0) delete state.logs[dateKey];
    }
  }

  if (meta.asOnDate) state.portal.asOnDate = meta.asOnDate;
  if (meta.studentName) state.portal.studentName = meta.studentName;
  if (meta.rollNo) state.portal.rollNo = meta.rollNo;
  if (meta.session) state.portal.session = meta.session;
  if (meta.stream) state.portal.stream = meta.stream;
  if (meta.year) state.portal.year = meta.year;
  if (meta.semester) state.portal.semester = meta.semester;
  state.portal.lastSyncAt = Date.now();

  return {
    count: nextSubjects.length,
    matched: matchedCount,
    removed: removedCount,
    resetSchedule: identityChanged,
  };
}

/**
 * Apply confirmed rows from Portal Sync or Screenshot OCR to state.subjects.
 */
export function applyImportedRows(state, rows, meta = {}) {
  const updated = [];
  for (const row of rows) {
    const A = Math.max(0, parseInt(row.attended, 10) || 0);
    const D = Math.max(A, parseInt(row.delivered, 10) || 0);
    let sub = row.targetId
      ? state.subjects.find((s) => s.id === row.targetId)
      : findMatchingSubject(state.subjects, row.name);

    if (sub) {
      sub.attended = A;
      sub.delivered = D;
      if (row.months && Object.keys(row.months).length > 0) sub.months = row.months;
      updated.push(sub.code);
    } else if (row.name && row.name.trim()) {
      const code = makeCodeFromName(row.name);
      const id = code.toLowerCase() + '_' + Math.random().toString(36).slice(2, 6);
      state.subjects.push({
        id,
        code,
        name: row.name.trim().toUpperCase(),
        attended: A,
        delivered: D,
        months: row.months || {},
      });
      updated.push(code);
    }
  }
  if (meta.asOnDate) state.portal.asOnDate = meta.asOnDate;
  if (meta.studentName) state.portal.studentName = meta.studentName;
  if (meta.rollNo) state.portal.rollNo = meta.rollNo;
  state.portal.lastSyncAt = Date.now();
  return updated;
}

export const REMINDER_IDS = {
  MORNING: 'sxc-morning-attendance',
  FOLLOWUP_TASK: 'sxc-followup-check',
  FOLLOWUP_NOTIFY: 'sxc-followup-attendance',
};

/**
 * Sync native Android reminders and background follow-up check with current settings.
 */
export async function syncReminders(state) {
  const { settings } = state;
  const notifState = AG.permissions.query('notifications');
  if (notifState !== 'granted') return { scheduled: false, reason: 'notifications_' + notifState };

  try {
    await AG.notify.channel({
      id: 'attendance-reminders',
      name: 'Daily Attendance Reminders',
      description: 'Morning college attendance prompt and post-college check',
      importance: 'high',
      sound: true,
      vibrate: [0, 140, 90, 140],
    });
  } catch (_) {}

  await AG.notify.cancel(REMINDER_IDS.MORNING).catch(() => {});

  const days = (settings.activeDays || [1, 2, 3, 4, 5, 6]).map((d) => DAY_KEYS[d]).filter(Boolean);

  if (settings.reminderEnabled && days.length > 0) {
    await AG.notify.schedule({
      id: REMINDER_IDS.MORNING,
      channel: 'attendance-reminders',
      title: 'Did you attend college today?',
      body: `College window ${settings.collegeStart}–${settings.collegeEnd}. Tap "Yes, All Periods" if you attended every class.`,
      at: settings.reminderTime || '08:15',
      repeat: { days, time: settings.reminderTime || '08:15' },
      exact: true,
      category: 'reminder',
      actions: [
        { id: 'attended_all', title: 'Yes, All Periods', open: false },
        { id: 'missed_some', title: 'Missed Some', open: true },
        { id: 'missed_all', title: "Didn't Go", open: false },
      ],
    });
  }

  // Schedule post-college follow-up task if background permission is granted
  const bgState = AG.permissions.query('background');
  if (bgState === 'granted') {
    await AG.background.cancel(REMINDER_IDS.FOLLOWUP_TASK).catch(() => {});
    if (settings.reminderEnabled && settings.followUpEnabled && days.length > 0) {
      await AG.background.register(REMINDER_IDS.FOLLOWUP_TASK, {
        at: settings.followUpTime || '10:05',
        repeat: { days, time: settings.followUpTime || '10:05' },
      });
    }
  }

  return { scheduled: settings.reminderEnabled, days };
}
