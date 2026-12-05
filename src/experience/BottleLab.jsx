import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import { LevaPanel, useCreateStore } from 'leva';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import Blush, { BLUSH_DEFAULTS } from './Blush.jsx';
import { Atmosphere, Post, Stars } from './Starfield.jsx';
import { ExperienceEngine } from './engine.js';
import { CAMERA_Z, interactionDistance } from './scene-space.js';
import { conformBottleLabels, prepareBlushBottleMaterials, prepareBottleMaterials } from './bottle-materials.js';
import { getBottleLook, subscribeBottleLook } from './bottle-look.js';
import { createBlushReflections } from './blush-reflections.js';
import { bottleLabDefaults, subjectBackground, useBottleLabControls } from './bottle-lab-controls.js';
import InspectionModel from './bottle-lab-subjects.jsx';
import './bottle-lab.css';

const bottleZ = 3;
const sideOptions = { Front: THREE.FrontSide, Back: THREE.BackSide, Both: THREE.DoubleSide };
const { clamp, degToRad } = THREE.MathUtils;
const labCamera = {
  position: [0, 0, CAMERA_Z],
  fov: bottleLabDefaults.fov,
  near: bottleLabDefaults.near,
  far: bottleLabDefaults.far,
};

function labGlassOptics(material) {
  const aberrationDistance = { value: 1 };
  const baseCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey();
  const transmission = THREE.ShaderChunk.transmission_pars_fragment
    .replace('vec3 iors = vec3( ior - halfSpread, ior, ior + halfSpread );', `
      vec3 iors = vec3( ior - halfSpread, ior, ior + halfSpread );
      vec3 greenExit = position + getVolumeTransmissionRay( n, v, thickness, ior, modelMatrix );
      vec4 greenClip = projMatrix * viewMatrix * vec4( greenExit, 1.0 );
      vec2 greenCoords = greenClip.xy / greenClip.w * 0.5 + 0.5;
    `)
    .replace('getTransmissionSample( refractionCoords, roughness, iors[ i ] )',
      'getTransmissionSample( mix( greenCoords, refractionCoords, uAberrationDistance ), roughness, iors[ i ] )');
  const compile = shader => {
    shader.uniforms.uAberrationDistance = aberrationDistance;
    shader.fragmentShader = 'uniform float uAberrationDistance;\n' + shader.fragmentShader
      .replace('#include <transmission_pars_fragment>', transmission);
  };
  return {
    aberrationDistance,
    compile,
    compileSoftened: (shader, renderer) => {
      baseCompile.call(material, shader, renderer);
      compile(shader);
    },
    cacheKey: () => 'bottle-lab-aberration',
    softenedCacheKey: () => 'bottle-lab-aberration-' + baseCacheKey,
  };
}

function CenteredBottle({ controls, environments }) {
  const blush = controls.subject === 'Blush';
  const look = useSyncExternalStore(subscribeBottleLook, getBottleLook);
  const { scene: asset } = useLoader(GLTFLoader,
    `${import.meta.env.BASE_URL}models/products/product-0${blush ? 2 : 1}.glb`);
  const { model, parts } = useMemo(() => {
    const model = asset.clone(true);
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(m => m.clone()) : mesh.material.clone();
    });
    prepareBottleMaterials(model, blush ? 'blush' : 'pulse', look);
    conformBottleLabels(model);
    if (blush) prepareBlushBottleMaterials(model, look.blushTint);
    const bounds = new THREE.Box3().setFromObject(model);
    const scale = 1.18 / bounds.getSize(new THREE.Vector3()).y;
    model.scale.setScalar(scale);
    model.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-scale);
    const parts = [];
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      const role = mesh.userData.role;
      const seat = role === 'glass' && /neck.?seat/i.test(mesh.name);
      const shell = role === 'glass' && !seat;
      const bounds = shell ? new THREE.Box3().setFromObject(mesh) : null;
      parts.push({ mesh, role, shell, section: bounds?.min.y > 0 ? 'Cap' : 'Body',
        materials: [mesh.material].flat().map(material => ({
          material,
          color: material.color?.clone(),
          roughness: material.roughness,
          reflect: material.envMapIntensity,
          specular: material.specularIntensity,
          normalScale: material.normalScale?.clone(),
          coatNormalScale: material.clearcoatNormalScale?.clone(),
          transmission: material.transmission,
          thickness: material.thickness,
          ior: material.ior,
          dispersion: material.dispersion,
          clearcoat: material.clearcoat,
          side: material.side,
          depthWrite: material.depthWrite,
          optics: shell && material.isMeshPhysicalMaterial ? labGlassOptics(material) : null,
        })),
      });
    });
    return { model, parts };
  }, [asset, blush, look]);

  useEffect(() => () => {
    for (const { mesh, materials } of parts) {
      if (mesh.geometry.userData.bottleGeometryCopy) mesh.geometry.dispose();
      for (const { material } of materials) material.dispose();
    }
  }, [parts]);

  useLayoutEffect(() => {
    const c = controls;
    const environment = c.environment === 'Studio' || (c.environment === 'Asset' && blush)
      ? environments?.studio
      : c.environment === 'Off' ? null : environments?.room;
    const tint = new THREE.Color(c.liquidTint);
    for (const { mesh, role, shell, section, materials } of parts) {
      mesh.visible = (role !== 'label' || c.labels) && (role !== 'shimmer' || (!blush && c.shimmer));
      mesh.castShadow = c.shadows && (role === 'liquid' || (shell && c.glassShadow));
      mesh.receiveShadow = c.shadows && (shell || role === 'liquid');
      for (const base of materials) {
        const m = base.material;
        if (!m.isMeshStandardMaterial) continue;
        const envMap = role === 'label' ? null : environment ?? null;
        if (m.envMap !== envMap) {
          m.envMap = envMap;
          m.needsUpdate = true;
        }
        m.envMapIntensity = base.reflect * c.environmentStrength
          * (shell ? c.glassReflection : role === 'liquid' ? c.liquidReflection : 1);
        if (role === 'liquid') {
          m.roughness = clamp(base.roughness + c.liquidRoughness, 0, 1);
          m.color.copy(base.color).multiply(tint);
          if (m.userData.blushShimmer) m.userData.blushShimmer.value = Number(c.shimmer);
        }
        if (!shell || !m.isMeshPhysicalMaterial) continue;
        const hadDispersion = m.dispersion > 0;
        m.roughness = clamp(base.roughness + c.glassRoughness, 0, 1);
        m.transmission = base.transmission * c.transmission;
        m.thickness = Math.max(0, base.thickness + c.thickness);
        m.ior = clamp(base.ior + c.ior, 1, 2.333);
        m.dispersion = Math.max(0, base.dispersion + c.dispersion);
        base.optics.aberrationDistance.value = c.aberrationDistance;
        m.specularIntensity = base.specular * c.glassSpecular;
        m.clearcoat = clamp(base.clearcoat + c.glassCoat, 0, 1);
        m.normalScale.copy(base.normalScale).multiplyScalar(c.glassNormal);
        m.clearcoatNormalScale.copy(base.coatNormalScale).multiplyScalar(c.glassNormal);
        m.depthWrite = c.glassDepth === 'Asset' ? base.depthWrite : c.glassDepth === 'On';
        m.polygonOffset = c.polygonOffset && (c.offsetTarget === 'Both' || c.offsetTarget === section);
        m.polygonOffsetFactor = c.polygonFactor;
        m.polygonOffsetUnits = c.polygonUnits;
        const side = sideOptions[c.glassSide] ?? base.side;
        const compile = c.softenJoin ? base.optics.compileSoftened : base.optics.compile;
        if (m.side !== side || m.onBeforeCompile !== compile || hadDispersion !== (m.dispersion > 0)) {
          m.side = side;
          m.onBeforeCompile = compile;
          m.customProgramCacheKey = c.softenJoin ? base.optics.softenedCacheKey : base.optics.cacheKey;
          m.needsUpdate = true;
        }
      }
    }
  }, [controls, blush, parts, environments]);

  return <InspectionPose controls={controls}><primitive object={model} /></InspectionPose>;
}

function InspectionPose({ controls, children }) {
  const pose = useRef();
  const phase = useRef(0);
  useFrame((_, dt) => {
    const moving = controls.motion === 'Floating';
    if (moving) phase.current += Math.min(dt, .05) * controls.floatSpeed;
    const t = phase.current;
    const amount = moving ? controls.floatAmount : 0;
    pose.current.position.y = .035 * Math.sin(t * .87) * amount;
    pose.current.rotation.set(
      degToRad(controls.pitch) + .042 * Math.sin(t * .63) * amount,
      degToRad(controls.yaw) + .12 * Math.sin(t * .49) * amount,
      degToRad(controls.roll) + .05 * Math.sin(t * .73) * amount,
      'YXZ',
    );
  }, -.25);

  return <group position={[0, 0, bottleZ]} name="Bottle Lab">
    <group ref={pose} scale={controls.scale}>{children}</group>
  </group>;
}

function KeyLight({ controls: c }) {
  const light = useRef();
  const target = useMemo(() => {
    const object = new THREE.Object3D();
    object.position.z = bottleZ;
    return object;
  }, []);
  const azimuth = degToRad(c.keyAzimuth);
  const elevation = degToRad(c.keyElevation);
  const distance = 5;
  const horizontal = distance * Math.cos(elevation);
  useLayoutEffect(() => {
    const shadow = light.current.shadow;
    Object.assign(shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: .5, far: 10 });
    shadow.camera.updateProjectionMatrix();
    shadow.mapSize.set(c.shadowSize, c.shadowSize);
    return () => {
      shadow.dispose();
      shadow.map = null;
      shadow.mapPass = null;
    };
  }, [c.shadowSize]);
  return <>
    <primitive object={target} />
    <directionalLight ref={light} target={target}
      position={[horizontal * Math.sin(azimuth), distance * Math.sin(elevation), bottleZ + horizontal * Math.cos(azimuth)]}
      castShadow={c.shadows} color={c.keyColor} intensity={c.keyIntensity}
      shadow-bias={c.shadowBias} shadow-normalBias={c.normalBias}
      shadow-intensity={c.shadowIntensity} shadow-radius={c.shadowRadius}
    />
  </>;
}

function BottleOrbit({ orbit }) {
  const { camera, gl } = useThree();
  useEffect(() => {
    const controller = new OrbitControls(camera, gl.domElement);
    controller.target.set(0, 0, bottleZ);
    controller.enablePan = false;
    controller.enableDamping = true;
    controller.minDistance = 3;
    controller.maxDistance = 20;
    controller.update();
    controller.saveState();
    orbit.current = controller;
    return () => {
      controller.dispose();
      orbit.current = null;
    };
  }, [camera, gl, orbit]);
  useFrame((_, dt) => orbit.current?.update(dt), -2);
  return null;
}

function LabScene({ controls, onReady, orbit, cursor }) {
  const { camera, gl, scene, size } = useThree();
  const [environments, setEnvironments] = useState(null);
  const engine = useMemo(() => {
    const experience = new ExperienceEngine();
    experience.sim.count = 0;
    return experience;
  }, []);
  const mode = subjectBackground[controls.subject];
  const isBottle = controls.subject === 'Pulse' || controls.subject === 'Blush';
  const aspect = Math.max(size.width, 1) / Math.max(size.height, 1);
  const settings = {
    ...BLUSH_DEFAULTS, particles: 90000, exposure: 1.25, nebula: .7, palette: 'eclipse',
    strength: 1.35, radius: .46, fluidDust: controls.particles ? .45 : 0,
  };
  useEffect(() => {
    const generator = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const roomTarget = generator.fromScene(room, .04);
    generator.dispose();
    room.dispose();
    const studioTarget = createBlushReflections(gl);
    setEnvironments({ room: roomTarget.texture, studio: studioTarget.texture });
    return () => {
      scene.environment = null;
      roomTarget.dispose();
      studioTarget.dispose();
    };
  }, [gl, scene]);
  useLayoutEffect(() => {
    camera.fov = controls.fov;
    camera.near = controls.near;
    camera.far = controls.far;
    camera.updateProjectionMatrix();
    scene.environment = controls.environment === 'Off' ? null : environments?.room ?? null;
    engine.wall.height = 2 * interactionDistance * Math.tan(degToRad(controls.fov / 2));
    engine.wall.width = engine.wall.height * aspect;
  }, [controls, environments, camera, scene, engine, aspect]);
  useFrame((_, dt) => engine.step(dt), -3);

  return <>
    <BottleOrbit orbit={orbit} />
    <KeyLight controls={controls} />
    <hemisphereLight args={['#c9c3ff', '#101024', .08 * controls.fill]} />
    <pointLight position={[-3, 1, -1.5]} intensity={4 * controls.fill} distance={12} color="#536dff" />
    <pointLight position={[3, 0, 1.5]} intensity={5 * controls.fill} distance={12} color="#ed739e" />
    {mode === 'blush'
      ? <Blush engine={engine} settings={settings} renderAspect={aspect} ambient petals={false} />
      : <>
          <Stars engine={engine} settings={settings} ambient cameraLocked cursor={cursor} />
          <Atmosphere engine={engine} settings={settings} />
        </>}
    <Suspense fallback={null}>
      {isBottle
        ? <CenteredBottle controls={controls} environments={environments} />
        : <InspectionPose controls={controls}><InspectionModel subject={controls.subject} /></InspectionPose>}
      <BottleReady onReady={onReady} />
    </Suspense>
    <Post mode={mode} frameSize={size} exposure={controls.exposure} bloom={.65 * controls.bloom} blushBloom={.27 * controls.bloom}
      blushDof={false} astronautDof={false} />
  </>;
}

function BottleReady({ onReady }) {
  useEffect(() => {
    onReady(true);
    return () => onReady(false);
  }, [onReady]);
  return null;
}

function BottleLab() {
  const store = useCreateStore();
  const [controls, setControls] = useBottleLabControls(store);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('');
  const orbit = useRef(null);
  const cursor = useRef({ x: 0, y: 0, active: false });
  const resetView = () => {
    const controller = orbit.current;
    if (!controller) return;
    controller.enableDamping = false;
    controller.update();
    controller.reset();
    controller.enableDamping = true;
  };
  const copySettings = async () => {
    try {
      const cameraPosition = orbit.current?.object.position.toArray();
      await navigator.clipboard.writeText(JSON.stringify({ ...controls, cameraPosition }, null, 2));
      setStatus('Settings copied');
    } catch {
      setStatus('Clipboard unavailable');
    }
  };
  return <main className="lab">
    <header className="lab-header">
      <h1>Lunar Bottle Lab</h1>
      <div className="lab-actions">
        <span role="status" className="lab-status">{status}</span>
        <button onClick={() => { resetView(); setStatus('View reset'); }}>Reset view</button>
        <button onClick={() => { setControls(bottleLabDefaults); resetView(); setStatus('Defaults restored'); }}>Reset</button>
        <button onClick={copySettings}>Copy settings</button>
      </div>
    </header>
    <section className="lab-stage" aria-label="Centered subject preview"
      onPointerMove={event => {
        const bounds = event.currentTarget.getBoundingClientRect();
        cursor.current.x = (event.clientX - bounds.left) / bounds.width - .5;
        cursor.current.y = .5 - (event.clientY - bounds.top) / bounds.height;
        cursor.current.active = true;
      }}
      onPointerLeave={() => { cursor.current.active = false; }}
      onPointerCancel={() => { cursor.current.active = false; }}>
      <Canvas dpr={1.5} shadows={{ type: THREE.PCFShadowMap }} camera={labCamera}
        gl={{ antialias: false, alpha: false, powerPreference: 'high-performance' }}>
        <LabScene controls={controls} onReady={setReady} orbit={orbit} cursor={cursor} />
      </Canvas>
      {!ready && <div className="lab-loading" role="status">Loading subject…</div>}
      {ready && <p className="lab-orbit-hint">Drag to orbit · Scroll or pinch to zoom</p>}
    </section>
    <aside className="lab-panel" aria-label="Appearance controls">
      <p className="lab-note">The wall renders with shadow maps off. Enable Shadow maps to test bias, then turn them off to compare the glass and depth settings.</p>
      <LevaPanel store={store} fill flat titleBar={{ title: 'Appearance', drag: false }}
        theme={{ colors: { elevation1: '#15141e', elevation2: '#201c2b', accent2: '#bf78cb', accent3: '#e3a4eb' } }} />
    </aside>
  </main>;
}

createRoot(document.getElementById('root')).render(<BottleLab />);
