/**
 * SXC Kolkata B.Com Attendance Portal Sync (manual CAPTCHA only — user reads and types CAPTCHA).
 */
const PORTAL_URL = 'https://online.sxccal.edu/WebAttn_BCOM/Attendance.aspx';
const CAPTCHA_URL = 'https://online.sxccal.edu/WebAttn_BCOM/Captcha.aspx';

function parseHtml(html) {
  return new DOMParser().parseFromString(html, 'text/html');
}

function extractAspNetState(doc) {
  const val = (id) => doc.getElementById(id)?.value ?? '';
  const optionsOf = (id) => {
    const sel = doc.getElementById(id);
    if (!sel) return [];
    return Array.from(sel.options)
      .map((o) => ({ value: o.value, label: o.textContent.trim(), selected: o.selected }))
      .filter((o) => o.value !== '');
  };
  return {
    viewState: val('__VIEWSTATE'),
    viewStateGenerator: val('__VIEWSTATEGENERATOR'),
    eventValidation: val('__EVENTVALIDATION'),
    sessions: optionsOf('ddlSession'),
    streams: optionsOf('ddlStream'),
    years: optionsOf('ddlYear'),
    semesters: optionsOf('ddlSemester'),
  };
}

function extractInlineAlert(html) {
  const m = html.match(/alert\s*\(\s*(['"])(.*?)\1\s*\)/i);
  return m ? m[2] : null;
}

/**
 * Load initial form state, trigger ddlYear postback if needed so ddlSemester populates,
 * and fetch the CAPTCHA image as a blob URL bound to the native cookie jar.
 */
export async function loadPortalForm(defaults = {}) {
  const res1 = await fetch(PORTAL_URL, { credentials: 'include' });
  if (!res1.ok) throw new Error(`Portal returned HTTP ${res1.status}`);
  const html1 = await res1.text();
  let doc = parseHtml(html1);
  let formState = extractAspNetState(doc);

  const session = defaults.session || formState.sessions[0]?.value || '2026-2027';
  const stream = defaults.stream || formState.streams[0]?.value || 'BCOM';
  const year = defaults.year || '2';

  // ASP.NET populates ddlSemester via __doPostBack('ddlYear', '')
  if (year && formState.semesters.length === 0) {
    const body = new URLSearchParams({
      __EVENTTARGET: 'ddlYear',
      __EVENTARGUMENT: '',
      __LASTFOCUS: '',
      __VIEWSTATE: formState.viewState,
      __VIEWSTATEGENERATOR: formState.viewStateGenerator,
      __EVENTVALIDATION: formState.eventValidation,
      ddlSession: session,
      ddlStream: stream,
      ddlYear: year,
      ddlSemester: '',
      txtRoll: defaults.rollNo || '',
      txtCode: '',
    });

    const res2 = await fetch(PORTAL_URL, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (res2.ok) {
      const html2 = await res2.text();
      doc = parseHtml(html2);
      formState = extractAspNetState(doc);
    }
  }

  const captchaUrl = await fetchCaptchaBlobUrl();
  return { formState, captchaUrl };
}

/**
 * Refresh only the CAPTCHA image using the current session cookie jar.
 */
export async function fetchCaptchaBlobUrl() {
  const res = await fetch(`${CAPTCHA_URL}?t=${Date.now()}`, { credentials: 'include' });
  if (!res.ok) throw new Error(`Failed to load CAPTCHA (HTTP ${res.status})`);
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

/**
 * Trigger ddlYear postback when the user changes year in the form.
 */
export async function reloadSemestersForYear(formState, values) {
  const body = new URLSearchParams({
    __EVENTTARGET: 'ddlYear',
    __EVENTARGUMENT: '',
    __LASTFOCUS: '',
    __VIEWSTATE: formState.viewState,
    __VIEWSTATEGENERATOR: formState.viewStateGenerator,
    __EVENTVALIDATION: formState.eventValidation,
    ddlSession: values.session,
    ddlStream: values.stream,
    ddlYear: values.year,
    ddlSemester: '',
    txtRoll: values.rollNo || '',
    txtCode: '',
  });
  const res = await fetch(PORTAL_URL, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`Failed to load semesters (HTTP ${res.status})`);
  const html = await res.text();
  return extractAspNetState(parseHtml(html));
}

/**
 * Submit the portal form with the user-entered CAPTCHA and parse AttendanceView.aspx.
 */
export async function submitPortalAttendance(formState, values) {
  const body = new URLSearchParams({
    __EVENTTARGET: '',
    __EVENTARGUMENT: '',
    __LASTFOCUS: '',
    __VIEWSTATE: formState.viewState,
    __VIEWSTATEGENERATOR: formState.viewStateGenerator,
    __EVENTVALIDATION: formState.eventValidation,
    ddlSession: values.session,
    ddlStream: values.stream,
    ddlYear: values.year,
    ddlSemester: values.semester,
    txtRoll: String(values.rollNo || '').trim(),
    txtCode: String(values.captcha || '').trim(),
    btnViewAttendance: 'VIEW ATTENDANCE',
  });

  const res = await fetch(PORTAL_URL, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`Portal error (HTTP ${res.status})`);

  const html = await res.text();
  const doc = parseHtml(html);

  // Check if still on login form (invalid CAPTCHA / Roll No)
  if (doc.getElementById('txtCode') || doc.getElementById('btnViewAttendance')) {
    const alertMsg = extractInlineAlert(html);
    const updatedForm = extractAspNetState(doc);
    const err = new Error(alertMsg || 'Invalid CAPTCHA or student details. Please try again.');
    err.formState = updatedForm;
    throw err;
  }

  return parseAttendanceViewDocument(doc);
}

/**
 * Parse the rendered AttendanceView.aspx HTML table into structured subject rows.
 */
export function parseAttendanceViewDocument(doc) {
  const fullText = doc.body?.textContent || '';
  const asOnMatch = fullText.match(/AS ON\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  const nameMatch = fullText.match(/NAME\s*:\s*([A-Z0-9 .'-]+?)(?=\s+COURSE|\s+DEPARTMENT|\s+ROLL|\n|$)/i);
  const rollMatch = fullText.match(/ROLL NO\s*:\s*([A-Z0-9]+)/i);
  const courseMatch = fullText.match(/COURSE\s*:\s*([A-Z0-9-]+)/i);
  const yearMatch = fullText.match(/CURRENT YEAR\s*:\s*(\d+)/i);
  const semMatch = fullText.match(/SEMESTER\s*[-:]\s*(Sem\s*-\s*[IVX0-9]+)/i);

  const tables = Array.from(doc.querySelectorAll('table'));
  let targetTable = null;
  for (const tbl of tables) {
    const txt = tbl.textContent.toUpperCase();
    if (txt.includes('SUBJECT') && txt.includes('TOTAL') && txt.includes('A/D')) {
      targetTable = tbl;
    }
  }
  if (!targetTable) {
    throw new Error('Could not find the attendance table in the portal response.');
  }

  const rows = Array.from(targetTable.querySelectorAll('tr'));
  let monthNames = [];
  const subjects = [];
  let grandTotal = null;

  for (const tr of rows) {
    const cells = Array.from(tr.querySelectorAll('th, td')).map((c) =>
      c.textContent.replace(/\s+/g, ' ').trim()
    );
    if (cells.length === 0) continue;

    // Header row containing month names
    const upperCells = cells.map((c) => c.toUpperCase());
    if (upperCells[0] === 'SUBJECT' && upperCells.includes('TOTAL')) {
      monthNames = upperCells
        .slice(1, upperCells.indexOf('TOTAL'))
        .filter((h) => h && h !== 'ADJUSTMENT');
      continue;
    }
    if (upperCells.includes('A/D') && upperCells.includes('PERC')) continue;

    const first = cells[0];
    if (!first) continue;

    // Last two non-empty cells are TOTAL A/D and TOTAL Perc (or second-to-last / last)
    const adMatch = [...cells].reverse().find((c) => /^\d+\s*\/\s*\d+$/.test(c));
    if (!adMatch) continue;

    const [aStr, dStr] = adMatch.split('/').map((x) => parseInt(x.trim(), 10));
    const adIdx = cells.lastIndexOf(adMatch);
    const percCell = cells[adIdx + 1] || '';
    const percNum = parseFloat(percCell);

    if (/^TOTAL$/i.test(first)) {
      grandTotal = { attended: aStr, delivered: dStr, pct: Number.isFinite(percNum) ? percNum : null };
      continue;
    }

    const months = {};
    // Extract monthly A/D cells before TOTAL column
    const monthLimit = Math.max(0, adIdx - 1);
    let mIdx = 0;
    for (let c = 1; c < monthLimit; c += 2) {
      const mName = monthNames[mIdx] || `M${mIdx + 1}`;
      if (/^\d+\s*\/\s*\d+$/.test(cells[c])) {
        months[mName] = cells[c].replace(/\s+/g, '');
      }
      mIdx += 1;
    }

    subjects.push({
      name: first,
      attended: aStr,
      delivered: dStr,
      portalPerc: Number.isFinite(percNum) ? percNum : null,
      months,
    });
  }

  if (subjects.length === 0) {
    throw new Error('Attendance table loaded, but no subject rows were found.');
  }

  return {
    asOnDate: asOnMatch ? asOnMatch[1] : '',
    studentName: nameMatch ? nameMatch[1].trim() : '',
    rollNo: rollMatch ? rollMatch[1].trim() : '',
    stream: courseMatch ? courseMatch[1].trim().toUpperCase() : '',
    year: yearMatch ? yearMatch[1].trim() : '',
    semester: semMatch ? semMatch[1].replace(/\s+/g, ' ').trim() : '',
    subjects,
    grandTotal,
  };
}
