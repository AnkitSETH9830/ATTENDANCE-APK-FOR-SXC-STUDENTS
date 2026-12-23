/**
 * Offline Screenshot OCR (via bundled Tesseract.js) and raw table text parser for AttendanceView.aspx.
 */

let tesseractReadyPromise = null;

function loadTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractReadyPromise) return tesseractReadyPromise;
  tesseractReadyPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/ocr/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => reject(new Error('Failed to load bundled OCR engine'));
    document.head.appendChild(s);
  });
  return tesseractReadyPromise;
}

/**
 * Preprocess screenshot on an offscreen canvas: upscale & increase contrast for small table text.
 */
async function preprocessImageToBlob(imageUrl) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error('Could not decode selected screenshot'));
    img.src = imageUrl;
  });

  const targetW = Math.min(2400, Math.max(1600, img.naturalWidth * 2));
  const scale = targetW / img.naturalWidth;
  const targetH = Math.round(img.naturalHeight * scale);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = 'grayscale(100%) contrast(155%) brightness(105%)';
  ctx.drawImage(img, 0, 0, targetW, targetH);

  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

/**
 * Run offline OCR on an AttendanceView screenshot and extract subject A/D pairs.
 */
export async function parseAttendanceScreenshot(imageUrl, existingSubjects, onProgress) {
  const Tesseract = await loadTesseractScript();
  if (onProgress) onProgress('Preparing screenshot…');
  const processedBlob = await preprocessImageToBlob(imageUrl);

  if (onProgress) onProgress('Running offline OCR…');
  const worker = await Tesseract.createWorker('eng', 1, {
    workerPath: '/vendor/ocr/worker.min.js',
    corePath: '/vendor/ocr/tesseract-core-lstm.wasm.js',
    langPath: '/vendor/ocr',
    cacheMethod: 'none',
    gzip: true,
    logger: (m) => {
      if (onProgress && m.status === 'recognizing text') {
        onProgress(`Reading text (${Math.round((m.progress || 0) * 100)}%)…`);
      }
    },
  });

  try {
    const { data } = await worker.recognize(processedBlob);
    const rows = parseOcrOrPastedText(data.text, existingSubjects);
    const meta = extractMetaFromOcrText(data.text);
    return { rawText: data.text, rows, meta };
  } finally {
    await worker.terminate().catch(() => {});
  }
}

/**
 * Repair common OCR mistakes in "A/D" tokens (e.g. "49758" or "10/12" -> "10n2") using monthly sums or trailing numbers.
 */
function extractRatiosFromLine(line) {
  const cleaned = line.replace(/\|/g, ' ').replace(/[lI](?=\d)/g, '1');
  const pairs = [];
  const regex = /(\d{1,3})\s*[\/\\7]\s*(\d{1,3})/g;
  // Prefer strict A/D first
  const strict = [...cleaned.matchAll(/(\d{1,3})\s*\/\s*(\d{1,3})/g)].map((m) => ({
    a: parseInt(m[1], 10),
    d: parseInt(m[2], 10),
  }));
  if (strict.length > 0) return strict;

  for (const m of cleaned.matchAll(regex)) {
    const a = parseInt(m[1], 10);
    const d = parseInt(m[2], 10);
    if (d > 0 && a <= d) pairs.push({ a, d });
  }
  return pairs;
}

/**
 * Parse either OCR text or user-pasted AttendanceView table text into editable subject rows.
 * Website/screenshot is the source of truth: when subjects are detected, ONLY the
 * detected subjects are returned so old-semester subjects are never mixed in.
 */
function cleanOcrSubjectLabel(raw) {
  let label = String(raw || '')
    .replace(/\d+.*$/, '')
    .replace(/[^A-Z0-9 &'()-]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  // Strip stray trailing OCR artifacts misread from table borders / "8/14" (e.g. "GNA", "AIA", "AID", single letters).
  label = label.replace(/\s+(?:A\/?D|PERC|GNA|AIA|AID|NA|II|III|IV|V|VI)$/i, (m) => {
    const token = m.trim().toUpperCase();
    // Keep real Roman numerals at the end of a subject name.
    if (['II', 'III', 'IV', 'V', 'VI'].includes(token)) return m;
    return '';
  });
  label = label.replace(/\s+[A-Z]$/i, '').trim();
  return label;
}

export function extractMetaFromOcrText(text) {
  const full = String(text || '');
  const asOnMatch = full.match(/AS\s+ON\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
  const nameMatch = full.match(/NAME\s*:\s*([A-Z .'-]+?)(?=\s+COURSE|\s+DEPARTMENT|\s+ROLL|\n|$)/i);
  const rollMatch = full.match(/ROLL\s*NO\s*:\s*([A-Z0-9]+)/i);
  const courseMatch = full.match(/COURSE\s*:\s*([A-Z0-9-]+)/i);
  const yearMatch = full.match(/CURRENT\s*YEAR\s*:\s*(\d+)/i);
  const semMatch = full.match(/SEMESTER\s*[-:]\s*(Sem\s*-\s*[IVX0-9]+)/i);
  return {
    asOnDate: asOnMatch ? asOnMatch[1].trim() : '',
    studentName: nameMatch ? nameMatch[1].replace(/\s+/g, ' ').trim().toUpperCase() : '',
    rollNo: rollMatch ? rollMatch[1].trim() : '',
    stream: courseMatch ? courseMatch[1].trim().toUpperCase() : '',
    year: yearMatch ? yearMatch[1].trim() : '',
    semester: semMatch ? semMatch[1].replace(/\s+/g, ' ').trim() : '',
  };
}

export function parseOcrOrPastedText(text, existingSubjects = []) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const detectedRows = [];
  const seenNorm = new Set();

  const normKey = (s) =>
    String(s || '')
      .toUpperCase()
      .replace(/[^A-Z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^(STUDENTS|NAME\s*:|ROLL|COURSE\s*:|DEPARTMENT\s*:|SUBJECT|NOTE\s*:|BACK|DISCLAIMER|TOTAL\b|ST\.?\s*XAVIER)/i.test(line)) {
      continue;
    }

    const ratios = extractRatiosFromLine(line).filter((r) => r.d > 0 && r.a <= r.d);

    // Handle wrapped two-line subject rows where the label is on line i and the ratios are on line i+1
    let label = cleanOcrSubjectLabel(line);
    let bestRatio = null;

    if (ratios.length > 0) {
      const sorted = [...ratios].sort((x, y) => y.d - x.d);
      bestRatio = sorted[0];
      if (ratios.length >= 2) {
        const withoutLargest = sorted.slice(1);
        const sumA = withoutLargest.reduce((s, r) => s + r.a, 0);
        const sumD = withoutLargest.reduce((s, r) => s + r.d, 0);
        if (Math.abs(sumD - bestRatio.d) > 2 && sumD > bestRatio.d) {
          bestRatio = { a: sumA, d: sumD };
        }
      }
      // If previous line was pure uppercase text with no ratios, prepend it (wrapped subject name)
      if (i > 0) {
        const prev = lines[i - 1];
        const prevRatios = extractRatiosFromLine(prev);
        if (
          prevRatios.length === 0 &&
          /^[A-Z][A-Z &'-]{3,}$/i.test(prev) &&
          !/^(STUDENTS|NAME|ROLL|COURSE|DEPARTMENT|SUBJECT|NOTE|BACK|DISCLAIMER|TOTAL|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER|ADJUSTMENT)/i.test(prev)
        ) {
          const prevLabel = cleanOcrSubjectLabel(prev);
          if (prevLabel && !label.startsWith(prevLabel)) {
            label = `${prevLabel} ${label}`.trim();
          }
        }
      }
    }

    if (!bestRatio || label.length < 4) continue;

    // Exact match only against existing subjects (never fuzzy-collide -1 vs -2)
    const exactMatch = existingSubjects.find((s) => normKey(s.name) === normKey(label)) || null;
    const key = normKey(exactMatch ? exactMatch.name : label);
    if (!key || seenNorm.has(key)) continue;
    seenNorm.add(key);

    detectedRows.push({
      targetId: exactMatch ? exactMatch.id : null,
      name: exactMatch ? exactMatch.name : label,
      code: exactMatch ? exactMatch.code : '',
      attended: bestRatio.a,
      delivered: bestRatio.d,
      detected: true,
    });
  }

  // If OCR detected real rows from the screenshot, return ONLY those rows (website = bible).
  if (detectedRows.length > 0) return detectedRows;

  // Fallback when nothing could be parsed: return empty list so UI prompts user clearly.
  return [];
}
