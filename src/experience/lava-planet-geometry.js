import * as THREE from 'three';

const fract = x => x - Math.floor(x);
const cellCount = 4.4;
const gridRadius = Math.ceil(cellCount) + 1;
const siteWidth = gridRadius * 2 + 1;
const siteIndex = (x, y, z) =>
  ((z + gridRadius) * siteWidth * siteWidth + (y + gridRadius) * siteWidth + x + gridRadius) * 3;

// Cache the Voronoi sites so denser geometry does not repeat the hashes per vertex.
const sites = new Float64Array(siteWidth ** 3 * 3);
for (let z = -gridRadius; z <= gridRadius; z++) {
  for (let y = -gridRadius; y <= gridRadius; y++) {
    for (let x = -gridRadius; x <= gridRadius; x++) {
      const i = siteIndex(x, y, z);
      sites[i] = fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
      sites[i + 1] = fract(Math.sin(x * 269.5 + y * 183.3 + z * 246.1) * 43758.5453);
      sites[i + 2] = fract(Math.sin(x * 113.5 + y * 271.9 + z * 124.6) * 43758.5453);
    }
  }
}

let siteTexture;
export function lavaPlanetSiteTexture() {
  if (siteTexture) return siteTexture;
  // Pack each horizontal site row into a texture so the shader and displaced
  // mesh evaluate the same field.
  const values = new Float32Array(siteWidth ** 3 * 4);
  for (let i = 0; i < siteWidth ** 3; i++) {
    values.set(sites.subarray(i * 3, i * 3 + 3), i * 4);
  }
  siteTexture = new THREE.DataTexture(values, siteWidth ** 2, siteWidth, THREE.RGBAFormat, THREE.FloatType);
  siteTexture.needsUpdate = true;
  return siteTexture;
}

export function lavaPlanetGeometry() {
  const columns = 288, rows = 192;
  const geometry = new THREE.SphereGeometry(1, columns, rows);
  const positions = geometry.attributes.position;
  const direction = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    direction.fromBufferAttribute(positions, i).normalize();
    const qx = direction.x * cellCount, qy = direction.y * cellCount, qz = direction.z * cellCount;
    const cx = Math.floor(qx), cy = Math.floor(qy), cz = Math.floor(qz);
    let first = Infinity, second = Infinity, rock = 0;
    for (let z = cz - 1; z <= cz + 1; z++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (let x = cx - 1; x <= cx + 1; x++) {
          const j = siteIndex(x, y, z);
          const distance = (x + sites[j] - qx) ** 2 + (y + sites[j + 1] - qy) ** 2 + (z + sites[j + 2] - qz) ** 2;
          if (distance < first) {
            second = first;
            first = distance;
            rock = sites[j];
          } else if (distance < second) {
            second = distance;
          }
        }
      }
    }
    const edge = Math.sqrt(second) - Math.sqrt(first);
    const plate = THREE.MathUtils.smootherstep(edge, .022, .215);
    const radius = 1 + plate * (.033 + rock * .032);
    positions.setXYZ(i, direction.x * radius, direction.y * radius, direction.z * radius);
  }
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal;
  // SphereGeometry duplicates vertices at the UV seam and poles.
  const rowSize = columns + 1;
  const smoothNormal = new THREE.Vector3(), neighbor = new THREE.Vector3();
  for (let row = 1; row < rows; row++) {
    const first = row * rowSize, last = first + columns;
    smoothNormal.fromBufferAttribute(normals, first).add(neighbor.fromBufferAttribute(normals, last)).normalize();
    normals.setXYZ(first, smoothNormal.x, smoothNormal.y, smoothNormal.z);
    normals.setXYZ(last, smoothNormal.x, smoothNormal.y, smoothNormal.z);
  }
  for (const pole of [0, rows * rowSize]) {
    smoothNormal.set(0, 0, 0);
    for (let col = 0; col <= columns; col++) smoothNormal.add(neighbor.fromBufferAttribute(normals, pole + col));
    smoothNormal.normalize();
    for (let col = 0; col <= columns; col++) normals.setXYZ(pole + col, smoothNormal.x, smoothNormal.y, smoothNormal.z);
  }
  geometry.computeBoundingSphere();
  return geometry;
}
