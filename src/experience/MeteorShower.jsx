import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { advanceMeteorPoint, MeteorGesture, meteorDemoPose, meteorPath } from './meteor-shower.js';
import { BONES, projectJoint } from './body.js';
import { depthScale, screenToWorld, worldToScreen } from './scene-space.js';
import { smoothMotion } from './smooth-motion.js';

const SEGMENTS = 96;
const CONTROL_SEGMENTS = 24;
const MARKERS = 6;
const MARKER_SPEED = 1.05 / 4;
const MARKER_SPACING_SECONDS = .92;
const LEFT = new THREE.Color('#a0ddff');
const RIGHT = new THREE.Color('#ff9fcb');

function guideGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEGMENTS + 1) * 6), 3));
  const colors = new Float32Array((SEGMENTS + 1) * 6), indices = [];
  const color = new THREE.Color();
  for (let i = 0; i <= SEGMENTS; i++) {
    color.copy(LEFT).lerp(RIGHT, i / SEGMENTS);
    color.toArray(colors, i * 6);
    color.toArray(colors, i * 6 + 3);
    if (i < SEGMENTS) {
      const j = i * 2;
      indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aDistance', new THREE.BufferAttribute(new Float32Array((SEGMENTS + 1) * 2), 1));
  geometry.setIndex(indices);
  return geometry;
}

const guideVertex = `
  attribute float aDistance;
  varying float vDistance;
  varying vec3 vColor;
  void main() {
    vDistance = aDistance;
    vColor = color;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const guideFragment = `
  uniform vec2 uReach;
  uniform float uLength, uFeather, uOpacity;
  varying float vDistance;
  varying vec3 vColor;
  void main() {
    float lead = max(uReach.x - vDistance, uReach.y - (uLength - vDistance));
    float opacity = uOpacity * smoothstep(0., uFeather, lead);
    if (opacity < .001) discard;
    gl_FragColor = vec4(vColor, opacity);
    #include <colorspace_fragment>
  }
`;

export default function MeteorShower({ engine, preview }) {
  const root = useRef(), guide = useRef(), markers = useRef(), figures = useRef();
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
      trails: Array.from({ length: MARKERS * 2 }, () => ({ distance: 0, age: 0 })),
      point: new THREE.Vector3(), scale: new THREE.Vector3(), marker: new THREE.Object3D(),
      demoTime: 0, preview: false,
    };
  }, []);
  const geometry = useMemo(guideGeometry, []);
  const guideUniforms = useMemo(() => ({
    uReach: { value: new THREE.Vector2() }, uLength: { value: 0 },
    uFeather: { value: .1 }, uOpacity: { value: 0 },
  }), []);
  const figureBuffer = useMemo(() => [new Float32Array(BONES.length * 4 * 3), 3], []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => {
    for (let i = 0; i < MARKERS * 2; i++) markers.current.setColorAt(i, i < MARKERS ? LEFT : RIGHT);
    markers.current.instanceColor.needsUpdate = true;
  }, []);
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
    guide.current.visible = markers.current.visible = drawing;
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
    const positions = geometry.getAttribute('position'), distances = geometry.getAttribute('aDistance');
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
      state.trails.forEach((trail, i) => {
        trail.distance = 0;
        trail.age = -(i % MARKERS) * MARKER_SPACING_SECONDS;
      });
      state.pathReady = true;
    }
    for (let i = 0; i <= SEGMENTS; i++) {
      const point = state.samples[i];
      const before = state.samples[Math.max(0, i - 1)], after = state.samples[Math.min(SEGMENTS, i + 1)];
      const dx = after.x - before.x, dy = after.y - before.y;
      const width = wall.height * .0028 / Math.max(.001, Math.hypot(dx, dy));
      screenToWorld({ x: point.x - dy * width, y: point.y + dx * width }, point.z, state.point);
      positions.setXYZ(i * 2, state.point.x, state.point.y, state.point.z);
      screenToWorld({ x: point.x + dy * width, y: point.y - dx * width }, point.z, state.point);
      positions.setXYZ(i * 2 + 1, state.point.x, state.point.y, state.point.z);
      distances.setX(i * 2, state.distance[i]);
      distances.setX(i * 2 + 1, state.distance[i]);
    }
    positions.needsUpdate = true;
    distances.needsUpdate = true;
    const reaches = state.reveal.map(side => Math.max(0, side.position.x));
    const uniforms = guide.current.material.uniforms;
    uniforms.uReach.value.set(...reaches);
    uniforms.uLength.value = length;
    uniforms.uFeather.value = feather;
    uniforms.uOpacity.value = state.alpha * .68;
    markers.current.material.opacity = state.alpha;
    for (let i = 0; i < MARKERS * 2; i++) {
      const side = i < MARKERS ? 0 : 1;
      const trail = state.trails[i], end = sideLengths[side];
      trail.age += step;
      const speed = wall.height * MARKER_SPEED * THREE.MathUtils.smoothstep(trail.age, 0, .72);
      trail.distance += speed * step;
      const traveled = Math.min(trail.distance, end);
      const distance = side === 0 ? traveled : length - traveled;
      const visibility = THREE.MathUtils.smoothstep(traveled, 0, feather)
        * THREE.MathUtils.smoothstep(end - traveled, 0, feather)
        * THREE.MathUtils.smoothstep(reaches[side] - traveled, 0, feather);
      let index = 0;
      while (index < SEGMENTS - 1 && state.distance[index + 1] < distance) index++;
      const fraction = (distance - state.distance[index]) / Math.max(.0001, state.distance[index + 1] - state.distance[index]);
      state.point.copy(state.samples[index]).lerp(state.samples[index + 1], fraction);
      screenToWorld(state.point, state.point.z + .014, state.marker.position);
      state.marker.scale.setScalar(visibility * depthScale(state.point.z) * wall.height * .006);
      state.marker.updateMatrix();
      markers.current.setMatrixAt(i, state.marker.matrix);
      if (trail.distance >= end) {
        trail.distance = 0;
        trail.age = -.72;
      }
    }
    markers.current.instanceMatrix.needsUpdate = true;
  });
  return <group ref={root} name="MeteorShowerPreview" visible={false}>
    {preview && <lineSegments ref={figures} name="MeteorDemoPoses" frustumCulled={false} renderOrder={10}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={figureBuffer} />
      </bufferGeometry>
      <lineBasicMaterial color="#b8d7ff" transparent opacity={.48} depthWrite={false} depthTest={false} toneMapped={false} />
    </lineSegments>}
    <mesh ref={guide} geometry={geometry} frustumCulled={false} renderOrder={8}>
      <shaderMaterial vertexShader={guideVertex} fragmentShader={guideFragment} uniforms={guideUniforms}
        vertexColors side={THREE.DoubleSide} transparent depthWrite={false} toneMapped={false} />
    </mesh>
    <instancedMesh ref={markers} args={[null, null, MARKERS * 2]} frustumCulled={false} renderOrder={9}>
      <sphereGeometry args={[1, 8, 6]} />
      <meshBasicMaterial transparent depthWrite={false} toneMapped={false} />
    </instancedMesh>
  </group>;
}
