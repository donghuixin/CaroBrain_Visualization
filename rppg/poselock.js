// Head-pose lock: decides when the face pose is steady enough to take as the neutral reference, and after that
// reports the head rotation relative to that reference. Pure maths, no browser APIs (tested in test/pose.test.mjs).
// Quaternions are [x, y, z, w]. The frame is the face's own: x to the subject's left, y up, z out of the face.
// Seen from the camera this is x to the image's right, y up, z towards the camera.

export const mul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const conj = q => [-q[0], -q[1], -q[2], q[3]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
// Angle in degrees of the rotation that takes a to b.
export const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180 / Math.PI;
function normalize(q) { const n = Math.hypot(...q) || 1; return q.map(v => v / n); }

// Rotation part of a 4x4 column-major transform (MediaPipe facial transformation matrix) as a quaternion.
// The columns are normalized first, so a uniform scale in the matrix does not matter.
export function quatFromMatrix(m) {
  const c = [0, 4, 8].map(i => { const n = Math.hypot(m[i], m[i + 1], m[i + 2]) || 1; return [m[i] / n, m[i + 1] / n, m[i + 2] / n]; });
  const m00 = c[0][0], m10 = c[0][1], m20 = c[0][2], m01 = c[1][0], m11 = c[1][1], m21 = c[1][2], m02 = c[2][0], m12 = c[2][1], m22 = c[2][2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = 2 * Math.sqrt(tr + 1); q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4]; }
  else if (m00 > m11 && m00 > m22) { const s = 2 * Math.sqrt(1 + m00 - m11 - m22); q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = 2 * Math.sqrt(1 + m11 - m00 - m22); q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = 2 * Math.sqrt(1 + m22 - m00 - m11); q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s]; }
  return normalize(q);
}
// Yaw (turn to the subject's left +), pitch (chin up +), roll (tilt towards the subject's left shoulder +), in degrees.
export function euler(q) {
  const [x, y, z, w] = q, d = 180 / Math.PI;
  const fx = 2 * (x * z + w * y), fy = 2 * (y * z - w * x), fz = 1 - 2 * (x * x + y * y);   // where the nose points
  return { yaw: Math.atan2(fx, fz) * d, pitch: Math.asin(Math.max(-1, Math.min(1, fy))) * d, roll: Math.atan2(2 * (x * y - w * z), 1 - 2 * (x * x + z * z)) * d };
}
// What a mirror shows: the same nod, but turns and tilts reversed left to right.
export const mirrored = q => [q[0], -q[1], -q[2], q[3]];

// settle: seconds the pose must stay steady before it locks; spread: how far (degrees) it may wander in that time;
// frontal: the face must be within this many degrees of facing the camera to lock; lost: seconds without a face before unlocking.
export function createPoseLock({ settle = 1.5, spread = 7, frontal = 35, lost = 1.2 } = {}) {
  const IDENTITY = [0, 0, 0, 1];
  let recent = [], reference = null, seen = -Infinity, last = null;
  function reset() { recent = []; reference = null; last = null; }
  return {
    reset,
    // q: pose of this frame, or null when no face was found. t: seconds.
    // Returns {state: 'search' | 'settling' | 'locked', progress: 0..1, q: rotation relative to the reference (locked only)}.
    push(q, t) {
      if (!q) {
        if (t - seen > lost) reset();
        return { state: reference ? 'locked' : 'search', progress: reference ? 1 : 0, q: reference ? last : null };
      }
      seen = t;
      if (reference) { last = mul(q, conj(reference)); return { state: 'locked', progress: 1, q: last }; }
      if (angle(q, IDENTITY) > frontal) { recent = []; return { state: 'settling', progress: 0, q: null, turned: true }; }
      recent.push({ q, t });
      // keep only the steady tail: drop everything up to the latest sample that differs too much from the newest one
      for (let i = recent.length - 2; i >= 0; i--) if (angle(recent[i].q, q) > spread) { recent = recent.slice(i + 1); break; }
      const span = t - recent[0].t;
      if (span < settle) return { state: 'settling', progress: span / settle, q: null };
      const sum = [0, 0, 0, 0];
      for (const s of recent) { const sign = dot(s.q, q) < 0 ? -1 : 1; for (let k = 0; k < 4; k++) sum[k] += sign * s.q[k]; }
      reference = normalize(sum); recent = []; last = mul(q, conj(reference));
      return { state: 'locked', progress: 1, q: last };
    },
  };
}
