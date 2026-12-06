import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { advanceMeteorPoint, MeteorGesture, meteorDemoPose, meteorPath } from './meteor-shower.js';
import { BONES, projectJoint } from './body.js';
import { depthScale, screenToWorld, worldToScreen } from './scene-space.js';
import { smoothMotion } from './smooth-motion.js';

const SEGMENTS = 96;
const CONTROL_SEGMENTS = 24;
const PARTICLES_PER_SIDE = 38;
const PARTICLE_COUNT = PARTICLES_PER_SIDE * 2;
const MARKER_SPEED = 1.05 / 4;
const EMISSION_SPACING = .15;

function particleGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTICLE_COUNT * 3), 3));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(PARTICLE_COUNT), 1));
  geometry.setAttribute('aRadius', new THREE.BufferAttribute(new Float32Array(PARTICLE_COUNT), 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(
    Float32Array.from({ length: PARTICLE_COUNT }, (_, i) => ((i + 1) * .754877666) % 1), 1,
  ));
  return geometry;
}

const particleVertex = `
  attribute float aLight, aRadius, aSeed;
  varying float vLight, vSeed;
  void main() {
    vLight = aLight;
    vSeed = aSeed;
    gl_PointSize = aRadius;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const particleFragment = `
  varying float vLight, vSeed;
  void main() {
    float r = length(gl_PointCoord - .5) * 2.;
    if (r > 1. || vLight < .001) discard;
    float core = exp(-r*r*24.);
    float halo = exp(-r*r*5.)*.22;
    vec3 color = mix(vec3(.40,.58,1.), vec3(1.,.39,.69), vSeed);
    color = mix(color, vec3(.92,.94,1.), core * .68);
    gl_FragColor = vec4(color * (core + halo) * vLight, 1.);
  }
`;

export default function MeteorShower({ engine, preview }) {
  const root = useRef(), stars = useRef(), figures = useRef();
  const state = useMemo(() => {
    const controlPoints = Array.from({ length: CONTROL_SEGMENTS + 1 }, () => new THREE.Vector3());
    return {
      gesture: new MeteorGesture(), alpha: 0, time: 0, pair: null, pathReady: false,
      target: controlPoints.map(() => new THREE.Vector3()),
      curve: new THREE.CatmullRomCurve3(controlPoints, false, 'catmullrom', .4),
      samples: Array.from({ length: SEGMENTS + 1 }, () => new THREE.Vector3()),
      velocity: controlPoints.map(() => new THREE.Vector3()),
      distance: new Float32Array(SEGMENTS + 1),
      reveal: Array.from({ length: 2 }, () => ({
        position: new THREE.Vector3(), velocity: new THREE.Vector3(), target: new THREE.Vector3(),
      })),
      particles: Array.from({ length: PARTICLE_COUNT }, (_, i) => ({
        distance: 0, age: 0, phase: i * 2.39996323, spread: .62 + ((i + 1) * .618034 % 1) * .62,
      })),
      point: new THREE.Vector3(), scale: new THREE.Vector3(),
      demoTime: 0, preview: false,
    };
  }, []);
  const geometry = useMemo(particleGeometry, []);
  const figureBuffer = useMemo(() => [new Float32Array(BONES.length * 4 * 3), 3], []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame((_, dt) => {
    const { wall, source } = engine;
    const step = engine.paused ? 0 : Math.min(dt, .05);
    if (preview !== state.preview) {
      state.gesture = new MeteorGesture();
      state.preview = preview;
      state.demoTime = 0;
    }
    if (engine.paused && !preview) return;
    const live = source === 'live' || source === 'kinect';
    const framing = source === 'kinect' ? engine.kinectOutputFraming : null;
    let people = engine.people, stamp = live ? engine.liveAt / 1000 : engine.time;
    if (preview) {
      people = [meteorDemoPose(1, -wall.width * .34, wall), meteorDemoPose(2, wall.width * .34, wall)];
      stamp = state.demoTime += step;
      const positions = figures.current.geometry.getAttribute('position');
      let index = 0;
      for (const person of people) for (const bone of BONES) for (const joint of bone) {
        screenToWorld(projectJoint(person.joints[joint].p3, wall), 3.05, state.point);
        positions.setXYZ(index++, state.point.x, state.point.y, state.point.z);
      }
      positions.needsUpdate = true;
    }
    const pair = state.gesture.update(people, wall, stamp, framing);
    smoothMotion(state, 'alpha', Number(!!pair), step, 3.4);
    state.pair = pair ?? state.pair;
    const drawing = !!pair || (!!state.pair && state.alpha > .002);
    root.current.visible = preview || drawing;
    stars.current.visible = drawing;
    root.current.userData.active = !!pair;
    if (!drawing) {
      state.pair = null;
      state.time = 0;
      state.pathReady = false;
      return;
    }
    state.time += step * .65;
    const planets = [];
    for (const name of ['CrustedGasPlanet', 'EclipseSilhouette']) {
      const body = root.current.parent.getObjectByName(name);
      if (!body?.visible) continue;
      body.getWorldPosition(state.point);
      body.getWorldScale(state.scale);
      const center = worldToScreen(state.point);
      const radius = state.scale.x / depthScale(state.point.z) * 1.12;
      planets.push({ ...center, hw: radius, hh: radius, z: state.point.z, depthRadius: state.scale.z });
    }
    meteorPath(state.pair.left.wrist, state.pair.right.wrist, wall, planets, state.time, state.target);
    for (let i = 0; i <= CONTROL_SEGMENTS; i++) {
      const point = state.curve.points[i];
      if (state.pathReady) advanceMeteorPoint(point, state.velocity[i], state.target[i], step, wall.height);
      else {
        point.copy(state.target[i]);
        state.velocity[i].setScalar(0);
      }
    }
    for (let i = 0; i <= SEGMENTS; i++) {
      const point = state.curve.getPoint(i / SEGMENTS, state.samples[i]);
      const previous = state.samples[i - 1];
      if (previous) state.distance[i] = state.distance[i - 1] + Math.hypot(point.x - previous.x, point.y - previous.y);
    }
    const middle = state.distance[SEGMENTS / 2], length = state.distance[SEGMENTS];
    const sideLengths = [middle, length - middle];
    const feather = wall.height * .065;
    for (let side = 0; side < state.reveal.length; side++) {
      const reveal = state.reveal[side];
      if (!state.pathReady) {
        reveal.position.setScalar(0);
        reveal.velocity.setScalar(0);
      }
      reveal.target.x = pair ? sideLengths[side] + feather : 0;
      advanceMeteorPoint(reveal.position, reveal.velocity, reveal.target, step, wall.height);
    }
    if (!state.pathReady) {
      state.particles.forEach((particle, i) => {
        particle.distance = 0;
        particle.age = -(i % PARTICLES_PER_SIDE) * EMISSION_SPACING;
      });
      state.pathReady = true;
    }
    const reaches = state.reveal.map(side => Math.max(0, side.position.x));
    const { position, aLight, aRadius, aSeed } = geometry.attributes;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const side = i < PARTICLES_PER_SIDE ? 0 : 1;
      const particle = state.particles[i], end = sideLengths[side];
      particle.age += step;
      const speed = wall.height * MARKER_SPEED * THREE.MathUtils.smoothstep(particle.age, 0, .72);
      particle.distance += speed * step;
      const traveled = Math.min(particle.distance, end);
      const distance = side === 0 ? traveled : length - traveled;
      const visibility = THREE.MathUtils.smoothstep(traveled, 0, feather)
        * THREE.MathUtils.smoothstep(end - traveled, 0, feather)
        * THREE.MathUtils.smoothstep(reaches[side] - traveled, 0, feather);
      let index = 0;
      while (index < SEGMENTS - 1 && state.distance[index + 1] < distance) index++;
      const fraction = (distance - state.distance[index]) / Math.max(.0001, state.distance[index + 1] - state.distance[index]);
      state.point.copy(state.samples[index]).lerp(state.samples[index + 1], fraction);
      const before = state.samples[Math.max(0, index - 1)], after = state.samples[Math.min(SEGMENTS, index + 2)];
      const dx = after.x - before.x, dy = after.y - before.y;
      const angle = particle.phase + (side === 0 ? 1 : -1) * traveled / (wall.height * .35) * Math.PI * 2;
      const front = Math.sin(angle);
      const radius = wall.height * .061 * particle.spread
        * THREE.MathUtils.smoothstep(traveled, 0, feather * 2)
        * THREE.MathUtils.smoothstep(end - traveled, 0, feather * 2);
      const lateral = radius * Math.cos(angle) / Math.max(.0001, Math.hypot(dx, dy));
      state.point.x -= dy * lateral;
      state.point.y += dx * lateral;
      const z = state.point.z + front * radius * depthScale(state.point.z) * 1.6;
      screenToWorld(state.point, z, state.point);
      position.setXYZ(i, state.point.x, state.point.y, state.point.z);
      const seed = aSeed.getX(i), sparkle = .86 + .14 * Math.sin(particle.age * 3 + particle.phase);
      aLight.setX(i, state.alpha * visibility * sparkle * (.95 + seed * 1.8) * (.84 + front * .16));
      aRadius.setX(i, (5.5 + 9 * seed ** 3) * (.91 + front * .09));
      if (particle.distance >= end) {
        particle.distance = 0;
        particle.age = -.46 - seed * .6;
      }
    }
    position.needsUpdate = aLight.needsUpdate = aRadius.needsUpdate = true;
  });
  return <group ref={root} name="MeteorShowerPreview" visible={false}>
    {preview && <lineSegments ref={figures} name="MeteorDemoPoses" frustumCulled={false} renderOrder={10}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={figureBuffer} />
      </bufferGeometry>
      <lineBasicMaterial color="#b8d7ff" transparent opacity={.48} depthWrite={false} depthTest={false} toneMapped={false} />
    </lineSegments>}
    <points ref={stars} name="MeteorStars" geometry={geometry} frustumCulled={false} renderOrder={9}>
      <shaderMaterial vertexShader={particleVertex} fragmentShader={particleFragment} transparent
        blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </points>
  </group>;
}
