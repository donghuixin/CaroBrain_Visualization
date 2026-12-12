// Camera pulse engine shared by the CaroBrain viewer panel and the standalone test page.
// Opens the front camera, tracks the face, and reports heart rate about twice a second.
import { resample, pos, bandpass, heartRate, beats, rmssd, confidence, FS } from './dsp.js';

const WINDOW_S = 10, KEEP_S = 20, GAP_S = 1.5, DETECT_S = 0.3, MIN_FPS = 10;
const query = new URLSearchParams(location.search);

// onUpdate({status, bpm, level, quality, hrv, fps, span, wave}) ; onFrame({width, height, region, tracked})
export function createPulseEngine({ video, onUpdate = () => {}, onFrame = () => {} }) {
  const samples = { t: [], rgb: [] };
  const probe = document.createElement('canvas'); probe.width = probe.height = 32;
  const pctx = probe.getContext('2d', { willReadFrequently: true });
  let detector = null, detectorFailed = query.get('roi') === 'center', face = null, faceSeen = 0, frames = 0, lastEstimate = 0, lastDetect = -1, resets = 0;
  let shown = [], method = null, running = false, stream = null, manifest = null, token = 0;

  async function loadDetector() {
    if (detector || detectorFailed) return;
    try {
      const vision = await import('./vendor/mediapipe/vision_bundle.mjs');
      const files = await vision.FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', import.meta.url).href);
      const options = delegate => ({ baseOptions: { modelAssetPath: new URL('./models/blaze_face_short_range.tflite', import.meta.url).href, delegate },
        runningMode: 'VIDEO', minDetectionConfidence: 0.7 });
      try { detector = await vision.FaceDetector.createFromOptions(files, options('GPU')); }
      catch { detector = await vision.FaceDetector.createFromOptions(files, options('CPU')); }
    } catch (error) { console.warn('face detector unavailable', error); detectorFailed = true; }
  }
  // Colour is averaged over the middle of the face box (cheeks, nose, lower forehead).
  function skinRegion(w, h) {
    if (face) return { x: face.x + 0.2 * face.w, y: face.y + 0.15 * face.h, w: 0.6 * face.w, h: 0.6 * face.h };
    if (detectorFailed) { const s = 0.36 * Math.min(w, h); return { x: (w - s) / 2, y: (h - s) / 2 - 0.04 * h, w: s, h: s }; }
    return null;
  }
  function meanColour(region) {
    pctx.drawImage(video, region.x, region.y, region.w, region.h, 0, 0, 32, 32);
    const d = pctx.getImageData(0, 0, 32, 32).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (lum < 25 || lum > 245) continue;        // skip shadows and clipped highlights
      r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
    }
    return n > 200 ? [r / n, g / n, b / n] : null;
  }
  function reset() { samples.t.length = samples.rgb.length = 0; shown = []; method?.reset?.(); }

  function frame(now, meta) {
    if (!running) return;
    // Wall-clock time of the callback. The video's own mediaTime is not used: some browsers report a
    // constant value for live camera streams, which would stop sampling after the first frame.
    const time = (now ?? performance.now()) / 1000, w = video.videoWidth, h = video.videoHeight;
    frames++;
    if (detector && time - lastDetect >= DETECT_S) {
      lastDetect = time;
      try {
        const found = detector.detectForVideo(video, performance.now()).detections[0]?.boundingBox;
        if (found) { face = { x: found.originX, y: found.originY, w: found.width, h: found.height }; faceSeen = time; }
        else if (time - faceSeen > 1.5) face = null;
      } catch (error) { console.warn(error); detector = null; detectorFailed = true; }
    }
    const region = w ? skinRegion(w, h) : null, colour = region ? meanColour(region) : null;
    if (colour) {
      const last = samples.t[samples.t.length - 1];
      if (last !== undefined && (time - last > GAP_S || time < last)) { reset(); resets++; }     // never interpolate across a long gap
      if (!(time <= samples.t[samples.t.length - 1])) { samples.t.push(time); samples.rgb.push(colour); method?.push?.(video, face ?? region, time); }
      while (samples.t.length && time - samples.t[0] > KEEP_S) { samples.t.shift(); samples.rgb.shift(); }
    }
    onFrame({ width: w, height: h, region, tracked: !!face });
    if (now - lastEstimate > 500) { lastEstimate = now; estimate(!!colour); }
    schedule();
  }
  function schedule() {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(frame);
    else requestAnimationFrame(ts => frame(ts));
  }
  function estimate(tracking) {
    const n = samples.t.length, span = n > 1 ? samples.t[n - 1] - samples.t[0] : 0;
    const base = { bpm: null, level: 'none', quality: 0, hrv: null, wave: null, fps: span > 1 ? n / span : null, span: Math.min(WINDOW_S, span), resets };
    if (!tracking) return onUpdate({ ...base, status: detectorFailed ? 'nodetector' : detector ? 'lost' : 'loading' });
    if (span < 5) return onUpdate({ ...base, status: detectorFailed ? 'nodetector' : 'collecting' });
    // Below about 10 samples a second the pulse band is not sampled densely enough: report that instead of a number.
    if (base.fps < MIN_FPS) return onUpdate({ ...base, status: 'slow' });
    const neural = method?.wave?.();
    if (method && !neural) return onUpdate({ ...base, status: 'collecting' });
    const u = resample(samples.t, samples.rgb), bvp = neural ?? bandpass(pos(u.r, u.g, u.b));
    const recent = bvp.slice(-WINDOW_S * FS), hr = heartRate(recent), level = confidence(hr.quality);
    const result = { ...base, status: detectorFailed ? 'nodetector' : 'measuring', level, quality: hr.quality, wave: bvp.slice(-7 * FS) };
    if (hr.bpm && level !== 'low') {
      shown.push(hr.bpm); if (shown.length > 5) shown.shift();
      result.bpm = [...shown].sort((a, b) => a - b)[shown.length >> 1];
      result.hrv = span >= WINDOW_S && level === 'high' ? rmssd(beats(recent)) : null;
    }
    onUpdate(result);
  }

  return {
    get running() { return running; },
    // Resolves once the camera is delivering frames; rejects when the camera cannot be opened.
    async start() {
      if (running) return;
      stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
      video.srcObject = stream; await video.play();
      running = true; reset(); schedule(); loadDetector();
    },
    stop() {
      running = false; stream?.getTracks().forEach(track => track.stop()); stream = null; video.srcObject = null; face = null; reset();
    },
    // [{id, label}] of neural methods shipped next to the page; POS is always available as 'pos'.
    async methods() {
      if (!manifest) {
        try { const r = await fetch(new URL('./models/manifest.json', import.meta.url)); manifest = r.ok ? await r.json() : { models: [] }; }
        catch { manifest = { models: [] }; }
      }
      return manifest.models ?? [];
    },
    async setMethod(id) {
      const mine = ++token, entry = (await this.methods()).find(m => m.id === id);
      method = null; reset();
      if (!entry) return 'pos';
      const { createEstimator } = await import('./model.js'), created = await createEstimator(entry);
      if (mine === token) method = created;
      return id;
    },
  };
}
