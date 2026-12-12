// Signal processing for camera pulse measurement. No DOM access: runs in the page and in Node tests.
//
// POS: Wang, den Brinker, Stuijk, de Haan, "Algorithmic Principles of Remote PPG",
// IEEE Trans. Biomed. Eng. 64(7), 2017.

export const FS = 30;            // uniform sample rate after resampling, Hz
export const HR_MIN = 42;        // bpm
export const HR_MAX = 180;       // bpm

// Linear resampling of irregular camera timestamps onto a uniform grid.
// t in seconds (ascending), rgb = [[r,g,b], ...]. Returns {t0, r, g, b} at FS.
export function resample(t, rgb, fs = FS) {
  const n = t.length;
  if (n < 2) return { t0: t[0] ?? 0, r: [], g: [], b: [] };
  const t0 = t[0], m = Math.floor((t[n - 1] - t0) * fs) + 1;
  const r = new Float64Array(m), g = new Float64Array(m), b = new Float64Array(m);
  let j = 0;
  for (let i = 0; i < m; i++) {
    const ti = t0 + i / fs;
    while (j < n - 2 && t[j + 1] < ti) j++;
    const span = t[j + 1] - t[j], a = span > 0 ? Math.min(1, Math.max(0, (ti - t[j]) / span)) : 0;
    r[i] = rgb[j][0] + a * (rgb[j + 1][0] - rgb[j][0]);
    g[i] = rgb[j][1] + a * (rgb[j + 1][1] - rgb[j][1]);
    b[i] = rgb[j][2] + a * (rgb[j + 1][2] - rgb[j][2]);
  }
  return { t0, r, g, b };
}

// Plane-Orthogonal-to-Skin pulse extraction with overlap-add. Window 1.6 s.
export function pos(r, g, b, fs = FS) {
  const n = r.length, w = Math.round(1.6 * fs), h = new Float64Array(n), cover = new Float64Array(n);
  if (n < w) return h;
  const s1 = new Float64Array(w), s2 = new Float64Array(w);
  for (let e = w; e <= n; e++) {
    const s = e - w;
    let mr = 0, mg = 0, mb = 0;
    for (let i = s; i < e; i++) { mr += r[i]; mg += g[i]; mb += b[i]; }
    mr /= w; mg /= w; mb /= w;
    if (mr < 1e-6 || mg < 1e-6 || mb < 1e-6) continue;
    let m1 = 0, m2 = 0;
    for (let i = 0; i < w; i++) {
      const cr = r[s + i] / mr, cg = g[s + i] / mg, cb = b[s + i] / mb;
      s1[i] = cg - cb;               // projection [0, 1, -1]
      s2[i] = -2 * cr + cg + cb;     // projection [-2, 1, 1]
      m1 += s1[i]; m2 += s2[i];
    }
    m1 /= w; m2 /= w;
    let v1 = 0, v2 = 0;
    for (let i = 0; i < w; i++) { v1 += (s1[i] - m1) ** 2; v2 += (s2[i] - m2) ** 2; }
    const alpha = v2 > 1e-18 ? Math.sqrt(v1 / v2) : 0;
    let mp = 0;
    for (let i = 0; i < w; i++) mp += s1[i] + alpha * s2[i];
    mp /= w;
    for (let i = 0; i < w; i++) { h[s + i] += s1[i] + alpha * s2[i] - mp; cover[s + i]++; }
  }
  // the first and last samples are covered by fewer windows: average so the newest samples keep full amplitude
  for (let i = 0; i < n; i++) if (cover[i]) h[i] /= cover[i];
  return h;
}

// Second-order Butterworth band-pass built from a high-pass and a low-pass biquad, run forward and backward.
function biquad(type, fc, fs) {
  const w0 = 2 * Math.PI * fc / fs, c = Math.cos(w0), al = Math.sin(w0) / Math.SQRT2;
  const a0 = 1 + al;
  const b = type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
  return { b: b.map(v => v / a0), a: [1, -2 * c / a0, (1 - al) / a0] };
}
function run(x, { b, a }) {
  const y = new Float64Array(x.length);
  let x1 = x[0] ?? 0, x2 = x1, y1 = 0, y2 = 0;
  // start from steady state for a constant input so the edge transient stays small
  const dc = (b[0] + b[1] + b[2]) / (1 + a[1] + a[2]); y1 = y2 = dc * x1;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
export function bandpass(x, fs = FS, lo = HR_MIN / 60, hi = HR_MAX / 60) {
  const f = [biquad('hp', lo, fs), biquad('lp', hi, fs)];
  let y = Float64Array.from(x);
  for (const q of f) y = run(y, q);
  y.reverse();
  for (const q of f) y = run(y, q);
  y.reverse();
  return y;
}

// Heart rate from a Hann-windowed periodogram evaluated on a 0.5 bpm grid.
// Returns {bpm, quality}: quality is the share of in-band power within ±6 bpm of the peak
// and of its second harmonic (0..1).
export function heartRate(x, fs = FS) {
  const n = x.length;
  if (n < fs * 4) return { bpm: null, quality: 0 };
  const win = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[i];
  mean /= n;
  for (let i = 0; i < n; i++) win[i] = (x[i] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
  const grid = [], pw = [];
  for (let bpm = HR_MIN; bpm <= 2 * HR_MAX; bpm += 0.5) {
    const w = 2 * Math.PI * bpm / 60 / fs;
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) { re += win[i] * Math.cos(w * i); im -= win[i] * Math.sin(w * i); }
    grid.push(bpm); pw.push(re * re + im * im);
  }
  let k = 0;
  for (let i = 0; i < grid.length && grid[i] <= HR_MAX; i++) if (pw[i] > pw[k]) k = i;
  const bpm = grid[k];
  let near = 0, total = 0;
  for (let i = 0; i < grid.length; i++) {
    total += pw[i];
    if (Math.abs(grid[i] - bpm) <= 6 || Math.abs(grid[i] - 2 * bpm) <= 6) near += pw[i];
  }
  return { bpm, quality: total > 0 ? near / total : 0 };
}

// Beat-to-beat intervals from the filtered pulse wave: local maxima above zero, at least 0.33 s apart,
// refined by a parabola through the three samples around each maximum.
export function beats(x, fs = FS) {
  const peaks = [], gap = Math.round(fs / 3);
  let sd = 0;
  for (const v of x) sd += v * v;
  sd = Math.sqrt(sd / Math.max(1, x.length));
  for (let i = 1; i < x.length - 1; i++) {
    if (x[i] > 0.3 * sd && x[i] >= x[i - 1] && x[i] > x[i + 1]) {
      const d = x[i - 1] - 2 * x[i] + x[i + 1], off = d !== 0 ? 0.5 * (x[i - 1] - x[i + 1]) / d : 0;
      const p = i + off;
      if (peaks.length && p - peaks[peaks.length - 1].p < gap) {
        if (x[i] > peaks[peaks.length - 1].v) peaks[peaks.length - 1] = { p, v: x[i] };
      } else peaks.push({ p, v: x[i] });
    }
  }
  const ibi = [];
  for (let i = 1; i < peaks.length; i++) ibi.push((peaks[i].p - peaks[i - 1].p) / fs * 1000);
  return ibi;
}

// RMSSD in ms from intervals inside the plausible heart-rate range; null with fewer than 5 intervals.
export function rmssd(ibi) {
  const ok = ibi.filter(v => v >= 60000 / HR_MAX && v <= 60000 / HR_MIN);
  if (ok.length < 5) return null;
  let s = 0;
  for (let i = 1; i < ok.length; i++) s += (ok[i] - ok[i - 1]) ** 2;
  return Math.sqrt(s / (ok.length - 1));
}

export function confidence(quality) { return quality >= 0.6 ? 'high' : quality >= 0.4 ? 'mid' : 'low'; }
