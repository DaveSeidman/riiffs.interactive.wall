import {
  Color, DoubleSide, Float32BufferAttribute, MeshBasicMaterial, MeshPhysicalMaterial, SkinnedMesh,
  SphereGeometry, Uint16BufferAttribute, Vector3,
} from 'three';
import { bottleFleckFunctions, pulseBottleSparkles } from './pulse-pigment.js';

function preparePulseVisor() {
  const material = new MeshPhysicalMaterial({
    name: 'Pulse visor glass',
    color: new Color(.88, .91, .99),
    side: DoubleSide,
    transmission: .96,
    thickness: .047,
    attenuationColor: new Color(.51, .61, .94),
    attenuationDistance: .31,
    roughness: .06,
    ior: 1.46,
    clearcoat: 1,
    clearcoatRoughness: .065,
    envMapIntensity: .65,
  });
  return material;
}

function pulseVisorPigment(center, radii) {
  const depthLight = { value: 1 };
  const material = new MeshPhysicalMaterial({
    name: 'Pulse visor pigment',
    color: new Color(.01, .008, .024),
    roughness: .28,
    envMapIntensity: .16,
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
      vec3 pigment=mix(vec3(.008,.027,.34),vec3(.15,.010,.28),smoothstep(-.51,.08,diagonal));
      pigment=mix(pigment,vec3(.65,.027,.24),smoothstep(-.07,.49,diagonal));
      float dome=smoothstep(-.04,.92,vVisor.z);
      vec3 flecks=pulseLiquidFlecks(vVisor*.68,normal);
      outgoingLight+=(pigment+flecks*.48)*(.20+.81*dome);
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
  center.z = bounds.min.z + half.z * .52;
  const radii = half.clone().multiply(new Vector3(.95,.95,.95));
  const insert = new SphereGeometry(1, 48, 32).scale(radii.x,radii.y,radii.z).translate(center.x,center.y,center.z);

  // The visor is rigidly weighted to the head. The inner sphere follows that same joint.
  const head = visor.geometry.getAttribute('skinIndex').getX(0);
  const count = insert.getAttribute('position').count;
  const indices = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
  for (let i = 0; i < count * 4; i += 4) {
    indices[i] = head;
    weights[i] = 1;
  }
  insert.setAttribute('skinIndex', new Uint16BufferAttribute(indices, 4));
  insert.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));

  const backing = visor.geometry.clone().translate(0, 0, -half.z * 1.9);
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
