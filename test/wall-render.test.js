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

test("the export pose choreography drives Blush flow and leaves prerecorded Pulse ambient", () => {
  const engine = {
    time: 8,
    wall: { width: 8 },
    sim: { positions: [{ id: 1 }, { id: 2 }], raised: {} },
  };
  choreographWall(engine, WALL_RENDERS.column, "pulse");
  assert.equal(engine.sim.count, 0);
  choreographWall(engine, WALL_RENDERS.column, "blush");
  assert.equal(engine.sim.count, 2);
  assert.ok(engine.sim.positions.every(person => Number.isFinite(person.x) && person.distance > 0));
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
