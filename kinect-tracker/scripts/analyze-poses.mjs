// Scores a fused pose recording (scripts/record-poses.mjs) per side of the room, for tests where
// one actor stays on each side. Left / right = world X below / above --split (default 0 m, i.e.
// straight out from Kinect 1; +X is right when facing the way the Kinects point).
//
//   node scripts/analyze-poses.mjs recordings/round1.poses.jsonl [--split 0] [--expect 1]
//
// Per side: how often exactly the expected number of people was tracked there, gaps, ghosts,
// distinct IDs (ID switches), position noise, torso-height steadiness, and which Kinect saw them.

import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = args[0];
const opt = (k, d) => (args.includes(k) ? Number(args[args.indexOf(k) + 1]) : d);
const SPLIT = opt('--split', 0);
const EXPECT = opt('--expect', 1);

const frames = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
if (frames.length < 10) {
  console.log('too few frames');
  process.exit(0);
}
const t0 = frames[0].t;
const dur = (frames.at(-1).t - t0) / 1000;
const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : null);
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const nCams = Math.max(...frames.map((f) => f.cams?.length ?? 0));

const sides = { left: (x) => x < SPLIT, right: (x) => x >= SPLIT };
const report = {};
for (const [name, inSide] of Object.entries(sides)) {
  let exact = 0, none = 0, extra = 0;
  const ids = new Map(); // id -> frames
  const tracks = new Map(); // id -> [{ t, x, y, z }]
  const camFrames = Array(nCams).fill(0);
  let both = 0, seenFrames = 0;
  let gapStart = null;
  const gaps = [];
  for (const f of frames) {
    const here = f.people.filter((p) => p.center && inSide(p.center.x));
    if (here.length === EXPECT) exact++;
    else if (here.length < EXPECT) none++;
    else extra++;
    if (here.length === 0) gapStart ??= f.t;
    else if (gapStart != null) {
      gaps.push(f.t - gapStart);
      gapStart = null;
    }
    for (const p of here) {
      ids.set(p.id, (ids.get(p.id) ?? 0) + 1);
      if (!tracks.has(p.id)) tracks.set(p.id, []);
      tracks.get(p.id).push({ t: f.t, ...p.center });
      seenFrames++;
      for (const c of p.cams) camFrames[c]++;
      if (p.cams.length > 1) both++;
    }
  }
  // noise: second difference of consecutive positions (smoothed world tracks, so lower than raw)
  const acc = [];
  const heightSd = [];
  for (const pts of tracks.values()) {
    for (let i = 2; i < pts.length; i++) {
      if (pts[i].t - pts[i - 2].t > 150) continue;
      acc.push(Math.hypot(pts[i].x - 2 * pts[i - 1].x + pts[i - 2].x, pts[i].z - 2 * pts[i - 1].z + pts[i - 2].z));
    }
    if (pts.length >= 30) {
      const m = mean(pts.map((p) => p.y));
      heightSd.push(Math.sqrt(pts.reduce((s, p) => s + (p.y - m) ** 2, 0) / (pts.length - 1)));
    }
  }
  const mainIds = [...ids.entries()].filter(([, c]) => c >= 15).length; // IDs that lasted > ~0.5 s
  report[name] = {
    'exactly right %': (exact / frames.length) * 100,
    'nobody %': (none / frames.length) * 100,
    'extra/ghost %': (extra / frames.length) * 100,
    'longest gap s': gaps.length ? Math.max(...gaps) / 1000 : 0,
    'gaps > 0.5 s': gaps.filter((g) => g > 500).length,
    'distinct IDs': mainIds,
    'noise mm': acc.length > 20 ? (median(acc) / (1.1774 * Math.sqrt(6))) * 1000 : null,
    'height σ cm': heightSd.length ? median(heightSd) * 100 : null,
    ...Object.fromEntries(camFrames.map((c, i) => [`seen by K${i + 1} %`, seenFrames ? (c / seenFrames) * 100 : null])),
    'seen by 2+ %': seenFrames ? (both / seenFrames) * 100 : null,
  };
}

const fmt = (v) => (v == null ? '–' : typeof v === 'number' ? (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)) : String(v));
console.log(`${file}\n${frames.length} frames over ${dur.toFixed(0)} s (${(frames.length / dur).toFixed(1)}/s), split at x = ${SPLIT} m, expecting ${EXPECT} per side\n`);
const keys = Object.keys(report.left);
console.log(`${''.padEnd(18)}${'left'.padStart(10)}${'right'.padStart(10)}`);
for (const k of keys) console.log(`${k.padEnd(18)}${fmt(report.left[k]).padStart(10)}${fmt(report.right[k]).padStart(10)}`);
console.log(`\n${JSON.stringify({ file, frames: frames.length, seconds: dur, split: SPLIT, report })}`);
