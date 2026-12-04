export const bottleFleckFunctions = `
vec3 bottleCellHash(vec3 p) {
  p = fract(p * vec3(.1031, .1030, .0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
vec2 bottleFleck(vec3 p, float size, float density) {
  vec3 seed = bottleCellHash(floor(p));
  vec3 center = .25 + seed * .5;
  float radius = size * mix(.64, 1.23, seed.y * seed.y);
  vec3 delta = fract(p) - center;
  delta.y *= mix(.64, 1.32, seed.z);
  float distanceToCenter = length(delta);
  float pixelSize = clamp(length(fwidth(p)) * .4, .01, .61);
  float coverage = 1. - smoothstep(max(0., radius - pixelSize), radius + pixelSize, distanceToCenter);
  // Keep a soft contribution when the speck spans less than one pixel.
  coverage *= radius / (radius + pixelSize);
  coverage *= step(seed.x, density);
  float bright = smoothstep(.12, .38, seed.z);
  return coverage * vec2(bright * mix(.62, 1., seed.y), 1. - bright);
}
`;

export const pulseBottleSparkles = `
vec3 pulseLiquidFlecks(vec3 p, vec3 normal) {
  // Fine champagne pinpoints with a few brighter silver flecks.
  float density = .5 + .5 * sin(p.y * 7. + p.x * 4. + sin(p.z * 5.));
  vec2 dust = bottleFleck(p * 58., .115, .48 + .25 * density);
  vec2 flakes = bottleFleck(p * 34. + vec3(3.1, 4.7, 6.2), .135, .22 + .24 * density);
  float glint = .72 + .28 * max(0., dot(normal, normalize(vec3(-.4, .7, .6))));
  return glint * (vec3(1., .81, .52) * dust.x * 2.5
    + vec3(.84, .91, 1.) * flakes.x * 3.6);
}
`;
