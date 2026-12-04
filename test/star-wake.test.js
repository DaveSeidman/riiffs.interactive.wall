import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_WALL } from "../src/experience/body.js";
import { StarWake } from "../src/experience/star-wake.js";

test("a moving limb leaves a local star wake that settles after it passes", () => {
  const wake = new StarWake();
  const dt = 1 / 60;
  assert.equal(wake.step([{ u: .5, v: .5, dx: .04, dy: 0 }], DEFAULT_WALL, dt), true);
  assert.ok(wake.field.some((value, index) => index % 4 === 0 && value > 0));
  assert.equal(wake.field[0], 0);
  for (let frame = 0; frame < 30; frame++) wake.step([], DEFAULT_WALL, dt);
  assert.ok(wake.field.some(value => value !== 0));
  for (let frame = 0; frame < 240; frame++) wake.step([], DEFAULT_WALL, dt);
  assert.ok(wake.field.every(value => value === 0));
});
