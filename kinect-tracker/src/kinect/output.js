// Projector output preview + framing controls: the fused Kinect skeletons drawn in 2D on black
// at a fixed output size (default 3840×1080), letterboxed in the window. The same picture is sent
// over NDI by scripts/kinect-ndi.mjs; framing changed here is relayed to it (and to any other copy
// of this page) through the dev server. Poses come from /kinect.html the same way.
//
// URL: ?w=3840&h=1080 output size, ?clean starts with the settings panel hidden.

import { DEFAULT_OUTPUT, renderPoses, fitToPeople, lifeSizeSpan } from './render-poses.js';

const $ = (id) => document.getElementById(id);
const STORE = 'kinect-output';
const params = new URLSearchParams(location.search);
const OUT_W = Number(params.get('w')) || 3840;
const OUT_H = Number(params.get('h')) || 1080;
if (params.has('clean')) document.body.classList.remove('ui');

const S = { ...DEFAULT_OUTPUT };
try {
  Object.assign(S, JSON.parse(localStorage.getItem(STORE) ?? '{}'));
} catch {}
const save = () => {
  try {
    localStorage.setItem(STORE, JSON.stringify(S));
  } catch {}
};

// ---------------------------------------------------------------- controls

const CONTROLS = [
  { key: 'view', label: 'view', options: { front: 'front (along the Kinects)', top: 'top-down' } },
  { key: 'span', label: 'height (m)', min: 0.5, max: 10, step: 0.05 },
  { key: 'cx', label: 'centre X (m)', min: -10, max: 10, step: 0.01 },
  { key: 'cy', label: 'centre Y (m)', min: -2, max: 6, step: 0.01, only: 'front' },
  { key: 'cz', label: 'centre Z (m)', min: 0, max: 12, step: 0.01, only: 'top' },
  { key: 'line', label: 'line width', min: 1, max: 40, step: 1 },
  { key: 'mirror', label: 'mirror' },
  { key: 'colors', label: 'person colors' },
  { key: 'head', label: 'head circle' },
  { key: 'labels', label: 'IDs' },
  { key: 'grid', label: 'grid' },
  { key: 'wallIn', label: 'wall width (in)', min: 60, max: 1200, step: 1 },
  { key: 'divisions', label: 'wall sections', min: 1, max: 16, step: 1 },
];

const inputs = {};
for (const c of CONTROLS) {
  const label = document.createElement('label');
  label.dataset.only = c.only ?? '';
  let input;
  if (c.options) {
    input = document.createElement('select');
    for (const [v, text] of Object.entries(c.options)) input.add(new Option(text, v));
    input.value = S[c.key];
    input.onchange = () => set(c.key, input.value);
    label.append(c.label, input, document.createElement('span'));
  } else if (c.min != null) {
    input = Object.assign(document.createElement('input'), { type: 'range', min: c.min, max: c.max, step: c.step, value: S[c.key] });
    const out = document.createElement('output');
    input.oninput = () => set(c.key, Number(input.value));
    label.append(c.label, input, out);
    input.out = out;
  } else {
    label.className = 'check';
    input = Object.assign(document.createElement('input'), { type: 'checkbox', checked: S[c.key] });
    input.onchange = () => set(c.key, input.checked);
    label.append(c.label, input);
  }
  inputs[c.key] = input;
  $('controls').append(label);
}

function syncControls() {
  for (const c of CONTROLS) {
    const el = inputs[c.key];
    if (el.type === 'checkbox') el.checked = S[c.key];
    else el.value = S[c.key];
    if (el.out) el.out.textContent = Number(S[c.key]).toFixed(c.step < 1 ? 2 : 0);
  }
  for (const l of $('controls').children) l.style.display = !l.dataset.only || l.dataset.only === S.view ? '' : 'none';
}

function set(key, v) {
  S[key] = v;
  save();
  syncControls();
  shareSettings();
}
syncControls();

const shareSettings = () => import.meta.hot?.send('kinect:output-settings', { ...S });
import.meta.hot?.on('kinect:output-settings', (v) => {
  Object.assign(S, v);
  save();
  syncControls();
});
import.meta.hot?.send('kinect:output-hello', { ...S }); // adopted if the server has no saved framing yet

addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'h') document.body.classList.toggle('ui');
  else if (k === 'f') toggleFullscreen();
});
$('fs').onclick = toggleFullscreen;
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

// ---------------------------------------------------------------- data

let frame = { t: 0, people: [] };
if (import.meta.hot) import.meta.hot.on('kinect:poses', (d) => (frame = d));
else new BroadcastChannel('kinect-poses').onmessage = (e) => (frame = e.data);

$('life').onclick = () => {
  S.span = Math.round(lifeSizeSpan(S, OUT_W, OUT_H) * 1000) / 1000;
  save();
  syncControls();
  shareSettings();
};

$('fit').onclick = () => {
  const fit = fitToPeople(frame, S, OUT_W / OUT_H);
  if (!fit) return;
  Object.assign(S, fit);
  save();
  syncControls();
  shareSettings();
};

// ---------------------------------------------------------------- render

const canvas = $('out');
const ctx = canvas.getContext('2d');

function render() {
  requestAnimationFrame(render);
  if (canvas.width !== OUT_W || canvas.height !== OUT_H) {
    canvas.width = OUT_W;
    canvas.height = OUT_H;
  }
  const live = renderPoses(ctx, OUT_W, OUT_H, frame, S);
  const n = frame.people.length;
  $('feed').textContent = `${OUT_W}×${OUT_H} · ${live ? `${n} ${n === 1 ? 'person' : 'people'}` : 'no poses: is /kinect.html open?'}`;
}
requestAnimationFrame(render);
