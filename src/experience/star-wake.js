export const STAR_WAKE_WIDTH = 72;
export const STAR_WAKE_HEIGHT = 24;

// Local displacement and velocity for the stars that drift like dust.
export class StarWake {
  field = new Float32Array(STAR_WAKE_WIDTH * STAR_WAKE_HEIGHT * 4);
  age = 0;

  step(impulses, wall, dt) {
    if (dt <= 0) return false;
    const step = Math.min(dt, 1 / 24);
    if (impulses.length) this.age = 3.8;
    if (!this.age) return false;
    this.age = Math.max(0, this.age - step);
    if (!this.age) {
      this.field.fill(0);
      return true;
    }
    const data = this.field;
    const friction = Math.exp(-step * 2.3);
    const radius = wall.height * .20;

    for (const impulse of impulses) {
      const x = impulse.u * wall.width, y = impulse.v * wall.height;
      const x0 = Math.max(0, Math.floor((x - radius) / wall.width * STAR_WAKE_WIDTH));
      const x1 = Math.min(STAR_WAKE_WIDTH - 1, Math.floor((x + radius) / wall.width * STAR_WAKE_WIDTH));
      const y0 = Math.max(0, Math.floor((y - radius) / wall.height * STAR_WAKE_HEIGHT));
      const y1 = Math.min(STAR_WAKE_HEIGHT - 1, Math.floor((y + radius) / wall.height * STAR_WAKE_HEIGHT));
      const vx = impulse.dx * wall.height * 7, vy = impulse.dy * wall.height * 7;
      for (let row = y0; row <= y1; row++) {
        for (let col = x0; col <= x1; col++) {
          const dx = ((col + .5) * wall.width / STAR_WAKE_WIDTH - x) / radius;
          const dy = ((row + .5) * wall.height / STAR_WAKE_HEIGHT - y) / radius;
          const edge = Math.max(0, 1 - dx * dx - dy * dy);
          const curl = (vx * dy - vy * dx) * .55;
          const index = 4 * (row * STAR_WAKE_WIDTH + col);
          data[index + 2] += edge * edge * (vx - curl * dy);
          data[index + 3] += edge * edge * (vy + curl * dx);
        }
      }
    }
    for (let i = 0; i < data.length; i += 4) {
      const vx = (data[i + 2] - data[i] * step * 3.2) * friction;
      const vy = (data[i + 3] - data[i + 1] * step * 3.2) * friction;
      const cap = Math.min(1, .75 / Math.max(.001, Math.hypot(vx, vy)));
      data[i + 2] = vx * cap;
      data[i + 3] = vy * cap;
      data[i] += data[i + 2] * step;
      data[i + 1] += data[i + 3] * step;
    }
    return true;
  }
}
