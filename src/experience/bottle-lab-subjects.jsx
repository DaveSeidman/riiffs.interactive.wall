import React, { useEffect, useMemo } from 'react';
import { useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { addPulseVisorInterior, prepareAstronautMaterial } from './astronaut-materials.js';
import { Raspberry } from './BlushFruit.jsx';
import { planetVertex, planetFragment, moonVertex, moonFragment } from './CelestialGuests.jsx';
import { lavaPlanetGeometry, lavaPlanetSiteTexture } from './lava-planet-geometry.js';

const assets = import.meta.env.BASE_URL;

function Leaf() {
  const { scene } = useLoader(GLTFLoader, `${assets}models/petals/rose-petals.glb`);
  const texture = useLoader(THREE.TextureLoader, `${assets}models/petals/rose-petal-albedo.png`);
  const { geometry } = scene.getObjectByName('Petal_Broad');
  const center = useMemo(() => {
    geometry.computeBoundingBox();
    return geometry.boundingBox.getCenter(new THREE.Vector3()).negate();
  }, [geometry]);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  return <group name="LabLeaf" rotation={[Math.PI / 2, 0, 0]} scale={1.1}>
    <mesh geometry={geometry} position={center}>
      <meshStandardMaterial map={texture} side={THREE.DoubleSide} roughness={.75} />
    </mesh>
  </group>;
}

function Astronaut() {
  const { scene } = useLoader(GLTFLoader, `${assets}models/astronaut/astronaut-skinned.glb`);
  const model = useMemo(() => {
    const model = clone(scene);
    model.traverse(part => {
      if (!part.isMesh) return;
      part.material = Array.isArray(part.material)
        ? part.material.map(prepareAstronautMaterial)
        : prepareAstronautMaterial(part.material);
    });
    addPulseVisorInterior(model);
    const bounds = new THREE.Box3().setFromObject(model, true);
    const scale = 1.16 / Math.max(.001, bounds.getSize(new THREE.Vector3()).y);
    model.scale.multiplyScalar(scale);
    model.position.sub(bounds.getCenter(new THREE.Vector3())).multiplyScalar(scale);
    return model;
  }, [scene]);
  useEffect(() => () => model.traverse(part => {
    if (!part.isMesh) return;
    for (const material of [part.material].flat()) material.dispose();
    if (part.geometry.userData.astronautAccessory) part.geometry.dispose();
  }), [model]);
  return <group name="LabAstronaut"><primitive object={model} /></group>;
}

function CrackedPlanet() {
  const geometry = useMemo(() => lavaPlanetGeometry(), []);
  const uniforms = useMemo(() => ({ uSites: { value: lavaPlanetSiteTexture() }, uDepthSoftness: { value: 1 }, uFlattenPerspective: { value: 0 } }), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return <mesh name="LabCrackedPlanet" geometry={geometry} scale={.53} rotation={[.23, 0, .38]}>
    <shaderMaterial vertexShader={planetVertex} fragmentShader={planetFragment} uniforms={uniforms} toneMapped={false} />
  </mesh>;
}

function EclipsePlanet() {
  const height = useLoader(THREE.TextureLoader, `${assets}textures/moon-height.jpg`);
  const uniforms = useMemo(() => ({ uSunOffset: { value: -.6 }, uMoonHeight: { value: height }, uFlattenPerspective: { value: 0 } }), [height]);
  return <mesh name="LabEclipsePlanet" scale={.57}>
    <sphereGeometry args={[1, 96, 64]} />
    <shaderMaterial vertexShader={moonVertex} fragmentShader={moonFragment} uniforms={uniforms} toneMapped={false} />
  </mesh>;
}

function Moon() {
  const [color, height] = useLoader(THREE.TextureLoader, [
    `${assets}textures/moon-color.jpg`, `${assets}textures/moon-height.jpg`,
  ]);
  color.colorSpace = THREE.SRGBColorSpace;
  return <mesh name="LabMoon" scale={.57} rotation={[0, Math.PI / 2, 0]}>
    <sphereGeometry args={[1, 160, 120]} />
    <meshStandardMaterial map={color} bumpMap={height} bumpScale={.02}
      displacementMap={height} displacementScale={.025} displacementBias={-.0125}
      color="#8c879e" roughness={.96} metalness={.02} envMapIntensity={0} />
  </mesh>;
}

const models = {
  Leaf,
  Berry: () => <group name="LabBerry" scale={1.17}><Raspberry /></group>,
  Astronaut,
  Planet1: CrackedPlanet,
  Planet2: EclipsePlanet,
  Moon,
};

export default function InspectionModel({ subject }) {
  const Model = models[subject];
  return <Model />;
}
