import test from "node:test";
import assert from "node:assert/strict";
import { transitionFrame, TRANSITION_DURATION } from "../src/experience/mode-transition.js";

test("mode changes share a two-second timeline", () => {
  assert.equal(TRANSITION_DURATION, 2);
  assert.deepEqual(transitionFrame(0), { phase: 0, dissolve: 0, finished: false });
  assert.equal(transitionFrame(1.999).finished, false);
  assert.deepEqual(transitionFrame(2), { phase: 1, dissolve: 1, finished: true });
  assert.deepEqual(transitionFrame(3), transitionFrame(2));
});

test("the dissolve runs smoothly across the whole transition", () => {
  assert.deepEqual(transitionFrame(1), { phase: .5, dissolve: .5, finished: false });
  assert.ok(transitionFrame(.5).dissolve > 0);
  assert.ok(transitionFrame(1.5).dissolve < 1);
  assert.ok(transitionFrame(.02).dissolve < .001);
  assert.ok(1 - transitionFrame(1.98).dissolve < .001);
  for (let i = 1; i <= 100; i++) {
    assert.ok(transitionFrame(i / 50).dissolve >= transitionFrame((i - 1) / 50).dissolve);
  }
});
