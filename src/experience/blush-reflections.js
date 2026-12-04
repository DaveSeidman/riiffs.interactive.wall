import * as THREE from 'three';

// Bake an HDR studio rig for the bottle materials. The cards never enter the live scene.
export function createBlushReflections(renderer) {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color('#585165');
  const plane = new THREE.PlaneGeometry(1, 1);
  const cards = [
    // Position, dimensions, tint, radiance
    [[-3.8, 2.3, 3.2], [2.8, 5.2], '#fff0e3', 4.5],
    [[3.7, .8, 1.3], [1.0, 5.8], '#ffe5d4', 6.2],
    [[-.7, 4.2, -.6], [4.5, 2.0], '#fff5fa', 3.1],
    [[1.6, 1.1, -3.8], [2.8, 3.9], '#c9d9ff', 3.7],
    [[-1.1, -2.7, 2.4], [4.2, 2.6], '#e0bfd9', 1.35],
    [[-2.4, .4, -4.2], [.48, 4.8], '#ffe7bd', 7.0],
    [[2.1, -2.6, 2.8], [2.6, .42], '#fff0d9', 4.4],
  ];
  for (const [position, [width, height], tint, radiance] of cards) {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(tint).multiplyScalar(radiance),
      toneMapped: false,
    });
    const card = new THREE.Mesh(plane, material);
    card.position.fromArray(position);
    card.scale.set(width, height, 1);
    card.lookAt(0, 0, 0);
    studio.add(card);
  }
  const generator = new THREE.PMREMGenerator(renderer);
  try {
    return generator.fromScene(studio, .025, .1, 20, { size: 128 });
  } finally {
    generator.dispose();
    plane.dispose();
    for (const card of studio.children) card.material.dispose();
  }
}

export function applyBottleReflections(root, texture) {
  root?.traverse(object => {
    if (!object.isMesh || !['glass', 'liquid', 'shimmer'].includes(object.userData.role)) return;
    for (const material of [object.material].flat()) {
      if (!material || !('envMap' in material)) continue;
      material.envMap = texture;
      material.needsUpdate = true;
    }
  });
}
