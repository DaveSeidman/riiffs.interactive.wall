import { Box3, DoubleSide, FrontSide, Raycaster, RepeatWrapping, ShaderChunk, TextureLoader, Vector2, Vector3 } from "three";

const neckSeat = object => /neck.?seat/i.test(object.name);
let bottleGlassNormal;

export function isSharedBottleGlassNormal(texture) {
  return texture === bottleGlassNormal;
}

function addGlassNormal(shell) {
  if (!shell.geometry.hasAttribute("uv") || typeof document === "undefined") return;
  for (const material of [shell.material].flat()) {
    if (!material?.isMeshPhysicalMaterial || material.normalMap) continue;
    if (!bottleGlassNormal) {
      bottleGlassNormal = new TextureLoader().load(`${import.meta.env.BASE_URL}textures/bottle-glass-normal.png`);
      bottleGlassNormal.flipY = false;
      bottleGlassNormal.wrapS = bottleGlassNormal.wrapT = RepeatWrapping;
    }
    material.normalMap = bottleGlassNormal;
    material.normalScale.set(.14, .14);
    material.clearcoatNormalMap ??= bottleGlassNormal;
    if (material.clearcoatNormalMap === bottleGlassNormal) material.clearcoatNormalScale.set(.20, .20);
    material.needsUpdate = true;
  }
}

function softenMatingFace(shell, top) {
  shell.geometry.computeBoundingBox();
  const { min, max } = shell.geometry.boundingBox;
  const join = new Vector2(top ? max.y : min.y, (max.y - min.y) * .075);
  for (const material of [shell.material].flat()) {
    if (!material?.isMeshPhysicalMaterial) continue;
    material.onBeforeCompile = shader => {
      shader.uniforms.bottleJoin = { value: join };
      shader.vertexShader = `
        varying vec2 matingFace;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        matingFace = vec2(position.y, normal.y);
      `);
      shader.fragmentShader = `
        varying vec2 matingFace;
        uniform vec2 bottleJoin;
      ` + shader.fragmentShader.replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        float joinFace = (1. - smoothstep(0., bottleJoin.y, abs(matingFace.x - bottleJoin.x)))
          * smoothstep(.80, .98, abs(matingFace.y));
        // The two broad mating faces should read as one quiet join. Preserve
        // the bevel and the refraction through the front and sides.
        reflectedLight.directSpecular *= 1. - .78 * joinFace;
        reflectedLight.indirectSpecular *= 1. - .78 * joinFace;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularDirect *= 1. - .85 * joinFace;
          clearcoatSpecularIndirect *= 1. - .85 * joinFace;
        #endif
      `).replace('#include <transmission_fragment>',
        ShaderChunk.transmission_fragment.replace('material.thickness = thickness;',
          'material.thickness = thickness * (1. - .82 * joinFace);'));
    };
    material.customProgramCacheKey = () => 'bottle-mating-face-v1';
    material.needsUpdate = true;
  }
}

// Seat the large bottle's lettering against the actual glass face.
export function conformBottleLabels(root) {
  root.updateMatrixWorld(true);
  const shells = [], labels = [];
  root.traverse(object => {
    if (!object.isMesh) return;
    if (object.userData.role === "glass" && !neckSeat(object)) shells.push(object);
    if (object.userData.role === "label") labels.push(object);
  });
  if (shells.length !== 2) return;
  const [body] = shells.map(mesh => ({ mesh, bounds: new Box3().setFromObject(mesh) }))
    .sort((a, b) => a.bounds.min.y - b.bounds.min.y);
  const ray = new Raycaster(new Vector3(0, 0, body.bounds.max.z + .1), new Vector3(0, 0, -1));
  const point = new Vector3();
  for (const label of labels) {
    label.getWorldPosition(point);
    ray.ray.origin.x = point.x;
    ray.ray.origin.y = point.y;
    const hit = ray.intersectObject(body.mesh)[0];
    if (!hit) continue;
    point.z = hit.point.z + .003;
    label.position.copy(label.parent.worldToLocal(point));
  }
}

/** Keep pigmented interiors in the opaque pass, ahead of their refractive glass shells. */
export function prepareBottleMaterials(root, mode) {
  const shells = [], labels = [], seats = [];
  root.traverse(object => {
    if (!object.isMesh) return;
    if (object.userData.role === "label") labels.push(object);
    if (object.userData.role === "glass") (neckSeat(object) ? seats : shells).push(object);
  });
  if (shells.length === 2) {
    const [base, cap] = shells.map(object => ({ object, box: new Box3().setFromObject(object) }))
      .sort((a, b) => a.box.min.y - b.box.min.y);
    const lower = base.box, upper = cap.box;
    for (const label of labels) {
      // Keep the ink on the front of the outer shell and out of transmission captures.
      label.position.z = Math.max(label.position.z, lower.max.z + .009);
      for (const material of [label.material].flat()) {
        material.transparent = true;
        material.depthWrite = false;
      }
    }
    const gap = upper.min.y - lower.max.y;
    if (gap > 0) {
      // Each half has its own mating-face height, even when glTF shares the glass.
      const baseMaterials = [base.object.material].flat();
      const separate = material => baseMaterials.includes(material) ? material.clone() : material;
      cap.object.material = Array.isArray(cap.object.material)
        ? cap.object.material.map(separate) : separate(cap.object.material);
      softenMatingFace(base.object, true);
      softenMatingFace(cap.object, false);
    }
    if (gap > 0) for (const seat of seats) {
      const bounds = new Box3().setFromObject(seat);
      const height = bounds.max.y - bounds.min.y;
      if (height <= 0) continue;
      seat.scale.y *= gap * .72 / height;
      seat.position.y = (upper.min.y + lower.max.y) / 2;
      // The narrow seam sits between two refractive shells. Give it one simple
      // glass highlight to avoid sampling the same seam through multiple passes.
      const material = seat.material;
      material.transmission = 0;
      material.transparent = true;
      material.opacity = .26;
      material.roughness = .55;
      material.clearcoat = 0;
      material.specularIntensity = .2;
      material.side = FrontSide;
      material.depthWrite = false;
    }
  }
  const replacements = new Map();
  const pulseLiquid = new Set();
  const solidFill = (material) => {
    if (!(material?.transmission > 0)) return material;
    if (!replacements.has(material)) {
      const fill = material.clone();
      // Screen-space transmission cannot reliably resolve glass enclosing another
      // transmissive surface. Preserve the fill's texture/lighting, and let the
      // outer glass refract the already rendered color instead.
      fill.transmission = 0;
      fill.transparent = false;
      fill.opacity = 1;
      fill.depthWrite = true;
      fill.depthTest = true;
      replacements.set(material, fill);
    }
    return replacements.get(material);
  };
  root.traverse((object) => {
    if (!object.isMesh || object.userData.role !== "liquid") return;
    object.material = Array.isArray(object.material)
      ? object.material.map(solidFill)
      : solidFill(object.material);
    if (mode === 'pulse') for (const material of [object.material].flat())
      if (material?.isMeshStandardMaterial) pulseLiquid.add(material);
  });
  for (const material of pulseLiquid) shadeBottleLiquid(material, false);
  // Broaden subpixel reflections without changing the glass transmission or
  // printed artwork. Tiny metallic flecks should shimmer, not act as strobes.
  const polished = new Set();
  root.traverse(object => {
    if (!object.isMesh) return;
    for (const material of [object.material].flat().filter(Boolean)) {
      if (polished.has(material)) continue;
      polished.add(material);
      if (material.transmission > 0) material.roughness = Math.max(material.roughness, .10);
      if (material.clearcoat > 0) material.clearcoatRoughness = Math.max(material.clearcoatRoughness, .18);
      if (/suspended.*shimmer/i.test(material.name)) {
        material.roughness = Math.max(material.roughness, .38);
        material.metalness = Math.min(material.metalness, .5);
        material.envMapIntensity = Math.min(material.envMapIntensity, .6);
      }
    }
  });
  // Imported scenes own their materials. Release replaced originals unless another
  // mesh still uses them; textures stay shared with their replacement until unload.
  const used = new Set();
  root.traverse((object) => {
    for (const material of [object.material].flat())
      if (material) used.add(material);
  });
  for (const original of replacements.keys())
    if (!used.has(original)) original.dispose();
  for (const shell of shells) {
    addGlassNormal(shell);
    if (mode !== 'pulse') continue;
    shell.geometry.computeBoundingBox();
    const { min, max } = shell.geometry.boundingBox;
    for (const material of [shell.material].flat()) {
      if (!material?.isMeshPhysicalMaterial) continue;
      material.thickness = Math.max(0, .24 * (max.z - min.z) - .38);
      material.ior = 1.47;
      material.roughness = .15;
      material.envMapIntensity = .58;
      material.specularIntensity = .82;
      material.transparent = true;
      material.opacity = 1;
      material.side = DoubleSide;
      material.forceSinglePass = false;
      material.depthWrite = true;
      material.needsUpdate = true;
    }
  }
  return root;
}

// Keep the color pass visible to Three's transmission capture, with fine
// object-space pigment and flecks that move with the liquid.
function shadeBottleLiquid(material, blush) {
  if (blush) {
    material.roughness = .07;
    material.clearcoat = .045;
    material.clearcoatRoughness = .38;
    material.envMapIntensity = .77;
  } else {
    material.roughness = Math.max(0, material.roughness - .025);
    material.envMapIntensity = .84;
  }
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 vBottleLiquidPosition;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvBottleLiquidPosition = transformed;',
    );
    shader.fragmentShader = `
      varying vec3 vBottleLiquidPosition;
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
    ` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 p = vBottleLiquidPosition;
      ${blush ? `float pearlescence = .5 + .5 * sin(4.9 * p.y + 2.4 * p.x - 2. * p.z);
      float angle = 1. - abs(dot(normal, normalize(vViewPosition)));
      vec3 tint = mix(vec3(1.19, .56, .32), vec3(.76, .42, 1.23), pearlescence);
      outgoingLight += diffuseColor.rgb * tint * (.21 + .25 * angle * angle);
      // Suspended flecks collect in loose patches, with finer dust between them.
      float fleckDensity = .5 + .5 * sin(p.y * 8. + p.x * 5. + sin(p.z * 7.));
      vec2 dust = bottleFleck(p * 44., .205, .48 + .42 * fleckDensity);
      vec2 flakes = bottleFleck(p * 23. + vec3(4.3, 8.7, 2.2), .235, .38 + .32 * fleckDensity);
      float glint = .72 + .28 * pow(max(0., dot(normal, normalize(vec3(-.4, .7, .6)))), 4.);
      outgoingLight *= 1. - .35 * clamp(dust.y + flakes.y, 0., 1.);
      outgoingLight += vec3(1., .78, .49) * glint * (dust.x * 2.2 + flakes.x * 3.1);` : `
      // Fine champagne pinpoints with a few brighter silver flecks.
      float density = .5 + .5 * sin(p.y * 7. + p.x * 4. + sin(p.z * 5.));
      vec2 dust = bottleFleck(p * 58., .115, .48 + .25 * density);
      vec2 flakes = bottleFleck(p * 34. + vec3(3.1, 4.7, 6.2), .135, .22 + .24 * density);
      float glint = .72 + .28 * max(0., dot(normal, normalize(vec3(-.4, .7, .6))));
      outgoingLight += glint * (vec3(1., .81, .52) * dust.x * 2.5
        + vec3(.84, .91, 1.) * flakes.x * 3.6);`}
      #include <opaque_fragment>
    `);
  };
  material.customProgramCacheKey = () => blush ? 'blush-liquid-flecks-v3' : 'pulse-liquid-flecks';
}

/** Tune the classified meshes in the Blush GLB after normal material preparation. */
export function prepareBlushBottleMaterials(root) {
  const prepared = new Set();
  root.traverse(object => {
    if (!object.isMesh) return;
    const role = object.userData.role;
    for (const material of [object.material].flat()) {
      if (!material || prepared.has(material)) continue;
      if (role === 'glass' && !neckSeat(object) && material.isMeshPhysicalMaterial) {
        object.geometry.computeBoundingBox();
        const { min, max } = object.geometry.boundingBox;
        // Three scales this local ray length by the bottle's world transform.
        const depth = Math.min(max.x - min.x, max.y - min.y, max.z - min.z);
        material.thickness = Math.max(0, .49 * depth - .37);
        material.transmission = 1;
        material.ior = 1.67;
        if (material.normalMap === bottleGlassNormal && bottleGlassNormal)
          material.normalScale.setScalar(.14 * 1.66 * .36);
        if (material.clearcoatNormalMap === bottleGlassNormal && bottleGlassNormal)
          material.clearcoatNormalScale.setScalar(.20 * 1.66 * .36);
        material.dispersion = .099;
        material.roughness = .11;
        material.envMapIntensity = 1.8848;
        material.specularIntensity = .7;
        material.clearcoat = 0;
        // Three draws transparent, double-sided transmission back faces first.
        material.transparent = true;
        material.opacity = 1;
        material.side = DoubleSide;
        material.forceSinglePass = false;
        material.depthWrite = true;
        prepared.add(material);
      } else if (role === 'liquid' && material.isMeshStandardMaterial) {
        shadeBottleLiquid(material, true);
        prepared.add(material);
      }
    }
  });
  return root;
}
