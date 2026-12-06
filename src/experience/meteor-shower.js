import { effectProjection } from './effect-projection.js';
import { makePerson } from './body.js';

export const METEOR_HOLD_SECONDS = 1.5;
export const METEOR_MAX_SPEED = .60;
export const METEOR_MAX_ACCELERATION = 1.65;
const MAX_POSE_GAP = .35;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const mix = (a, b, amount) => a + (b - a) * amount;
const smooth = value => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

export function meteorStreamSpeed(remaining, wallHeight) {
  return wallHeight * .135 * (.24 + .76 * smooth(remaining / (wallHeight * .28)));
}
const smoothMax = (a, b, width) => {
  const blend = Math.max(0, width - Math.abs(a - b)) / width;
  return Math.max(a, b) + blend * blend * width * .25;
};

// Screen-space motion with finite acceleration and a braking distance. Depth
// counts less than screen displacement so a loop can still swing behind a planet.
export function advanceMeteorPoint(point, velocity, target, dt, wallHeight) {
  if (dt <= 0) return;
  const depthWeight = .13;
  const dx = target.x - point.x, dy = target.y - point.y, dz = (target.z - point.z) * depthWeight;
  const distance = Math.hypot(dx, dy, dz);
  const maxSpeed = METEOR_MAX_SPEED * wallHeight;
  const maxAcceleration = METEOR_MAX_ACCELERATION * wallHeight;
  const approach = distance > 0
    ? Math.min(maxSpeed, distance * 4.1, Math.sqrt(2 * maxAcceleration * distance)) / distance : 0;

  const vx = velocity.x, vy = velocity.y, vz = velocity.z * depthWeight;
  const dvx = dx * approach - vx, dvy = dy * approach - vy, dvz = dz * approach - vz;
  const magnitude = Math.hypot(dvx, dvy, dvz);
  const throttle = magnitude > 0 ? Math.min(1, maxAcceleration * dt / magnitude) : 1;
  velocity.x = vx + dvx * throttle;
  velocity.y = vy + dvy * throttle;
  velocity.z = (vz + dvz * throttle) / depthWeight;
  point.x += (vx + velocity.x) * .5 * dt;
  point.y += (vy + velocity.y) * .5 * dt;
  point.z += (vz / depthWeight + velocity.z) * .5 * dt;
}

export function meteorOrbitOffset(phase, entry, age, seed, wallHeight, out) {
  const latitude = (seed - .5) * 1.32;
  const tilt = (.72 + .55 * seed) * Math.sign(Math.sin(phase * 1.37) || 1);
  const turn = (age - .19 * (1 - Math.exp(-age / .19))) * 3.85;
  const radius = wallHeight * (.093 + seed * .024);
  // The orbit starts at the entry point. Combine its radial vector with a
  // tilted tangent so the star crosses the front and back of the same shell.
  const radial = Math.cos(turn), tangent = Math.sin(turn);
  const across = radial * Math.cos(latitude) - tangent * Math.sin(tilt) * Math.sin(latitude);
  const east = tangent * Math.cos(tilt);
  out.x = radius * (across * Math.cos(entry) - east * Math.sin(entry));
  out.y = radius * (across * Math.sin(entry) + east * Math.cos(entry));
  out.z = radius * (radial * Math.sin(latitude) + tangent * Math.sin(tilt) * Math.cos(latitude));
  return out;
}

export function meteorLaunchPoint(origin, velocity, target, arrival, progress, duration, out) {
  const t = clamp(progress, 0, 1), t2 = t * t, t3 = t2 * t;
  const start = 2 * t3 - 3 * t2 + 1, end = 1 - start;
  const departure = (t3 - 2 * t2 + t) * duration, approach = (t3 - t2) * duration;
  out.x = origin.x * start + velocity.x * departure + target.x * end + arrival.x * approach;
  out.y = origin.y * start + velocity.y * departure + target.y * end + arrival.y * approach;
  out.z = origin.z * start + target.z * end;
  return out;
}

export function meteorDemoPose(id, x, wall, waveTime) {
  return makePerson(id, x, .62, waveTime ?? 0, wall, waveTime === undefined ? "hands-up" : "hands-wave");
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
    const dt = this.stamp === null ? 0 : stamp - this.stamp;
    if (dt <= 0 || dt > MAX_POSE_GAP) this.held.clear();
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
      const margin = wall.height * .03;
      if (wristL.y < shoulderL.y + margin || wristR.y < shoulderR.y + margin) continue;
      const previous = this.held.get(person.id);
      const wrists = [wristL, wristR].map((wrist, i) => {
        const last = previous?.wrists[i];
        if (!last) return { ...wrist, vx: 0, vy: 0 };
        const dx = wrist.x - last.x, dy = wrist.y - last.y;
        const inverseTime = Math.min(1 / dt, wall.height * .8 / Math.max(.0001, Math.hypot(dx, dy)));
        const response = 1 - Math.exp(-dt * 12);
        return { ...wrist, vx: mix(last.vx, dx * inverseTime, response), vy: mix(last.vy, dy * inverseTime, response) };
      });
      next.set(person.id, {
        id: person.id, bodyX, wrists, since: previous?.since ?? stamp,
      });
    }
    this.held = next;
    const eligible = [...next.values()]
      .filter(entry => stamp - entry.since >= METEOR_HOLD_SECONDS - 1e-8)
      .sort((a, b) => a.since - b.since || a.id - b.id);
    if (eligible.length < 2) return this.pair = null;
    const existingLeft = eligible.find(entry => entry.id === this.pair?.left.id);
    const existingRight = eligible.find(entry => entry.id === this.pair?.right.id);
    let left = existingLeft ?? eligible.find(entry => entry !== existingRight);
    let right = existingRight ?? eligible.find(entry => entry !== left);
    if (!existingLeft && !existingRight && left.bodyX > right.bodyX) [left, right] = [right, left];
    const facing = (person, partner, previous) => {
      // Keep the same wrist through a crossover so the launch does not jump.
      const hand = previous?.id === person.id ? previous.hand
        : Number((person.wrists[1].x - person.wrists[0].x) * (partner.bodyX - person.bodyX) > 0);
      return { id: person.id, wrist: person.wrists[hand], wrists: person.wrists, hand };
    };
    return this.pair = {
      left: facing(left, right, this.pair?.left),
      right: facing(right, left, this.pair?.right),
    };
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
  const startX = left.x, endX = right.x;
  const span = endX - startX;
  const close = 1 - smooth(Math.abs(span) / (height * .65));
  const twistWidth = height * (.045 + .24 * close);
  const minX = Math.min(startX, endX), maxX = Math.max(startX, endX);
  const halfWidth = wall.width * .49;
  const padding = height * .065;
  const route = [];
  let loop = null;
  for (const [index, planet] of planets.entries()) {
    const { x, y, hw, hh, z, depthRadius } = planet;
    if (x < minX - twistWidth - hw || x > maxX + twistWidth + hw) continue;
    const t = Math.abs(span) > .001 ? (x - startX) / span : .5;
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
    const room = smooth((Math.min(x - minX, maxX - x) - hw * 2) / hw);
    const weight = timing * overlap * room;
    if (weight > 0) loop = { ...planet, weight };
  }
  for (let i = 0; i < points.length; i++) {
    const t = i / (points.length - 1);
    const envelope = Math.sin(Math.PI * t) ** 2;
    const twist = 4 * Math.PI * t - time * .76;
    let x = clamp(mix(startX, endX, t) + twistWidth * Math.cos(twist) * envelope,
      Math.min(-halfWidth, minX), Math.max(halfWidth, maxX));
    let y = lifted(t) + height * .07 * close * Math.sin(twist) * envelope;
    let z = 2.15 + (.55 + 1.15 * close) * Math.sin(twist) * envelope;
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
