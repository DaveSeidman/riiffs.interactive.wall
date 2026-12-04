// Tracked wall coordinates lie on z=2. Perspective matches the old wall framing there.
export const CAMERA_Z = 10;
export const INTERACTION_Z = 2;
export const MOON_Z = -40;
export const ASTRONAUT_BACK_Z = -24;
export const MOON_SIZE_MULTIPLIER = 1.25;
// The closest wall assets are several units from the camera. Spend more of the
// depth buffer's precision there to keep nearly aligned glass faces stable.
export const CAMERA_NEAR = 2;
export const CAMERA_FAR = 100;
export const interactionDistance = CAMERA_Z - INTERACTION_Z;

export function depthScale(z) {
  return (CAMERA_Z - z) / interactionDistance;
}
export function screenToWorld(point, z, out = {}) {
  const scale = depthScale(z);
  out.x = point.x * scale;
  out.y = point.y * scale;
  out.z = z;
  return out;
}
export function worldToScreen(point, out = {}) {
  const scale = depthScale(point.z);
  out.x = point.x / scale;
  out.y = point.y / scale;
  return out;
}
// A closer product view adds depth without widening the lens across the wall.
export function blushBottleFraming(x, z, wallWidth, amount = 1) {
  const screenX = x / depthScale(z);
  const edge = Math.max(0, Math.min(1, (Math.abs(screenX) / (wallWidth * .5) - .18) / .70));
  const closeness = amount * (1 - edge * edge * (3 - 2 * edge));
  const nearerZ = z + Math.min(2.6, Math.max(0, CAMERA_Z - z - 3)) * closeness;
  const positionScale = depthScale(nearerZ) / depthScale(z);
  return { z: nearerZ, positionScale, sizeScale: positionScale ** .68, closeness };
}
export function verticalFov(height) {
  return (2 * Math.atan(height / (2 * interactionDistance)) * 180) / Math.PI;
}
export function clipDepth(z) {
  return (
    (CAMERA_FAR + CAMERA_NEAR) / (CAMERA_FAR - CAMERA_NEAR) -
    (2 * CAMERA_FAR * CAMERA_NEAR) /
      ((CAMERA_FAR - CAMERA_NEAR) * (CAMERA_Z - z))
  );
}
