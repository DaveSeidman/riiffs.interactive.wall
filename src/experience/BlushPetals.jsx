import React, { Suspense, useEffect, useMemo } from 'react';
import { useFrame, useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { depthScale } from './scene-space.js';

const PETAL_COUNT = 32;
const VERTEX = `
  varying vec2 petalUv;
  varying vec3 petalNormal;
  varying float petalTranslucency;
  varying float petalEdge;
  uniform bool fadeAtWallEnds;
  void main() {
    petalUv = uv;
    float seed = fract(float(gl_InstanceID) * .618034);
    petalTranslucency = .15 * smoothstep(.30, .90, seed);
    petalNormal = normalize(mat3(instanceMatrix) * normal);
    mat4 clipFromPetal = projectionMatrix * modelViewMatrix * instanceMatrix;
    petalEdge = fadeAtWallEnds ? 1. - smoothstep(.84, .94, abs(clipFromPetal[3].x / clipFromPetal[3].w)) : 1.;
    gl_Position = clipFromPetal * vec4(position, 1.);
  }
`;
const FRAGMENT = `
  varying vec2 petalUv;
  varying vec3 petalNormal;
  varying float petalTranslucency;
  varying float petalEdge;
  uniform sampler2D petalAlbedo;
  void main() {
    vec3 color = texture2D(petalAlbedo, petalUv).rgb;
    // Shift the pigmented reds while retaining the ivory base and pale veins.
    float redPigment = smoothstep(.14, .52, color.r - color.g);
    vec3 violetTint = vec3(color.r * .78, color.g * .67, mix(color.b, color.r, .76));
    color = mix(color, violetTint, .10 * redPigment);
    vec3 normal = normalize(petalNormal);
    vec3 light = normalize(vec3(-.48, .73, .49));
    float facing = dot(normal, light);
    float diffuse = max(0., facing);
    float transmitted = max(0., -facing);
    // The base is thinner and lets more warm light through.
    vec3 backlight = vec3(1., .86, .79) * transmitted * mix(.28, .42, petalUv.y);
    // Let a little of the background show through the broad middle.
    vec2 fromCenter = (petalUv - vec2(.5, .52)) * vec2(2., 2.25);
    float thinCenter = 1. - smoothstep(.12, .87, length(fromCenter));
    float opacity = 1. - thinCenter * petalTranslucency;
    gl_FragColor = vec4(color * (.67 + .42 * diffuse + backlight), opacity * petalEdge);
  }
`;

function FallingPetals({ engine, wide, ambient }) {
  const gltf = useLoader(GLTFLoader, `${import.meta.env.BASE_URL}models/petals/rose-petals.glb`);
  const albedo = useLoader(THREE.TextureLoader, `${import.meta.env.BASE_URL}models/petals/rose-petal-albedo.png`);
  const field = useMemo(() => {
    // glTF UVs use the top-left origin of the source image.
    albedo.flipY = false;
    albedo.colorSpace = THREE.SRGBColorSpace;
    albedo.anisotropy = 8;
    albedo.needsUpdate = true;
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { petalAlbedo: { value: albedo }, fadeAtWallEnds: { value: wide } },
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false,
    });
    const models = [];
    gltf.scene.traverse(object => {
      if (object.isMesh && object.name.startsWith('Petal_')) models.push(object);
    });
    const petalCount = ambient ? 12 : PETAL_COUNT;
    const foregroundCount = ambient ? 5 : 8;
    const batches = [];
    const petals = [];
    // Foreground petals render with the scene. Distant petals keep their soft bokeh.
    for (const [count, foreground] of [[foregroundCount, true], [petalCount - foregroundCount, false]]) {
      const variants = models.slice(0, count);
      variants.forEach((model, variant) => {
        const instanceCount = Math.ceil((count - variant) / variants.length);
        // Use the mesh itself so Blender's side-by-side layout cannot offset it.
        const mesh = new THREE.InstancedMesh(model.geometry, material, instanceCount);
        mesh.name = foreground ? `${model.name}_Foreground` : model.name;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.layers.set(foreground ? 0 : 1);
        batches.push(mesh);
        for (let index = 0; index < instanceCount; index++) {
          const slot = variant + index * variants.length;
          petals.push({
            mesh, index,
            x: foreground
              ? ((slot + .25 + Math.random() * .5) / count - .5) * .88
              : (Math.random() - .5) * (wide ? .96 : 1),
            y: foreground ? (((slot * .618034) % 1) - .5) * .8 : Math.random() - .5,
            z: foreground ? 6 + .85 * Math.random() : -16 + 20 * Math.random(),
            size: foreground ? .075 + .055 * Math.random() : .10 + .22 * Math.random() ** 1.5,
            phase: Math.random() * Math.PI * 2,
            fall: .055 + .065 * Math.random(),
            spin: (Math.random() - .5) * 2.4,
            flutter: 2.5 + 3.2 * Math.random(),
            vx: 0,
          });
        }
      });
    }
    return { batches, petals, material, dummy: new THREE.Object3D(), time: 0 };
  }, [gltf, albedo, wide, ambient]);

  useEffect(() => () => {
    field.batches.forEach(mesh => mesh.dispose());
    field.material.dispose();
  }, [field]);

  useFrame((_, delta) => {
    const dt = engine.paused ? 0 : Math.min(delta, .05) * (ambient ? .42 : .78);
    field.time += dt;
    const t = field.time;
    const { width, height } = engine.wall;
    const { dummy, batches } = field;
    const end = wide ? .48 : .67;
    field.petals.forEach(petal => {
      const flutter = t * petal.flutter + petal.phase;
      const gust = .031 + .047 * Math.sin(t * .36 + petal.y * 2.7 + petal.z * .09);
      const sideSlip = .026 * Math.sin(flutter);
      petal.vx += (gust + sideSlip - petal.vx) * (1 - Math.exp(-dt * 2.6));
      petal.x += petal.vx * dt;
      petal.y -= petal.fall * (1 + .31 * Math.cos(flutter)) * dt;
      // Recycle outside the frame so a falling petal never jumps in view.
      if (petal.y < -.72) petal.y += 1.44;
      if (petal.x > end) petal.x -= 2 * end;
      if (petal.x < -end) petal.x += 2 * end;

      const z = petal.z + .28 * Math.sin(flutter * .61);
      const depth = depthScale(z);
      dummy.position.set(petal.x * width * depth, petal.y * height * depth, z);
      dummy.rotation.set(
        petal.phase + .8 * t + .40 * Math.sin(flutter),
        petal.phase * 1.7 + petal.spin * t + .38 * Math.cos(flutter * .73),
        .55 * Math.sin(flutter * .52) - 4 * petal.vx,
      );
      dummy.scale.setScalar(petal.size);
      dummy.updateMatrix();
      petal.mesh.setMatrixAt(petal.index, dummy.matrix);
    });
    batches.forEach(mesh => { mesh.instanceMatrix.needsUpdate = true; });
  }, -1);

  return <group name="RosePetals" userData={{ petals: field.petals }}>
    {field.batches.map(mesh => <primitive key={mesh.name} object={mesh} />)}
  </group>;
}

export default function BlushPetals(props) {
  return <Suspense fallback={null}><FallingPetals {...props} /></Suspense>;
}
