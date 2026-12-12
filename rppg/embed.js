// Camera pulse panel inside the CaroBrain viewer. When switched on, the measured heart rate sets the
// length of the displayed cardiac cycle (window.caroPulse.period, read by viewer.js).
import { createPulseEngine } from './engine.js';
import { FS } from './dsp.js';

const STATUS = { loading: '正在加载人脸检测…', collecting: '保持面部在画面内，正在积累数据…', measuring: '测量中，请保持静止',
  lost: '未检测到人脸，请正对摄像头', slow: '画面帧率太低，无法测量：请切到“颈动脉 CFD”视图或换一台设备', nodetector: '人脸检测不可用：请把脸放在框内', denied: '无法打开摄像头，请允许摄像头权限' };
const LEVEL = { high: '置信度高', mid: '置信度中', low: '置信度低', none: '—' };
const HOLD_MS = 6000;      // keep the last good heart rate this long after the signal drops

const host = document.getElementById('analysisBody');
if (host) {
  const section = document.createElement('section');
  section.id = 'pulseCam';
  section.innerHTML = `
    <label><span>RPPG 心率同步</span><input type="checkbox" id="pxOn" aria-label="用摄像头测量心率（RPPG）并同步心动周期"></label>
    <div id="pxBody" hidden>
      <div class="pxRow"><div class="pxView"><video id="pxVideo" playsinline muted></video><canvas id="pxBox"></canvas></div>
        <div class="pxRead"><b id="pxBpm">—</b><span>bpm</span><small id="pxLevel" data-level="none">—</small></div></div>
      <canvas id="pxWave" aria-label="摄像头脉搏波形"></canvas>
      <label>算法<select id="pxMethod"><option value="pos">POS</option></select></label>
      <p id="pxStatus"></p>
      <p id="pxDiag"></p>
      <p class="pxNote">实测心率只改变心动周期的时长。压力和流量曲线仍是通用模型按时间缩放的结果，没有按该心率重新求解。视频只在本机处理，不上传。</p>
    </div>`;
  host.prepend(section);
  const $ = id => document.getElementById(id);
  const el = { on: $('pxOn'), body: $('pxBody'), video: $('pxVideo'), box: $('pxBox'), bpm: $('pxBpm'), level: $('pxLevel'), wave: $('pxWave'), method: $('pxMethod'), status: $('pxStatus'), diag: $('pxDiag') };
  let lastGood = 0, slow = 0, fellBack = false;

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
    c.beginPath(); c.lineWidth = 1.4; c.strokeStyle = '#ff8c74';
    for (let i = 0; i < x.length; i++) { const px = i / (7 * FS - 1) * r.width, py = r.height / 2 - x[i] / peak * (r.height / 2 - 4); i ? c.lineTo(px, py) : c.moveTo(px, py); }
    c.stroke();
  }
  const engine = createPulseEngine({
    video: el.video,
    onUpdate(u) {
      el.status.textContent = STATUS[u.status] ?? '';
      el.diag.textContent = `采样 ${u.fps ? u.fps.toFixed(0) : '—'} 帧/秒 · 已积累 ${u.span.toFixed(0)}/5 秒` + (u.resets ? ` · 中断 ${u.resets} 次` : '');
      el.level.dataset.level = u.level; el.level.textContent = LEVEL[u.level];
      if (u.bpm) { el.bpm.textContent = Math.round(u.bpm); el.bpm.classList.remove('stale'); } else el.bpm.classList.add('stale');
      drawWave(u.wave); drive(u.bpm);
      // The neural model expects about 30 frames a second. When rendering leaves the camera fewer than 20,
      // fall back to POS, which tolerates sparse sampling better.
      slow = el.method.value !== 'pos' && u.fps !== null && u.fps >= 10 && u.fps < 20 ? slow + 1 : 0;
      if (slow >= 6) { slow = 0; el.method.value = 'pos'; el.method.onchange(); fellBack = true; }
      if (fellBack && el.method.value === 'pos') el.status.textContent += ' · 帧率不足，已改用 POS';
    },
    onFrame({ width, height, region, tracked }) {
      if (!width) return;
      if (el.box.width !== width) { el.box.width = width; el.box.height = height; }
      const c = el.box.getContext('2d'); c.clearRect(0, 0, width, height);
      if (!region) return;
      c.lineWidth = Math.max(4, width / 120); c.strokeStyle = tracked ? '#4fd08a' : '#f2c14e'; c.strokeRect(region.x, region.y, region.w, region.h);
    },
  });
  // The entry point: a green button centred above the playback bar, visible on every screen size
  // (on phones the cycle panel starts collapsed and hides the switch).
  const panel = document.getElementById('analysis');
  const quick = document.createElement('button');
  quick.id = 'pxQuick'; quick.type = 'button';
  quick.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 20S4 14.5 4 9.2A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 8 2.2C20 14.5 12 20 12 20Z"/><path d="M7 12h3l1.5-3 2 5 1.5-2h2"/></svg><span id="pxQuickText">RPPG心率同步</span>';
  document.body.append(quick);
  const quickText = quick.querySelector('span');
  const label = () => { quickText.textContent = !el.on.checked ? 'RPPG心率同步' : globalThis.caroPulse ? `同步中 ${globalThis.caroPulse.bpm} bpm · 停止` : '测量中 · 停止'; };
  addEventListener('caropulse', label);
  quick.onclick = () => {
    const turnOn = !el.on.checked;
    if (turnOn && panel?.classList.contains('minimized')) panel.querySelector('.head')?.click();   // expand the cycle panel
    el.on.checked = turnOn; el.on.onchange();
    if (turnOn) section.scrollIntoView({ block: 'start' });
  };
  // FacePhys is the default when it is shipped; its files are fetched only when the camera is first switched on.
  const DEFAULT_METHOD = 'facephys';
  let methodApplied = false;
  const listed = engine.methods().then(list => {
    for (const m of list) { const o = document.createElement('option'); o.value = m.id; o.textContent = m.label; el.method.append(o); }
    if (list.some(m => m.id === DEFAULT_METHOD)) el.method.value = DEFAULT_METHOD;
  });
  el.method.addEventListener('input', () => { fellBack = false; });   // a manual choice clears the fallback note
  el.method.onchange = () => { methodApplied = true; return engine.setMethod(el.method.value).catch(error => { console.warn(error); el.method.value = 'pos'; return engine.setMethod('pos'); }); };
  el.on.onchange = async () => {
    quick.classList.toggle('active', el.on.checked); label();
    if (el.on.checked) {
      el.body.hidden = false; el.status.textContent = STATUS.loading;
      try { await engine.start(); await listed; if (!methodApplied) el.method.onchange(); }
      catch (error) { console.warn(error); el.status.textContent = STATUS.denied; el.on.checked = false; quick.classList.remove('active'); label(); }
    } else {
      engine.stop(); el.body.hidden = true; el.bpm.textContent = '—'; lastGood = 0; delete globalThis.caroPulse; dispatchEvent(new Event('caropulse'));
    }
  };
}
