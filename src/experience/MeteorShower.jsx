import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  advanceMeteorPoint, METEOR_STREAM_SPEED, MeteorGesture, meteorDemoPose, meteorLaunchPoint, meteorPath,
} from './meteor-shower.js';
import { BONES, projectJoint } from './body.js';
import { depthScale, screenToWorld, worldToScreen } from './scene-space.js';
import { smoothMotion } from './smooth-motion.js';
import { blushDustFalloff } from './fluid-shaders.js';
import { WALL_OUTPUT_HEIGHT } from './wall-output.js';

const SEGMENTS = 96;
const GLOW_POINTS = 72;
const CONTROL_SEGMENTS = 24;
const PARTICLES_PER_SIDE = 228;
const PARTICLE_COUNT = PARTICLES_PER_SIDE * 2;
const ECHO_COUNT = 31;
const ECHO_INTERVAL = .05;
const POINT_COUNT = PARTICLE_COUNT * (ECHO_COUNT + 1);
const EMISSION_SPACING = .03;
const LAUNCH_TANGENT_SECONDS = .84;
const LAUNCH_SAMPLES = 10;
const HAND_DEPTH = 3.05;

function followLaunch(particle, join, arrival, distances, point) {
  const { origin, launchVelocity, distance } = particle;
  let x = origin.x, y = origin.y;
  for (let i = 1; i <= LAUNCH_SAMPLES; i++) {
    meteorLaunchPoint(origin, launchVelocity, join, arrival, i / LAUNCH_SAMPLES, LAUNCH_TANGENT_SECONDS, point);
    distances[i] = distances[i - 1] + Math.hypot(point.x - x, point.y - y);
    x = point.x;
    y = point.y;
  }
  if (distance >= distances[LAUNCH_SAMPLES]) {
    particle.distance -= distances[LAUNCH_SAMPLES];
    particle.joined = true;
    return false;
  }
  let index = 0;
  while (distances[index + 1] < distance) index++;
  const fraction = (distance - distances[index]) / Math.max(.0001, distances[index + 1] - distances[index]);
  meteorLaunchPoint(origin, launchVelocity, join, arrival, (index + fraction) / LAUNCH_SAMPLES, LAUNCH_TANGENT_SECONDS, point);
  return true;
}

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

const glowVertex = `
  attribute float aDistance;
  uniform vec2 uReach;
  uniform float uLength, uHeight, uAge, uOpacity, uDiameter;
  varying float vAlong, vFlow, vOpacity;
  void main() {
    float edge = min(aDistance, uLength - aDistance);
    float reach = max(uReach.x - aDistance, uReach.y - (uLength - aDistance));
    vAlong = aDistance / uHeight;
    vFlow = mix(-uAge, uAge, smoothstep(.42, .58, aDistance / max(.001, uLength)));
    vOpacity = uOpacity * smoothstep(0., uHeight * .14, reach)
      * smoothstep(0., uHeight * .18, edge);
    gl_PointSize = uDiameter * (.94 + .06 * sin(vAlong * 13. + uAge * .7));
    gl_Position = vOpacity < .001 ? vec4(2.,2.,2.,1.) : projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const glowFragment = `
  uniform float uAge;
  uniform vec3 uTint;
  varying float vAlong, vFlow, vOpacity;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(hash(cell), hash(cell+vec2(1.,0.)), f.x),
      mix(hash(cell+vec2(0.,1.)), hash(cell+vec2(1.,1.)), f.x), f.y);
  }
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float radius = length(p);
    if (radius > 1.) discard;
    vec2 detail = p * 2.1 + vec2(vAlong * 9. + vFlow, uAge * .38);
    float grain = noise(detail) * .68 + noise(detail * 2.43 + 9.1) * .32;
    float wisps = .40 + .60 * smoothstep(.19, .81, grain);
    float softness = exp(-radius * radius * 3.4) * (1.-smoothstep(.53, 1., radius));
    gl_FragColor = vec4(uTint, vOpacity * softness * wisps);
  }
`;

export default function MeteorShower({ engine, preview, mode }) {
  const blush = mode === 'blush';
  const root = useRef(), stars = useRef(), figures = useRef(), glow = useRef();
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
        distance: 0, age: 0, kick: 0,
        phase: i * 2.39996323, spread: .62 + ((i + 1) * .618034 % 1) * .62,
        launched: false, joined: false, origin: new THREE.Vector3(), launchVelocity: new THREE.Vector2(),
      })),
      point: new THREE.Vector3(), scale: new THREE.Vector3(),
      arrivals: [new THREE.Vector2(), new THREE.Vector2()],
      launchDistances: new Float32Array(LAUNCH_SAMPLES + 1),
      leading: new Float32Array(2), glowReach: [{ distance: 0 }, { distance: 0 }],
      demoTime: 0, preview: false, echoClock: 0,
    };
  }, []);
  const geometry = useMemo(particleGeometry, []);
  const glowGeometry = useMemo(() => {
    const wisps = new THREE.BufferGeometry();
    wisps.setAttribute('position', new THREE.BufferAttribute(new Float32Array(GLOW_POINTS * 3), 3));
    wisps.setAttribute('aDistance', new THREE.BufferAttribute(new Float32Array(GLOW_POINTS), 1));
    return wisps;
  }, []);
  const glowUniforms = useMemo(() => ({
    uReach: { value: new THREE.Vector2() }, uLength: { value: 0 },
    uHeight: { value: 1 }, uAge: { value: 0 }, uOpacity: { value: 0 },
    uDiameter: { value: WALL_OUTPUT_HEIGHT * .17 },
    uTint: { value: new THREE.Color(blush ? '#ff9ac2' : '#b277ff') },
  }), [blush]);
  const uniforms = useMemo(() => ({
    uEchoPhase: { value: 0 },
    uDustRose: { value: new THREE.Color('#ff347c') },
    uDustPink: { value: new THREE.Color('#ffb1d2') },
  }), []);
  const defines = useMemo(() => blush ? { BLUSH_METEORS: 1 } : {}, [blush]);
  const figureBuffer = useMemo(() => [new Float32Array(BONES.length * 4 * 3), 3], []);
  useEffect(() => () => {
    geometry.dispose();
    glowGeometry.dispose();
  }, [geometry, glowGeometry]);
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
    stars.current.visible = glow.current.visible = drawing;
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
        particle.launched = false;
        particle.joined = false;
      });
      aLight.array.fill(0, PARTICLE_COUNT);
      state.echoClock = 0;
      for (const reach of state.glowReach) {
        reach.distance = 0;
        reach.distanceVelocity = 0;
      }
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
    const speed = wall.height * METEOR_STREAM_SPEED;
    const launchPoints = [state.samples[0], state.samples[SEGMENTS]];
    const peopleAtLaunch = [state.pair.left, state.pair.right];
    state.leading.fill(0);
    for (let side = 0; side < 2; side++) {
      const join = launchPoints[side], next = state.samples[side === 0 ? 1 : SEGMENTS - 1];
      state.arrivals[side].set(next.x - join.x, next.y - join.y).setLength(speed);
    }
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
        const wrist = person.wrists[i % 2 === 0 ? 1 - person.hand : person.hand] ?? person.wrist;
        particle.origin.set(wrist.x, wrist.y, HAND_DEPTH);
        particle.launchVelocity.set(wrist.vx * .72 + Math.cos(particle.phase) * wall.height * .07,
          wrist.vy * .72 + Math.sin(particle.phase) * wall.height * .07);
        particle.kick = Math.min(wall.height * .04, Math.hypot(wrist.vx, wrist.vy) * .25);
        particle.launched = true;
      }
      const kick = particle.kick * Math.max(0, 1 - particle.age / .24) ** 2;
      particle.distance += (speed + kick) * Math.min(step, particle.age);
      let visibility, size, front;
      if (!particle.joined && followLaunch(particle, launchPoints[side], state.arrivals[side], state.launchDistances, state.point)) {
        visibility = THREE.MathUtils.smoothstep(particle.age, 0, .16);
        size = .48 + .08 * THREE.MathUtils.smoothstep(particle.age, 0, .84);
        front = 0;
      } else {
        const traveled = Math.min(particle.distance, end);
        state.leading[side] = Math.max(state.leading[side], traveled);
        const distance = side === 0 ? traveled : length - traveled;
        visibility = THREE.MathUtils.smoothstep(reaches[side] - traveled, 0, feather)
          * THREE.MathUtils.smoothstep(end - traveled, 0, feather);
        const life = traveled / Math.max(.0001, end);
        size = .56 + .60 * THREE.MathUtils.smoothstep(life, 0, .54) - .25 * THREE.MathUtils.smoothstep(life, .62, 1);
        let index = 0;
        while (index < SEGMENTS - 1 && state.distance[index + 1] < distance) index++;
        const fraction = (distance - state.distance[index]) / Math.max(.0001, state.distance[index + 1] - state.distance[index]);
        state.point.copy(state.samples[index]).lerp(state.samples[index + 1], fraction);
        const before = state.samples[Math.max(0, index - 1)], after = state.samples[Math.min(SEGMENTS, index + 2)];
        const dx = after.x - before.x, dy = after.y - before.y;
        const turns = traveled / (wall.height * .63);
        const pitch = .76 + .48 * aStyle.getZ(i);
        const wobble = Math.sin(turns * 4.6 + particle.phase) * .43
          + Math.sin(turns * 7.3 - particle.phase) * .19;
        const angle = particle.phase + (side === 0 ? 1 : -1) * (turns * pitch * Math.PI * 2 + wobble);
        front = Math.sin(angle);
        const spread = .94 + .22 * Math.sin(turns * 3.2 + particle.phase * 1.7);
        const radius = wall.height * .042 * particle.spread * spread
          * THREE.MathUtils.smoothstep(traveled, 0, feather * 2)
          * THREE.MathUtils.smoothstep(end - traveled, 0, feather * 2);
        const lateral = radius * Math.cos(angle) / Math.max(.0001, Math.hypot(dx, dy));
        state.point.x -= dy * lateral;
        state.point.y += dx * lateral;
        state.point.z += front * radius * depthScale(state.point.z) * 1.6;
      }
      screenToWorld(state.point, state.point.z, state.point);
      position.setXYZ(i, state.point.x, state.point.y, state.point.z);
      const sparkle = .86 + .14 * Math.sin(particle.age * 3 + particle.phase);
      aLight.setX(i, 1.8 * state.alpha * visibility * sparkle * (.75 + front * .25));
      aRadius.setX(i, size * (7.5 + 12 * aStyle.getW(i) ** 3) * (.85 + front * .15) * (blush ? .9 : 1));
      if (particle.joined && particle.distance >= end) {
        particle.distance = 0;
        particle.age = -.46 - seed * .6;
        particle.phase = (particle.phase + 1.1 + seed * 1.5) % (Math.PI * 2);
        particle.launched = false;
        particle.joined = false;
      }
    }
    position.needsUpdate = aLight.needsUpdate = aRadius.needsUpdate = true;
    for (let side = 0; side < 2; side++) {
      smoothMotion(state.glowReach[side], 'distance', Math.min(reaches[side], state.leading[side]), step, 5.5);
    }
    const u = glow.current.material.uniforms;
    u.uLength.value = length;
    u.uHeight.value = wall.height;
    u.uAge.value = state.time;
    const spacing = length / (GLOW_POINTS - 1);
    u.uOpacity.value = state.alpha * (blush ? .12 : .17) * Math.min(1, spacing / (wall.height * .10));
    u.uReach.value.set(state.glowReach[0].distance, state.glowReach[1].distance);
    const wisps = glowGeometry.getAttribute('position'), distances = glowGeometry.getAttribute('aDistance');
    let index = 0;
    for (let i = 0; i < GLOW_POINTS; i++) {
      const distance = i * spacing;
      while (index < SEGMENTS - 1 && state.distance[index + 1] < distance) index++;
      const fraction = (distance - state.distance[index]) / Math.max(.0001, state.distance[index + 1] - state.distance[index]);
      state.point.copy(state.samples[index]).lerp(state.samples[index + 1], fraction);
      screenToWorld(state.point, state.point.z - .06, state.point);
      wisps.setXYZ(i, state.point.x, state.point.y, state.point.z);
      distances.setX(i, distance);
    }
    wisps.needsUpdate = distances.needsUpdate = true;
  });
  return <group ref={root} name="MeteorShowerPreview" visible={false}>
    {preview && <lineSegments ref={figures} name="MeteorDemoPoses" frustumCulled={false} renderOrder={10}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={figureBuffer} />
      </bufferGeometry>
      <lineBasicMaterial color="#b8d7ff" transparent opacity={.48} depthWrite={false} depthTest={false} toneMapped={false} />
    </lineSegments>}
    <points ref={glow} name="MeteorGlow" geometry={glowGeometry} frustumCulled={false} renderOrder={8}>
      <shaderMaterial vertexShader={glowVertex} fragmentShader={glowFragment} uniforms={glowUniforms}
        blending={THREE.AdditiveBlending} transparent depthWrite={false} toneMapped={false} />
    </points>
    <points ref={stars} name="MeteorStars" geometry={geometry} frustumCulled={false} renderOrder={9}>
      <shaderMaterial vertexShader={particleVertex} fragmentShader={particleFragment} uniforms={uniforms} defines={defines} transparent
        blending={blush ? THREE.NormalBlending : THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </points>
  </group>;
}
