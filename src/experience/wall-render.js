const left = { panel: "left", width: 3612, height: 1080, pulseProduct: true };
const back = { panel: "back", width: 1920, height: 1080 };
const right = { panel: "right", width: 1920, height: 1080 };
const plateWidth = left.width + back.width + right.width;

export const WALL_RENDERS = Object.freeze({
  column: left,
  "small-a": back,
  "small-b": right,
  "full-bleed": {
    panel: "full-bleed",
    width: plateWidth,
    height: 1080,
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
  pulseSweep: {
    loopSeconds: fullBleedWall.wideLayout.loopSeconds,
    backgroundLoopSeconds: fullBleedWall.wideLayout.loopSeconds,
    archHeight: .065,
    nebulaSpeed: .135,
  },
};

const separatePanels = [
  { panel: "wall-near-lobby", x: 0, width: back.width },
  { panel: "left-wall", x: back.width, width: left.width },
  { panel: "wall-near-bathrooms", x: back.width + left.width, width: right.width },
];

function separateWallProfile(profile, nativePlate) {
  const cuts = [0, lobbyWidth, bathroomsStart, wideWidth];
  const mapX = x => {
    const i = x < cuts[1] ? 0 : x < cuts[2] ? 1 : 2;
    const panel = separatePanels[i];
    return panel.x + (x - cuts[i]) * panel.width / (cuts[i + 1] - cuts[i]);
  };
  const { wideLayout, pulseSweep } = profile;
  return {
    ...profile,
    width: plateWidth,
    wallPanels: separatePanels,
    logoEdges: [...separatePanels.map(panel => panel.x / plateWidth), 1],
    wideLayout: {
      ...wideLayout,
      mapX,
      bottleDoorSpans: wideLayout.bottleDoorSpans.map(span => span.map(mapX)),
      alignmentLines: wideLayout.alignmentLines.map(([x, top, bottom]) => [mapX(x), top, bottom]),
      logoGuides: wideLayout.logoGuides.map(guide => ({ ...guide, x: mapX(guide.x) })),
    },
    ...(pulseSweep && { pulseSweep: {
      ...pulseSweep, periodFraction: .44, nebulaSpeed: .119, softNebula: true, confinePlanets: !nativePlate,
    } }),
  };
}

export function wallRenderProfile(wall, mode, {
  layoutGuides = false, alignmentGuides = false, separateWalls = false, nativePlate = false, loopSeconds,
} = {}) {
  if (wall === "full-bleed") {
    const base = mode === "pulse" ? fullBleedPulse : fullBleedWall;
    const profile = Number.isInteger(loopSeconds) && loopSeconds > 2
      ? {
        ...base,
        wideLayout: { ...base.wideLayout, loopSeconds },
        ...(base.pulseSweep && { pulseSweep: {
          ...base.pulseSweep,
          loopSeconds,
          backgroundLoopSeconds: loopSeconds / Math.max(1, Math.round(loopSeconds / base.pulseSweep.backgroundLoopSeconds)),
        } }),
      }
      : base;
    if (separateWalls || nativePlate) return separateWallProfile(profile, nativePlate);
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
  const { loopSeconds, confinePlanets } = profile.pulseSweep;
  if (!confinePlanets && loopSeconds > fullBleedWall.wideLayout.loopSeconds) {
    // Whole-number harmonics vary the passes without introducing a jump at the loop.
    const orbit = turn * (time / loopSeconds - .125);
    const traversals = Math.round(loopSeconds / fullBleedWall.wideLayout.loopSeconds);
    const phase = traversals * orbit + .40 * Math.sin(orbit + .7)
      + .23 * Math.cos(3 * orbit - .4) - .10 * Math.sin(5 * orbit + 1.3);
    const across = Math.sin(phase);
    const center = profile.width * (.5 + .398 * across
      + .021 * Math.cos(3 * orbit + .4) + .016 * Math.sin(5 * orbit + .78));
    const spread = across * (.21 + .79 * across ** 2)
      * (250 + 60 * Math.cos(3 * orbit - 1) + 45 * Math.sin(7 * orbit + .55));
    const lane = .48 * across ** 2 + .38 * Math.sin(3 * orbit - .35) + .22 * Math.cos(7 * orbit + 1);
    // The vertical paths vary independently and meet as the planets eclipse.
    const weave = across ** 2 * (1.1 * Math.sin(5 * orbit - .62)
      + .55 * Math.cos(7 * orbit + .5) + .26 * Math.sin(9 * orbit - .9));
    const toScreenY = height => profile.height * (.248 + .138 * Math.tanh(height));
    return {
      sun: { x: center + spread, y: toScreenY(lane + weave), radius: 105 },
      moon: { x: center - spread, y: toScreenY(lane - weave), radius: 105 },
    };
  }
  // The bodies pass through conjunction at the crest of the rail.
  const phase = (time / loopSeconds - .125) * turn;
  const across = Math.sin(phase);
  const leftWall = confinePlanets ? profile.wallPanels[1] : null;
  const railCenter = leftWall ? leftWall.x + leftWall.width / 2 : profile.width / 2;
  const travel = leftWall ? 500 : profile.width * .398;
  const center = railCenter + travel * across;
  // Reduce relative speed close to conjunction so the corona has time to read.
  const spread = across * (.28 + .72 * across ** 2) * (leftWall ? 195 : 248 + 62 * Math.cos(phase * 3));
  const y = leftWall ? profile.height / 2 - 135 - 64 * (1 - across ** 2) : profile.height * .289 + 48 * across ** 2;
  const weave = leftWall ? 0 : 64 * across ** 2 * Math.sin(phase * 3 + .5);
  const radius = 105;
  return {
    sun: { x: center + spread, y: y + weave, radius },
    moon: { x: center - spread, y: y - weave, radius },
  };
}

const bottleAppearances = [
  { start: 5, x: lobbyWidth + 1226 },
  { start: 33, x: lobbyWidth + 2846 },
  { start: 62, x: lobbyWidth + 646 },
  { start: 91, x: lobbyWidth + 3146 },
  { start: 121, x: lobbyWidth + 2846 },
  { start: 149, x: lobbyWidth + 646 },
  { start: 181, x: lobbyWidth + 3146 },
  { start: 216, x: lobbyWidth + 1226 },
];
const bottleDuration = 12;
const bottleFade = 3.5;

export function wideWallBottle(time, { loopSeconds, mapX }, mode) {
  const phase = time % loopSeconds;
  const appearance = bottleAppearances.find(({ start }) => phase >= start && phase < start + bottleDuration);
  if (!appearance) return null;
  const age = phase - appearance.start;
  const sway = mode === "blush" ? 0 : 1;
  const x = appearance.x + sway * 22 * Math.sin(age * .36);
  return {
    x: mapX ? mapX(x) : x,
    y: 477 + sway * 18 * Math.sin(age * .32),
    opacity: smoothstep(age / bottleFade) * smoothstep((bottleDuration - age) / bottleFade),
    age,
    start: appearance.start,
  };
}

export function choreographWall(engine) {
  engine.sim.count = 0;
  engine.sim.motion = "manual";
}
