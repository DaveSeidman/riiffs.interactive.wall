import { Box3, DoubleSide, FrontSide, Raycaster, RepeatWrapping, ShaderChunk, TextureLoader, Vector2, Vector3 } from "three";
import { bottleFleckFunctions, pulseBottleSparkles } from "./pulse-pigment.js";
import { getBottleLook } from "./bottle-look.js";
import { smoothBottleShoulder } from "./bottle-profile.js";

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

function tightenGlassCorners(shell, amount) {
  const geometry = shell.geometry.clone();
  geometry.computeBoundingBox();
  const center = geometry.boundingBox.getCenter(new Vector3());
  const half = geometry.boundingBox.getSize(new Vector3()).multiplyScalar(.5);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const normalized = new Vector3(), point = new Vector3(), direction = new Vector3();
  const axes = ['x', 'y', 'z'];
  for (let i = 0; i < position.count; i++) {
    normalized.fromBufferAttribute(position, i).sub(center).divide(half);
    point.copy(normalized);
    if (normal) direction.fromBufferAttribute(normal, i);
    for (const axis of axes) {
      const coordinate = normalized[axis];
      const magnitude = Math.abs(coordinate);
      point[axis] += amount * coordinate * (1 - magnitude);
      // Transform the original smooth normals by the inverse derivative of the remap.
      if (normal) direction[axis] /= 1 + amount * (1 - 2 * magnitude);
    }
    point.multiply(half).add(center);
    position.setXYZ(i, point.x, point.y, point.z);
    if (normal) {
      direction.normalize();
      normal.setXYZ(i, direction.x, direction.y, direction.z);
    }
  }
  geometry.userData = { ...geometry.userData, bottleGeometryCopy: true };
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  shell.geometry = geometry;
}

function refineBottleLettering(label, { letteringHeight, letteringWeight }) {
  // The front and side of each extruded glyph share points with separate normals.
  // Move both by the same outward contour offset, including around counters.
  const geometry = label.geometry.clone();
  const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
  if (!normals) return;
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
export function prepareBottleMaterials(root, mode, look = getBottleLook()) {
  const shells = [], labels = [], seats = [], liquids = [];
  root.traverse(object => {
    if (!object.isMesh) return;
    if (object.userData.role === "label") {
      labels.push(object);
      if (/house[\s_-]*signature/i.test(object.name)) object.scale.multiplyScalar(look.signatureScale);
      if (/(house[\s_-]*signature|product[\s_-]*lettering)/i.test(object.name)) refineBottleLettering(object, look);
    }
    if (object.userData.role === "glass") (neckSeat(object) ? seats : shells).push(object);
    if (object.userData.role === "liquid") liquids.push(object);
  });
  if ((mode === 'pulse' || mode === 'blush') && liquids.length === 2) {
    const [lower] = liquids.map(mesh => ({ mesh, y: new Box3().setFromObject(mesh).min.y }))
      .sort((a, b) => a.y - b.y);
    smoothBottleShoulder(lower.mesh, look.liquidShoulder);
  }
  if (shells.length === 2) {
    if (mode === 'pulse' || mode === 'blush')
      for (const shell of shells) tightenGlassCorners(shell, look.glassCornerTightening);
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
  for (const material of pulseLiquid) shadeBottleLiquid(material);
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
function shadeBottleLiquid(material, blushTint = null) {
  const blush = blushTint !== null;
  if (blush) {
    material.roughness = .07;
    material.clearcoat = .045;
    material.clearcoatRoughness = .38;
    material.envMapIntensity = .77;
  } else {
    material.roughness = Math.max(0, material.roughness - .025);
    material.envMapIntensity = .84;
  }
  const shimmer = { value: 1 };
  if (blush) material.userData.blushShimmer = shimmer;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 vBottleLiquidPosition;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvBottleLiquidPosition = transformed;',
    );
    shader.fragmentShader = `
      varying vec3 vBottleLiquidPosition;
      ${bottleFleckFunctions}
      ${blush ? 'uniform vec3 uBlushTint; uniform float uBlushShimmer;' : pulseBottleSparkles}
    ` + shader.fragmentShader;
    if (blush) {
      shader.uniforms.uBlushTint = { value: new Vector3(...blushTint) };
      shader.uniforms.uBlushShimmer = shimmer;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
        #include <map_fragment>
        diffuseColor.rgb *= uBlushTint;
        diffuseColor.rgb += vec3(.021,.011,.001) * diffuseColor.r;
      `);
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 p = vBottleLiquidPosition;
      ${blush ? `float pearlescence = .5 + .5 * sin(4.9 * p.y + 2.4 * p.x - 2. * p.z);
      float angle = 1. - abs(dot(normal, normalize(vViewPosition)));
      vec3 tint = mix(vec3(1.19, .77, .20), vec3(.98, .37, .31), pearlescence);
      outgoingLight += diffuseColor.rgb * tint * (.14 + .23 * angle * angle);
      outgoingLight += vec3(.13,.079,.012) * pow(angle, 3.) * pearlescence;
      // Suspended flecks collect in loose patches, with finer dust between them.
      float fleckDensity = .5 + .5 * sin(p.y * 8. + p.x * 5. + sin(p.z * 7.));
      vec2 dust = bottleFleck(p * 60., .132, .47 + .39 * fleckDensity);
      vec2 flakes = bottleFleck(p * 36. + vec3(4.3, 8.7, 2.2), .143, .19 + .31 * fleckDensity);
      float glint = .72 + .28 * pow(max(0., dot(normal, normalize(vec3(-.4, .7, .6)))), 4.);
      outgoingLight *= 1. - .23 * clamp(dust.y + flakes.y, 0., 1.) * uBlushShimmer;
      outgoingLight += vec3(1., .80, .53) * glint * (dust.x * 1.9 + flakes.x * 2.6) * uBlushShimmer;` : `
      outgoingLight += pulseLiquidFlecks(p, normal);`}
      #include <opaque_fragment>
    `);
  };
  material.customProgramCacheKey = () => blush ? 'blush-liquid-flecks-v4' : 'pulse-liquid-flecks';
}

/** Tune the classified meshes in the Blush GLB after normal material preparation. */
export function prepareBlushBottleMaterials(root, tint = getBottleLook().blushTint) {
  const prepared = new Set();
  root.traverse(object => {
    if (!object.isMesh) return;
    const role = object.userData.role;
    if (role === 'shimmer') object.visible = false;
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
        shadeBottleLiquid(material, tint);
        prepared.add(material);
      }
    }
  });
  return root;
}
