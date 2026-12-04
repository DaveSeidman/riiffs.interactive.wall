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
  let dx = 0, dy = 0, totalWeight = 1;
  for (const point of impulses) {
    const across = ((point.u - .5) * wall.width - x) / (wall.height * .90);
    const up = ((point.v - .5) * wall.height - y) / (wall.height * .65);
    const influence = Math.max(0, 1 - across * across - up * up) ** 2;
    dx += influence * point.dx;
    dy += influence * point.dy;
    totalWeight += influence * point.weight;
  }
  dx /= totalWeight;
  dy /= totalWeight;
  smoothMotion(tilt, 'pitch', clamp(27 * dy, .08), dt, 6);
  smoothMotion(tilt, 'yaw', clamp(16 * dx, .065), dt, 6);
  smoothMotion(tilt, 'roll', clamp(-36 * dx, .105), dt, 6);
}
