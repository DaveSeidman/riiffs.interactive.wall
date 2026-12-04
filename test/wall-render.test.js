import assert from "node:assert/strict";
import test from "node:test";
import { choreographWall, WALL_RENDERS, wallRenderProfile, wideWallBottle, widePulseMoons } from "../src/experience/wall-render.js";

test("the full-bleed plate preserves each physical wall width and reserves the product for the left", () => {
  const plate = WALL_RENDERS["full-bleed"];
  const panels = [WALL_RENDERS.column, WALL_RENDERS["small-a"], WALL_RENDERS["small-b"]];
  assert.deepEqual(panels.map(panel => panel.panel), ["left", "back", "right"]);
  assert.equal(plate.width, panels.reduce((sum, panel) => sum + panel.width, 0));
  assert.deepEqual(plate.logoEdges.map(edge => Math.round(edge * plate.width)), [0, 3612, 5532, 7452]);
  assert.equal(plate.productArea, panels[0].width / plate.width);
  assert.deepEqual(panels.filter(panel => panel.pulseProduct).map(panel => panel.panel), ["left"]);
});

test("prerecorded walls use ambient motion without injecting simulated poses", () => {
  const engine = {
    sim: { count: 2, motion: "crowd" },
  };
  choreographWall(engine);
  assert.deepEqual(engine.sim, { count: 0, motion: "manual" });
});

test("wide Pulse uses the reviewed layout and keeps the bottle clear of the logo guides", () => {
  const plate = wallRenderProfile("full-bleed", "pulse");
  const { logoGuides, loopSeconds } = plate.wideLayout;
  assert.equal(plate.width, 7336);
  assert.deepEqual(plate.logoEdges.map(edge => Math.round(edge * plate.width)), [0, 1916, 5420, 7336]);
  assert.ok(!plate.alignmentGuides && !plate.layoutGuides);
  const alignment = wallRenderProfile("full-bleed", "pulse", { alignmentGuides: true });
  assert.ok(alignment.alignmentGuides && !alignment.layoutGuides);
  assert.deepEqual(logoGuides, [
    { x: 1045, y: 540, size: 220, radius: 26 },
    { x: 3609, y: 540, size: 220, radius: 26 },
    { x: 6952, y: 540, size: 220, radius: 26 },
  ]);
  const clearOfGuides = (x, y, halfWidth, halfHeight) =>
    logoGuides.every(({ x: guideX, y: guideY, size }) =>
      Math.abs(x - guideX) >= size / 2 + halfWidth ||
      Math.abs(y - guideY) >= size / 2 + halfHeight);
  let moonPassesBehindLogo = false;
  for (let frame = 0; frame < loopSeconds * 30; frame++) {
    const seconds = frame / 30;
    for (const { x, y, radius } of Object.values(widePulseMoons(seconds, plate))) {
      if (!clearOfGuides(x, y, radius, radius)) moonPassesBehindLogo = true;
    }
    const bottle = wideWallBottle(seconds, plate.wideLayout, "pulse");
    if (bottle?.opacity > 0) assert.ok(clearOfGuides(bottle.x, bottle.y, 240, 302));
  }
  assert.ok(moonPassesBehindLogo);
  assert.equal(wideWallBottle(0, plate.wideLayout, "pulse"), null);
  assert.deepEqual(wideWallBottle(12, plate.wideLayout, "pulse"), wideWallBottle(loopSeconds + 12, plate.wideLayout, "pulse"));
});

test("wide Pulse reserves door and corner clearance for the rotating bottle", () => {
  const plate = wallRenderProfile("full-bleed", "pulse");
  const { bottleDoorSpans, loopSeconds } = plate.wideLayout;
  const corners = plate.logoEdges.map(edge => edge * plate.width);
  // The broadest rotating silhouette uses about 240 pixels on either side.
  const halfWidth = 240;
  const margin = 36;
  for (let frame = 0; frame < loopSeconds * 30; frame++) {
    const time = frame / 30;
    for (const { x, radius } of Object.values(widePulseMoons(time, plate))) {
      assert.ok(x > radius * 1.23 + 20 && x < plate.width - radius * 1.23 - 20);
    }
    const bottle = wideWallBottle(time, plate.wideLayout, "pulse");
    if (!bottle?.opacity) continue;
    const left = bottle.x - halfWidth - margin;
    const right = bottle.x + halfWidth + margin;
    assert.ok(corners.every(x => x < left || x > right));
    assert.ok(bottleDoorSpans.every(([start, end]) => end < left || start > right));
  }
});

test("wide Pulse layouts bring matched planets into a visible eclipse", () => {
  for (const options of [{}, { separateWalls: true }, { nativePlate: true }]) {
    const plate = wallRenderProfile("full-bleed", "pulse", options);
    for (const time of [15, 75]) {
      const { sun, moon } = widePulseMoons(time, plate);
      assert.equal(sun.radius, moon.radius);
      assert.equal(sun.y, moon.y);
      assert.ok(Math.abs(sun.x - moon.x) < 1e-6);
      const approach = widePulseMoons(time - 1, plate);
      const departure = widePulseMoons(time + 1, plate);
      assert.ok((approach.sun.x - approach.moon.x) * (departure.sun.x - departure.moon.x) < 0);
      assert.ok(Math.abs(departure.sun.x - departure.moon.x) < sun.radius * .1);
    }
  }
});

test("the native full-bleed planets weave and visit both side walls", () => {
  const plate = wallRenderProfile("full-bleed", "pulse", { nativePlate: true });
  const [, firstCorner, secondCorner] = plate.logoEdges.map(edge => edge * plate.width);
  const visited = { sun: new Set(), moon: new Set() };
  const verticalOrder = new Set();
  for (let frame = 0; frame < 120 * 30; frame++) {
    const planets = widePulseMoons(frame / 30, plate);
    const gap = planets.sun.y - planets.moon.y;
    if (Math.abs(gap) > 60) verticalOrder.add(Math.sign(gap));
    for (const [name, { x, y, radius }] of Object.entries(planets)) {
      assert.ok(x > radius * 1.23 + 20 && x < plate.width - radius * 1.23 - 20);
      assert.ok(y + radius * 1.12 < plate.height / 2);
      if (x < firstCorner) visited[name].add("lobby");
      if (x > secondCorner) visited[name].add("bathrooms");
    }
  }
  assert.equal(visited.sun.size, 2);
  assert.equal(visited.moon.size, 2);
  assert.equal(verticalOrder.size, 2);
});

test("the four-minute plate varies planetary passes and closes the orbit", () => {
  const options = { nativePlate: true, loopSeconds: 240 };
  const pulse = wallRenderProfile("full-bleed", "pulse", options);
  const blush = wallRenderProfile("full-bleed", "blush", options);
  assert.equal(pulse.pulseSweep.backgroundLoopSeconds, 120);
  assert.equal(blush.wideLayout.loopSeconds, 240);
  assert.equal(wideWallBottle(155, blush.wideLayout, "blush")?.start, 149);
  const orbit = time => widePulseMoons(time, pulse);
  const [start, end] = [orbit(0), orbit(240)];
  let previousGap = start.sun.x - start.moon.x;
  const conjunctions = [];
  let largestVerticalGap = 0;
  for (let frame = 1; frame <= 240 * 30; frame++) {
    const time = frame / 30;
    const { sun, moon } = orbit(time);
    const gap = sun.x - moon.x;
    if (gap * previousGap < 0) {
      assert.ok(Math.abs(sun.y - moon.y) < 1);
      conjunctions.push(time);
    }
    previousGap = gap;
    largestVerticalGap = Math.max(largestVerticalGap, Math.abs(sun.y - moon.y));
    for (const { x, y, radius } of [sun, moon]) {
      assert.ok(x > radius * 1.23 + 20 && x < pulse.width - radius * 1.23 - 20);
      assert.ok(y + radius * 1.12 < pulse.height / 2);
    }
  }
  assert.equal(conjunctions.length, 4);
  assert.ok(Math.abs((conjunctions[1] - conjunctions[0]) - (conjunctions[2] - conjunctions[1])) > 5);
  assert.ok(largestVerticalGap > 200);
  for (const body of ["sun", "moon"]) {
    assert.ok(Math.hypot(start[body].x - end[body].x, start[body].y - end[body].y) < 1e-6);
  }
});

test("wide Blush matches the Pulse layout and keeps bottle positions fixed during each appearance", () => {
  const pulse = wallRenderProfile("full-bleed", "pulse", { alignmentGuides: true });
  const blush = wallRenderProfile("full-bleed", "blush", { alignmentGuides: true });
  assert.equal(blush.width, pulse.width);
  assert.deepEqual(blush.wideLayout, pulse.wideLayout);
  assert.ok(blush.alignmentGuides);
  for (const start of [5, 33, 62, 91]) {
    const first = wideWallBottle(start + 1, blush.wideLayout, "blush");
    const middle = wideWallBottle(start + 6, blush.wideLayout, "blush");
    const last = wideWallBottle(start + 11, blush.wideLayout, "blush");
    for (const endpoint of [first, last]) {
      assert.equal(endpoint.x, middle.x);
      assert.equal(endpoint.y, middle.y);
      assert.ok(endpoint.opacity > 0 && endpoint.opacity < middle.opacity);
    }
    assert.equal(wideWallBottle(start + 12, blush.wideLayout, "blush"), null);
  }
});

test("separate wall exports keep the Pulse planets on the Left Wall", () => {
  const options = { separateWalls: true, alignmentGuides: true, layoutGuides: true };
  const pulse = wallRenderProfile("full-bleed", "pulse", options);
  const blush = wallRenderProfile("full-bleed", "blush", options);
  const wide = wallRenderProfile("full-bleed", "pulse");
  assert.deepEqual(pulse.wallPanels.map(({ x, width }) => [x, width]), [[0, 1920], [1920, 3612], [5532, 1920]]);
  assert.deepEqual(blush.wallPanels, pulse.wallPanels);
  assert.equal(pulse.width, 7452);
  assert.ok(!pulse.alignmentGuides && !pulse.layoutGuides);
  assert.equal(pulse.pulseSweep.periodFraction, .44);
  assert.ok(pulse.pulseSweep.softNebula);
  const [min, max] = [1920, 5532];
  let travel = 0, formerTravel = 0;
  for (let i = 1; i <= 120 * 30; i++) {
    const time = i / 30;
    const moons = widePulseMoons(time, pulse);
    for (const { x, radius } of Object.values(moons)) {
      const extent = radius * 1.24 + 48;
      assert.ok(x - extent > min && x + extent < max);
    }
    assert.equal(moons.sun.y, moons.moon.y);
    assert.ok(moons.sun.y + moons.sun.radius * 1.16 < pulse.height / 2);
    travel += Math.abs(moons.sun.x - widePulseMoons((i - 1) / 30, pulse).sun.x);
    formerTravel += Math.abs(widePulseMoons(time, wide).sun.x - widePulseMoons((i - 1) / 30, wide).sun.x);
    for (const [mode, profile] of [["pulse", pulse], ["blush", blush]]) {
      const bottle = wideWallBottle(time, profile.wideLayout, mode);
      if (bottle) assert.ok(bottle.x - 276 > min && bottle.x + 276 < max);
    }
  }
  assert.ok(travel < formerTravel * .4);
});
