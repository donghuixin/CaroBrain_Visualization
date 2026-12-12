// node rppg/test/dsp.test.mjs
import assert from 'node:assert/strict';
import { resample, pos, bandpass, heartRate, beats, rmssd, FS } from '../dsp.js';

let seed = 7;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

// Synthetic face colour trace: skin mean, pulse along the blood-volume colour direction,
// larger brightness changes (motion, lighting) along [1,1,1], sensor noise, irregular frame times.
function trace(bpm, seconds = 14, pulse = 0.004, motion = 0.02, noise = 0.0015) {
  const t = [], rgb = [], mean = [150, 105, 90], pv = [0.33, 0.77, 0.53];
  let now = 0;
  while (now < seconds) {
    const p = Math.sin(2 * Math.PI * bpm / 60 * now) + 0.3 * Math.sin(4 * Math.PI * bpm / 60 * now);
    const m = Math.sin(2 * Math.PI * 0.25 * now) + 0.5 * Math.sin(2 * Math.PI * 1.9 * now + 1);
    t.push(now);
    rgb.push(mean.map((c, i) => c * (1 + pulse * pv[i] * p + motion * m + noise * gauss())));
    now += (1 / 28) * (0.8 + 0.4 * rnd());
  }
  return { t, rgb };
}
function estimate({ t, rgb }) {
  const u = resample(t, rgb), bvp = bandpass(pos(u.r, u.g, u.b));
  const last = bvp.slice(-10 * FS);
  return { ...heartRate(last), ibi: beats(last) };
}

for (const bpm of [50, 62, 75, 90, 110, 135, 160]) {
  const e = estimate(trace(bpm));
  console.log(`true ${bpm}  estimated ${e.bpm}  quality ${e.quality.toFixed(2)}`);
  assert.ok(Math.abs(e.bpm - bpm) <= 2, `heart rate off at ${bpm}: ${e.bpm}`);
  assert.ok(e.quality > 0.5, `quality too low at ${bpm}`);
}
// Green channel alone must fail where POS succeeds: the 1.9 Hz brightness change (114 bpm) dominates.
{
  const { t, rgb } = trace(75); const u = resample(t, rgb);
  const g = heartRate(bandpass(u.g).slice(-10 * FS));
  console.log(`green only at true 75: ${g.bpm}`);
  assert.ok(Math.abs(g.bpm - 114) <= 3);
}
// Noise only: quality must be low.
{
  const e = estimate(trace(75, 14, 0, 0, 0.003));
  console.log(`noise only: quality ${e.quality.toFixed(2)}`);
  assert.ok(e.quality < 0.4);
}
// Interval statistics on a clean pulse with known variability.
{
  const x = []; let phase = 0; const ibiTrue = [];
  for (let k = 0; k < 14; k++) ibiTrue.push(800 + (k % 2 ? 30 : -30));
  let beat = 0, left = ibiTrue[0] / 1000;
  for (let i = 0; i < 11 * FS; i++) {
    x.push(Math.cos(2 * Math.PI * phase));
    phase += 1 / FS / (ibiTrue[beat] / 1000); left -= 1 / FS;
    if (phase >= 1) { phase -= 1; beat = Math.min(beat + 1, ibiTrue.length - 1); }
  }
  const r = rmssd(beats(Float64Array.from(x)));
  console.log(`RMSSD true 60 ms, estimated ${r.toFixed(1)} ms`);
  assert.ok(Math.abs(r - 60) < 8);
}
console.log('all DSP tests passed');
