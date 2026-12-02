// Tracking-quality measurements for comparing Kinect mounts (e.g. steep + close vs. flat + far).
// Events are kept with timestamps; summaries cover the last WINDOW_MS (live stats) or a
// recording (since `start`). Positions are world metres (Kinect 1 = origin, level, Y down).

export const WINDOW_MS = 30000;
const BODY = Array.from({ length: 22 }, (_, i) => i + 11); // shoulders .. feet (no face)
const VIS = 0.5;

const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[s.length >> 1];
};
const pct = (a, p) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const since = (arr, t0) => arr.filter((e) => e[0] >= t0);

export class CamMetrics {
  constructor(index) {
    this.index = index;
    this.frames = []; // [t, poseMs, confirmedPeople]
    this.joints = []; // [t, fraction of body joints usable] per person per frame
    this.accel = []; // [t, |second difference| of floor position, m] per track per frame
    this.heights = []; // [t, trackId, world y]
    this.dist = []; // [t, floor distance from this Kinect, m]
    this.births = []; // [t]
    this.deaths = []; // [t, lifetime ms]
    this.hist = new Map(); // trackId -> last raw centres [{ t, x, z }]
    this.born = new Map(); // confirmed trackId -> first confirmed time
  }

  /** After each processed frame. people: raw detections (with trackId, center, joints); confirmedIds: Set; aliveIds: Set. */
  frame(t, poseMs, people, confirmedIds, aliveIds, camPos) {
    this.frames.push([t, poseMs, confirmedIds.size]);
    for (const p of people) {
      if (!confirmedIds.has(p.trackId)) continue;
      const ok = BODY.filter((i) => p.joints[i].w && p.joints[i].vis >= VIS).length;
      this.joints.push([t, ok / BODY.length]);
      if (!p.center) continue;
      const c = p.center;
      this.heights.push([t, p.trackId, c.y]);
      this.dist.push([t, Math.hypot(c.x - camPos.x, c.z - camPos.z)]);
      const h = this.hist.get(p.trackId) ?? [];
      h.push({ t, x: c.x, z: c.z });
      if (h.length > 3) h.shift();
      this.hist.set(p.trackId, h);
      // second difference over three consecutive frames ~ noise (walking is near-constant velocity at 30 fps)
      if (h.length === 3 && h[2].t - h[0].t < 250) { // 3 frames: 67 ms at 30 fps, 133 ms at 15 fps
        this.accel.push([t, Math.hypot(h[2].x - 2 * h[1].x + h[0].x, h[2].z - 2 * h[1].z + h[0].z)]);
      }
    }
    for (const id of confirmedIds) {
      if (!this.born.has(id)) {
        this.born.set(id, t);
        this.births.push([t]);
      }
    }
    for (const [id, t0] of this.born) {
      if (aliveIds.has(id)) continue;
      this.deaths.push([t, t - t0]);
      this.born.delete(id);
      this.hist.delete(id);
    }
  }

  prune(t0) {
    for (const k of ['frames', 'joints', 'accel', 'heights', 'dist', 'births', 'deaths']) {
      const a = this[k];
      let i = 0;
      while (i < a.length && a[i][0] < t0) i++;
      if (i) a.splice(0, i);
    }
  }

  summary(t0, t1) {
    const frames = since(this.frames, t0);
    const secs = Math.max(1, (t1 - t0) / 1000);
    const byTrack = new Map();
    for (const [, id, y] of since(this.heights, t0)) {
      if (!byTrack.has(id)) byTrack.set(id, []);
      byTrack.get(id).push(y);
    }
    const heightSd = [...byTrack.values()]
      .filter((ys) => ys.length >= 15)
      .map((ys) => {
        const m = mean(ys);
        return Math.sqrt(ys.reduce((s, y) => s + (y - m) ** 2, 0) / (ys.length - 1));
      });
    const acc = since(this.accel, t0).map((e) => e[1]);
    const d = since(this.dist, t0).map((e) => e[1]);
    const deaths = since(this.deaths, t0);
    return {
      fps: frames.length / secs,
      poseMs: median(frames.map((f) => f[1])),
      people: mean(frames.map((f) => f[2])),
      usableJoints: mean(since(this.joints, t0).map((e) => e[1])),
      // per-axis noise σ: the second difference of white noise has σ·√6 per axis, and the median
      // of its 2D (x, z) length is 1.1774 × that (Rayleigh), so σ = median / (1.1774·√6)
      noiseMm: acc.length > 20 ? (median(acc) / (1.1774 * Math.sqrt(6))) * 1000 : null,
      heightSdCm: heightSd.length ? median(heightSd) * 100 : null,
      newIdsPerMin: (since(this.births, t0).length / secs) * 60,
      lifetimeS: deaths.length ? median(deaths.map((e) => e[1])) / 1000 : null,
      rangeM: d.length > 20 ? [pct(d, 0.1), pct(d, 0.9)] : null,
    };
  }
}

export class WorldMetrics {
  constructor() {
    this.seen = []; // [t, bitmask of Kinects that saw this person] per fused person per tick
    this.agree = []; // [t, horizontal m, vertical m] for each pair of Kinects seeing one person
  }

  tick(t, merged) {
    for (const m of merged) {
      this.seen.push([t, m.cams.reduce((b, i) => b | (1 << i), 0)]);
      for (let i = 0; i < m.members.length; i++)
        for (let j = i + 1; j < m.members.length; j++) {
          const a = m.members[i].person.center;
          const b = m.members[j].person.center;
          this.agree.push([t, Math.hypot(a.x - b.x, a.z - b.z), Math.abs(a.y - b.y)]);
        }
    }
  }

  prune(t0) {
    for (const k of ['seen', 'agree']) {
      const a = this[k];
      let i = 0;
      while (i < a.length && a[i][0] < t0) i++;
      if (i) a.splice(0, i);
    }
  }

  summary(t0, nCams) {
    const seen = since(this.seen, t0);
    const ag = since(this.agree, t0);
    return {
      seenPct: Array.from({ length: nCams }, (_, i) => (seen.length ? (seen.filter((s) => s[1] & (1 << i)).length / seen.length) * 100 : null)),
      agreeCm: ag.length > 10 ? median(ag.map((a) => a[1])) * 100 : null,
      agreeHeightCm: ag.length > 10 ? median(ag.map((a) => a[2])) * 100 : null,
      samples: seen.length,
    };
  }
}

/** Fixed-width comparison table (one column per Kinect) for the stats box. */
export function compareLines(names, camSummaries, world) {
  const f = (v, d = 0, unit = '') => (v == null ? '–' : `${v.toFixed(d)}${unit}`);
  const rows = [
    ['seen %', (i) => f(world.seenPct[i], 0, '%')],
    ['usable joints', (i) => f(camSummaries[i].usableJoints == null ? null : camSummaries[i].usableJoints * 100, 0, '%')],
    ['position noise', (i) => f(camSummaries[i].noiseMm, 0, ' mm')],
    ['height σ', (i) => f(camSummaries[i].heightSdCm, 1, ' cm')],
    ['new IDs / min', (i) => f(camSummaries[i].newIdsPerMin, 1)],
    ['track life', (i) => f(camSummaries[i].lifetimeS, 1, ' s')],
    ['range', (i) => (camSummaries[i].rangeM ? `${camSummaries[i].rangeM[0].toFixed(1)}–${camSummaries[i].rangeM[1].toFixed(1)} m` : '–')],
    ['people / frame', (i) => f(camSummaries[i].people, 1)],
    ['pose', (i) => f(camSummaries[i].poseMs, 0, ' ms')],
  ];
  const w = 13;
  const L = [`${''.padEnd(16)}${names.map((n) => n.padStart(w)).join('')}`];
  for (const [label, cell] of rows) L.push(`${label.padEnd(16)}${names.map((_, i) => cell(i).padStart(w)).join('')}`);
  L.push(
    `agreement       ${world.agreeCm == null ? '– (needs people seen by 2 Kinects)' : `${world.agreeCm.toFixed(0)} cm apart on the floor, ${world.agreeHeightCm.toFixed(0)} cm in height`}`,
  );
  return L;
}
