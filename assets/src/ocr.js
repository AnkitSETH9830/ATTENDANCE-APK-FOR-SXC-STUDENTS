/**
 * Offline Screenshot OCR (via bundled Tesseract.js) and raw table text parser for AttendanceView.aspx.
 */
import { findMatchingSubject } from './store.js';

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
    return { rawText: data.text, rows };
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
 */
export function parseOcrOrPastedText(text, existingSubjects = []) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const matchedMap = new Map();
  const extraRows = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^(STUDENTS|NAME\s*:|ROLL|SUBJECT|NOTE\s*:|BACK|DISCLAIMER|TOTAL\b)/i.test(line)) continue;

    // Combine wrapped two-line subject rows (e.g. "INFORMATION TECHNOLOGY SKILLS" + "FOR BUSINESS")
    const combined = i + 1 < lines.length && /^[A-Z ]{3,}$/.test(lines[i + 1])
      ? `${line} ${lines[i + 1]}`
      : line;

    const matched = findMatchingSubject(existingSubjects, combined);
    const ratios = extractRatiosFromLine(line).filter((r) => r.d > 0 && r.a <= r.d);

    // Pick the largest Delivered ratio on the row as TOTAL A/D, or sum monthly ratios if TOTAL was garbled
    let bestRatio = null;
    if (ratios.length > 0) {
      const sorted = [...ratios].sort((x, y) => y.d - x.d);
      bestRatio = sorted[0];
      // If multiple smaller monthly ratios sum up higher than bestRatio.d, use their sum!
      if (ratios.length >= 2) {
        const withoutLargest = sorted.slice(1);
        const sumA = withoutLargest.reduce((s, r) => s + r.a, 0);
        const sumD = withoutLargest.reduce((s, r) => s + r.d, 0);
        if (Math.abs(sumD - bestRatio.d) > 2 && sumD > bestRatio.d) {
          bestRatio = { a: sumA, d: sumD };
        }
      }
    }

    if (matched && !matchedMap.has(matched.id)) {
      matchedMap.set(matched.id, {
        targetId: matched.id,
        name: matched.name,
        code: matched.code,
        attended: bestRatio ? bestRatio.a : matched.attended,
        delivered: bestRatio ? bestRatio.d : matched.delivered,
        detected: Boolean(bestRatio),
      });
    } else if (!matched && bestRatio) {
      const label = line.replace(/\d+.*$/, '').trim();
      if (label.length >= 4) {
        extraRows.push({
          targetId: null,
          name: label,
          code: '',
          attended: bestRatio.a,
          delivered: bestRatio.d,
          detected: true,
        });
      }
    }
  }

  // Ensure every existing subject appears in the review table so user can verify all 6 easily
  const result = existingSubjects.map((s) => {
    if (matchedMap.has(s.id)) return matchedMap.get(s.id);
    return {
      targetId: s.id,
      name: s.name,
      code: s.code,
      attended: s.attended,
      delivered: s.delivered,
      detected: false,
    };
  });

  return [...result, ...extraRows];
}
