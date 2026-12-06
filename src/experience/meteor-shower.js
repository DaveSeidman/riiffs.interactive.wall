import { effectProjection } from './effect-projection.js';
import { makePerson } from './body.js';

export const METEOR_HOLD_SECONDS = 1.5;
const SIDE = .17;
const MAX_POSE_GAP = .35;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const mix = (a, b, amount) => a + (b - a) * amount;
const smooth = value => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};
const smoothMax = (a, b, width) => {
  const blend = Math.max(0, width - Math.abs(a - b)) / width;
  return Math.max(a, b) + blend * blend * width * .25;
};

export function meteorDemoPose(id, x, wall) {
  return makePerson(id, x, .62, 0, wall, "hands-up");
}

export class MeteorGesture {
  held = new Map();
  stamp = null;
  pair = null;

  update(people, wall, stamp, framing) {
    if (!people.length || !Number.isFinite(stamp)) {
      this.held.clear();
      this.stamp = null;
      return this.pair = null;
    }
    if (stamp === this.stamp) return this.pair;
    if (this.stamp === null || stamp < this.stamp || stamp - this.stamp > MAX_POSE_GAP) this.held.clear();
    this.stamp = stamp;
    const { project, minVisibility } = effectProjection(wall, framing, .45);
    const next = new Map();
    for (const person of people) {
      const joints = [11, 12, 15, 16].map(index => {
        const joint = person.joints[index];
        return joint?.p3 && joint.vis >= minVisibility ? project(joint.p3) : null;
      });
      if (joints.some(point => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y))) continue;
      const [shoulderL, shoulderR, wristL, wristR] = joints;
      const bodyX = (shoulderL.x + shoulderR.x) / 2;
      if (Math.abs(bodyX) < wall.width * SIDE || Math.abs(bodyX) > wall.width * .56) continue;
      const margin = wall.height * .03;
      if (wristL.y < shoulderL.y + margin || wristR.y < shoulderR.y + margin) continue;
      const side = Math.sign(bodyX);
      const previous = this.held.get(person.id);
      const wrist = wristL.x * side < wristR.x * side ? wristL : wristR;
      next.set(person.id, {
        id: person.id, side, wrist, since: previous?.side === side ? previous.since : stamp,
      });
    }
    this.held = next;
    const eligible = side => [...next.values()]
      .filter(entry => entry.side === side && stamp - entry.since >= METEOR_HOLD_SECONDS - 1e-8);
    const pick = (side, previousId) => {
      const options = eligible(side);
      return options.find(entry => entry.id === previousId) ?? options.sort((a, b) => a.since - b.since || a.id - b.id)[0];
    };
    const left = pick(-1, this.pair?.left.id), right = pick(1, this.pair?.right.id);
    return this.pair = left && right ? { left, right } : null;
  }
}

// Keep the launch low on the wall even when a raised wrist projects near the top.
// Compress the display height smoothly so the launch can still follow a wave.
export function meteorLaunchHeight(wristY, wallHeight) {
  const start = -.32 * wallHeight;
  const range = .15 * wallHeight;
  return wristY <= start ? wristY : start - range * Math.expm1(-(wristY - start) / range);
}

// Build in projected wall units so the launch follows the wrist horizontally.
// Z rolls the guide around the small planets without skewing the curve.
export function meteorPath(left, right, wall, planets, time, points) {
  const height = wall.height, top = height * .438, bottom = -height * .43;
  const leftY = meteorLaunchHeight(left.y, height), rightY = meteorLaunchHeight(right.y, height);
  const crest = clamp(Math.max(height * .32, (leftY + rightY) * .5 + height * .25), height * .32, top);
  const arch = t => {
    const side = t < .5 ? leftY : rightY;
    return mix(side, crest, Math.sin(Math.PI * t) ** 2);
  };
  const lifted = t => {
    const breathing = Math.sin(2 * Math.PI * t) ** 2;
    return arch(t) + breathing * height * .074 * Math.sin(6 * Math.PI * t - time * .82);
  };
  const startX = Math.min(left.x, -wall.width * .06), endX = Math.max(right.x, wall.width * .06);
  const span = endX - startX;
  const padding = height * .065;
  const route = [];
  let loop = null;
  for (const [index, planet] of planets.entries()) {
    const { x, y, hw, hh, z, depthRadius } = planet;
    const t = (x - startX) / span;
    if (t < -.09 || t > 1.09) continue;
    const baseline = arch(clamp(t, 0, 1));
    if (Math.abs(baseline - y) > hh + height * .25) continue;
    const above = y + hh + padding < top;
    const below = y - hh - padding > bottom;
    const side = above && (!below || baseline >= y) ? 1 : below ? -1 : 0;
    const backZ = z - depthRadius - .22;
    route.push({ ...planet, backZ, side, reach: hw * 1.26 + padding, shoulder: hw + 3 * padding });

    const phase = time % 12 - index * 5;
    const timing = smooth((phase - 2) / .8) * smooth((5.5 - phase) / .9);
    const overlap = 1 - smooth((Math.abs(lifted(clamp(t, 0, 1)) - y) - hh * .58) / (hh * .42));
    const room = smooth((Math.min(x - startX, endX - x) - hw * 2) / hw);
    const weight = timing * overlap * room;
    if (weight > 0) loop = { ...planet, weight };
  }
  for (let i = 0; i < points.length; i++) {
    const t = i / (points.length - 1);
    let x = mix(startX, endX, t);
    let y = lifted(t), z = 2.15 + .45 * Math.sin(4 * Math.PI * t - time * .7) * Math.sin(Math.PI * t);
    let above = -Infinity, below = Infinity, behind = 0, farZ = z;
    const taper = smooth(Math.min(t, 1 - t) * 6);
    for (const obstacle of route) {
      const dx = Math.abs(x - obstacle.x);
      if (dx >= obstacle.reach + obstacle.shoulder) continue;
      const influence = taper * (1 - smooth((dx - obstacle.hw) / obstacle.shoulder));
      if (influence <= 0) continue;
      const rim = Math.sqrt(Math.max(0, 1 - (dx / obstacle.reach) ** 2));
      const clearance = (obstacle.hh + padding) * rim;
      const detour = obstacle.y + clearance * obstacle.side;
      if (obstacle.side > 0) above = Math.max(above, mix(y, detour, influence));
      if (obstacle.side < 0) below = Math.min(below, mix(y, detour, influence));
      if (!obstacle.side || (above > below && Number.isFinite(above) && Number.isFinite(below))) {
        behind = Math.max(behind, influence);
        farZ = Math.min(farZ, obstacle.backZ);
      } else {
        // The ribbon bends around the planet in depth as it clears the visible limb.
        z += influence * rim * .65 * Math.sin((x - obstacle.x) / obstacle.reach * Math.PI);
      }
    }
    if (above <= below) {
      if (Number.isFinite(above)) y = smoothMax(y, above, padding);
      if (Number.isFinite(below)) y = -smoothMax(-y, -below, padding);
    }
    z = mix(z, farZ, behind);
    if (loop) {
      const relativeX = (x - loop.x) / loop.hw;
      const blend = loop.weight * taper * (1 - smooth((Math.abs(relativeX) - 1.7) / 1.3));
      const angle = Math.PI * (1 + 3 * clamp(relativeX / 3.4 + .5, 0, 1));
      const across = Math.cos(angle), around = Math.sin(angle);
      x = mix(x, loop.x + across * loop.hw * 1.65, blend);
      y = mix(y, loop.y + (around * .97 + across * .25) * loop.hh, blend);
      z = mix(z, loop.z + around * loop.depthRadius * 1.65, blend);
    }
    const point = points[i];
    point.x = i === 0 ? left.x : i === points.length - 1 ? right.x : x;
    const baseline = arch(t);
    point.y = i === 0 ? leftY : i === points.length - 1 ? rightY
      : clamp(y, Math.min(bottom, baseline), Math.max(top, baseline));
    point.z = z;
  }
  return points;
}
