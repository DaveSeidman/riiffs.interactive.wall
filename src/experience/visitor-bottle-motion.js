import { bodyWallDistance } from './body.js';
import { effectProjection } from './effect-projection.js';

export const MAX_LIVE_BOTTLES = 6;
const DROPOUT_GRACE = .28;
const BOTTLE_TURN_SECONDS = 10;
const HANDOFF_INTERVAL = 1.25;
const BOTTLE_CLEARANCE_X = .40;
const BOTTLE_CLEARANCE_Y = .47;
const CONTACT_EPSILON = .0001;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const ease = value => value * value * (3 - 2 * value);

export class VisitorBottleMotion {
  slots = Array(MAX_LIVE_BOTTLES).fill(null);
  lastServed = new Map();
  time = 0;
  nextHandoff = 0;

  reset() {
    this.slots.fill(null);
    this.lastServed.clear();
    this.time = 0;
    this.nextHandoff = 0;
  }

  update(people, wall, delta, framing, astronaut = null) {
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
    const edge = wall.width / 2 - .30;
    const low = -wall.height * .115, high = wall.height * .35;
    const target = (guest, side, bottle) => {
      let x = clamp(guest.x + side * wall.height * .25, -edge, edge);
      const y = clamp(guest.y + wall.height * .035, low, wall.height * .20);
      if (astronaut && y > astronaut.bottom-.20 && y < astronaut.top+.20) {
        const left = astronaut.left-.20, right = astronaut.right+.20;
        const current = bottle?.x ?? x;
        const crosses = Math.min(x,current)<right && Math.max(x,current)>left;
        if(crosses){
          const options=[left,right].filter(position=>Math.abs(position)<=edge);
          if(options.length)x=options.reduce((near,position)=>Math.abs(position-current)<Math.abs(near-current)?position:near);
        }
      }
      return { x:clamp(x,-edge,edge), y };
    };

    const claimed = new Set();
    for (let index = 0; index < this.slots.length; index++) {
      const bottle = this.slots[index];
      if (!bottle) continue;
      const guest = guests.get(bottle.id);
      if (guest) {
        bottle.lastSeen = this.time;
        claimed.add(bottle.id);
      }
      const present = !bottle.retiring && this.time - bottle.lastSeen <= DROPOUT_GRACE;
      bottle.alpha = clamp(bottle.alpha + dt * (present ? .9 : -1.25), 0, 1);
      bottle.opacity = ease(bottle.alpha);
      if (!present && bottle.alpha === 0) {
        this.slots[index] = null;
        claimed.delete(bottle.id);
        continue;
      }
      const next = guest ? target(guest, bottle.side, bottle) : { x: bottle.x, y: bottle.y };
      // One bottle takes a vertical detour while the earlier slot holds its line.
      const ahead = guest && this.slots.find((other, otherIndex) => other && otherIndex < index &&
        Math.abs(bottle.x - other.x) <= BOTTLE_CLEARANCE_X + .22 &&
        Math.abs(next.y - other.y) < BOTTLE_CLEARANCE_Y &&
        (other.x - bottle.x) * (next.x - other.x) > 0);
      if (ahead) {
        const above = ahead.y + BOTTLE_CLEARANCE_Y + .01;
        const below = ahead.y - BOTTLE_CLEARANCE_Y - .01;
        const bypass = above <= high ? above : below;
        if (bypass >= low) {
          next.y = bypass;
          if (Math.abs(bottle.y - ahead.y) < BOTTLE_CLEARANCE_Y) next.x = bottle.x;
        }
      }
      const dx = next.x - bottle.x;
      const dy = next.y - bottle.y;
      const speedLimit = wall.height * .18;
      const response = Math.min(1.6, speedLimit / Math.max(.001, Math.hypot(dx, dy)));
      const vx = dx * response - bottle.vx;
      const vy = dy * response - bottle.vy;
      const ramp = Math.min(1, 3 * dt, wall.height * .26 * dt / Math.max(.001, Math.hypot(vx, vy)));
      const stepX = (bottle.vx + vx * ramp * .5) * dt;
      const stepY = (bottle.vy + vy * ramp * .5) * dt;
      const placedX = this.clearStep(bottle, stepX, 'x', 'y', BOTTLE_CLEARANCE_X, BOTTLE_CLEARANCE_Y);
      bottle.x += placedX;
      const placedY = this.clearStep(bottle, stepY, 'y', 'x', BOTTLE_CLEARANCE_Y, BOTTLE_CLEARANCE_X);
      bottle.y += placedY;
      bottle.vx = placedX === stepX ? bottle.vx + vx * ramp : 0;
      bottle.vy = placedY === stepY ? bottle.vy + vy * ramp : 0;
    }

    const waiting = [...guests].filter(([id]) => !claimed.has(id)).sort(([a], [b]) =>
      (this.lastServed.get(a) ?? -1) - (this.lastServed.get(b) ?? -1),
    );
    for (const [id, guest] of waiting) {
      const index = this.slots.indexOf(null);
      if (index === -1) break;
      const side = Math.abs(guest.x) > wall.width * .30 ? -Math.sign(guest.x) : index % 2 === 0 ? 1 : -1;
      const placement = this.spawnPosition(target(guest, side), edge, low, high);
      if (!placement) continue;
      this.slots[index] = {
        id, side, ...placement, vx: 0, vy: 0, alpha: 0, opacity: 0,
        lastSeen: this.time, assignedAt: this.time, retiring: false,
      };
      claimed.add(id);
      this.lastServed.set(id, this.time);
    }
    if (this.time >= this.nextHandoff && guests.size > MAX_LIVE_BOTTLES && waiting.some(([id]) => !claimed.has(id))) {
      const candidate = this.slots.reduce((oldest, slot) => {
        if (!slot || slot.retiring || !guests.has(slot.id) || this.time - slot.assignedAt < BOTTLE_TURN_SECONDS) return oldest;
        return !oldest || slot.assignedAt < oldest.assignedAt ? slot : oldest;
      }, null);
      if (candidate) {
        candidate.retiring = true;
        this.nextHandoff = this.time + HANDOFF_INTERVAL;
      }
    }
    for (const id of this.lastServed.keys()) if (!guests.has(id) && !claimed.has(id)) this.lastServed.delete(id);
  }

  spawnPosition(preferred, edge, low, high) {
    const occupied = this.slots.filter(Boolean);
    const xOptions = [preferred.x, ...occupied.flatMap(other =>
      [other.x - BOTTLE_CLEARANCE_X - CONTACT_EPSILON, other.x + BOTTLE_CLEARANCE_X + CONTACT_EPSILON])];
    const yOptions = [preferred.y, ...occupied.flatMap(other =>
      [other.y - BOTTLE_CLEARANCE_Y - CONTACT_EPSILON, other.y + BOTTLE_CLEARANCE_Y + CONTACT_EPSILON])];
    let placement, best = Infinity;
    for (const x of xOptions) for (const y of yOptions) {
      if (Math.abs(x) > edge || y < low || y > high) continue;
      if (occupied.some(other => Math.abs(x - other.x) < BOTTLE_CLEARANCE_X && Math.abs(y - other.y) < BOTTLE_CLEARANCE_Y)) continue;
      const distance = Math.hypot(x - preferred.x, (y - preferred.y) * 1.2);
      if (distance < best) {
        placement = { x, y };
        best = distance;
      }
    }
    return placement;
  }

  clearStep(bottle, step, axis, crossAxis, clearance, crossClearance) {
    const direction = Math.sign(step);
    let travel = Math.abs(step);
    for (const other of this.slots) {
      if (!other || other === bottle || Math.abs(other[crossAxis] - bottle[crossAxis]) >= crossClearance) continue;
      const gap = (other[axis] - bottle[axis]) * direction;
      if (gap > 0) travel = Math.min(travel, Math.max(0, gap - clearance - CONTACT_EPSILON));
    }
    return direction * travel;
  }
}
