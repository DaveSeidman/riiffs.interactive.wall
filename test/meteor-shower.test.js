import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_WALL as wall, makePerson } from '../src/experience/body.js';
import {
  advanceMeteorPoint, METEOR_HOLD_SECONDS, METEOR_MAX_ACCELERATION, METEOR_MAX_SPEED,
  MeteorGesture, meteorDemoPose, meteorLaunchHeight, meteorLaunchPoint, meteorOrbitOffset, meteorPath, meteorStreamSpeed,
} from '../src/experience/meteor-shower.js';

const at = (id, x) => meteorDemoPose(id, x, wall);
const updateThrough = (gesture, people, start, end) => {
  for (let tick = start; tick <= end; tick++) gesture.update(people, wall, tick / 20);
  return gesture.pair;
};

test('both wrists retain independent, bounded velocities for the particle launch', () => {
  const gesture = new MeteorGesture();
  const left = at(1, -2), right = at(2, 2);
  updateThrough(gesture, [left, right], 0, 30);
  left.joints[15].p3.x += .12;
  left.joints[16].p3.x -= .08;
  const { wrists } = gesture.update([left, right], wall, 31 / 20).left;
  assert.ok(wrists[0].vx > 0 && wrists[1].vx < 0);
  assert.ok(wrists.every(wrist => Math.hypot(wrist.vx, wrist.vy) <= wall.height * .8));
});

test('a launch starts at the wrist in the direction it is moving and joins the stream', () => {
  const wrist = { x: 0, y: .8, z: 3 }, drift = { x: .7, y: .2 };
  const stream = { x: 0, y: -.4, z: 2 }, arrival = { x: -.35, y: 0 }, duration = .84;
  assert.deepEqual(meteorLaunchPoint(wrist, drift, stream, arrival, 0, duration, {}), wrist);
  const first = meteorLaunchPoint(wrist, drift, stream, arrival, .01, duration, {});
  assert.ok(first.x > wrist.x && first.y > wrist.y);
  assert.deepEqual(meteorLaunchPoint(wrist, drift, stream, arrival, 1, duration, {}), stream);
});

test('path motion gains speed, brakes, and keeps its momentum through a sudden target reversal', () => {
  const point = { x: 0, y: 0, z: 0 }, velocity = { x: 0, y: 0, z: 0 };
  const target = { x: 5, y: 0, z: 0 }, dt = 1 / 60;
  const advance = () => {
    const previous = velocity.x;
    advanceMeteorPoint(point, velocity, target, dt, wall.height);
    assert.ok(Math.abs(velocity.x) <= METEOR_MAX_SPEED * wall.height + 1e-9);
    assert.ok(Math.abs(velocity.x - previous) <= METEOR_MAX_ACCELERATION * wall.height * dt + 1e-9);
  };
  advance();
  assert.ok(point.x > 0 && point.x < .01);
  for (let step = 0; step < 45; step++) advance();
  assert.ok(velocity.x > METEOR_MAX_SPEED * wall.height * .9);
  target.x = -2;
  advance();
  assert.ok(velocity.x > 0);
  for (let step = 0; step < 270; step++) advance();
  assert.ok(Math.abs(point.x - target.x) < .005 && Math.abs(velocity.x) < .005);
});

test('tilted meteor orbits cross both sides of the sphere at a constant radius', () => {
  const samples = Array.from({ length: 83 }, (_, frame) => meteorOrbitOffset(1, .6, frame / 60, .5, wall.height, {}));
  const radius = Math.hypot(samples[0].x, samples[0].y, samples[0].z);
  assert.ok(samples.every(({ x, y, z }) => Math.abs(Math.hypot(x, y, z) - radius) < 1e-9));
  assert.ok(Math.max(...samples.map(p => p.z)) > radius * .80);
  assert.ok(Math.min(...samples.map(p => p.z)) < -radius * .80);
  const oppositeTilt = meteorOrbitOffset(-1, .6, .4, .5, wall.height, {});
  assert.ok(Math.abs(samples[24].z + oppositeTilt.z) < 1e-9);
});

test('meteor streams brake progressively near the center while still reaching it', () => {
  const cruising = meteorStreamSpeed(wall.height, wall.height);
  const braking = meteorStreamSpeed(wall.height * .14, wall.height);
  const arrival = meteorStreamSpeed(0, wall.height);
  assert.ok(cruising > braking && braking > arrival);
  assert.ok(arrival > 0 && arrival < cruising * .3);
});

test('two nearby poses on the same side can trigger after both hands stay up for 1.5 seconds', () => {
  const gesture = new MeteorGesture(), left = at(1, -2.5), right = at(2, -2.25);
  assert.equal(updateThrough(gesture, [left], 0, 34), null);
  assert.equal(updateThrough(gesture, [left, right], 35, 64), null);
  assert.equal(METEOR_HOLD_SECONDS, 1.5);
  const pair = gesture.update([right, left], wall, 65 / 20);
  assert.deepEqual([pair.left.id, pair.right.id], [1, 2]);
  right.joints[15].p3.y = right.joints[11].p3.y;
  assert.equal(gesture.update([left, right], wall, 66 / 20), null);
});

test('crossing the wall center or trading sides preserves an active pair and its launch hands', () => {
  const gesture = new MeteorGesture();
  const pair = updateThrough(gesture, [at(1, -.1), at(2, .1), at(3, 2)], 0, 30);
  const crossed = gesture.update([at(3, -2), at(1, .2), at(2, -.2)], wall, 31 / 20);
  assert.deepEqual([crossed.left.id, crossed.right.id], [pair.left.id, pair.right.id]);
  assert.deepEqual([crossed.left.hand, crossed.right.hand], [pair.left.hand, pair.right.hand]);
});

test('reusing a frozen pose frame does not qualify it and gaps reset the hold', () => {
  const gesture = new MeteorGesture(), people = [at(1, -2.5), at(2, 2.5)];
  assert.equal(updateThrough(gesture, people, 0, 20), null);
  for (let frame = 0; frame < 90; frame++) assert.equal(gesture.update(people, wall, 1), null);
  assert.equal(updateThrough(gesture, people, 32, 61), null);
  assert.ok(gesture.update(people, wall, 62 / 20));
  assert.equal(gesture.update([], wall, 62 / 20), null);
});

test('the route starts low beneath high wrists, crests above them, and bends in depth to clear a planet', () => {
  const left = { x: -2.7, y: .11 }, right = { x: 2.5, y: .19 };
  const planet = { x: -.85, y: .40, hw: .26, hh: .28, z: -29, depthRadius: 1 };
  const points = Array.from({ length: 97 }, () => ({}));
  meteorPath(left, right, wall, [planet], 1, points);
  const [first, middle, last] = [points[0], points[48], points.at(-1)];
  assert.deepEqual([first.x, last.x], [left.x, right.x]);
  assert.ok(first.y < last.y && last.y < -.17 * wall.height);
  assert.ok(middle.y > Math.max(left.y, right.y) + .35);
  const near = points.filter(p => Math.abs(p.x - planet.x) < planet.hw);
  assert.ok(near.length > 3);
  assert.ok(near.every(p => ((p.x - planet.x) / planet.hw) ** 2 + ((p.y - planet.y) / planet.hh) ** 2 > 1));
  assert.ok(Math.max(...near.map(p => p.z)) - Math.min(...near.map(p => p.z)) > .2);
});

test('an intersecting small planet gets an occasional loop with near and far sides', () => {
  const left = { x: -3, y: 0 }, right = { x: 3, y: 0 };
  const planet = { x: 0, y: wall.height * .32, hw: .27, hh: .26, z: -29, depthRadius: 1 };
  const points = Array.from({ length: 161 }, () => ({}));
  const hasBacktrack = () => points.some((point, i) => i > 0 && point.x < points[i - 1].x - .001);
  meteorPath(left, right, wall, [planet], 1, points);
  assert.equal(hasBacktrack(), false);
  meteorPath(left, right, wall, [planet], 3.5, points);
  assert.ok(hasBacktrack());
  const loopPoints = points.slice(74, 87);
  assert.ok(Math.min(...loopPoints.map(point => point.z)) < planet.z - planet.depthRadius);
  assert.ok(Math.max(...loopPoints.map(point => point.z)) > planet.z + planet.depthRadius);
  assert.deepEqual([points[0].x, points.at(-1).x], [left.x, right.x]);
  meteorPath(left, right, wall, [{ ...planet, y: -.35 }], 3.5, points);
  assert.equal(hasBacktrack(), false);
});

test('the arc leaves both actual wrist heights gently even near the bottom of the wall', () => {
  const left = { x: -2.7, y: -1.02 }, right = { x: 2.5, y: -.76 };
  const points = Array.from({ length: 97 }, () => ({}));
  meteorPath(left, right, wall, [], 1, points);
  assert.deepEqual([points[0].y, points.at(-1).y], [left.y, right.y]);
  assert.ok(Math.abs(points[4].y - left.y) < .06);
  assert.ok(Math.abs(points.at(-5).y - right.y) < .06);
  assert.ok(points[48].y > wall.height * .30);
});

test('coincident wrists on one side form a visible twist without reaching across the wall', () => {
  const wrist = { x: 2.8, y: .5 };
  const points = Array.from({ length: 161 }, () => ({}));
  meteorPath(wrist, wrist, wall, [], 1, points);
  assert.deepEqual([points[0].x, points.at(-1).x], [wrist.x, wrist.x]);
  assert.ok(points.every(point => point.x > 1.9 && Number.isFinite(point.z)));
  assert.ok(Math.max(...points.map(point => point.x)) - Math.min(...points.map(point => point.x)) > .75);
  assert.ok(Math.max(...points.map(point => point.z)) - Math.min(...points.map(point => point.z)) > 2);
});

test('launch height keeps even top-edge hands in the bottom third of the wall', () => {
  for (const height of [.5, wall.height, 8]) {
    assert.ok(meteorLaunchHeight(height * .5, height) <= -.17 * height);
    assert.equal(meteorLaunchHeight(-.35 * height, height), -.35 * height);
    assert.ok(meteorLaunchHeight(.37 * height, height) < meteorLaunchHeight(.44 * height, height));
  }
});

test('the simulator can wave slowly without breaking the hands-up hold', () => {
  const gesture = new MeteorGesture();
  let previousWrist;
  let distanceTraveled = 0;
  for (let tick = 0; tick <= 50; tick++) {
    const time = tick / 20;
    const people = [makePerson(1, -2.5, .62, time, wall, "hands-wave"), at(2, 2.5)];
    const wrist = people[0].joints[15].p3.x;
    if (previousWrist !== undefined) {
      assert.ok(Math.abs(wrist - previousWrist) < .03);
      distanceTraveled += Math.abs(wrist - previousWrist);
    }
    previousWrist = wrist;
    assert.equal(Boolean(gesture.update(people, wall, time)), time >= METEOR_HOLD_SECONDS);
  }
  assert.ok(distanceTraveled > .25);
});
