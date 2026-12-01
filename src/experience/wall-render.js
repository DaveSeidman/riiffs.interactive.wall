export const WALL_RENDERS = Object.freeze({
  column: { width: 3612, height: 1080, phase: 0 },
  "small-a": { width: 1920, height: 1080, phase: 1.8 },
  "small-b": { width: 1920, height: 1080, phase: 3.7 },
});

export function choreographWall(engine, profile) {
  const t = engine.time, phase = profile.phase;
  const half = engine.wall.width / 2;
  engine.sim.count = 2;
  engine.sim.motion = "manual";
  for (let i = 0; i < engine.sim.count; i++) {
    const p = engine.sim.positions[i];
    p.x = half * ((i === 0 ? -.33 : .30) + .26 * Math.sin(t * (.17 + .03 * i) + phase + i)
      + .10 * Math.sin(t * .37 + phase * 2 + i * 2));
    p.distance = .97 + .44 * Math.sin(t * .29 + phase + i * 2.1);
    engine.sim.raised[p.id] = Math.cos(t * .37 + phase + i * 2.5) > .87;
  }
}
