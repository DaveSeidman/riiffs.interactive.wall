// Draws fused Kinect skeletons in 2D for the projector output. Used by kinect-output.html (browser
// canvas) and scripts/kinect-ndi.mjs (Node canvas -> NDI), so it must not touch the DOM.
//
// World coordinates (from kinect.html): metres, Kinect 1 at the origin, level, X right, Y down,
// Z forward. "front" looks along +Z (the way the Kinects face), "top" looks down from above with
// the Kinects toward the top of the output and the room / wall they face toward the bottom.
// A frame is { t, people: [{ id, center: {x,y,z}, joints: [[x, y, z, vis] | null] }] }.

import { colorForId } from './colors.js';

// body only (no face / finger detail), BlazePose indices
const LIMBS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [15, 19], [16, 20],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32],
];
export const MIN_VIS = 0.3;
export const STALE_MS = 500;
export const KINECT_OUTPUT_WIDTH = 3840;
export const KINECT_OUTPUT_HEIGHT = 1080;

export const DEFAULT_OUTPUT = {
  view: 'front',
  span: 3, // metres shown top-to-bottom
  cx: 0, // world point at the centre of the output (m)
  cy: 1.8, // front view: metres below Kinect 1
  cz: 3, // top view: metres in front of Kinect 1
  mirror: false,
  line: 10, // px at 1080 p
  colors: true,
  labels: false,
  head: true,
  grid: true, // 1 m grid (+ Kinect positions in top view), drawn even with nobody in view
  wallIn: 524, // projected wall width in inches (43'8"), for the wall divisions + life-size scale
  divisions: 4, // equal sections across the wall (output width), drawn with the grid
};

export function kinectOutputFraming(incoming) {
  const framing = { ...DEFAULT_OUTPUT };
  if (!Number.isFinite(incoming?.span) || incoming.span <= 0) return framing;
  framing.span = incoming.span;
  framing.view = incoming.view === 'top' ? 'top' : 'front';
  framing.mirror = incoming.mirror === true;
  for (const axis of ['cx', 'cy', 'cz'])
    if (Number.isFinite(incoming[axis])) framing[axis] = incoming[axis];
  if (Number.isFinite(incoming.line)) framing.line = Math.max(6, Math.min(20, incoming.line));
  return framing;
}

const IN_TO_M = 0.0254;

/** Span (m, top-to-bottom) that makes the output life-size on a wall S.wallIn wide. */
export const lifeSizeSpan = (S, W, H) => (S.wallIn * IN_TO_M * H) / W;

const feetInches = (inches) => {
  const r = Math.round(inches);
  return `${Math.floor(r / 12)}'${r % 12}"`;
};

/** World point [x, y, z] -> 2D output coords for the current view. */
export function projector(W, H, S) {
  const s = H / S.span;
  const flip = S.mirror ? -1 : 1;
  return S.view === 'top'
    ? (p) => [W / 2 + flip * (p[0] - S.cx) * s, H / 2 + (p[2] - S.cz) * s]
    : (p) => [W / 2 + flip * (p[0] - S.cx) * s, H / 2 + (p[1] - S.cy) * s];
}

/** Clears to black and draws every person; returns false if the frame is stale (nothing drawn). */
export function renderPoses(ctx, W, H, frame, S, now = Date.now(), transparent = false) {
  if (transparent) ctx.clearRect(0, 0, W, H);
  else {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
  }
  const live = frame && now - frame.t <= STALE_MS;
  if (S.grid) drawGrid(ctx, W, H, S, live ? frame : null);
  if (!live) return false;

  const P = projector(W, H, S);
  const lw = (S.line * H) / 1080;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const person of frame.people) {
    const color = S.colors ? colorForId(person.id) : '#fff';
    const J = person.joints;
    const ok = (i) => J[i] && J[i][3] >= MIN_VIS;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (const [a, b] of LIMBS) {
      if (!ok(a) || !ok(b)) continue;
      ctx.moveTo(...P(J[a]));
      ctx.lineTo(...P(J[b]));
    }
    ctx.stroke();

    if (S.head && ok(0) && S.view === 'front') {
      // head circle around the nose, sized from the shoulder width
      const sw = ok(11) && ok(12) ? Math.hypot(J[11][0] - J[12][0], J[11][1] - J[12][1], J[11][2] - J[12][2]) : 0.36;
      const [x, y] = P(J[0]);
      ctx.beginPath();
      ctx.arc(x, y, (Math.min(0.16, Math.max(0.08, sw * 0.32)) * H) / S.span, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (S.labels && person.center) {
      const [x, y] = P([person.center.x, person.center.y, person.center.z]);
      ctx.font = `600 ${Math.round(H / 30)}px sans-serif`;
      ctx.fillText(`#${person.id}`, x + lw * 2, y);
    }
  }
  return true;
}

/**
 * World-space 1 m grid (brighter every 5 m and on the Kinect 1 axes), labelled in metres along the
 * left and bottom edges. Top view also marks the Kinects. Front view: lines are X (vertical) and
 * metres below Kinect 1 (horizontal); top view: X and distance in front of Kinect 1.
 */
function drawGrid(ctx, W, H, S, frame) {
  const s = H / S.span; // px per metre
  const flip = S.mirror ? -1 : 1;
  const top = S.view === 'top';
  const v0 = top ? S.cz : S.cy; // world value at the vertical centre
  const xAt = (x) => W / 2 + flip * (x - S.cx) * s;
  const yAt = (v) => H / 2 + (v - v0) * s; // both views: larger Y / Z = further down
  const halfX = W / 2 / s;
  const halfV = H / 2 / s;
  const step = s < 25 ? 5 : 1; // keep lines at least ~25 px apart
  const font = Math.max(12, Math.round(H / 60));
  ctx.lineWidth = Math.max(1, H / 1080);
  ctx.font = `${font}px sans-serif`;

  for (let x = Math.ceil((S.cx - halfX) / step) * step; x <= S.cx + halfX; x += step) {
    const px = Math.round(xAt(x)) + 0.5;
    ctx.strokeStyle = x === 0 ? '#7290ad' : x % 5 === 0 ? '#4c5d70' : '#2c3844';
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, H);
    ctx.stroke();
    ctx.fillStyle = '#8796a5';
    ctx.fillText(`${x} m`, px + 4, H - 6);
  }
  // front view: once Kinect 1 is levelled from the floor, rows are whole metres above the floor
  const floorY = !top && Number.isFinite(frame?.floorY) ? frame.floorY : null;
  const base = floorY ?? 0;
  for (let k = Math.ceil((v0 - halfV - base) / step) * step; base + k <= v0 + halfV; k += step) {
    const v = base + k;
    const py = Math.round(yAt(v)) + 0.5;
    ctx.strokeStyle = k === 0 ? '#7290ad' : k % 5 === 0 ? '#4c5d70' : '#2c3844';
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(W, py);
    ctx.stroke();
    ctx.fillStyle = '#8796a5';
    ctx.fillText(top ? `${v} m` : floorY != null ? (k === 0 ? 'floor' : `${-k} m above floor`) : `${v} m below K1`, 6, py - 5);
  }

  // equal wall sections: fixed on the output (not the room), labelled in feet from the left edge
  const n = Math.max(1, Math.round(S.divisions));
  ctx.lineWidth = Math.max(2, (3 * H) / 1080);
  ctx.strokeStyle = '#a9b8c6';
  ctx.fillStyle = '#c3ccd5';
  ctx.font = `600 ${font}px sans-serif`;
  for (let k = 0; k <= n; k++) {
    const px = Math.min(W - ctx.lineWidth / 2, Math.max(ctx.lineWidth / 2, (W * k) / n));
    if (k > 0 && k < n) {
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, H);
      ctx.stroke();
    }
    const label = feetInches((S.wallIn * k) / n);
    const tw = ctx.measureText(label).width;
    const lx = k === 0 ? 6 : k === n ? W - tw - 6 : px - tw / 2;
    ctx.fillText(label, lx, font + 6);
  }
  ctx.lineWidth = Math.max(1, H / 1080);
  ctx.font = `${font}px sans-serif`;

  if (top && frame?.cams) {
    for (const c of frame.cams) {
      const [x, y] = [xAt(c.t.x), yAt(c.t.z)];
      ctx.strokeStyle = ctx.fillStyle = '#c3ccd5';
      ctx.beginPath();
      ctx.arc(x, y, font * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillText(`K${c.index + 1}`, x + font * 0.8, y + font * 0.35);
    }
  }
}

/** Framing { span, cx, cy | cz } that fits everyone in `frame` into an output of this aspect. */
export function fitToPeople(frame, S, aspect) {
  const pts = (frame?.people ?? []).flatMap((p) => p.joints.filter((j) => j && j[3] >= MIN_VIS));
  if (!pts.length) return null;
  const ax = S.view === 'top' ? 2 : 1;
  const range = (i) => [Math.min(...pts.map((p) => p[i])), Math.max(...pts.map((p) => p[i]))];
  const [x0, x1] = range(0);
  const [v0, v1] = range(ax);
  const r2 = (v) => Math.round(v * 100) / 100;
  return {
    span: Math.round(Math.max(1, (v1 - v0) * 1.3, ((x1 - x0) * 1.3) / aspect) * 20) / 20,
    cx: r2((x0 + x1) / 2),
    [ax === 1 ? 'cy' : 'cz']: r2((v0 + v1) / 2),
  };
}
