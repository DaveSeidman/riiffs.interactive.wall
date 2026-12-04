import { bodyWallDistance } from './body.js';
import { effectProjection } from './effect-projection.js';

export const MAX_LIVE_BOTTLES = 4;
const DROPOUT_GRACE = .28;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const ease = value => value * value * (3 - 2 * value);

export class VisitorBottleMotion {
  slots = Array(MAX_LIVE_BOTTLES).fill(null);
  time = 0;

  reset() {
    this.slots.fill(null);
    this.time = 0;
  }

  update(people, wall, delta, framing) {
    const dt = Math.min(Math.max(delta, 0), .05);
    if (!dt) return;
    this.time += dt;
    const { project, minVisibility } = effectProjection(wall, framing, .45);
    const guests = new Map();
    for (const person of people) {
      if (!framing && bodyWallDistance(person, wall) > Math.min(2.2, wall.far)) continue;
      const points = [11, 12, 23, 24].flatMap(index => {
        const joint = person.joints[index];
        return joint?.p3 && joint.vis >= minVisibility ? [project(joint.p3)] : [];
      }).filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
      if (!points.length) continue;
      const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
      const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
      if (Math.abs(x) <= wall.width * .54) guests.set(person.id, { x, y });
    }
    const target = (guest, side) => ({
      x: clamp(guest.x + side * wall.height * .25, -wall.width / 2 + .30, wall.width / 2 - .30),
      y: clamp(guest.y + wall.height * .12, -wall.height * .08, wall.height * .30),
    });

    const claimed = new Set();
    for (let index = 0; index < this.slots.length; index++) {
      const bottle = this.slots[index];
      if (!bottle) continue;
      const guest = guests.get(bottle.id);
      if (guest) {
        bottle.lastSeen = this.time;
        claimed.add(bottle.id);
      }
      const present = this.time - bottle.lastSeen <= DROPOUT_GRACE;
      bottle.alpha = clamp(bottle.alpha + dt * (present ? .9 : -1.25), 0, 1);
      bottle.opacity = ease(bottle.alpha);
      if (!present && bottle.alpha === 0) {
        this.slots[index] = null;
        continue;
      }
      const next = guest ? target(guest, bottle.side) : bottle;
      const dx = next.x - bottle.x;
      const dy = next.y - bottle.y;
      const speedLimit = wall.height * .18;
      const response = Math.min(1.6, speedLimit / Math.max(.001, Math.hypot(dx, dy)));
      const vx = dx * response - bottle.vx;
      const vy = dy * response - bottle.vy;
      const ramp = Math.min(1, 3 * dt, wall.height * .26 * dt / Math.max(.001, Math.hypot(vx, vy)));
      bottle.x += (bottle.vx + vx * ramp * .5) * dt;
      bottle.y += (bottle.vy + vy * ramp * .5) * dt;
      bottle.vx += vx * ramp;
      bottle.vy += vy * ramp;
    }

    for (const [id, guest] of guests) {
      if (claimed.has(id)) continue;
      const index = this.slots.indexOf(null);
      if (index === -1) break;
      const side = Math.abs(guest.x) > wall.width * .30 ? -Math.sign(guest.x) : index % 2 === 0 ? 1 : -1;
      this.slots[index] = {
        id, side, ...target(guest, side), vx: 0, vy: 0, alpha: 0, opacity: 0, lastSeen: this.time,
      };
    }
  }
}
