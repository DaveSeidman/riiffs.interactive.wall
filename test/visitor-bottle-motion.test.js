import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_WALL as wall, makePerson } from "../src/experience/body.js";
import { advanceHeroBottleTilt } from "../src/experience/hero-bottle-motion.js";
import { MAX_LIVE_BOTTLES, VisitorBottleMotion } from "../src/experience/visitor-bottle-motion.js";

const dt = 1 / 60;
function advance(motion, people, frames) {
  for (let frame = 0; frame < frames; frame++) motion.update(people, wall, dt);
}

test("the small bottle spawns beside its visitor, follows with a speed limit, and fades in place", () => {
  const motion = new VisitorBottleMotion();
  advance(motion, [], 30);
  assert.ok(motion.slots.every(slot => slot === null));
  advance(motion, [makePerson(1, -1.7, .6, 0, wall)], 75);
  const bottle = motion.slots[0];
  assert.ok(Math.abs(bottle.x - -1.7) < .8);
  assert.equal(bottle.opacity, 1);
  const initial = bottle.x;
  const next = makePerson(1, 2.8, .6, 0, wall);
  for (let frame = 0; frame < 90; frame++) {
    const { x, y } = bottle;
    advance(motion, [next], 1);
    assert.ok(Math.hypot(bottle.x - x, bottle.y - y) <= wall.height * .18 * dt + 1e-9);
  }
  assert.ok(bottle.x > initial + .3);
  advance(motion, [], 10);
  assert.equal(bottle.opacity, 1);
  advance(motion, [], 28);
  assert.ok(bottle.opacity > 0 && bottle.opacity < 1);
  advance(motion, [], 45);
  assert.equal(motion.slots[0], null);
});

test("each visible small bottle belongs to a distinct visitor, up to the live limit", () => {
  const motion = new VisitorBottleMotion();
  const crowd = Array.from({ length: 6 }, (_, index) => makePerson(index + 1, index - 3, .6, 0, wall));
  advance(motion, crowd, 72);
  const first = motion.slots.slice();
  assert.equal(new Set(first.map(bottle => bottle.id)).size, MAX_LIVE_BOTTLES);
  advance(motion, crowd.slice().reverse(), 45);
  assert.deepEqual(motion.slots, first);
  advance(motion, crowd.slice(1), 75);
  assert.deepEqual(motion.slots.filter(Boolean).map(bottle => bottle.id), [2, 3, 4, 5, 6]);
});

test("small bottles take turns across a crowd without duplicating visitors", () => {
  const motion = new VisitorBottleMotion();
  const crowd = Array.from({ length: 9 }, (_, index) => makePerson(index + 1, (index - 4) * .68, .6, 0, wall));
  const served = new Set();
  for (let frame = 0; frame < 16 * 60; frame++) {
    advance(motion, crowd, 1);
    const assigned = motion.slots.filter(Boolean).map(bottle => bottle.id);
    assert.ok(assigned.length <= MAX_LIVE_BOTTLES);
    assert.equal(new Set(assigned).size, assigned.length);
    for (const id of assigned) served.add(id);
  }
  assert.equal(served.size, crowd.length);
});

test("small bottles stay apart when visitors cluster or cross paths", () => {
  const motion = new VisitorBottleMotion();
  const assertClearance = () => {
    const bottles = motion.slots.filter(Boolean);
    for (const [i, bottle] of bottles.entries()) {
      for (const other of bottles.slice(i + 1)) {
        assert.ok(Math.abs(bottle.x - other.x) >= .40 || Math.abs(bottle.y - other.y) >= .47);
      }
    }
  };
  const cluster = Array.from({ length: MAX_LIVE_BOTTLES }, (_, i) => makePerson(i + 1, 0, .6, 0, wall));
  for (let frame = 0; frame < 180; frame++) {
    advance(motion, cluster, 1);
    assertClearance();
  }
  assert.equal(motion.slots.filter(Boolean).length, MAX_LIVE_BOTTLES);
  motion.reset();

  const pair = (x, y) => [makePerson(1, x, .6, 0, wall), makePerson(2, y, .6, 0, wall)];
  advance(motion, pair(-1.7, 1.7), 60);
  for (let frame = 0; frame < 900; frame++) {
    advance(motion, pair(1.7, -1.7), 1);
    assertClearance();
  }
  assert.ok(motion.slots[0].x > 1);
  assert.ok(motion.slots[1].x < -1);
});

test("nearby optical flow adds a small rotation and the large bottle settles afterward", () => {
  const tilt = { pitch: 0, yaw: 0, roll: 0 };
  const movement = { u: .5, v: .5, dx: .025, dy: .012, weight: 1 };
  for (let frame = 0; frame < 36; frame++) {
    advanceHeroBottleTilt(tilt, 0, 0, wall, frame % 4 === 0 ? [movement] : [], dt);
  }
  assert.ok(tilt.yaw > .02 && tilt.yaw < .07);
  assert.ok(tilt.pitch > 0 && tilt.pitch < .075);
  assert.ok(tilt.roll < -.03 && tilt.roll > -.10);
  for (let frame = 0; frame < 120; frame++) advanceHeroBottleTilt(tilt, 0, 0, wall, [], dt);
  assert.ok(Math.hypot(tilt.pitch, tilt.yaw, tilt.roll) < .001);
});
