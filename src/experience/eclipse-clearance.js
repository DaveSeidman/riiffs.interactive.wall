// Steer both aim points together when their projected path meets the astronaut.
export function clearEclipsePair(sunX, moonX, y, radius, astronaut, wall, currentOffset) {
  const gap = .32;
  if (!astronaut || y - radius >= astronaut.top + gap || y + radius <= astronaut.bottom - gap) return 0;
  const left = Math.min(sunX, moonX) - radius;
  const right = Math.max(sunX, moonX) + radius;
  const before = astronaut.left - right - gap;
  const after = astronaut.right - left + gap;
  const limit = wall.width / 2 - wall.height * .07;
  const middle = (left + right) * .5;
  const obstacleCenter = (astronaut.left + astronaut.right) * .5;
  const current = middle + currentOffset;
  // Two clear destinations can still be separated by the astronaut's path.
  if (before >= 0) {
    return current > obstacleCenter && right + after <= limit ? after : 0;
  }
  if (after <= 0) {
    return current < obstacleCenter && left + before >= -limit ? before : 0;
  }
  const candidates = [before, after].filter(offset => left + offset >= -limit && right + offset <= limit);
  return candidates.length ? candidates.reduce((best, candidate) =>
    Math.abs(candidate - currentOffset) < Math.abs(best - currentOffset) ? candidate : best) : 0;
}
