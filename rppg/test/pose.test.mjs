// node rppg/test/pose.test.mjs
import assert from 'node:assert/strict';
import { createPoseLock, quatFromMatrix, euler, angle, mul, conj, mirrored } from '../poselock.js';

const rad = d => d * Math.PI / 180;
const axis = (x, y, z, deg) => { const s = Math.sin(rad(deg) / 2); return [x * s, y * s, z * s, Math.cos(rad(deg) / 2)]; };
const yaw = d => axis(0, 1, 0, d), pitch = d => axis(-1, 0, 0, d), roll = d => axis(0, 0, -1, d);
// column-major 4x4 from a quaternion, with a scale and a translation that must be ignored
function matrix(q, scale = 1) {
  const [x, y, z, w] = q;
  const r = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
  return [r[0] * scale, r[1] * scale, r[2] * scale, 0, r[3] * scale, r[4] * scale, r[5] * scale, 0, r[6] * scale, r[7] * scale, r[8] * scale, 0, 1, -2, -45, 1];
}
let seed = 3;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

// matrix -> quaternion round trip over random rotations, including near 180 degrees and with scale
for (let i = 0; i < 500; i++) {
  const v = [rnd() - .5, rnd() - .5, rnd() - .5], n = Math.hypot(...v), q = axis(v[0] / n, v[1] / n, v[2] / n, i < 20 ? 179.9 : 360 * rnd());
  assert.ok(angle(quatFromMatrix(matrix(q, 0.5 + rnd())), q) < 1e-3, 'round trip ' + i);
}
// angle conventions
for (const d of [-40, -5, 12, 33]) {
  assert.ok(Math.abs(euler(yaw(d)).yaw - d) < 1e-6 && Math.abs(euler(pitch(d)).pitch - d) < 1e-6 && Math.abs(euler(roll(d)).roll - d) < 1e-6);
  // a mirror keeps the nod and reverses turn and tilt
  assert.ok(Math.abs(euler(mirrored(yaw(d))).yaw + d) < 1e-6 && Math.abs(euler(mirrored(pitch(d))).pitch - d) < 1e-6 && Math.abs(euler(mirrored(roll(d))).roll + d) < 1e-6);
}
// turning to the subject's left moves the nose towards +x, chin up moves it towards +y
const nose = q => { const p = mul(mul(q, [0, 0, 1, 0]), conj(q)); return p.slice(0, 3); };
assert.ok(nose(yaw(20))[0] > 0.3 && nose(pitch(20))[1] > 0.3);

const jitter = (q, deg) => mul(axis(rnd() - .5, rnd() - .5, rnd() - .5, deg * (rnd() + .2)), q);
const run = (lock, from, to, pose, fps = 15) => { let out; for (let t = from; t < to; t += 1 / fps) out = lock.push(pose(t), t); return out; };

// steady, slightly off-axis pose with landmark jitter: locks after the settle time and becomes the reference
{
  const lock = createPoseLock(), rest = mul(yaw(8), pitch(-12));
  assert.equal(lock.push(null, 0).state, 'search');
  assert.equal(run(lock, 0.1, 1.2, () => jitter(rest, 1)).state, 'settling');
  const locked = run(lock, 1.2, 2.0, () => jitter(rest, 1));
  assert.equal(locked.state, 'locked'); assert.ok(angle(locked.q, [0, 0, 0, 1]) < 2.5, 'reference is the resting pose');
  // a 25 degree turn from rest is reported as about 25 degrees of yaw, whatever the resting pose was
  const turned = lock.push(mul(yaw(25), rest), 2.1), e = euler(turned.q);
  assert.ok(Math.abs(e.yaw - 25) < 2 && Math.abs(e.pitch) < 2 && Math.abs(e.roll) < 2, JSON.stringify(e));
  // short dropouts hold the last pose; a long one unlocks
  assert.equal(lock.push(null, 2.6).state, 'locked'); assert.ok(angle(lock.push(null, 2.9).q, turned.q) < 1e-3);
  assert.equal(lock.push(null, 3.5).state, 'search');
}
// a moving head does not lock; it locks once it stops
{
  const lock = createPoseLock();
  assert.equal(run(lock, 0, 4, t => yaw(20 * Math.sin(2 * t))).state, 'settling');
  assert.equal(run(lock, 4, 5.8, () => yaw(20 * Math.sin(8))).state, 'locked');
}
// a face turned far away from the camera does not lock
{
  const lock = createPoseLock(), out = run(lock, 0, 4, () => yaw(50));
  assert.equal(out.state, 'settling'); assert.equal(out.progress, 0); assert.ok(out.turned);
}
console.log('all pose tests passed');
