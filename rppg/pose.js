// Head pose from the camera picture that the pulse engine already shows. MediaPipe Face Landmarker (face mesh plus
// its face-geometry step) gives a rigid transform of the head relative to the camera; poselock.js turns that into
// "search / settling / locked" and a rotation relative to the pose held while settling.
// The model (3.8 MB) and the WebAssembly runtime are fetched from this site on first use and run in the browser.
import { createPoseLock, quatFromMatrix } from './poselock.js';

const FAST = 1 / 15, MEDIUM = 1 / 10, SLOW = 1 / 6;      // seconds between pose estimates, chosen from the measured cost

// onState({state: 'loading' | 'search' | 'settling' | 'locked' | 'failed', progress, q})
export function createPoseTracker({ video, onState = () => {} }) {
  const lock = createPoseLock();
  let landmarker = null, loading = null, failed = false, running = false, last = 0, cost = 0, interval = FAST;

  function load() {
    loading ??= (async () => {
      try {
        const vision = await import('./vendor/mediapipe/vision_bundle.mjs');
        const files = await vision.FilesetResolver.forVisionTasks(new URL('./vendor/mediapipe/wasm', import.meta.url).href);
        const options = delegate => ({ baseOptions: { modelAssetPath: new URL('./models/face_landmarker.task', import.meta.url).href, delegate },
          runningMode: 'VIDEO', numFaces: 1, outputFacialTransformationMatrixes: true, outputFaceBlendshapes: false });
        try { landmarker = await vision.FaceLandmarker.createFromOptions(files, options('GPU')); }
        catch { landmarker = await vision.FaceLandmarker.createFromOptions(files, options('CPU')); }
      } catch (error) { console.warn('head pose unavailable', error); failed = true; if (running) onState({ state: 'failed', progress: 0, q: null }); }
    })();
    return loading;
  }
  function frame() {
    if (!running) return;
    const now = performance.now(), t = now / 1000;
    if (landmarker && video.videoWidth && t - last >= interval) {
      last = t;
      let q = null;
      try {
        const m = landmarker.detectForVideo(video, now).facialTransformationMatrixes?.[0]?.data;
        if (m) q = quatFromMatrix(m);
      } catch (error) { console.warn(error); landmarker = null; failed = true; onState({ state: 'failed', progress: 0, q: null }); return; }
      // The pulse sampling shares this thread: when one estimate is slow, make them less often.
      cost = cost ? 0.8 * cost + 0.2 * (performance.now() - now) : performance.now() - now;
      interval = cost > 45 ? SLOW : cost > 25 ? MEDIUM : FAST;
      onState(lock.push(q, t));
    }
    schedule();
  }
  function schedule() {
    if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(frame);
    else requestAnimationFrame(frame);
  }
  return {
    get cost() { return cost; },
    // Call after the camera is playing in `video`.
    start() {
      if (running || failed) { if (failed) onState({ state: 'failed', progress: 0, q: null }); return; }
      running = true; lock.reset(); last = 0;
      onState({ state: landmarker ? 'search' : 'loading', progress: 0, q: null });
      load(); schedule();
    },
    stop() { running = false; lock.reset(); },
    // Forget the reference pose and settle again.
    recentre() { lock.reset(); },
  };
}
