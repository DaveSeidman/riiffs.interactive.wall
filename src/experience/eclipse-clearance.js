// Keep the two bodies together so the eclipse geometry survives a detour.
export function clearEclipsePair(sun, moon, radius, astronaut, wall, offset, dt) {
  const pair = {
    left: Math.min(sun.x, moon.x) - radius,
    right: Math.max(sun.x, moon.x) + radius,
    bottom: Math.min(sun.y, moon.y) - radius,
    top: Math.max(sun.y, moon.y) + radius,
  };
  const minX = -wall.width / 2 - pair.left;
  const maxX = wall.width / 2 - pair.right;
  const minY = -wall.height / 2 - pair.bottom;
  const maxY = wall.height / 2 - pair.top;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  const clear = (point, gap) => {
    if (!astronaut) return point;
    const left = astronaut.left - pair.right - gap;
    const right = astronaut.right - pair.left + gap;
    const below = astronaut.bottom - pair.top - gap;
    const above = astronaut.top - pair.bottom + gap;
    if (point.x <= left || point.x >= right || point.y <= below || point.y >= above) return point;

    const candidates = [
      { x: left, y: point.y },
      { x: right, y: point.y },
      { x: point.x, y: below },
      { x: point.x, y: above },
    ];
    let closest = point;
    let distance = Infinity;
    for (const candidate of candidates) {
      if (candidate.x < minX || candidate.x > maxX || candidate.y < minY || candidate.y > maxY) continue;
      const change = Math.hypot(candidate.x - offset.x, candidate.y - offset.y);
      if (change < distance) {
        distance = change;
        closest = candidate;
      }
    }
    return closest;
  };

  const target = clear({ x: 0, y: 0 }, .3);
  const blend = -Math.expm1(-4 * dt);
  const next = {
    x: clamp(offset.x + (target.x - offset.x) * blend, minX, maxX),
    y: clamp(offset.y + (target.y - offset.y) * blend, minY, maxY),
  };
  return clear(next, .09);
}
