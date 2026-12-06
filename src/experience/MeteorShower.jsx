import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MeteorGesture, meteorDemoPose, meteorPath } from './meteor-shower.js';
import { BONES, projectJoint } from './body.js';
import { depthScale, screenToWorld, worldToScreen } from './scene-space.js';

const SEGMENTS = 96;
const MARKERS = 6;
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
  geometry.setIndex(indices);
  return geometry;
}

export default function MeteorShower({ engine, astronautBounds, preview }) {
  const root = useRef(), guide = useRef(), markers = useRef(), figures = useRef();
  const state = useMemo(() => ({
    gesture: new MeteorGesture(), alpha: 0, time: 0, pair: null,
    target: Array.from({ length: SEGMENTS + 1 }, () => new THREE.Vector3()),
    shown: Array.from({ length: SEGMENTS + 1 }, () => new THREE.Vector3()),
    distance: new Float32Array(SEGMENTS + 1),
    point: new THREE.Vector3(), scale: new THREE.Vector3(), marker: new THREE.Object3D(),
    demoTime: 0, preview: false,
  }), []);
  const geometry = useMemo(guideGeometry, []);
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
      state.pair = null;
      state.alpha = state.time = state.demoTime = 0;
      root.current.visible = false;
      root.current.userData.active = false;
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
    const easing = 1 - Math.exp(-step * 8);
    const fresh = pair && !state.pair;
    state.alpha = THREE.MathUtils.lerp(state.alpha, Number(!!pair), easing);
    state.pair = pair ?? state.pair;
    const drawing = !!state.pair && state.alpha > .012;
    root.current.visible = preview || drawing;
    guide.current.visible = markers.current.visible = drawing;
    root.current.userData.active = !!pair;
    if (!drawing) {
      state.pair = null;
      state.time = 0;
      return;
    }
    state.time += step;
    const obstacles = [];
    for (const name of ['CrustedGasPlanet', 'EclipseSilhouette']) {
      const body = root.current.parent.getObjectByName(name);
      if (!body?.visible) continue;
      body.getWorldPosition(state.point);
      body.getWorldScale(state.scale);
      const center = worldToScreen(state.point);
      const radius = state.scale.x / depthScale(state.point.z) * 1.12;
      obstacles.push({ ...center, hw: radius, hh: radius, backZ: state.point.z - state.scale.z - .22, ring: true });
    }
    for (const name of ['HeroProduct', 'VisitorBottle']) {
      for (const body of root.current.parent.getObjectsByProperty('name', name)) {
        if (body.visible && body.userData.slot) obstacles.push({ ...body.userData.slot, backZ: 1 });
      }
    }
    const astronaut = astronautBounds.current;
    if (astronaut) obstacles.push({
      x: (astronaut.left + astronaut.right) / 2, y: (astronaut.bottom + astronaut.top) / 2,
      hw: (astronaut.right - astronaut.left) / 2, hh: (astronaut.top - astronaut.bottom) / 2, backZ: -1,
    });
    meteorPath(state.pair.left.wrist, state.pair.right.wrist, wall, obstacles, state.time, state.target);
    const positions = geometry.getAttribute('position');
    for (let i = 0; i <= SEGMENTS; i++) {
      const endDistance = Math.min(i, SEGMENTS - i);
      const follow = THREE.MathUtils.smoothstep(endDistance, 0, SEGMENTS * .12);
      const point = state.shown[i].lerp(state.target[i], fresh ? 1 : THREE.MathUtils.lerp(1, easing, follow));
      if (i > 0) {
        const previous = state.shown[i - 1];
        state.distance[i] = state.distance[i - 1] + Math.hypot(point.x - previous.x, point.y - previous.y);
      }
    }
    for (let i = 0; i <= SEGMENTS; i++) {
      const point = state.shown[i], before = state.shown[Math.max(0, i - 1)], after = state.shown[Math.min(SEGMENTS, i + 1)];
      const dx = after.x - before.x, dy = after.y - before.y;
      const width = wall.height * .0028 / Math.max(.001, Math.hypot(dx, dy));
      screenToWorld({ x: point.x - dy * width, y: point.y + dx * width }, point.z, state.point);
      positions.setXYZ(i * 2, state.point.x, state.point.y, state.point.z);
      screenToWorld({ x: point.x + dy * width, y: point.y - dx * width }, point.z, state.point);
      positions.setXYZ(i * 2 + 1, state.point.x, state.point.y, state.point.z);
    }
    positions.needsUpdate = true;
    guide.current.material.opacity = state.alpha * .68;
    markers.current.material.opacity = state.alpha;
    const middle = state.distance[SEGMENTS / 2], length = state.distance[SEGMENTS];
    for (let i = 0; i < MARKERS * 2; i++) {
      const phase = state.time * .61 - (i % MARKERS) / MARKERS;
      const travel = Math.max(0, phase) % 1;
      const distance = i < MARKERS ? middle * travel : THREE.MathUtils.lerp(length, middle, travel);
      let index = 0;
      while (index < SEGMENTS - 1 && state.distance[index + 1] < distance) index++;
      const fraction = (distance - state.distance[index]) / Math.max(.0001, state.distance[index + 1] - state.distance[index]);
      state.point.copy(state.shown[index]).lerp(state.shown[index + 1], fraction);
      screenToWorld(state.point, state.point.z + .014, state.marker.position);
      state.marker.scale.setScalar(phase < 0 ? 0 : depthScale(state.point.z) * wall.height * (.005 + travel * .002));
      state.marker.updateMatrix();
      markers.current.setMatrixAt(i, state.marker.matrix);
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
      <meshBasicMaterial vertexColors side={THREE.DoubleSide} transparent depthWrite={false} toneMapped={false} />
    </mesh>
    <instancedMesh ref={markers} args={[null, null, MARKERS * 2]} frustumCulled={false} renderOrder={9}>
      <sphereGeometry args={[1, 8, 6]} />
      <meshBasicMaterial transparent depthWrite={false} toneMapped={false} />
    </instancedMesh>
  </group>;
}
