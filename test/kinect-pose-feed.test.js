import assert from "node:assert/strict";
import test from "node:test";
import { ExperienceEngine } from "../src/experience/engine.js";
import { DEFAULT_WALL, MAX_TRACKED_PEOPLE } from "../src/experience/body.js";
import { effectProjection } from "../src/experience/effect-projection.js";
import { SkeletonFlow } from "../src/experience/fluid-motion.js";
import { WALL_OUTPUT_HEIGHT, WALL_OUTPUT_WIDTH } from "../src/experience/wall-output.js";
import { kinectPoseFrame } from "../src/kinect/pose-feed.js";
import { kinectOutputFraming, projector } from "../src/kinect/render-poses.js";

test("Kinect world coordinates reach Lunar without colliding with the ZED source", () => {
  const joints = Array(33).fill(null);
  joints[15] = [.7, -.1, 2.2, .9];
  const incoming = { t: 1, cams: [{ index: 0 }, { index: 1 }], people:
    Array.from({ length: MAX_TRACKED_PEOPLE + 2 }, (_, id) => ({ id: id + 1, cams: [0, 1], joints })) };
  const frame = kinectPoseFrame(incoming);
  const engine = new ExperienceEngine();
  engine.setSource("live");
  engine.receiveLiveFrame(frame);
  assert.equal(engine.liveCameraCount, 0);
  engine.setSource("kinect");
  engine.receiveLiveFrame({ ...frame, source: undefined });
  assert.equal(engine.liveCameraCount, 0);
  engine.receiveLiveFrame(frame);
  engine.step(.033, engine.liveAt);
  assert.equal(engine.liveCameraCount, 2);
  assert.equal(engine.people.length, MAX_TRACKED_PEOPLE);
  assert.deepEqual(engine.people[0].joints[15], { p3: { x: .7, y: -.1, z: 2.2 }, vis: .9 });
  assert.deepEqual(engine.people[0].joints[16], { p3: null, vis: 0 });
  engine.step(.033, engine.liveAt + 501);
  assert.equal(engine.people.length, 0);
});

test("Blush draws Kinect wakes at the framed preview position", () => {
  const engine = new ExperienceEngine();
  engine.setSource("kinect");
  const motion = new SkeletonFlow();
  const framing = kinectOutputFraming({ span: 3, cy: 2.2, cx: -1, mirror: true });
  const wrist = [-2.4, 2.6, 1.5, .45];
  const sample = (time, framing) => {
    const joints = Array(33).fill(null);
    joints[15] = [...wrist];
    engine.receiveLiveFrame(kinectPoseFrame({ t: time, cams: [], people: [{ id: 1, joints }] }));
    engine.step(.03, engine.liveAt);
    return motion.sample(engine.people, engine.wall, time, engine.source, framing);
  };
  assert.deepEqual(sample(1, framing), []);
  wrist[0] += .06;
  wrist[1] -= .03;
  const [wake] = sample(1.04, framing);
  const [x, y] = projector(WALL_OUTPUT_WIDTH, WALL_OUTPUT_HEIGHT, framing)(wrist);
  assert.ok(Math.abs(wake.u - x / WALL_OUTPUT_WIDTH) < 1e-9);
  assert.ok(Math.abs(wake.v - (1 - y / WALL_OUTPUT_HEIGHT)) < 1e-9);
  assert.ok(wake.dx < 0 && wake.dy > 0);
  assert.deepEqual(sample(1.04, framing), []);
  assert.deepEqual(sample(1.08, { ...framing, cx: -.9 }), []);
});

test("Pulse's Kinect projection puts visible joints on the wall at full influence", () => {
  const wall = DEFAULT_WALL;
  const joint = { x: -2, y: 2.6, z: 1.3 };
  const calibrated = effectProjection(wall, null, .4).project(joint);
  assert.ok(calibrated.y < -wall.height / 2);
  assert.ok(calibrated.influence < .01);

  const kinect = effectProjection(wall, kinectOutputFraming(), .4);
  const framed = kinect.project(joint);
  assert.ok(Math.abs(framed.x) < wall.width / 2);
  assert.ok(Math.abs(framed.y) < wall.height / 2);
  assert.equal(framed.influence, 1);
  assert.equal(kinect.minVisibility, .3);
});
