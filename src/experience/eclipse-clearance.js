// Steer both aim points together when their projected path meets the astronaut.
export function clearEclipsePair(sunX, moonX, y, radius, astronaut, wall, currentOffset) {
  const gap = .25;
  if (!astronaut || y - radius >= astronaut.top + gap || y + radius <= astronaut.bottom - gap) return 0;
  const left = Math.min(sunX, moonX) - radius;
  const right = Math.max(sunX, moonX) + radius;
  const before = astronaut.left - right - gap;
  const after = astronaut.right - left + gap;
  if (before >= 0 || after <= 0) return 0;

  const limit = wall.width / 2 - wall.height * .07;
  const candidates = [before, after].filter(offset => left + offset >= -limit && right + offset <= limit);
  return candidates.length ? candidates.reduce((best, candidate) =>
    Math.abs(candidate - currentOffset) < Math.abs(best - currentOffset) ? candidate : best) : 0;
}
