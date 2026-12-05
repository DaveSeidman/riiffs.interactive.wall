// The exported liquid is a stack of elliptical rings. Bridge the shoulder with
// matching endpoint tangents so the wide body eases into the neck.
export function smoothBottleShoulder(mesh, [start, end]) {
  const source = mesh.geometry;
  const original = source.getAttribute('position');
  const rings = new Map();
  for (let i = 0; i < original.count; i++) {
    const y = original.getY(i);
    if (!rings.has(y)) rings.set(y, { y, x: 0, z: 0 });
    const ring = rings.get(y);
    ring.x = Math.max(ring.x, Math.abs(original.getX(i)));
    ring.z = Math.max(ring.z, Math.abs(original.getZ(i)));
  }
  const profile = [...rings.values()].sort((a, b) => a.y - b.y);
  const floor = profile[0].y, height = profile.at(-1).y - floor;
  const first = profile.findIndex(ring => ring.y >= floor + height * start);
  const last = profile.findIndex(ring => ring.y >= floor + height * end);
  if (first < 1 || last <= first || last >= profile.length - 1) return;
  const lo = profile[first], hi = profile[last], span = hi.y - lo.y;
  const slope = (i, axis) => {
    const before = profile[i - 1], after = profile[i + 1];
    return (after[axis] - before[axis]) / (after.y - before.y);
  };
  const bridge = new Map();
  for (let i = first; i <= last; i++) {
    const ring = profile[i], t = (ring.y - lo.y) / span, t2 = t * t, t3 = t2 * t;
    const shape = {};
    for (const axis of ['x', 'z']) {
      const m0 = slope(first, axis), m1 = slope(last, axis);
      const r = (2*t3 - 3*t2 + 1)*lo[axis] + (t3 - 2*t2 + t)*span*m0
        + (-2*t3 + 3*t2)*hi[axis] + (t3 - t2)*span*m1;
      const dr = (6*t2 - 6*t)*(lo[axis] - hi[axis])/span + (3*t2 - 4*t + 1)*m0 + (3*t2 - 2*t)*m1;
      shape[axis] = { r, dr, old: ring[axis] };
    }
    bridge.set(ring.y, shape);
  }
  const geometry = source.clone();
  const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i), ring = bridge.get(y);
    if (!ring) continue;
    const u = positions.getX(i) / ring.x.old, v = positions.getZ(i) / ring.z.old;
    positions.setXYZ(i, u * ring.x.r, y, v * ring.z.r);
    if (normals) {
      const nx = u / ring.x.r, nz = v / ring.z.r;
      const ny = -(u * u * ring.x.dr / ring.x.r + v * v * ring.z.dr / ring.z.r);
      const length = Math.hypot(nx, ny, nz);
      normals.setXYZ(i, nx / length, ny / length, nz / length);
    }
  }
  geometry.userData = { ...geometry.userData, bottleGeometryCopy: true };
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  mesh.geometry = geometry;
}
