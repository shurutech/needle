import { Human } from './vendor/human.esm.js';
import * as ort from './vendor/ort/ort.wasm.min.mjs';

const $ = (id) => document.getElementById(id);
const IMAGE = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const HEIC = /\.(heic|heif)$/i;
const MODEL = 'insightface-w600k_mbf-1'; // a saved scan only works with the model that made it
const MAX_SIDE = 1280;   // downscale big photos: faster, still enough pixels for faces
const MIN_FACE = 40;     // faces narrower than this (px) are too blurry to group people by
// Similarity scale of the InsightFace model: same person is usually 0.4 to 0.8, different people below 0.3.
const LOOSEST = 0.2, STRICTEST = 0.7; // the two ends of the slider
const SAME_PERSON = 0.5; // how close a face must be to a group's average to join it (strict, so groups stay one person)
const MERGE = 0.5;       // two groups this close are the same person in different light
const EXAMPLES = 5;      // a tapped person is searched with their 5 most typical faces
// Starting strictness. Tested: the same person scored 0.40 to 0.72, strangers stayed below 0.20.
const PHOTO_CUTOFF = 0.32, PERSON_CUTOFF = 0.35;
const DRIVE_SIZE = 1200; // width of the Drive preview used for scanning
const PACE_MS = 1000;    // at most 1 Drive request a second: what Drive's own robots.txt asks for (Crawl-delay: 1)
const AHEAD_LOCAL = 3;   // photos on this computer: load a few ahead, no network involved
const DAILY_CAP = 3000;  // Drive requests per browser per day; a bigger folder carries on tomorrow
const PREVIEW = 480;     // side of the small preview kept for each Drive photo
const BIG_DOWNLOAD = 200; // above this, the download button asks for a second click
const PEOPLE_PAGE = 48;
const fmt = new Intl.NumberFormat();
const plural = (n, one, many = one + 's') => `${fmt.format(n)} ${n === 1 ? one : many}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IN_EXTENSION = !!globalThis.chrome?.runtime?.id;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ---------- the four steps ----------
// todo: title only. active: open. done: folded into one line. Closed steps cannot be tabbed into.
function stepState(el, state) {
  el.dataset.state = state;
  el.querySelector('.body').inert = state !== 'active';
}
document.querySelectorAll('.step').forEach((el) => stepState(el, el.dataset.state));
$('change').onclick = () => {
  stepState($('pickBox'), 'active');
  ($('driveBox').hidden ? $('drop') : $('driveLink')).focus();
};

// The haystack at the top: a pile of photos, one of them turns gold. Decoration only.
{
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const tiles = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 5; col++) {
      const t = document.createElement('span');
      t.style.setProperty('--x', `${col * 19 + rand() * 6}%`);
      t.style.setProperty('--y', `${row * 27 + rand() * 8}%`);
      t.style.setProperty('--r', `${(rand() - 0.5) * 18}deg`);
      t.style.setProperty('--d', `${(row * 5 + col) * 45 + rand() * 60}ms`);
      tiles.push(t);
    }
  }
  tiles[7].className = 'found';
  $('hay').append(...tiles);
}

// Human finds faces and their landmarks. InsightFace (non-commercial licence) turns each face into numbers.
const human = new Human({
  modelBasePath: new URL('./vendor/models/', import.meta.url).href,
  cacheSensitivity: 0, // every photo is new, never reuse the previous result
  face: {
    enabled: true,
    detector: { maxDetected: 50, rotation: true, minConfidence: 0.3 },
    mesh: { enabled: true },
    description: { enabled: false },
    iris: { enabled: false }, emotion: { enabled: false }, antispoof: { enabled: false }, liveness: { enabled: false },
  },
  body: { enabled: false }, hand: { enabled: false }, object: { enabled: false },
  gesture: { enabled: false }, segmentation: { enabled: false },
});
ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';
const session = ort.InferenceSession.create(new URL('./vendor/insightface/w600k_mbf.onnx', import.meta.url).href, { executionProviders: ['wasm'], logSeverityLevel: 3 });
const ready = Promise.all([human.load().then(() => human.warmup()), session]);
ready.catch((e) => { console.error(e); $('sourceStatus').textContent = 'The face model could not load. Reload the page to try again.'; });

// ---------- images ----------
let heicLib;
async function decode(blob) {
  if (/hei[cf]/i.test(blob.type) || (blob.name && HEIC.test(blob.name))) {
    try { return await createImageBitmap(blob); } catch { /* most browsers cannot read HEIC natively */ }
    heicLib ||= import('./vendor/heic-to.js');
    return (await heicLib).heicTo({ blob, type: 'bitmap' });
  }
  return createImageBitmap(blob, { imageOrientation: 'from-image' });
}

// Where InsightFace expects the eyes, nose tip and mouth corners in its 112 x 112 input.
const TEMPLATE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
const landmarks = (m) => [mid(m[33], m[133]), mid(m[362], m[263]), m[1], m[61], m[291]];
// Best rotation + scale + shift that moves the landmarks onto the template.
function fit(src, dst) {
  const n = src.length, ms = [0, 0], md = [0, 0];
  for (let i = 0; i < n; i++) { ms[0] += src[i][0] / n; ms[1] += src[i][1] / n; md[0] += dst[i][0] / n; md[1] += dst[i][1] / n; }
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i][0] - ms[0], sy = src[i][1] - ms[1], dx = dst[i][0] - md[0], dy = dst[i][1] - md[1];
    num1 += sx * dx + sy * dy; num2 += sx * dy - sy * dx; den += sx * sx + sy * sy;
  }
  const a = num1 / den, b = num2 / den;
  return [a, b, md[0] - (a * ms[0] - b * ms[1]), md[1] - (b * ms[0] + a * ms[1])];
}

const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const faceCanvas = Object.assign(document.createElement('canvas'), { width: 112, height: 112 });
const faceCtx = faceCanvas.getContext('2d', { willReadFrequently: true });
const PIX = 112 * 112;
let batchOk = true;

async function embed(inputs) {
  const s = await session;
  const run = async (data, n) => {
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, [n, 3, 112, 112]) });
    return out[s.outputNames[0]].data;
  };
  const all = new Float32Array(inputs.length * 3 * PIX);
  inputs.forEach((x, i) => all.set(x, i * 3 * PIX));
  if (batchOk && inputs.length > 1) {
    try { const d = await run(all, inputs.length); const k = d.length / inputs.length; return inputs.map((_, i) => d.subarray(i * k, (i + 1) * k)); }
    catch { batchOk = false; } // this model takes one face at a time
  }
  const outs = [];
  for (const x of inputs) outs.push(await run(x, 1));
  return outs;
}

// Finds faces. Boxes come back as fractions of the photo, so they work at any preview size.
let analyzing = Promise.resolve();
function analyze(blob) {
  const job = analyzing.then(() => analyzeNow(blob));
  analyzing = job.catch(() => {});
  return job;
}
async function analyzeNow(blob) {
  const bmp = await decode(blob);
  const sc = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  canvas.width = Math.round(bmp.width * sc);
  canvas.height = Math.round(bmp.height * sc);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  const res = await human.detect(canvas);
  const W = canvas.width, H = canvas.height, r4 = (x) => Math.round(x * 1e4) / 1e4;
  const found = res.face.filter((f) => f.mesh?.length >= 468);
  if (!found.length) return [];
  const inputs = found.map((f) => {
    const [a, b, tx, ty] = fit(landmarks(f.mesh), TEMPLATE);
    faceCtx.setTransform(1, 0, 0, 1, 0, 0);
    faceCtx.fillStyle = '#000'; faceCtx.fillRect(0, 0, 112, 112);
    faceCtx.setTransform(a, b, -b, a, tx, ty);
    faceCtx.drawImage(canvas, 0, 0);
    const px = faceCtx.getImageData(0, 0, 112, 112).data, x = new Float32Array(3 * PIX);
    for (let i = 0; i < PIX; i++) {
      x[i] = (px[i * 4] - 127.5) / 127.5;
      x[PIX + i] = (px[i * 4 + 1] - 127.5) / 127.5;
      x[2 * PIX + i] = (px[i * 4 + 2] - 127.5) / 127.5;
    }
    return x;
  });
  const vectors = await embed(inputs);
  return found.map((f, i) => ({
    v: unit(vectors[i]),
    b: [r4(f.box[0] / W), r4(f.box[1] / H), r4(f.box[2] / W), r4(f.box[3] / H)],
    s: Math.round(f.box[2]),
  }));
}

// Draws an image (or a face in it) into a small JPEG for the screen.
// A smaller JPEG copy of a photo, its longest side at most `side` pixels.
async function shrink(blob, side) {
  const bmp = await decode(blob);
  const sc = Math.min(1, side / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.round(bmp.width * sc), Math.round(bmp.height * sc));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
}

async function picture(blob, size, box) {
  const bmp = await decode(blob);
  const c = document.createElement('canvas');
  if (box) {
    const [x, y, w, h] = [box[0] * bmp.width, box[1] * bmp.height, box[2] * bmp.width, box[3] * bmp.height];
    const side = Math.max(w, h) * 1.6;
    c.width = c.height = size;
    c.getContext('2d').drawImage(bmp, x + w / 2 - side / 2, y + h / 2 - side / 2, side, side, 0, 0, size, size);
  } else {
    const s = size / Math.min(bmp.width, bmp.height);
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  }
  bmp.close?.();
  return new Promise((r) => c.toBlob((b) => r(URL.createObjectURL(b)), 'image/jpeg', 0.85));
}

// ---------- face vectors ----------
function unit(e) {
  const v = Float32Array.from(e);
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
// Saved as 1 byte per number: a quarter of the size, same matches (only direction matters).
function pack(v) {
  let m = 0;
  for (const x of v) m = Math.max(m, Math.abs(x));
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) q[i] = Math.round((v[i] / (m || 1)) * 127);
  return q;
}

// ---------- the scan, kept only in this browser ----------
// photos: key -> { path, faces: [{ b, s, e }] }. A photo with no faces is still recorded so it is not scanned again.
let index = null, faces = [];
const newIndex = () => ({ app: 'face-finder', model: MODEL, photos: {} });
function addToIndex(key, path, found) {
  index.photos[key] = { path, faces: found.map((f) => ({ b: f.b, s: f.s, e: pack(f.v) })) };
  for (const f of found) faces.push({ key, b: f.b, s: f.s, v: f.v });
}
function loadIndex(saved) {
  if (saved?.model !== MODEL) return;
  for (const [key, p] of Object.entries(saved.photos)) {
    if (!byKey.has(key)) continue;
    index.photos[key] = p;
    for (const f of p.faces) faces.push({ key, b: f.b, s: f.s, v: unit(f.e) });
  }
}

const db = new Promise((res, rej) => {
  const r = indexedDB.open('face-finder', 2);
  r.onupgradeneeded = () => {
    for (const name of ['indexes', 'previews']) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name);
  };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
  r.onerror = () => rej(r.error);
  r.onblocked = () => rej(new Error('Close other Needle tabs and reload.'));
});
async function saved(key) {
  try {
    const d = await db;
    return await new Promise((res) => { const r = d.transaction('indexes').objectStore('indexes').get(key); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
  } catch { return null; }
}
// Small previews of Drive photos, made during the scan. Pictures in the results come from here, not from Google.
async function preview(id) {
  try {
    const d = await db;
    return await new Promise((res) => { const r = d.transaction('previews').objectStore('previews').get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); });
  } catch { return null; }
}
async function keepPreview(id, blob) {
  try {
    const d = await db;
    d.transaction('previews', 'readwrite').objectStore('previews').put(blob, id);
  } catch { /* no storage: results fetch it again, still paced */ }
}
async function save() {
  try {
    const d = await db;
    await new Promise((res) => { const t = d.transaction('indexes', 'readwrite'); t.objectStore('indexes').put(index, sourceKey); t.oncomplete = res; t.onerror = res; });
  } catch { /* private window: the scan still works, it just will not survive a reload */ }
}

// ---------- Google Drive ----------
// Uses only what Drive serves to the signed-in user: the folder listing and photo previews.
// Requests are paced and all wait together when Google says slow down, so the account is never hammered.
let nextSlot = 0, pauseUntil = 0, pauseWhy = '';
let scanRun = 0, pausing = false, scanning = false; // scanRun goes up to cancel a scan (new folder, Forget); pausing is the Pause button
let halted = ''; // Google asked to stop, or the daily limit: no Drive request at all until the person starts again
const sayStatus = (t) => { $('sourceStatus').textContent = t; };
let say = sayStatus;
async function paced() {
  const now = Date.now(), wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + PACE_MS;
  await sleep(wait);
}
async function waitOutPause(cancel) {
  if (Date.now() < pauseUntil && !cancel()) $('progress').classList.add('waiting');
  while (Date.now() < pauseUntil && !cancel()) {
    const s = Math.ceil((pauseUntil - Date.now()) / 1000);
    say(`${pauseWhy}. Trying again in ${s} second${s === 1 ? '' : 's'}.`);
    await sleep(250);
  }
  $('progress').classList.remove('waiting');
}
class SlowDown extends Error {} // stop everything: Google asked, the daily limit, or Google kept failing
class Cancelled extends Error {}
const host = (u) => { try { return new URL(u).host; } catch { return '?'; } };
const halt = (msg) => { halted = msg; return Object.assign(new SlowDown(), { detail: msg }); };
function countToday() {
  const today = new Date().toDateString();
  let n = 0;
  try {
    const c = JSON.parse(localStorage.getItem('needle-today') || '{}');
    n = c.day === today ? c.n : 0;
    localStorage.setItem('needle-today', JSON.stringify({ day: today, n: n + 1 }));
  } catch { /* no storage: no cap, the pace still applies */ }
  return n;
}
async function driveGet(url, accept, cancel = () => false) {
  for (let attempt = 0; ; attempt++) {
    if (halted) throw Object.assign(new SlowDown(), { detail: halted });
    await waitOutPause(cancel);
    if (cancel()) throw new Cancelled();
    await paced();
    if (halted) throw Object.assign(new SlowDown(), { detail: halted });
    if (cancel()) throw new Cancelled();
    if (countToday() >= DAILY_CAP) throw halt(`Needle has looked at ${fmt.format(DAILY_CAP)} photos today, its daily limit to keep your Google account safe. Carry on tomorrow; nothing is lost`);
    let r = null, why;
    try { r = await fetch(url, { credentials: 'include' }); } catch (e) { why = `could not reach Google (${e.message})`; }
    if (r?.ok && accept(r)) return r;
    if (r) console.warn('Needle: Drive request failed', r.status, r.headers.get('content-type'), r.url);
    // Google asks us to slow down: stop everything at once, never retry.
    if (r && (r.status === 429 || r.url.includes('/sorry/'))) throw halt('Google asked Needle to take a break. To keep your account safe it stopped. Try again tomorrow');
    if (r && (r.ok || host(r.url) === 'accounts.google.com')) throw new Error('not-allowed'); // a page instead of the photo: no access or signed out
    if (r && r.status < 500) throw Object.assign(new Error('missing'), { detail: `HTTP ${r.status} from ${host(r.url)}` });
    why ||= `Google had a hiccup (HTTP ${r.status})`;
    // One more try after 20 seconds, then stop. A "not a robot" check page also lands here: Chrome hides it from us.
    if (attempt >= 1 || cancel()) throw Object.assign(new SlowDown(), { detail: why });
    const until = Date.now() + 20000;
    if (until > pauseUntil) { pauseUntil = until; pauseWhy = why[0].toUpperCase() + why.slice(1); }
  }
}
const isImage = (r) => (r.headers.get('content-type') || '').startsWith('image/');
const notHtml = (r) => !(r.headers.get('content-type') || '').includes('text/html');

function folderIdFrom(text) {
  const t = text.trim();
  return t.match(/\/folders\/([\w-]{10,})/)?.[1] || t.match(/[?&]id=([\w-]{10,})/)?.[1] || (/^[\w-]{20,}$/.test(t) ? t : null);
}

async function listDrive(id, path = '', out = { items: [], seen: new Set() }) {
  if (out.seen.has(id)) return out;
  out.seen.add(id);
  const r = await driveGet(`https://drive.google.com/embeddedfolderview?id=${id}`,
    (res) => (res.headers.get('content-type') || '').includes('text/html') && !res.url.includes('accounts.google.com'));
  const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
  if (!doc.querySelector('.flip-entries')) throw new Error('not-allowed');
  if (!path) out.title = doc.title.replace(/\s*-\s*Google Drive\s*$/, '').trim();
  for (const e of doc.querySelectorAll('.flip-entry')) {
    const fid = e.id.replace(/^entry-/, '');
    const name = e.querySelector('.flip-entry-title')?.textContent.trim() || fid;
    const href = e.querySelector('a')?.getAttribute('href') || `https://drive.google.com/file/d/${fid}/view`;
    say(`Reading ${path || 'the folder'}... ${plural(out.items.length, 'photo')} so far`);
    if (href.includes('/folders/')) await listDrive(fid, `${path}${name}/`, out);
    else if (IMAGE.test(name)) out.items.push(driveItem(fid, path + name, name, href));
  }
  return out;
}

const driveItem = (id, path, name, href) => ({
  key: id, name, path, href,
  load: async (size = DRIVE_SIZE, cancel) => (size <= PREVIEW && await preview(id))
    || (await driveGet(`https://drive.google.com/thumbnail?id=${id}&sz=w${size}`, isImage, cancel)).blob(),
  original: async () => (await driveGet(`https://drive.google.com/uc?export=download&id=${id}`, notHtml)).blob(),
});

const driveErrors = {
  'not-allowed': 'Could not open that folder. Make sure you are signed in to Google in Chrome with an account that can see it.',
  missing: 'That folder was not found. Check the link and try again.',
};

$('driveForm').onsubmit = async (e) => {
  e.preventDefault();
  const id = folderIdFrom($('driveLink').value);
  const status = $('sourceStatus');
  status.className = 'source-status';
  if (!id) { status.classList.add('err'); status.textContent = 'That does not look like a Drive folder link. It should contain /folders/ followed by a long code.'; return; }
  // Reading a big folder takes a while at one request a second: show it is working, right by the button.
  const open = $('driveOpen');
  open.disabled = true; open.classList.add('busy'); open.textContent = 'Opening...';
  $('driveLink').readOnly = true;
  halted = ''; // the person asked again: one fresh try
  status.classList.add('loading');
  status.textContent = 'Opening the folder...';
  try {
    const { title, items } = await listDrive(id);
    await setSource('drive:' + id, items, title || 'the Drive folder');
  } catch (err) {
    status.classList.add('err');
    status.textContent = err instanceof SlowDown ? `${err.detail}.` : (driveErrors[err.message] || driveErrors['not-allowed']);
  }
  status.classList.remove('loading');
  open.disabled = false; open.classList.remove('busy'); open.textContent = 'Open folder';
  $('driveLink').readOnly = false;
};

if (IN_EXTENSION) {
  const id = new URLSearchParams(location.hash.slice(1)).get('folder');
  if (id) { $('driveLink').value = `https://drive.google.com/drive/folders/${id}`; $('driveForm').requestSubmit(); }
} else {
  $('driveBox').hidden = true; $('webOnly').hidden = false;
}

// ---------- local folders and drag and drop ----------
async function droppedFiles(dt) {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dt.files];
  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      f.path = entry.fullPath.replace(/^\//, '');
      out.push(f);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (let batch; (batch = await new Promise((res, rej) => reader.readEntries(res, rej))).length;) {
        for (const e of batch) await walk(e);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}
function dropZone(el, onFiles) {
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drag'); });
  el.addEventListener('drop', async (e) => { e.preventDefault(); el.classList.remove('drag'); onFiles(await droppedFiles(e.dataTransfer)); });
}

function setLocal(list) {
  const pathOf = (f) => f.webkitRelativePath || f.path || f.name;
  const first = pathOf(list[0] || { name: '' });
  const folder = first.includes('/') ? first.split('/')[0] : 'your folder';
  const items = list.filter((f) => IMAGE.test(f.name)).map((f) => {
    const p = pathOf(f), path = p.includes('/') ? p.split('/').slice(1).join('/') : p;
    return { key: path, name: f.name, path, load: async () => f, original: async () => f };
  });
  setSource('local:' + folder, items, folder);
}
$('drop').onclick = () => $('folderInput').click();
$('folderInput').onchange = (e) => setLocal([...e.target.files]);
dropZone($('drop'), setLocal);

// ---------- choosing a folder ----------
let items = [], byKey = new Map(), sourceKey = '';
async function setSource(key, list, title) {
  scanRun++; pausing = false; scanning = false; // the scan of the previous folder stops where it is
  say = sayStatus; $('progress').hidden = true; $('progress').classList.remove('waiting');
  clearTimeout(liveTimer); liveTimer = 0;
  base = []; liked = new Map(); disliked = new Map(); hiddenKeys.clear(); scores = new Map();
  items = list; byKey = new Map(list.map((i) => [i.key, i])); sourceKey = key;
  index = newIndex(); faces = [];
  revokeAll(crops); revokeAll(thumbs); tiles.clear();
  refs.forEach((r) => URL.revokeObjectURL(r.crop));
  const status = $('sourceStatus');
  status.className = 'source-status';
  status.textContent = 'Looking for an earlier scan...';
  loadIndex(await saved(key));
  status.className = 'source-status ' + (list.length ? 'ok' : 'err');
  status.textContent = list.length ? `${plural(list.length, 'photo')} in ${title}.` : `No photos found in ${title}.`;
  $('pickSum').textContent = list.length ? `${plural(list.length, 'photo')} in ${title}` : '';
  stepState($('pickBox'), list.length ? 'done' : 'active');
  stepState($('scanBox'), list.length ? 'active' : 'todo');
  stepState($('findBox'), 'todo');
  stepState($('results'), 'todo');
  $('people').replaceChildren(); $('morePeople').hidden = true;
  clearStrip();
  refs = []; chosen = null; renderRefs();
  updateScan();
  if (faces.length) await showPeople();
  moveFocus(!list.length ? null : $('scanRow').hidden ? $('addFace') : $('scan'));
}
// Pictures made for the page are blob URLs; free them when they are no longer shown.
function revokeAll(map) {
  for (const p of map.values()) Promise.resolve(p).then((u) => URL.revokeObjectURL(u), () => {});
  map.clear();
}
// When a step closes under the keyboard focus, carry focus on to what comes next.
function moveFocus(el) {
  const a = document.activeElement;
  if (el && (!a || a === document.body || a.closest('[inert]'))) el.focus({ preventScroll: true });
}

function updateScan() {
  const done = Object.keys(index.photos).length, left = items.length - done;
  const perPhoto = sourceKey.startsWith('drive:') ? 1.1 : 0.5; // seconds: Drive goes at 1 photo a second
  const minutes = Math.max(1, Math.round((left * perPhoto) / 60));
  $('scanTitle').textContent = left ? 'Learn the faces' : 'Faces learned';
  $('scanHint').textContent = left === items.length
    ? `Needle looks at each photo once, about ${plural(minutes, 'minute')} for this folder. After that, finding anyone is instant. What it learns stays in this browser only.`
    : left
      ? `${plural(done, 'photo')} scanned, ${plural(left, 'photo')} still to go, about ${plural(minutes, 'minute')}. You can search what is scanned so far.`
      : `All ${plural(items.length, 'photo')} are scanned. Searching is instant. What it learned stays in this browser only.`;
  $('scanRow').hidden = !left;
  $('scan').querySelector('.label').textContent = done ? 'Scan the rest' : 'Scan the folder';
  $('scanSum').textContent = left ? '' : `All ${plural(items.length, 'photo')} learned`;
  $('forget').hidden = !done;
  $('scanBox').style.setProperty('--fill', items.length ? done / items.length : 0);
  if (items.length) stepState($('scanBox'), left ? 'active' : 'done');
}

// ---------- scanning ----------
$('stop').onclick = () => { pausing = true; $('pSub').textContent = 'Pausing...'; };

// Loads a few photos ahead while the current one is being checked.
async function* loaded(list, cancel) {
  const queue = [];
  let i = 0;
  const fill = () => {
    while (!cancel() && queue.length < (sourceKey.startsWith('drive:') ? 1 : AHEAD_LOCAL) && i < list.length) {
      const item = list[i++];
      queue.push(item.load(DRIVE_SIZE, cancel).then((blob) => ({ item, blob }), (error) => ({ item, error })));
    }
  };
  fill();
  while (queue.length) { const next = await queue.shift(); fill(); yield next; }
}

// Forget this folder: delete its scan and the previews kept for it, from this browser.
$('forget').onclick = async () => {
  scanRun++; scanning = false; // stop a running scan before deleting what it saves
  const keys = new Set([...Object.keys(index.photos), ...items.map((i) => i.key)]);
  try {
    const d = await db;
    await new Promise((res) => {
      const t = d.transaction(['indexes', 'previews'], 'readwrite');
      t.objectStore('indexes').delete(sourceKey);
      for (const k of keys) t.objectStore('previews').delete(k);
      t.oncomplete = res; t.onerror = res;
    });
  } catch { /* nothing stored */ }
  await setSource(sourceKey, items, $('pickSum').textContent.replace(/^.* in /, ''));
  $('scanHint').textContent = 'Forgotten. Nothing about this folder is kept in this browser any more. ' + $('scanHint').textContent;
};

// Faces found while scanning slide into a strip, about one every 2 seconds, so the wait feels alive.
// Faces are never dropped: the strip wraps onto new rows, and scrolls after 3.
let lastFace = 0;
// Each person appears once: a face too close to one already shown (any angle) is skipped.
// Tap a face to look for that person right away, while the scan carries on.
const STRIP_SAME = 0.35; // same person from another angle still scores above this; strangers stay below about 0.2
let stripSeen = [];
function clearStrip() {
  for (const img of $('strip').querySelectorAll('img')) URL.revokeObjectURL(img.src);
  $('strip').replaceChildren();
  stripSeen = [];
}
function showFace(blob, found) {
  if (performance.now() - lastFace < 1800) return;
  const f = found.filter((x) => x.s >= MIN_FACE * 1.5 && !stripSeen.some((v) => dot(v, x.v) > STRIP_SAME))
    .sort((a, b) => b.s - a.s)[0];
  if (!f) return;
  lastFace = performance.now();
  stripSeen.push(f.v);
  picture(blob, 104, f.b).then((url) => {
    const strip = $('strip'), btn = document.createElement('button'), img = new Image();
    btn.type = 'button'; btn.className = 'strip-face'; btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', 'Find this person');
    img.src = url; img.alt = '';
    btn.append(img);
    btn.onclick = () => pick(btn, [f.v], PERSON_CUTOFF);
    strip.append(btn);
    strip.scrollTop = strip.scrollHeight; // past 3 rows it scrolls; keep the newest face in view
  }, () => {});
}
// Choosing a person, from the strip or the list of people. Tap again to unselect.
// Your own photos stay in the search either way: a chosen face adds to them, never replaces them.
let chosen = null;
function pick(btn, vectors, cutoff) {
  const off = btn.getAttribute('aria-pressed') === 'true';
  document.querySelectorAll('[aria-pressed="true"]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  chosen = off ? null : { vectors, cutoff };
  if (!off) btn.setAttribute('aria-pressed', 'true');
  searchAll();
}
function searchAll() {
  const targets = [...refs.map((r) => r.v), ...(chosen?.vectors || [])];
  if (targets.length) return search(targets, refs.length ? PHOTO_CUTOFF : chosen.cutoff);
  base = []; scores = new Map();
  stepState($('results'), 'todo');
}

$('scan').onclick = async () => {
  if ($('scan').disabled) return;
  $('scan').disabled = true;
  try { await ready; } finally { $('scan').disabled = false; }
  const run = ++scanRun, live = () => run === scanRun, cancel = () => !live() || pausing;
  pausing = false; halted = ''; pauseUntil = 0; scanning = true;
  const todo = items.filter((i) => !index.photos[i.key]);
  $('scanRow').hidden = true; $('progress').hidden = false;
  if ($('findBox').dataset.state === 'todo') {
    stepState($('findBox'), 'active');
    $('peopleHint').textContent = 'Everyone Needle finds appears here when the scan finishes.';
  }
  say = (t) => { $('pSub').textContent = t; };
  $('pCount').textContent = 'Loading the first photos...';
  $('pFill').style.setProperty('--p', 0); $('pSub').textContent = '';
  const already = items.length - todo.length;
  let done = 0, failed = 0, inARow = 0, gaveUp = '';
  const t0 = performance.now();
  for await (const { item, blob, error } of loaded(todo, cancel)) {
    if (!live()) return; // another folder, or Forget: leave everything to them
    if (error instanceof SlowDown) { gaveUp = error.detail; break; }
    if (pausing) break;
    try {
      if (error) throw error;
      const found = await analyze(blob);
      if (!live()) return;
      addToIndex(item.key, item.path, found);
      showFace(blob, found);
      liveMatch();
      if (item.href) keepPreview(item.key, await shrink(blob, PREVIEW));
      inARow = 0;
    } catch (e) {
      if (!live()) return;
      failed++;
      console.warn('Needle: could not scan', item.path, e);
      if (++inARow >= 10) { gaveUp = e.detail || e.message; break; } // something is wrong: stop, do not retry forever
    }
    done++;
    if (done % 25 === 0) save();
    const left = ((performance.now() - t0) / done) * (todo.length - done) / 1000;
    $('pCount').textContent = `${fmt.format(done)} of ${plural(todo.length, 'photo')} scanned`;
    $('pFill').style.setProperty('--p', done / todo.length);
    $('scanBox').style.setProperty('--fill', (already + done) / items.length);
    $('pSub').textContent = left > 5 ? `About ${left > 90 ? plural(Math.round(left / 60), 'minute') : plural(Math.round(left / 5) * 5, 'second')} left` : 'Almost done';
    $('rLiveText').textContent = `Still looking: ${fmt.format(already + done)} of ${plural(items.length, 'photo')} checked. New matches appear here as they are found.`;
  }
  if (!live()) return;
  scanning = false; pausing = false;
  say = sayStatus;
  $('progress').hidden = true;
  await save();
  if (!live()) return;
  clearTimeout(liveTimer); liveTimer = 0;
  if (base.length) rescore();
  updateScan();
  if (/^(Needle has|Google asked)/.test(gaveUp)) $('scanHint').textContent = `${gaveUp}.`;
  else if (gaveUp) $('scanHint').textContent = `Paused because photos stopped loading (${gaveUp}). Wait a few minutes, then carry on. Nothing scanned so far is lost.`;
  else if (failed) $('scanHint').textContent += ` ${plural(failed, 'photo')} could not be opened and will be tried again next time.`;
  await showPeople();
  if (live()) moveFocus($('scanRow').hidden ? ($('people').querySelector('.person') || $('addFace')) : $('scan'));
};

// ---------- people ----------
// Groups faces that look alike. Clear, big faces go first so each group starts from a good example.
async function groupPeople() {
  const pool = faces.filter((f) => f.s >= MIN_FACE).sort((a, b) => b.s - a.s);
  const groups = [];
  for (let i = 0; i < pool.length; i++) {
    const f = pool[i];
    let best = null, bestScore = SAME_PERSON;
    for (const g of groups) { const s = dot(f.v, g.center); if (s > bestScore) { bestScore = s; best = g; } }
    if (!best) { best = { sum: new Float32Array(f.v.length), members: [], keys: new Set() }; groups.push(best); }
    for (let k = 0; k < f.v.length; k++) best.sum[k] += f.v[k];
    best.center = unit(best.sum);
    best.members.push(f); best.keys.add(f.key);
    if (i % 300 === 299) await sleep(0); // keep the page responsive
  }
  // The same person can start two groups (say, indoor and outdoor light). Join groups whose faces are close.
  for (let merged = true; merged;) {
    merged = false;
    for (let a = 0; a < groups.length && !merged; a++) {
      for (let b = a + 1; b < groups.length && !merged; b++) {
        if (dot(groups[a].center, groups[b].center) < MERGE) continue;
        const A = groups[a], B = groups.splice(b, 1)[0];
        for (let k = 0; k < A.sum.length; k++) A.sum[k] += B.sum[k];
        A.center = unit(A.sum);
        A.members.push(...B.members); B.keys.forEach((x) => A.keys.add(x));
        A.members.sort((x, y) => y.s - x.s);
        merged = true;
      }
    }
  }
  return groups.filter((g) => g.keys.size >= 2).sort((a, b) => b.keys.size - a.keys.size);
}

let people = [], shownPeople = 0, grouping = null;
const crops = new Map(), thumbs = new Map(); // pictures already made, so nothing is fetched from Drive twice
async function showPeople() {
  if (grouping) return grouping;
  grouping = (async () => {
    stepState($('findBox'), 'active');
    $('peopleHint').innerHTML = '<span class="spinner small" aria-hidden="true"></span>Finding everyone in the photos...';
    people = await groupPeople();
    shownPeople = 0;
    $('people').replaceChildren();
    $('peopleHint').textContent = people.length
      ? `Tap a face to see their photos. ${plural(people.length, 'person', 'people')} appear in 2 or more photos.`
      : 'Nobody appears in 2 or more photos yet. Add photos of the person below instead.';
    morePeople();
  })();
  try { await grouping; } finally { grouping = null; }
}
function morePeople() {
  const next = people.slice(shownPeople, shownPeople + PEOPLE_PAGE);
  shownPeople += next.length;
  $('people').append(...next.map((g, i) => {
    const b = personButton(g);
    b.style.setProperty('--d', `${Math.min(i, 16) * 25}ms`);
    return b;
  }));
  $('morePeople').hidden = shownPeople >= people.length;
}
$('morePeople').onclick = morePeople;

function personButton(g) {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'person'; btn.setAttribute('aria-pressed', 'false');
  const ring = document.createElement('span'); ring.className = 'ring';
  const small = document.createElement('small'); small.textContent = plural(g.keys.size, 'photo');
  btn.append(ring, small);
  btn.setAttribute('aria-label', `Person in ${plural(g.keys.size, 'photo')}`);
  const face = g.members[0]; // the biggest, clearest one
  lazy(btn, async () => {
    const id = `${face.key}|${face.b}`;
    if (!crops.has(id)) crops.set(id, byKey.get(face.key).load(400).then((b) => picture(b, 176, face.b)));
    const img = document.createElement('img'); img.src = await crops.get(id); img.alt = ''; ring.append(img);
  });
  btn.onclick = () => {
    const examples = [...g.members].sort((a, b) => dot(b.v, g.center) - dot(a.v, g.center)).slice(0, EXAMPLES).map((m) => m.v);
    pick(btn, examples, PERSON_CUTOFF);
  };
  return btn;
}

// Loads pictures only when they scroll into view, through the same gentle Drive pace.
const lazyJobs = new WeakMap();
const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    observer.unobserve(e.target);
    lazyJobs.get(e.target)?.().catch((err) => console.warn('Needle: picture failed', err));
  }
}, { rootMargin: '200px' });
function lazy(el, job) { lazyJobs.set(el, job); observer.observe(el); }

// ---------- photos of the person, from this computer ----------
let refs = [];
$('addFace').onclick = $('nudgeAdd').onclick = () => $('refInput').click();
$('refInput').onchange = (e) => { addRefs([...e.target.files]); e.target.value = ''; };
dropZone($('faces'), addRefs);

async function addRefs(list) {
  list = list.filter((f) => IMAGE.test(f.name) || f.type.startsWith('image/'));
  if (!list.length) return;
  $('faces').classList.add('busy');
  $('refNote').textContent = 'Looking at the photos...';
  await ready;
  const missed = [];
  for (const file of list) {
    try {
      const found = await analyze(file);
      if (!found.length) { missed.push(file.name); continue; }
      const face = found.reduce((a, b) => (a.s > b.s ? a : b));
      refs.push({ v: face.v, crop: await picture(file, 192, face.b), name: file.name });
    } catch (e) { console.warn(e); missed.push(file.name); }
  }
  $('faces').classList.remove('busy');
  $('refNote').textContent = missed.length ? `No clear face found in ${missed.join(', ')}. Try a closer photo.` : '';
  renderRefs();
  searchAll();
}

function renderRefs() {
  $('faces').replaceChildren(...refs.map((r, i) => {
    const d = document.createElement('div');
    d.className = 'face';
    const img = document.createElement('img');
    img.src = r.crop; img.alt = `Face from ${r.name}`;
    const btn = document.createElement('button');
    btn.className = 'remove'; btn.type = 'button'; btn.textContent = '×'; btn.setAttribute('aria-label', `Remove ${r.name}`);
    btn.onclick = () => { URL.revokeObjectURL(r.crop); refs.splice(i, 1); renderRefs(); searchAll(); };
    d.append(img, btn);
    return d;
  }), $('addFace'));
  $('addLabel').textContent = refs.length ? 'Add another' : 'Add a photo';
  $('nudge').hidden = refs.length > 0; // done: their photos are on the way
}

// ---------- search, learning from your marks ----------
// "It's them" adds that face to what the person looks like. "Not them" adds it to what they do not
// look like, and any face closer to a "not them" face than to the person is dropped.
let markTimer = 0, freshTimer = 0, liveTimer = 0;
// While scanning, re-run the search every so often so new photos of the person join the results.
function liveMatch() {
  if (!base.length || liveTimer) return;
  liveTimer = setTimeout(() => { liveTimer = 0; rescore(); }, 1200);
}
let base = [], liked = new Map(), disliked = new Map(), scores = new Map();
const hiddenKeys = new Set();
const threshold = () => STRICTEST - (STRICTEST - LOOSEST) * $('tune').value / 100;

function search(targets, cutoff) {
  base = targets; liked = new Map(); disliked = new Map(); hiddenKeys.clear();
  $('tune').value = Math.round(((STRICTEST - cutoff) / (STRICTEST - LOOSEST)) * 100);
  clearTimeout(markTimer);
  $('grid').classList.add('fresh');
  rescore();
  clearTimeout(freshTimer);
  freshTimer = setTimeout(() => $('grid').classList.remove('fresh'), 1200);
  stepState($('results'), 'active');
  $('results').scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'start' });
}

function rescore() {
  const yes = [...base, ...liked.values()], no = [...disliked.values()];
  scores = new Map();
  for (const f of faces) {
    let p = -1;
    for (const t of yes) p = Math.max(p, dot(t, f.v));
    if (p < LOOSEST) continue;
    let n = -1;
    for (const t of no) n = Math.max(n, dot(t, f.v));
    if (n > p) continue;
    const cur = scores.get(f.key);
    if (!cur || p > cur.score) scores.set(f.key, { score: p, face: f });
  }
  render();
}

function mark(key, kind) {
  const hit = scores.get(key)?.face || faces.find((f) => f.key === key);
  liked.delete(key); disliked.delete(key); hiddenKeys.delete(key);
  if (kind === 'yes' && hit) liked.set(key, hit.v);
  if (kind === 'no') { hiddenKeys.add(key); if (hit) disliked.set(key, hit.v); }
  clearTimeout(markTimer);
  const t = tiles.get(key);
  if (kind === 'no' && t?.parentElement === $('grid') && !reduceMotion.matches) {
    t.classList.add('leaving'); // let it shrink away, then rearrange
    markTimer = setTimeout(rescore, 200);
  } else rescore();
  if (kind === 'no') {
    const h = $('hiddenCount');
    h.classList.remove('bump'); void h.offsetWidth; h.classList.add('bump');
  }
}

const tiles = new Map();
function tile(key) {
  if (tiles.has(key)) return tiles.get(key);
  const item = byKey.get(key);
  const fig = document.createElement('figure');
  fig.className = 'tile';
  const img = document.createElement('img'); img.alt = item.path;
  img.onload = () => img.classList.add('loaded');
  const pic = document.createElement('div'); pic.className = 'pic';
  const check = document.createElement('span'); check.className = 'check'; check.setAttribute('aria-hidden', 'true');
  check.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const actions = document.createElement('div'); actions.className = 'actions';
  const yes = document.createElement('button'); yes.type = 'button'; yes.className = 'yes';
  const no = document.createElement('button'); no.type = 'button'; no.className = 'no';
  actions.append(yes, no);
  // Tap the photo to open the original; the round button in the middle saves just this one.
  const open = document.createElement('a');
  open.className = 'open'; open.target = '_blank'; open.rel = 'noopener';
  open.setAttribute('aria-label', `Open ${item.path}`);
  if (item.href) open.href = item.href;
  else {
    open.href = '#';
    open.onclick = async (e) => {
      e.preventDefault();
      const url = URL.createObjectURL(await item.original());
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    };
  }
  const save = document.createElement('button');
  save.type = 'button'; save.className = 'save'; save.setAttribute('aria-label', `Download ${item.name}`);
  save.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>';
  save.onclick = async () => {
    if (save.disabled) return;
    save.disabled = true; save.classList.add('busy');
    try {
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await item.original()), download: item.name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) {
      console.warn('Needle: photo download failed', e);
      $('dlNote').textContent = e instanceof SlowDown ? `${e.detail}.` : `Could not download ${item.name}. Try again in a moment.`;
    } finally { save.disabled = false; save.classList.remove('busy'); }
  };
  const cap = document.createElement('figcaption');
  if (item.href) {
    const a = document.createElement('a');
    a.href = item.href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = item.path;
    cap.append(a);
  } else cap.textContent = item.path;
  open.append(img);
  pic.append(open, check, save, actions);
  fig.append(pic, cap);
  fig.sync = () => {
    const isYes = liked.has(key), isHidden = hiddenKeys.has(key);
    fig.classList.toggle('confirmed', isYes);
    fig.classList.remove('leaving');
    yes.hidden = isHidden;
    yes.textContent = isYes ? 'Undo' : "It's them";
    no.textContent = isHidden ? 'Put back' : 'Not them';
    yes.onclick = () => mark(key, isYes ? 'undo' : 'yes');
    no.onclick = () => mark(key, isHidden ? 'undo' : 'no');
    const s = scores.get(key)?.score;
    fig.title = item.path + (s ? `, ${Math.round(s * 100)}% match` : '');
  };
  lazy(img, async () => {
    if (!thumbs.has(key)) thumbs.set(key, item.load(400).then((b) => picture(b, 320)));
    img.src = await thumbs.get(key);
  });
  tiles.set(key, fig);
  return fig;
}

// Confirmed photos always show, whatever the slider says. Hidden photos only show in their own section.
function visible() {
  const t = threshold();
  return [...scores].filter(([k, s]) => !hiddenKeys.has(k) && (liked.has(k) || s.score >= t))
    .sort(([a, x], [b, y]) => (liked.has(b) - liked.has(a)) || (y.score - x.score)).map(([k]) => k);
}

function render() {
  const list = visible(), hid = [...hiddenKeys].filter((k) => byKey.has(k));
  const grid = list.map(tile), hiddenGrid = hid.map(tile);
  [...grid, ...hiddenGrid].forEach((f) => f.sync());
  grid.forEach((f, i) => f.style.setProperty('--d', `${Math.min(i, 20) * 30}ms`));
  const before = new Set($('grid').children);
  $('grid').replaceChildren(...grid);
  if (!$('grid').classList.contains('fresh')) {
    for (const f of grid) {
      if (before.has(f) || !before.size) continue;
      f.classList.add('arrive'); // a new match found while scanning
      f.addEventListener('animationend', () => f.classList.remove('arrive'), { once: true });
    }
  }
  $('rLive').hidden = !scanning;
  $('hiddenGrid').replaceChildren(...hiddenGrid);
  $('hiddenBox').hidden = !hid.length;
  $('hiddenCount').textContent = `Hidden, ${plural(hid.length, 'photo')}`;
  $('rTitle').textContent = `${plural(list.length, 'photo')} of them`;
  if (!$('download').classList.contains('busy')) {
    delete $('download').dataset.armed;
    $('dlNote').textContent = '';
    $('download').querySelector('.label').textContent = `Download ${plural(list.length, 'photo')}`;
    $('download').disabled = !list.length;
  }
  $('empty').hidden = list.length > 0;
}
$('tune').oninput = render;

$('download').onclick = async () => {
  const btn = $('download'), label = btn.querySelector('.label');
  if (btn.classList.contains('busy')) return;
  const count = visible().length;
  if (count > BIG_DOWNLOAD && sourceKey.startsWith('drive:') && btn.dataset.armed !== String(count)) {
    btn.dataset.armed = count;
    label.textContent = `Click again to get all ${fmt.format(count)}`;
    $('dlNote').textContent = `That is a lot of photos. To be gentle with Google, Needle fetches them one a second, so this takes about ${plural(Math.ceil(count / 60), 'minute')}. Keep this tab open.`;
    return;
  }
  delete btn.dataset.armed;
  btn.disabled = true; btn.classList.add('busy');
  let failed = 0, halt = '', got = 0;
  try {
    const chosen = visible().map((k) => byKey.get(k));
    const zip = new JSZip(), used = new Set();
    for (const [i, item] of chosen.entries()) {
      label.textContent = `Getting ${i + 1} of ${chosen.length}...`;
      btn.style.setProperty('--p', (i + 1) / chosen.length);
      try {
        let name = item.name, n = 1;
        while (used.has(name)) name = item.name.replace(/(\.[^.]+)?$/, ` (${++n})$1`);
        used.add(name);
        zip.file(name, await item.original());
        got++;
      } catch (e) {
        if (e instanceof SlowDown) { halt = e.detail; break; } // Google asked to stop: ask for nothing more
        failed++;
      }
    }
    if (!got) throw new Error('nothing downloaded');
    label.textContent = 'Preparing...';
    const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'photos-of-them.zip' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch (e) {
    console.warn('Needle: download failed', e);
    if (!halt) failed = -1;
  } finally {
    btn.classList.remove('busy'); btn.style.setProperty('--p', 0);
    render();
  }
  if (halt) $('dlNote').textContent = got ? `${halt}. The zip has the ${plural(got, 'photo')} downloaded before that.` : `${halt}.`;
  else if (failed) {
    $('dlNote').textContent = failed < 0
      ? 'The zip could not be made. Try again, or download fewer photos at a time.'
      : `${plural(failed, 'photo')} could not be downloaded. Open them from the links under each photo.`;
  }
};
