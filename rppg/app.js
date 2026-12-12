import { resample, pos, bandpass, heartRate, beats, rmssd, confidence, FS } from './dsp.js';

const $ = id => document.getElementById(id);
const el = { cam: $('cam'), overlay: $('overlay'), start: $('start'), status: $('status'), bpm: $('bpm'), conf: $('conf'),
  confText: $('confText'), hrv: $('hrv'), fps: $('fps'), win: $('win'), wave: $('wave'), trend: $('trend'), lang: $('lang'), method: $('method') };

const TEXT = {
  zh: { sub: '摄像头脉搏', method: '算法', start: '点击开启摄像头', hr: '心率', hrv: '心率变异 RMSSD', fps: '采样帧率', window: '分析窗',
    wave: '脉搏波形 · 7 s', trend: '心率趋势 · 60 s', scan: '手机扫码打开',
    scanNote: '用手机相机扫码，在手机浏览器里打开本页。运算在手机上完成，视频不上传。', scanLocal: '当前是本机地址，手机无法访问。部署到 https 网址后再扫码。',
    note: '仅用于研究演示，不是医疗器械，读数不能用于诊断。视频只在本机浏览器内处理，不上传。',
    loading: '正在加载人脸检测…', collecting: '保持面部在画面内，正在积累数据…', measuring: '测量中，请保持静止并避免说话',
    lost: '未检测到人脸，请正对摄像头', nodetector: '人脸检测不可用，改用画面中央区域：请把脸放在框内',
    denied: '无法打开摄像头：请允许摄像头权限，并通过 https 或 localhost 访问', high: '置信度高', mid: '置信度中', low: '置信度低' },
  en: { sub: 'Camera pulse', method: 'Method', start: 'Tap to start camera', hr: 'Heart rate', hrv: 'HRV (RMSSD)', fps: 'Sample rate', window: 'Window',
    wave: 'Pulse waveform · 7 s', trend: 'Heart rate trend · 60 s', scan: 'Open on your phone',
    scanNote: 'Scan with the phone camera to open this page in the phone browser. Processing runs on the phone; video is not uploaded.', scanLocal: 'This is a local address that a phone cannot reach. Scan after deploying to an https address.',
    note: 'Research demo only. Not a medical device; readings are not for diagnosis. Video is processed in this browser and never uploaded.',
    loading: 'Loading face detection…', collecting: 'Keep your face in view. Collecting data…', measuring: 'Measuring. Hold still and avoid talking',
    lost: 'No face found. Face the camera', nodetector: 'Face detection unavailable. Using the centre of the frame: keep your face inside the box',
    denied: 'Cannot open the camera. Allow camera access and use https or localhost', high: 'High confidence', mid: 'Medium confidence', low: 'Low confidence' },
};
let language = new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'zh';
let statusKey = '';
const t = k => TEXT[language][k] ?? k;
function applyLanguage() {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  document.querySelectorAll('[data-t]').forEach(n => { n.textContent = t(n.dataset.t); });
  el.lang.textContent = language === 'zh' ? 'EN' : '中';
  if (statusKey) el.status.textContent = t(statusKey);
  if (el.conf.dataset.level !== 'none') el.confText.textContent = t(el.conf.dataset.level);
}
function setStatus(key) { statusKey = key; el.status.textContent = key ? t(key) : ''; }
el.lang.onclick = () => { language = language === 'zh' ? 'en' : 'zh'; applyLanguage(); };
applyLanguage();

// ---------- state
const WINDOW_S = 10, KEEP_S = 20, GAP_S = 1.5;
const samples = { t: [], rgb: [] };      // mean skin colour per accepted frame
const trend = [];                         // {t, bpm, level}
let detector = null, detectorFailed = false, face = null, faceSeen = 0, frameCount = 0, lastEstimate = 0, shown = [];
let method = null;                        // optional neural estimator, see model.js
const probe = document.createElement('canvas'); probe.width = probe.height = 32;
const pctx = probe.getContext('2d', { willReadFrequently: true });

const manualRegion = new URLSearchParams(location.search).get('roi') === 'center';   // skip face detection, use a fixed box
async function loadDetector() {
  if (manualRegion) { detectorFailed = true; return; }
  try {
    const vision = await import('./vendor/mediapipe/vision_bundle.mjs');
    const files = await vision.FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', import.meta.url).href);
    const options = delegate => ({ baseOptions: { modelAssetPath: new URL('./models/blaze_face_short_range.tflite', import.meta.url).href, delegate },
      runningMode: 'VIDEO', minDetectionConfidence: 0.7 });
    try { detector = await vision.FaceDetector.createFromOptions(files, options('GPU')); }
    catch { detector = await vision.FaceDetector.createFromOptions(files, options('CPU')); }
  } catch (error) { console.warn('face detector unavailable', error); detectorFailed = true; }
}

// Region used for colour averaging: the middle of the detected face box (cheeks, nose, lower forehead).
function skinRegion(w, h) {
  if (face) return { x: face.x + 0.2 * face.w, y: face.y + 0.15 * face.h, w: 0.6 * face.w, h: 0.6 * face.h };
  if (detectorFailed) { const s = 0.36 * Math.min(w, h); return { x: (w - s) / 2, y: (h - s) / 2 - 0.04 * h, w: s, h: s }; }
  return null;
}
function meanColour(region) {
  pctx.drawImage(el.cam, region.x, region.y, region.w, region.h, 0, 0, 32, 32);
  const d = pctx.getImageData(0, 0, 32, 32).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
    if (lum < 25 || lum > 245) continue;          // skip shadows and clipped highlights
    r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
  }
  return n > 200 ? [r / n, g / n, b / n] : null;
}
function reset() { samples.t.length = samples.rgb.length = 0; shown = []; method?.reset?.(); }

function onFrame(now, meta) {
  const time = (now ?? performance.now()) / 1000, w = el.cam.videoWidth, h = el.cam.videoHeight;
  frameCount++;
  if (detector && frameCount % 3 === 1) {
    try {
      const found = detector.detectForVideo(el.cam, performance.now()).detections[0]?.boundingBox;
      if (found) { face = { x: found.originX, y: found.originY, w: found.width, h: found.height }; faceSeen = time; }
      else if (time - faceSeen > 1) face = null;
    } catch (error) { console.warn(error); detector = null; detectorFailed = true; }
  }
  const region = w ? skinRegion(w, h) : null, colour = region ? meanColour(region) : null;
  if (colour) {
    const last = samples.t[samples.t.length - 1];
    if (last !== undefined && (time - last > GAP_S || time < last)) reset();   // never interpolate across a gap
    if (!(time <= samples.t[samples.t.length - 1])) { samples.t.push(time); samples.rgb.push(colour); method?.push?.(el.cam, face ?? region, time); }
    while (samples.t.length && time - samples.t[0] > KEEP_S) { samples.t.shift(); samples.rgb.shift(); }
  }
  drawOverlay(w, h, region);
  if (now - lastEstimate > 500) { lastEstimate = now; estimate(time, !!colour); }
  schedule();
}
function schedule() {
  if (el.cam.requestVideoFrameCallback) el.cam.requestVideoFrameCallback(onFrame);
  else requestAnimationFrame(ts => onFrame(ts));
}

function estimate(time, tracking) {
  const n = samples.t.length, span = n > 1 ? samples.t[n - 1] - samples.t[0] : 0;
  el.fps.textContent = span > 1 ? (n / span).toFixed(0) : '—';
  el.win.textContent = Math.min(WINDOW_S, span).toFixed(0);
  if (!tracking) { setStatus(detector || detectorFailed ? (detectorFailed ? 'nodetector' : 'lost') : 'loading'); stale(); drawWave(null); return; }
  if (span < 5) { setStatus(detectorFailed ? 'nodetector' : 'collecting'); stale(); return; }
  setStatus(detectorFailed ? 'nodetector' : 'measuring');
  const u = resample(samples.t, samples.rgb);
  const neural = method?.wave?.();
  if (method && !neural) { setStatus('collecting'); stale(); return; }
  const bvp = neural ?? bandpass(pos(u.r, u.g, u.b));
  const recent = bvp.slice(-WINDOW_S * FS), hr = heartRate(recent), level = confidence(hr.quality);
  drawWave(bvp.slice(-7 * FS));
  el.conf.dataset.level = level; el.confText.textContent = t(level);
  if (hr.bpm && level !== 'low') {
    shown.push(hr.bpm); if (shown.length > 5) shown.shift();
    const median = [...shown].sort((a, b) => a - b)[shown.length >> 1];
    el.bpm.textContent = Math.round(median); el.bpm.classList.remove('stale');
    trend.push({ t: time, bpm: median, level });
    const v = span >= WINDOW_S && level === 'high' ? rmssd(beats(recent)) : null;
    el.hrv.textContent = v ? v.toFixed(0) : '—';
  } else { stale(); el.hrv.textContent = '—'; }
  while (trend.length && time - trend[0].t > 60) trend.shift();
  drawTrend(time);
}
function stale() { el.bpm.classList.add('stale'); if (!shown.length) { el.conf.dataset.level = 'none'; el.confText.textContent = '—'; } }

// ---------- drawing
function fit(canvas) {
  const r = canvas.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== Math.round(r.width * k)) { canvas.width = Math.round(r.width * k); canvas.height = Math.round(r.height * k); }
  const c = canvas.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, r.width, r.height);
  return { c, w: r.width, h: r.height };
}
function drawOverlay(w, h, region) {
  if (!w) return;
  if (el.overlay.width !== w) { el.overlay.width = w; el.overlay.height = h; }
  const c = el.overlay.getContext('2d'); c.clearRect(0, 0, w, h);
  if (!region) return;
  c.lineWidth = Math.max(2, w / 320); c.strokeStyle = face ? '#4fd08a' : '#f2c14e';
  c.strokeRect(region.x, region.y, region.w, region.h);
}
function drawWave(x) {
  const { c, w, h } = fit(el.wave);
  if (!x || x.length < 2) return;
  let peak = 1e-9; for (const v of x) peak = Math.max(peak, Math.abs(v));
  c.beginPath(); c.lineWidth = 1.6; c.strokeStyle = '#ff8c74';
  for (let i = 0; i < x.length; i++) { const px = i / (7 * FS - 1) * w, py = h / 2 - x[i] / peak * (h / 2 - 6); i ? c.lineTo(px, py) : c.moveTo(px, py); }
  c.stroke();
}
function drawTrend(now) {
  const { c, w, h } = fit(el.trend);
  if (!trend.length) return;
  let lo = Infinity, hi = -Infinity; for (const p of trend) { lo = Math.min(lo, p.bpm); hi = Math.max(hi, p.bpm); }
  lo = Math.floor((lo - 5) / 10) * 10; hi = Math.ceil((hi + 5) / 10) * 10;
  c.font = '11px Consolas, monospace'; c.fillStyle = '#98a6b7'; c.strokeStyle = '#bccde221'; c.lineWidth = 1;
  for (const v of [lo, hi]) { const y = v === lo ? h - 4 : 12; c.fillText(String(v), 2, y); }
  c.beginPath(); c.moveTo(30, 6.5); c.lineTo(w, 6.5); c.moveTo(30, h - 6.5); c.lineTo(w, h - 6.5); c.stroke();
  c.beginPath(); c.lineWidth = 1.8; c.strokeStyle = '#5ecbef';
  trend.forEach((p, i) => { const px = 30 + (1 - (now - p.t) / 60) * (w - 32), py = h - 6 - (p.bpm - lo) / (hi - lo) * (h - 12); i ? c.lineTo(px, py) : c.moveTo(px, py); });
  c.stroke();
}

// ---------- optional neural method: present only when models/manifest.json exists
async function loadMethods() {
  try {
    const response = await fetch(new URL('./models/manifest.json', import.meta.url));
    if (!response.ok) return;
    const manifest = await response.json();
    if (!manifest.models?.length) return;
    const { createEstimator } = await import('./model.js');
    for (const entry of manifest.models ?? []) {
      const option = document.createElement('option'); option.value = entry.id; option.textContent = entry.label; el.method.append(option);
    }
    const wanted = new URLSearchParams(location.search).get('method') ?? 'facephys';   // FacePhys by default
    el.method.onchange = async () => {
      const entry = (manifest.models ?? []).find(m => m.id === el.method.value);
      method = null; reset();
      if (entry) { try { method = await createEstimator(entry); } catch (error) { console.warn(error); el.method.value = 'pos'; } }
    };
    if (wanted && [...el.method.options].some(o => o.value === wanted)) { el.method.value = wanted; el.method.onchange(); }
  } catch { /* no neural models shipped */ }
}

el.start.onclick = async () => {
  el.start.hidden = true; setStatus('loading');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
    el.cam.srcObject = stream; await el.cam.play();
  } catch (error) { console.warn(error); el.start.hidden = false; setStatus('denied'); return; }
  schedule();
  await loadDetector();
};
loadMethods();

// QR code of this page's own address, for opening it on a phone
(function drawQr() {
  if (typeof qrcode !== 'function') return;
  const url = new URL(location.href); url.searchParams.delete('roi');
  const code = qrcode(0, 'M'); code.addData(url.href); code.make();
  const canvas = $('qr'), c = canvas.getContext('2d'), n = code.getModuleCount(), quiet = 3, cell = Math.floor(canvas.width / (n + 2 * quiet)), off = Math.floor((canvas.width - cell * n) / 2);
  c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.fillStyle = '#0b1220';
  for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) if (code.isDark(r, q)) c.fillRect(off + q * cell, off + r * cell, cell, cell);
  $('scanWarn').hidden = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  $('scan').hidden = false;
})();
