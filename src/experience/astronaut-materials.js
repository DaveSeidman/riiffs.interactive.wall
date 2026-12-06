import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, MeshBasicMaterial, MeshPhysicalMaterial, SkinnedMesh,
  ShaderChunk, Uint16BufferAttribute, Vector3,
} from 'three';
import { bottleFleckFunctions, pulseBottleSparkles } from './pulse-pigment.js';

const VISOR_RECESS = .052;
const VISOR_WALL = .026;

function preparePulseVisor() {
  const material = new MeshPhysicalMaterial({
    name: 'Pulse visor glass',
    color: 0x000000,
    side: DoubleSide,
    transmission: 1,
    thickness: VISOR_WALL,
    roughness: .045,
    ior: 1.46,
    specularIntensity: .32,
    specularColor: new Color(.60, .34, 1),
    clearcoat: .32,
    clearcoatRoughness: .045,
    envMapIntensity: .43,
  });
  // The visor has a black surface color and clear, untinted volume transmission.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <transmission_fragment>',
      ShaderChunk.transmission_fragment.replace('material.diffuseContribution,', 'vec3(1.0),'),
    );
  };
  return material;
}

function solidVisorGeometry(surface, head) {
  const { position, normal } = surface.attributes;
  const count = position.count;
  const positions = [], normals = [], indices = [];
  const point = new Vector3(), direction = new Vector3();
  for (let layer = 0; layer < 2; layer++) {
    for (let i = 0; i < count; i++) {
      point.fromBufferAttribute(position, i);
      direction.fromBufferAttribute(normal, i).normalize();
      point.addScaledVector(direction, -layer * VISOR_WALL);
      positions.push(point.x, point.y, point.z);
      normals.push(...direction.multiplyScalar(layer ? -1 : 1).toArray());
    }
  }
  const rim = new Map();
  for (let i = 0; i < surface.index.count; i += 3) {
    const a = surface.index.getX(i), b = surface.index.getX(i + 1), c = surface.index.getX(i + 2);
    indices.push(a, b, c, c + count, b + count, a + count);
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const key = Math.min(from, to) * count + Math.max(from, to);
      if (!rim.delete(key)) rim.set(key, [from, to]);
    }
  }
  const across = new Vector3(), inward = new Vector3();
  for (const [from, to] of rim.values()) {
    const side = [to, from, from + count, to + count];
    const first = positions.length / 3;
    point.fromArray(positions, to * 3);
    across.fromArray(positions, from * 3).sub(point);
    inward.fromArray(positions, (from + count) * 3).sub(point);
    direction.crossVectors(across, inward).normalize();
    for (const i of side) {
      point.fromArray(positions, i * 3);
      positions.push(point.x, point.y, point.z);
      normals.push(direction.x, direction.y, direction.z);
    }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  bindToHead(geometry, head);
  geometry.userData.astronautAccessory = true;
  return geometry;
}

function bindToHead(geometry, head) {
  const count = geometry.getAttribute('position').count;
  const indices = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i += 4) {
    indices[i] = head;
    weights[i] = 1;
  }
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(indices, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
}

function pulseVisorPigment(center, radii) {
  const depthLight = { value: 1 };
  const material = new MeshPhysicalMaterial({
    name: 'Pulse visor pigment',
    color: new Color(.002, .001, .008),
    roughness: .14,
    specularIntensity: .96,
    specularColor: new Color(.73, .47, 1),
    envMapIntensity: .32,
  });
  material.userData.depthLight = depthLight;
  material.customProgramCacheKey = () => 'astronaut-pulse-visor-pigment';
  material.onBeforeCompile = shader => {
    shader.uniforms.uVisorCenter = { value: center };
    shader.uniforms.uVisorRadii = { value: radii };
    shader.uniforms.uAstronautDepthLight = depthLight;
    shader.vertexShader = `
      uniform vec3 uVisorCenter,uVisorRadii;
      varying vec3 vVisor;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vVisor=(position-uVisorCenter)/uVisorRadii;
    `);
    shader.fragmentShader = `
      uniform float uAstronautDepthLight;
      varying vec3 vVisor;
      ${bottleFleckFunctions}
      ${pulseBottleSparkles}
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      float diagonal=dot(vVisor.xy,vec2(-.58,.79));
      vec3 pigment=mix(vec3(.001,.016,.32),vec3(.080,.001,.24),smoothstep(-.41,.03,diagonal));
      pigment=mix(pigment,vec3(.50,.002,.135),smoothstep(.02,.42,diagonal));
      float dome=smoothstep(-.04,.92,vVisor.z);
      vec3 flecks=pulseLiquidFlecks(vVisor*.68,normal);
      outgoingLight+=(pigment*.47+flecks*.32)*(.12+.84*dome);
      outgoingLight*=mix(.31,1.,uAstronautDepthLight);
      #include <opaque_fragment>
    `);
  };
  return material;
}

export function addPulseVisorInterior(model) {
  const visor = findVisor(model);
  if (!visor) return;
  visor.geometry.computeBoundingBox();
  const bounds = visor.geometry.boundingBox;
  const half = bounds.getSize(new Vector3()).multiplyScalar(.5);
  const center = bounds.getCenter(new Vector3());
  // Follow the inner glass contour so the pigment stays behind it even near the curved rim.
  const head = visor.geometry.getAttribute('skinIndex').getX(0);
  const backing = visor.geometry.clone().translate(0, 0, -half.z * 1.9);
  const shell = solidVisorGeometry(visor.geometry, head);
  const insert = visor.geometry.clone();
  const insertPositions = insert.getAttribute('position');
  const shellPositions = shell.getAttribute('position');
  for (let i = 0; i < insertPositions.count; i++) {
    const inner = i + insertPositions.count;
    insertPositions.setXYZ(i,
      center.x + (shellPositions.getX(inner) - center.x) * .88,
      center.y + (shellPositions.getY(inner) - center.y) * .90,
      shellPositions.getZ(inner) - (VISOR_RECESS - VISOR_WALL),
    );
  }
  insert.computeVertexNormals();
  insert.computeBoundingBox();
  const radii = insert.boundingBox.getSize(new Vector3()).multiplyScalar(.5);
  insert.boundingBox.getCenter(center);
  visor.geometry = shell;
  const cavity = new MeshBasicMaterial({ name:'Pulse visor cavity', color:new Color(.002,.003,.012), side:DoubleSide });
  for (const [geometry, material] of [[insert, pulseVisorPigment(center,radii)], [backing,cavity]]) {
    const part = new SkinnedMesh(geometry, material);
    part.name = material.name;
    part.position.copy(visor.position);
    part.quaternion.copy(visor.quaternion);
    part.scale.copy(visor.scale);
    part.layers.mask = visor.layers.mask;
    part.frustumCulled = false;
    part.bindMode = visor.bindMode;
    part.bind(visor.skeleton, visor.bindMatrix);
    part.geometry.userData.astronautAccessory = true;
    visor.parent.add(part);
  }
}

function findVisor(model) {
  let visor;
  model.traverse(part => {
    if (part.isSkinnedMesh && part.material?.name === 'Pulse visor glass') visor = part;
  });
  return visor;
}

// Give the astronaut its own directional lighting while retaining Three's physical
// material BRDF, skin normals, and material roughness.
export function prepareAstronautMaterial(source) {
  if (/\bvisor\b/i.test(source.name.replaceAll('_',' '))) return preparePulseVisor(source);
  const material=source.clone();
  const metal=material.metalness>.6;
  const white=!metal && material.color && Math.min(material.color.r,material.color.g,material.color.b)>.35;
  if(white){material.roughness=.24;material.roughnessMap=null;}
  const depthLight={value:1};
  material.userData.depthLight=depthLight;
  material.envMapIntensity=metal ? .22 : .055;
  material.color?.multiplyScalar(white ? .82 : .72);
  if(material.clearcoat>0){
    material.clearcoat=Math.min(material.clearcoat,.28);
    material.clearcoatRoughness=Math.max(material.clearcoatRoughness,.23);
  }
  if(material.emissiveIntensity>.3)material.emissiveIntensity=.3;
  material.onBeforeCompile=shader=>{
    shader.uniforms.uAstronautDepthLight=depthLight;
    shader.fragmentShader='uniform float uAstronautDepthLight;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_begin>',`
      #include <lights_fragment_begin>
      // Exclude the broad product studio lighting from this character only.
      reflectedLight.directDiffuse=vec3(0.);
      reflectedLight.directSpecular=vec3(0.);
      clearcoatSpecularDirect=vec3(0.);
      sheenSpecularDirect=vec3(0.);
      irradiance=vec3(.018,.022,.035);
      IncidentLight astronautLight;
      astronautLight.visible=true;
      // High side key: bright shoulders, shaded opposite side, readable folds.
      astronautLight.direction=normalize(mat3(viewMatrix)*vec3(-.85,.70,.42));
      astronautLight.color=vec3(2.10,2.00,1.82);
      RE_Direct(astronautLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
      // Cool rear rim separates the helmet, backpack and limbs from space.
      astronautLight.direction=normalize(mat3(viewMatrix)*vec3(.85,.25,-.65));
      astronautLight.color=vec3(.20,.36,.78);
      RE_Direct(astronautLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
      // Very restrained fill keeps the dark side visible without flattening it.
      astronautLight.direction=normalize(mat3(viewMatrix)*vec3(.50,-.20,.85));
      astronautLight.color=vec3(.055,.075,.12);
      RE_Direct(astronautLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
    `);
  };
    // Scale the complete character lighting, including environment reflections and lamps.
  const compile=material.onBeforeCompile;
  material.onBeforeCompile=shader=>{
    compile(shader);
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
      'outgoingLight *= uAstronautDepthLight;\n#include <opaque_fragment>');
  };
  material.customProgramCacheKey=()=> 'astronaut-directional-v2';
  return material;
}
