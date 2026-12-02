const left = { panel: "left", width: 3612, height: 1080, phase: 0, pulseProduct: true };
const back = { panel: "back", width: 1920, height: 1080, phase: 1.8 };
const right = { panel: "right", width: 1920, height: 1080, phase: 3.7 };
const plateWidth = left.width + back.width + right.width;

export const WALL_RENDERS = Object.freeze({
  column: left,
  "small-a": back,
  "small-b": right,
  "full-bleed": {
    panel: "full-bleed",
    width: plateWidth,
    height: 1080,
    phase: 0,
    pulseProduct: true,
    productArea: left.width / plateWidth,
    logoEdges: [0, left.width / plateWidth, (left.width + back.width) / plateWidth, 1],
  },
});

// The reviewed composition brings the visible extents of the walls together.
const lobbyWidth = 1916;
const columnWidth = 3504;
const bathroomsWidth = 1916;
const bathroomsStart = lobbyWidth + columnWidth;
const wideWidth = bathroomsStart + bathroomsWidth;
const lobbyY = y => Math.round(90 + (y - 38) * 900 / 886);
const fullBleedWall = {
  ...WALL_RENDERS["full-bleed"],
  width: wideWidth,
  logoEdges: [0, lobbyWidth / wideWidth, bathroomsStart / wideWidth, 1],
  wideLayout: {
    loopSeconds: 120,
    // The bathroom span includes the doors in their open positions.
    bottleDoorSpans: [[371, 715], [1374, 1749], [bathroomsStart + 503, bathroomsStart + 1154]],
    alignmentLines: [
      [4, lobbyY(87), 990], [lobbyWidth - 1, 90, 990],
      ...[371, 715, 1374, 1749].map(x => [x, lobbyY(405), lobbyY(922)]),
      ...[0, 1471, 1507, 1879, 1960, columnWidth - 1].map((x, i) =>
        [lobbyWidth + x, 90, i === 2 || i === 3 ? 1058 : 990]),
      [bathroomsStart, 90, 990], [wideWidth - 5, 170, 990],
      ...[504, 659, 997, 1153].map(x => [bathroomsStart + x, 495, 990]),
    ],
    logoGuides: [
      { x: 1045, y: 540, size: 220, radius: 26 },
      { x: lobbyWidth + 1693, y: 540, size: 220, radius: 26 },
      { x: bathroomsStart + 1532, y: 540, size: 220, radius: 26 },
    ],
  },
};
const fullBleedPulse = {
  ...fullBleedWall,
  pulseSweep: { loopSeconds: fullBleedWall.wideLayout.loopSeconds, archHeight: .065, nebulaSpeed: .27 },
};

export function wallRenderProfile(wall, mode, { layoutGuides = false, alignmentGuides = false } = {}) {
  if (wall === "full-bleed") {
    const profile = mode === "pulse" ? fullBleedPulse : fullBleedWall;
    return layoutGuides || alignmentGuides ? { ...profile, layoutGuides, alignmentGuides } : profile;
  }
  return Object.hasOwn(WALL_RENDERS, wall) ? WALL_RENDERS[wall] : null;
}

const turn = 2 * Math.PI;
const smoothstep = t => {
  const s = Math.max(0, Math.min(1, t));
  return s * s * (3 - 2 * s);
};

export function widePulseMoons(time, profile) {
  const { loopSeconds } = profile.pulseSweep;
  const phase = time / loopSeconds * turn;
  const center = profile.width * (.5 + .347 * Math.sin(phase));
  const duet = phase * 4 + .65;
  return {
    sun: { x: center + 260 * Math.cos(duet), y: 440 + 156 * Math.sin(duet), radius: 105 },
    moon: { x: center - 215 * Math.cos(duet), y: 440 - 143 * Math.sin(duet + .28), radius: 74 },
  };
}

const bottleAppearances = [
  { start: 5, x: lobbyWidth + 1226 },
  { start: 33, x: lobbyWidth + 2846 },
  { start: 62, x: lobbyWidth + 646 },
  { start: 91, x: lobbyWidth + 3146 },
];
const bottleDuration = 12;
const bottleFade = 3.5;

export function wideWallBottle(time, { loopSeconds }, mode) {
  const phase = time % loopSeconds;
  const appearance = bottleAppearances.find(({ start }) => phase >= start && phase < start + bottleDuration);
  if (!appearance) return null;
  const age = phase - appearance.start;
  const sway = mode === "blush" ? 0 : 1;
  return {
    x: appearance.x + sway * 22 * Math.sin(age * .36),
    y: 477 + sway * 18 * Math.sin(age * .32),
    opacity: smoothstep(age / bottleFade) * smoothstep((bottleDuration - age) / bottleFade),
    age,
  };
}

export function choreographWall(engine, profile, mode) {
  const t = engine.time, phase = profile.phase;
  const half = engine.wall.width / 2;
  engine.sim.count = mode === "blush" ? 2 : 0;
  engine.sim.motion = "manual";
  for (let i = 0; i < engine.sim.count; i++) {
    const p = engine.sim.positions[i];
    p.x = half * ((i === 0 ? -.33 : .30) + .26 * Math.sin(t * (.17 + .03 * i) + phase + i)
      + .10 * Math.sin(t * .37 + phase * 2 + i * 2));
    p.distance = .97 + .44 * Math.sin(t * .29 + phase + i * 2.1);
    engine.sim.raised[p.id] = Math.cos(t * .37 + phase + i * 2.5) > .87;
  }
}
