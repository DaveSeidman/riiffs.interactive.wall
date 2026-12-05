import { Vector2 } from "three";

export const bottleLetteringLook = {
  signatureScale: .765,
  letteringHeight: .90,
  letteringWeight: .00055,
};

export function applyBottleLettering(label, look = bottleLetteringLook) {
  if (/house[\s_-]*signature/i.test(label.name)) label.scale.multiplyScalar(look.signatureScale);
  if (/(house[\s_-]*signature|product[\s_-]*lettering)/i.test(label.name)) refineBottleLettering(label, look);
}

function refineBottleLettering(label, { letteringHeight, letteringWeight }) {
  // The front and side of each extruded glyph share points with separate normals.
  // Move both by the same outward contour offset, including around counters.
  const normals = label.geometry.getAttribute('normal');
  if (!normals) return;
  const geometry = label.geometry.clone();
  const positions = geometry.getAttribute('position');
  const contour = new Map();
  const key = i => `${Math.round(positions.getX(i) * 1e6)},${Math.round(positions.getZ(i) * 1e6)}`;
  geometry.computeBoundingBox();
  const min = geometry.boundingBox.min.z, max = geometry.boundingBox.max.z;
  for (let i = 0; i < positions.count; i++) {
    const x = normals.getX(i), z = normals.getZ(i);
    if (Math.hypot(x, z) < .25) continue;
    const point = key(i);
    if (!contour.has(point)) contour.set(point, new Vector2());
    const direction = contour.get(point);
    direction.x += x;
    direction.y += z;
  }
  for (const direction of contour.values()) direction.normalize().multiplyScalar(letteringWeight);
  for (let i = 0; i < positions.count; i++) {
    const delta = contour.get(key(i));
    if (delta) positions.setXYZ(i, positions.getX(i) + delta.x, positions.getY(i), positions.getZ(i) + delta.y);
  }
  geometry.computeBoundingBox();
  // These labels are laid out in local XZ before their GLB node rotates them upright.
  label.scale.z *= letteringHeight * (max - min) / (geometry.boundingBox.max.z - geometry.boundingBox.min.z);
  geometry.userData = { ...geometry.userData, bottleGeometryCopy: true };
  geometry.computeBoundingSphere();
  label.geometry = geometry;
}
