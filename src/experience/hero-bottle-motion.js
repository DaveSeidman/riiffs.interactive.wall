import { smoothMotion } from './smooth-motion.js';

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

export function heroBottleWobble(phase, age) {
  return {
    pitch: .13 * Math.sin(phase) + .048 * Math.sin(age * .44 + phase * 1.7),
    yaw: .28 * Math.sin(phase * 1.41) + .12 * Math.sin(age * .36 + phase),
    roll: .14 * Math.cos(phase * 1.73) + .050 * Math.sin(age * .51 + phase * .67),
  };
}

export function advanceHeroBottleTilt(tilt, x, y, wall, impulses, dt) {
  if (dt <= 0) return;
  let dx = 0, dy = 0, totalWeight = 1;
  for (const point of impulses) {
    const across = ((point.u - .5) * wall.width - x) / (wall.height * 1.18);
    const up = ((point.v - .5) * wall.height - y) / (wall.height * .90);
    const influence = Math.max(0, 1 - across * across - up * up) ** 2;
    dx += influence * point.dx;
    dy += influence * point.dy;
    totalWeight += influence * point.weight;
  }
  dx /= totalWeight;
  dy /= totalWeight;
  // Pose flow arrives in discrete samples. Hold each small angular kick long
  // enough to read, then let the bottle ease back toward its idle wobble.
  const decay = Math.exp(-dt * 6);
  tilt.flowX = clamp((tilt.flowX ?? 0) * decay + dx, .018);
  tilt.flowY = clamp((tilt.flowY ?? 0) * decay + dy, .018);
  smoothMotion(tilt, 'pitch', clamp(5.5 * tilt.flowY, .075), dt, 5.5);
  smoothMotion(tilt, 'yaw', clamp(4.5 * tilt.flowX, .07), dt, 5.5);
  smoothMotion(tilt, 'roll', clamp(-7 * tilt.flowX, .10), dt, 5.5);
}
