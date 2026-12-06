import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  advanceMeteorPoint, MeteorGesture, meteorDemoPose, meteorLaunchPoint, meteorOrbitOffset, meteorPath, meteorStreamSpeed,
} from './meteor-shower.js';
import { BONES, projectJoint } from './body.js';
import { depthScale, screenToWorld, worldToScreen } from './scene-space.js';
import { smoothMotion } from './smooth-motion.js';
import { blushDustFalloff } from './fluid-shaders.js';

const SEGMENTS = 96;
const CONTROL_SEGMENTS = 24;
const PARTICLES_PER_SIDE = 76;
const PARTICLE_COUNT = PARTICLES_PER_SIDE * 2;
const ECHO_COUNT = 31;
const ECHO_INTERVAL = .05;
const POINT_COUNT = PARTICLE_COUNT * (ECHO_COUNT + 1);
const EMISSION_SPACING = .09;
const SWIRL_SECONDS = 1.38;
const LAUNCH_SECONDS = .84;
const HAND_DEPTH = 3.05;

function particleGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(POINT_COUNT * 3), 3));
  geometry.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(POINT_COUNT), 1));
  geometry.setAttribute('aRadius', new THREE.BufferAttribute(new Float32Array(POINT_COUNT), 1));
  geometry.setAttribute('aEcho', new THREE.BufferAttribute(
    Float32Array.from({ length: POINT_COUNT }, (_, i) => Math.floor(i / PARTICLE_COUNT) / (ECHO_COUNT + 1)), 1,
  ));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(
    Float32Array.from({ length: POINT_COUNT }, (_, i) => ((i % PARTICLE_COUNT + 1) * .754877666) % 1), 1,
  ));
  const style = new Float32Array(POINT_COUNT * 4);
  for (let i = 0; i < POINT_COUNT; i++) {
    const index = i % PARTICLE_COUNT + 1;
    const head = (index * .56984029) % 1;
    const trail = (index * .43857902) % 1;
    style.set([.36 + .88 * head ** 1.45, .065 + .24 * trail ** 1.3,
      (index * .61803399) % 1, (index * .32817340) % 1], i * 4);
  }
  geometry.setAttribute('aStyle', new THREE.BufferAttribute(style, 4));
  return geometry;
}

const particleVertex = `
  uniform float uEchoPhase;
  attribute float aLight, aRadius, aSeed, aEcho;
  attribute vec4 aStyle;
  varying float vLight, vSeed, vHue;
  void main() {
    float age = min(1., aEcho + uEchoPhase);
    float echoVariation = .88 + .12 * sin(age * 19. + aStyle.w * 15.);
    vLight = aLight * (aEcho > 0. ? aStyle.y * echoVariation * pow(1.-age, 1.55) : aStyle.x);
    vSeed = aSeed;
    vHue = aStyle.z;
    gl_PointSize = aRadius * mix(1.,.69,aEcho);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const particleFragment = `
  uniform vec3 uDustRose, uDustPink;
  varying float vLight, vSeed, vHue;
  ${blushDustFalloff}
  void main() {
    float r = length(gl_PointCoord - .5) * 2.;
    if (r > 1. || vLight < .001) discard;
    #ifdef BLUSH_METEORS
      vec3 pink = mix(uDustRose, uDustPink, vHue);
      pink = mix(pink, uDustPink, exp(-r*r*16.) * .46);
      gl_FragColor = vec4(pink, blushDustAlpha(r) * min(vLight * .84, .95));
    #else
    float core = exp(-r*r*24.);
    float halo = exp(-r*r*5.)*.20;
    vec3 yellow = mix(vec3(1.,.69,.23), vec3(1.,.91,.57), vHue);
    vec3 pink = mix(vec3(.93,.42,.68), vec3(1.,.62,.82), vHue);
    vec3 violet = mix(vec3(.43,.16,.96), vec3(.65,.35,1.), vHue);
    vec3 color = vSeed < .25 ? yellow : vSeed < .40 ? pink
      : vSeed < .47 ? vec3(.92,.88,1.) : violet;
    color = mix(color, mix(color, vec3(1.,.96,.90), .32), core * .64);
    gl_FragColor = vec4(color * (core + halo) * vLight, 1.);
    #endif
  }
`;

export default function MeteorShower({ engine, preview, mode }) {
  const blush = mode === 'blush';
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
        distance: 0, age: 0, swirlAge: -1, entryAngle: 0,
        phase: i * 2.39996323, spread: .62 + ((i + 1) * .618034 % 1) * .62,
        launched: false, origin: new THREE.Vector3(), launchVelocity: new THREE.Vector2(),
      })),
      point: new THREE.Vector3(), scale: new THREE.Vector3(), offset: new THREE.Vector3(), arrival: new THREE.Vector2(),
      demoTime: 0, preview: false, echoClock: 0,
    };
  }, []);
  const geometry = useMemo(particleGeometry, []);
  const uniforms = useMemo(() => ({
    uEchoPhase: { value: 0 },
    uDustRose: { value: new THREE.Color('#ff347c') },
    uDustPink: { value: new THREE.Color('#ffb1d2') },
  }), []);
  const defines = useMemo(() => blush ? { BLUSH_METEORS: 1 } : {}, [blush]);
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
      stamp = state.demoTime += step;
      people = [meteorDemoPose(1, -wall.width * .34, wall, stamp), meteorDemoPose(2, wall.width * .34, wall, stamp)];
      const positions = figures.current.geometry.getAttribute('position');
      let index = 0;
      for (const person of people) for (const bone of BONES) for (const joint of bone) {
        screenToWorld(projectJoint(person.joints[joint].p3, wall), HAND_DEPTH, state.point);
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
    state.time += step * .55;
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
    const { position, aLight, aRadius, aSeed, aStyle } = geometry.attributes;
    if (!state.pathReady) {
      state.particles.forEach((particle, i) => {
        particle.distance = 0;
        particle.age = -(i % PARTICLES_PER_SIDE) * EMISSION_SPACING;
        particle.swirlAge = -1;
        particle.launched = false;
      });
      aLight.array.fill(0, PARTICLE_COUNT);
      state.echoClock = 0;
      state.pathReady = true;
    }
    state.echoClock += step;
    if (state.echoClock >= ECHO_INTERVAL) {
      // Keep the last rendered positions in world space. A moved wrist never
      // pulls the already-emitted echo trail along with the new spline.
      for (const attribute of [position, aLight, aRadius]) {
        const stride = PARTICLE_COUNT * attribute.itemSize;
        attribute.array.copyWithin(stride, 0, attribute.array.length - stride);
      }
      state.echoClock -= ECHO_INTERVAL;
    }
    stars.current.material.uniforms.uEchoPhase.value = state.echoClock / (ECHO_INTERVAL * (ECHO_COUNT + 1));
    const reaches = state.reveal.map(side => Math.max(0, side.position.x));
    const center = state.samples[SEGMENTS / 2];
    const centerDepth = depthScale(center.z);
    const launchPoints = [state.samples[0], state.samples[SEGMENTS]];
    const peopleAtLaunch = [state.pair.left, state.pair.right];
    const entryAngles = [-6, 6].map(offset => {
      const approach = state.samples[SEGMENTS / 2 + offset];
      return Math.atan2(approach.y - center.y, approach.x - center.x);
    });
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const side = i < PARTICLES_PER_SIDE ? 0 : 1;
      const particle = state.particles[i], end = sideLengths[side];
      const seed = aSeed.getX(i);
      particle.age += step;
      if (!particle.launched) {
        if (!pair || particle.age < 0) {
          particle.age = Math.min(particle.age, 0);
          aLight.setX(i, 0);
          continue;
        }
        const person = peopleAtLaunch[side];
        const wrist = person.wrists[i % 3 === 0 ? 1 - person.hand : person.hand];
        particle.origin.set(wrist.x, wrist.y, HAND_DEPTH);
        particle.launchVelocity.set(wrist.vx * .72 + Math.cos(particle.phase) * wall.height * .07,
          wrist.vy * .72 + Math.sin(particle.phase) * wall.height * .07);
        particle.launched = true;
      }
      let visibility, size, front;
      if (particle.age < LAUNCH_SECONDS) {
        const join = launchPoints[side], next = state.samples[side === 0 ? 1 : SEGMENTS - 1];
        state.arrival.set(next.x - join.x, next.y - join.y).setLength(meteorStreamSpeed(end, wall.height));
        meteorLaunchPoint(particle.origin, particle.launchVelocity, join, state.arrival,
          particle.age / LAUNCH_SECONDS, LAUNCH_SECONDS, state.point);
        screenToWorld(state.point, state.point.z, state.point);
        visibility = THREE.MathUtils.smoothstep(particle.age, 0, .16);
        size = .48 + .08 * THREE.MathUtils.smoothstep(particle.age, 0, LAUNCH_SECONDS);
        front = 0;
      } else if (particle.swirlAge >= 0) {
        particle.swirlAge = Math.min(SWIRL_SECONDS, particle.swirlAge + step);
        const age = particle.swirlAge;
        const fade = 1 - THREE.MathUtils.smoothstep(age, .52, SWIRL_SECONDS);
        const offset = meteorOrbitOffset(particle.phase, particle.entryAngle, age, seed, wall.height, state.offset);
        front = offset.z / (wall.height * .12);
        screenToWorld(center, center.z, state.point).addScaledVector(offset, centerDepth);
        visibility = fade;
        size = (.91 + .27 * THREE.MathUtils.smoothstep(age, 0, .28)) * Math.sqrt(fade);
      } else {
        const speed = meteorStreamSpeed(end - particle.distance, wall.height);
        particle.distance += speed * Math.min(step, particle.age - LAUNCH_SECONDS);
        const traveled = Math.min(particle.distance, end);
        const distance = side === 0 ? traveled : length - traveled;
        visibility = THREE.MathUtils.smoothstep(reaches[side] - traveled, 0, feather);
        const life = traveled / Math.max(.0001, end);
        size = .56 + .60 * THREE.MathUtils.smoothstep(life, 0, .54) - .25 * THREE.MathUtils.smoothstep(life, .62, 1);
        let index = 0;
        while (index < SEGMENTS - 1 && state.distance[index + 1] < distance) index++;
        const fraction = (distance - state.distance[index]) / Math.max(.0001, state.distance[index + 1] - state.distance[index]);
        state.point.copy(state.samples[index]).lerp(state.samples[index + 1], fraction);
        const before = state.samples[Math.max(0, index - 1)], after = state.samples[Math.min(SEGMENTS, index + 2)];
        const dx = after.x - before.x, dy = after.y - before.y;
        const angle = particle.phase + (side === 0 ? 1 : -1) * traveled / (wall.height * .63) * Math.PI * 2;
        front = Math.sin(angle);
        const radius = wall.height * .042 * particle.spread
          * THREE.MathUtils.smoothstep(traveled, 0, feather * 2)
          * THREE.MathUtils.smoothstep(end - traveled, 0, feather * 2);
        const lateral = radius * Math.cos(angle) / Math.max(.0001, Math.hypot(dx, dy));
        state.point.x -= dy * lateral;
        state.point.y += dx * lateral;
        state.point.z += front * radius * depthScale(state.point.z) * 1.6;
        const merge = 1 - THREE.MathUtils.smoothstep(end - traveled, 0, wall.height * .24);
        if (merge > 0) {
          const entry = entryAngles[side] + .58 * Math.sin(particle.phase);
          const offset = meteorOrbitOffset(particle.phase, entry, 0, seed, wall.height, state.offset);
          const depthOffset = offset.z * centerDepth;
          const perspective = centerDepth / depthScale(center.z + depthOffset);
          state.point.x += ((center.x + offset.x) * perspective - center.x) * merge;
          state.point.y += ((center.y + offset.y) * perspective - center.y) * merge;
          state.point.z += depthOffset * merge;
          front = THREE.MathUtils.lerp(front, offset.z / (wall.height * .12), merge);
          if (particle.distance >= end && particle.age > 0) {
            particle.entryAngle = entry;
            particle.swirlAge = 0;
          }
        }
        screenToWorld(state.point, state.point.z, state.point);
      }
      position.setXYZ(i, state.point.x, state.point.y, state.point.z);
      const sparkle = .86 + .14 * Math.sin(particle.age * 3 + particle.phase);
      aLight.setX(i, 1.8 * state.alpha * visibility * sparkle * (.75 + front * .25));
      aRadius.setX(i, size * (7.5 + 12 * aStyle.getW(i) ** 3) * (.85 + front * .15) * (blush ? .9 : 1));
      if (particle.swirlAge >= SWIRL_SECONDS) {
        particle.distance = 0;
        particle.age = -.46 - seed * .6;
        particle.swirlAge = -1;
        particle.launched = false;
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
      <shaderMaterial vertexShader={particleVertex} fragmentShader={particleFragment} uniforms={uniforms} defines={defines} transparent
        blending={blush ? THREE.NormalBlending : THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </points>
  </group>;
}
