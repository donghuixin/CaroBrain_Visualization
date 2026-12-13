// RPPG heart-rate sync inside the CaroBrain viewer. A green button above the playback bar opens the camera;
// while it runs, a translucent strip in the same place shows the camera picture, heart rate and pulse wave.
// The measured heart rate sets the length of the displayed cardiac cycle (window.caroPulse.period, read by viewer.js).
// The same camera picture gives the head pose. Once the pose has been steady for a moment it locks, and the 3D model
// then turns with the visitor's head like a mirror (window.caroPose.q, read by viewer.js). See pose.js and poselock.js.
import { createPulseEngine } from './engine.js';
import { createPoseTracker } from './pose.js';
import { mirrored } from './poselock.js';
import { FS } from './dsp.js';

const STATUS = { loading: '正在加载人脸检测…', collecting: '保持面部在画面内，正在积累数据…', measuring: '测量中，请保持静止',
  lost: '未检测到人脸，请正对摄像头', slow: '画面帧率太低，无法测量：请切到“颈动脉 CFD”视图或换一台设备',
  nodetector: '人脸检测不可用：请把脸放在框内', denied: '无法打开摄像头，请允许摄像头权限' };
const LEVEL = { high: '置信度高', mid: '置信度中', low: '置信度低', none: '' };
const HOLD_MS = 6000;               // keep the last good heart rate this long after the signal drops
const DEFAULT_METHOD = new URLSearchParams(location.search).get('method') ?? 'facephys';

const heart = '<svg viewBox="0 0 24 24"><path d="M12 20S4 14.5 4 9.2A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 8 2.2C20 14.5 12 20 12 20Z"/><path d="M7 12h3l1.5-3 2 5 1.5-2h2"/></svg>';
const start = document.createElement('button');
start.id = 'pxQuick'; start.type = 'button'; start.innerHTML = heart + '<span>RPPG心率同步</span>';
const hud = document.createElement('div');
hud.id = 'pxHud'; hud.hidden = true; hud.setAttribute('role', 'group'); hud.setAttribute('aria-label', 'RPPG心率同步');
hud.innerHTML = `
  <div class="pxView"><video id="pxVideo" playsinline muted></video><canvas id="pxBox"></canvas></div>
  <div class="pxRead"><div><b id="pxBpm">—</b><span>bpm</span></div><small id="pxLevel" data-level="none"></small></div>
  <div class="pxMid"><canvas id="pxWave" aria-label="脉搏波形"></canvas>
    <div class="pxRow"><p id="pxStatus" role="status"></p><button id="pxPose" type="button" data-state="loading"></button></div></div>
  <button id="pxStop" type="button" aria-label="停止RPPG心率同步">停止</button>`;
document.body.append(start, hud);

const $ = id => document.getElementById(id);
const el = { video: $('pxVideo'), box: $('pxBox'), bpm: $('pxBpm'), level: $('pxLevel'), wave: $('pxWave'), status: $('pxStatus'), stop: $('pxStop'), pose: $('pxPose') };
let lastGood = 0, slow = 0, method = 'pos', methodReady = false, fellBack = false;

function drive(bpm) {
  if (bpm) { globalThis.caroPulse = { bpm: Math.round(bpm), period: 60 / bpm }; lastGood = performance.now(); }
  else if (globalThis.caroPulse && performance.now() - lastGood > HOLD_MS) delete globalThis.caroPulse;
  dispatchEvent(new Event('caropulse'));
}
function drawWave(x) {
  const r = el.wave.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1);
  if (el.wave.width !== Math.round(r.width * k)) { el.wave.width = Math.round(r.width * k); el.wave.height = Math.round(r.height * k); }
  const c = el.wave.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, r.width, r.height);
  if (!x || x.length < 2) return;
  let peak = 1e-9; for (const v of x) peak = Math.max(peak, Math.abs(v));
  c.beginPath(); c.lineWidth = 1.6; c.strokeStyle = '#6fe3a5';
  for (let i = 0; i < x.length; i++) { const px = i / (7 * FS - 1) * r.width, py = r.height / 2 - x[i] / peak * (r.height / 2 - 4); i ? c.lineTo(px, py) : c.moveTo(px, py); }
  c.stroke();
}
const engine = createPulseEngine({
  video: el.video,
  onUpdate(u) {
    const rate = u.fps ? ` · ${u.fps.toFixed(0)} 帧/秒` : '';
    el.status.textContent = (STATUS[u.status] ?? '') + (u.status === 'collecting' ? ` ${u.span.toFixed(0)}/5 秒` : '') + rate + (fellBack ? ' · 已改用 POS' : '');
    el.level.dataset.level = u.level; el.level.textContent = LEVEL[u.level];
    if (u.bpm) { el.bpm.textContent = Math.round(u.bpm); el.bpm.classList.remove('stale'); } else el.bpm.classList.add('stale');
    drawWave(u.wave); drive(u.bpm);
    // The neural model expects about 30 frames a second. Between 10 and 20, fall back to POS,
    // which tolerates sparse sampling better. Below 10 the engine reports 'slow' and gives no number.
    slow = method !== 'pos' && u.fps !== null && u.fps >= 10 && u.fps < 20 ? slow + 1 : 0;
    if (slow >= 6) { slow = 0; fellBack = true; method = 'pos'; engine.setMethod('pos'); }
  },
  onFrame({ width, height, region, tracked }) {
    if (!width) return;
    if (el.box.width !== width) { el.box.width = width; el.box.height = height; }
    const c = el.box.getContext('2d'); c.clearRect(0, 0, width, height);
    if (!region) return;
    c.lineWidth = Math.max(4, width / 120); c.strokeStyle = tracked ? '#4fd08a' : '#f2c14e'; c.strokeRect(region.x, region.y, region.w, region.h);
  },
});


// Head pose: the pill at the right of the status line shows the lock state and switches mirror following on or off.
const POSE = { loading: '姿态模型加载中', search: '姿态：未见人脸', settling: '姿态锁定中', turned: '姿态：请正对屏幕', locked: '镜像跟随中', off: '镜像跟随已关', failed: '姿态识别不可用' };
let mirror = new URLSearchParams(location.search).get('mirror') !== '0', poseState = { state: 'loading', progress: 0, q: null };
function showPose(u = poseState) {
  poseState = u;
  const state = u.state === 'failed' ? 'failed' : !mirror ? 'off' : u.turned ? 'turned' : u.state;
  el.pose.dataset.state = state; el.pose.disabled = state === 'failed';
  // the carotid CFD view shows a single vessel and does not follow the head
  const text = state === 'locked' && document.body.classList.contains('cf') ? '已锁定 · 此视图不跟随' : POSE[state] + (state === 'settling' ? ` ${Math.round(100 * u.progress)}%` : '');
  if (el.pose.textContent !== text) el.pose.textContent = text;
  el.pose.title = state === 'failed' ? '' : mirror ? '点击关闭镜像跟随，恢复自动旋转和拖动' : '点击重新锁定姿态并开启镜像跟随';
  el.pose.setAttribute('aria-pressed', String(mirror));
  // viewer.js turns the model with this rotation; without it the model goes back to slow rotation
  if (mirror && u.state === 'locked' && u.q) globalThis.caroPose = { q: mirrored(u.q) }; else delete globalThis.caroPose;
}
const pose = createPoseTracker({ video: el.video, onState: showPose });
// Switching it off also stops the pose estimates, which share the thread with the pulse sampling.
el.pose.onclick = () => { mirror = !mirror; if (mirror) pose.start(); else { pose.stop(); showPose({ state: 'search', progress: 0, q: null }); } };

async function open() {
  start.hidden = true; hud.hidden = false; el.status.textContent = STATUS.loading; el.bpm.textContent = '—'; el.bpm.classList.add('stale');
  try {
    await engine.start();
    showPose({ state: 'search', progress: 0, q: null }); if (mirror) pose.start();
    if (!methodReady) {             // FacePhys by default when it is shipped; fetched on first use, POS if it fails to load
      methodReady = true;
      const wanted = (await engine.methods()).some(m => m.id === DEFAULT_METHOD) ? DEFAULT_METHOD : 'pos';
      method = await engine.setMethod(wanted).catch(error => { console.warn(error); return engine.setMethod('pos'); });
    }
  } catch (error) {
    console.warn(error); close(); start.querySelector('span').textContent = STATUS.denied;
    setTimeout(() => { start.querySelector('span').textContent = 'RPPG心率同步'; }, 4000);
  }
}
function close() {
  engine.stop(); pose.stop(); hud.hidden = true; start.hidden = false; lastGood = 0; slow = 0;
  delete globalThis.caroPulse; delete globalThis.caroPose; dispatchEvent(new Event('caropulse'));
}
start.onclick = open;

// On phones the two bottom panels open over the centre. Move the button or strip to the free side instead of overlapping:
// display settings open -> right side, cycle panel open -> left side, both collapsed -> centre.
const controls = document.getElementById('controls'), analysis = document.getElementById('analysis'), phone = matchMedia('(max-width:800px)');
function place() {
  const side = !phone.matches ? '' : controls && !controls.classList.contains('minimized') ? 'right' : analysis && !analysis.classList.contains('minimized') ? 'left' : '';
  for (const node of [start, hud]) { if (side) node.dataset.side = side; else delete node.dataset.side; }
}
for (const node of [controls, analysis]) if (node) new MutationObserver(place).observe(node, { attributes: true, attributeFilter: ['class'] });
phone.addEventListener('change', place); place();
el.stop.onclick = close;
