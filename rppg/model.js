// Frame-by-frame neural pulse estimator running in the browser with onnxruntime-web (WebAssembly).
// The graph takes one 36x36 RGB face crop, the time since the previous frame, and the carried state;
// it returns one pulse sample and the new state. Converted from open-rppg FacePhys, see tools/export_facephys.py.
import { bandpass, FS } from './dsp.js';

const SIZE = 36, KEEP_S = 20, MAX_QUEUE = 3;

export async function createEstimator(entry) {
  const ort = await import('./vendor/ort/ort.wasm.min.mjs');
  ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
  ort.env.wasm.numThreads = 1;      // threads need cross-origin isolation headers, which static hosts rarely send
  const at = name => new URL(`./models/${name}`, import.meta.url).href;
  const [session, meta, blob] = await Promise.all([
    ort.InferenceSession.create(at(entry.onnx), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }),
    fetch(at(entry.meta)).then(r => r.json()),
    fetch(at(entry.state)).then(r => r.arrayBuffer()),
  ]);
  const initial = new Float32Array(blob);
  const crop = document.createElement('canvas'); crop.width = crop.height = SIZE;
  const ctx = crop.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';

  let state, queue = [], busy = false, lastTime = null, out = { t: [], y: [] }, epoch = 0, cost = 0;
  function reset() {
    state = {}; let offset = 0;
    for (const s of meta.states) {
      const n = s.shape.reduce((a, b) => a * b, 1);
      state[s.name] = new ort.Tensor('float32', initial.slice(offset, offset + n), s.shape); offset += n;
    }
    queue = []; lastTime = null; out = { t: [], y: [] }; epoch++;
  }
  reset();

  async function pump() {
    if (busy) return;
    busy = true;
    while (queue.length) {
      const job = queue.shift(), mine = epoch, began = performance.now();
      const feeds = { frame: new ort.Tensor('float32', job.pixels, [1, SIZE, SIZE, 3]), dt: new ort.Tensor('float32', Float32Array.of(job.dt), [1]), ...state };
      let result;
      try { result = await session.run(feeds); } catch (error) { console.warn('model inference failed', error); break; }
      if (mine !== epoch) continue;                      // reset happened while this frame was running
      for (const s of meta.states) state[s.name] = result['n' + s.name];
      out.t.push(job.time); out.y.push(result.bvp.data[0]);
      while (out.t.length && job.time - out.t[0] > KEEP_S) { out.t.shift(); out.y.shift(); }
      cost = 0.9 * cost + 0.1 * (performance.now() - began);
    }
    busy = false;
  }

  return {
    reset,
    get costMs() { return cost; },
    // video: the camera element; box: face box in video pixels; time: frame time in seconds
    push(video, box, time) {
      if (queue.length >= MAX_QUEUE) return;             // device too slow: skip this frame, the next dt covers the gap
      ctx.drawImage(video, box.x, box.y, box.w, box.h, 0, 0, SIZE, SIZE);
      const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data, pixels = new Float32Array(SIZE * SIZE * 3);
      for (let i = 0, j = 0; i < rgba.length; i += 4) { pixels[j++] = rgba[i] / 255; pixels[j++] = rgba[i + 1] / 255; pixels[j++] = rgba[i + 2] / 255; }
      const dt = lastTime === null ? 1 / 30 : Math.min(0.2, Math.max(1 / 120, time - lastTime));
      lastTime = time; queue.push({ pixels, dt, time }); pump();
    },
    // Pulse wave on a uniform 30 Hz grid, band-passed like the POS output; null until 2 s are available.
    wave() {
      const n = out.t.length;
      if (n < 2 || out.t[n - 1] - out.t[0] < 2) return null;
      const m = Math.floor((out.t[n - 1] - out.t[0]) * FS) + 1, y = new Float64Array(m);
      for (let i = 0, j = 0; i < m; i++) {
        const ti = out.t[0] + i / FS;
        while (j < n - 2 && out.t[j + 1] < ti) j++;
        const span = out.t[j + 1] - out.t[j], a = span > 0 ? Math.min(1, Math.max(0, (ti - out.t[j]) / span)) : 0;
        y[i] = out.y[j] + a * (out.y[j + 1] - out.y[j]);
      }
      return bandpass(y);
    },
  };
}
