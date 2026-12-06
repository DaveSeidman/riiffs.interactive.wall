import React, { useMemo, useRef, useEffect, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { StableBloomPass } from "./StableBloomPass.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { FeatherDepthOfField } from "./FeatherDepthOfField.js";
import { MAX_LIVE_BOTTLES } from "./visitor-bottle-motion.js";
import { StarWake, STAR_WAKE_WIDTH, STAR_WAKE_HEIGHT } from "./star-wake.js";
import { sceneBlendFragment } from "./ModeTransition.js";
import { transitionFrame } from "./mode-transition.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { BONES, MAX_PEOPLE, MAX_TRACKED_PEOPLE, projectJoint } from "./body.js";
import { effectProjection } from "./effect-projection.js";
import { getPalette } from "./palette.js";
import InteractionScene, {SceneCamera} from "./InteractionScene.jsx";
import ModeProducts from "./ModeProducts.jsx";
import Blush from "./Blush.jsx";
import QuietBrandingOverlay from "./QuietBranding.jsx";
import { Astronaut, BlushObjects, Eclipse } from "./CelestialGuests.jsx";
import BlushFruit from "./BlushFruit.jsx";
import MeteorShower from "./MeteorShower.jsx";
import { moonVisible, productsVisible } from "./interactions.js";
import { StellarOrbits } from "./stellar-orbits.js";
import { choreographWall } from "./wall-render.js";
import { WALL_OUTPUT_ASPECT, WALL_OUTPUT_HEIGHT, WALL_OUTPUT_WIDTH } from "./wall-output.js";
import {
  CAMERA_Z,
  CAMERA_NEAR,
  CAMERA_FAR,
  INTERACTION_Z,
  verticalFov,
  clipDepth,
  worldToScreen,
  depthScale,
} from "./scene-space.js";

const MAX_SEGMENTS = BONES.length * MAX_PEOPLE;
const STAR_RESPONSE_SECONDS = 0.45;
const CAMERA_OPTIONS = {
  position: [0, 0, CAMERA_Z],
  near: CAMERA_NEAR,
  far: CAMERA_FAR,
  zoom: 1,
  manual: true,
  fov: verticalFov(2.25),
  aspect: WALL_OUTPUT_ASPECT,
};
const vertexShader = `
  attribute vec3 aSeed;
  attribute vec3 aOrbit;
  uniform float uSkyAngle, uStrength, uRadius;
  uniform float uSweepArch;
  uniform vec2 uWall,uSkyPole,uSkyOffset;
  uniform float uSkyTile;
  uniform float uOrbitDepth;
  uniform bool uCameraLocked;
  uniform bool uFluidStars;
  uniform sampler2D uStarWake;
  uniform int uCount;
  uniform vec4 uA[${MAX_SEGMENTS}], uB[${MAX_SEGMENTS}];
  varying float vEnergy, vSeed, vDepth, vAngle, vAcross;
  varying vec2 vWall;
  varying float vOrbit;
  void main() {
    // One rigid rotation, in physical wall units: no per-star drift or brightness pulse.
    float angle = uSkyAngle;
    vec2 pole = uSkyPole;
    float coverage = length(uWall*.5+abs(pole))+.4;
    vec2 p = position.xy * coverage + pole;
    if (uSweepArch > 0.) {
      // Tile only horizontally. The cycle joins offscreen and each star follows
      // the same shallow arch in wall space as it makes its way to the left.
      p.x = mod(position.x*uSkyTile + uSkyOffset.x + uSkyTile*.5,uSkyTile)
        - uSkyTile*.5 + position.z*uSkyTile;
      p.y = position.y * uWall.y * .65;
      vAcross = clamp(p.x / uWall.x + .5, 0., 1.);
      float arch = sin(vAcross * 3.14159265);
      p.y += arch*arch*uSweepArch*uWall.y;
    } else {
      vAcross = clamp(p.x / uWall.x + .5, 0., 1.);
      float c=cos(angle),s=sin(angle);
      p = mat2(c,s,-s,c)*(p-pole)+pole;
      p += uSkyOffset;
      p = mod(p+uSkyTile*.5,uSkyTile)-uSkyTile*.5;
    }
    vec2 delta = vec2(0.);
    float energy = 0.;
    for (int i=0; i<${MAX_SEGMENTS}; i++) {
      if (i >= uCount) break;
      vec2 a = uA[i].xy, b = uB[i].xy, ab = b-a;
      float h = clamp(dot(p-a,ab)/max(dot(ab,ab),.00001),0.,1.);
      vec2 d = p - (a + ab*h);
      float dist = length(d);
      float close = mix(uA[i].w,uB[i].w,h);
      float radius = uRadius * (.65 + close*.65);
      float influence = exp(-dist*dist/(radius*radius)) * close;
      // Nearest influential limb wins: adding every bone overweights the torso.
      if (influence > energy) {
        energy = influence;
        vec2 n = d/max(dist,.025);
        vec2 tangent = vec2(-n.y,n.x);
        delta = (n*.28 + tangent*.16) * influence;
      }
    }
    if (uFluidStars && aSeed.y < .28) {
      vec2 uv = p / uWall + .5;
      vec2 advected = vec2(0.);
      if(all(greaterThan(uv,vec2(0.))) && all(lessThan(uv,vec2(1.))))
        advected = texture2D(uStarWake,uv).xy;
      delta = delta*.24 + advected*2.7;
      energy = energy*.24 + min(.40,length(advected)*1.75);
    }
    p += delta * uStrength * .24 * (.7 + aSeed.z*.5);
    vOrbit=smoothstep(0.,1.,aOrbit.z);
    p=mix(p,aOrbit.xy,vOrbit);
    energy*=.65*(1.-vOrbit*.8);
    vWall=p;
    vEnergy = energy * min(uStrength,1.5); vSeed = aSeed.x; vDepth = aSeed.z;
    vAngle = atan(delta.y+.001,delta.x+.001);
    float z=mix(-78.+aSeed.z*22.,2.15,vOrbit);
    vec3 world=vec3(p*(10.-z)/8.,z);
    vec4 viewPosition = uCameraLocked ? vec4(world.xy, world.z-10., 1.) : viewMatrix*vec4(world,1.);
    gl_Position=projectionMatrix*viewPosition;
    float bokeh = step(.975,aSeed.y)*2.8;
    gl_PointSize = 1.5 + pow(aSeed.x,6.)*4.5 + bokeh + energy*3.8;
  }
`;
const fragmentShader = `
  uniform vec3 uCold, uMid, uHot;
  uniform float uExposure;
  uniform vec4 uMoon,uBottles[${MAX_LIVE_BOTTLES}];
  varying float vEnergy, vSeed, vDepth, vAngle, vAcross;
  varying vec2 vWall;
  varying float vOrbit;
  void main() {
    vec2 uv = gl_PointCoord - .5;
    float c=cos(vAngle), s=sin(vAngle);
    uv = mat2(c,-s,s,c)*uv;
    uv.y *= 1. + vEnergy*1.5;
    float r = length(uv)*2.;
    if (r>1.) discard;
    float core = exp(-r*r*24.);
    float halo = exp(-r*r*5.)*.22;
    float light = (core+halo) * (.3+pow(vSeed,3.)*1.6) * (.45+vDepth*.55);
    vec3 base = mix(uCold,uMid,smoothstep(.05,.6,vAcross));
    base = mix(base,uHot,smoothstep(.45,1.,vAcross));
    vec3 energized = mix(uMid,uHot,smoothstep(.15,.85,vAcross));
    vec3 color = mix(base,energized,smoothstep(.1,.8,vEnergy)*.75);
    color = mix(color,vec3(.88,.84,1.),pow(vSeed,12.)*.4);
    float mask=1.;
    if(uMoon.z>0.)mask=smoothstep(.99,1.035,length((vWall-uMoon.xy)/uMoon.zw));
    mask=mix(mask,1.,vOrbit);
    for(int i=0;i<${MAX_LIVE_BOTTLES};i++)if(uBottles[i].z>0.){vec2 q=(vWall-uBottles[i].xy)/uBottles[i].zw;mask*=1.-exp(-dot(q,q)*2.);}
    gl_FragColor = vec4(color * light * (1.+vEnergy*1.7) * uExposure * mask,1.);
  }
`;

function seededRandom(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function Stars({ engine, settings, sweep, ambient, cameraLocked = false, cursor, wakeTexture = null }) {
  const points = useRef();
  const cursorPresence = useRef(0);
  const starSegments = useRef(new Map());
  const geometry = useMemo(() => {
    // Neighboring copies of the star tile cover the shot as it travels one tile per loop.
    const sweepCount = Math.round(settings.particles * .15 * (sweep?.periodFraction ?? .5));
    const count = sweep ? sweepCount * 3 : settings.particles;
    const p = new Float32Array(count * 3),
      seeds = new Float32Array(count * 3);
    const random = seededRandom(711);
    for (let i = 0; i < (sweep ? sweepCount : count); i++) {
      if (sweep) {
        p[i * 3] = random() - .5;
        p[i * 3 + 1] = random() * 2 - 1;
        p[i * 3 + 2] = -1;
      } else {
        const angle = random() * Math.PI * 2,
          radius = Math.sqrt(random());
        p[i * 3] = Math.cos(angle) * radius;
        p[i * 3 + 1] = Math.sin(angle) * radius;
      }
      seeds[i * 3] = random();
      seeds[i * 3 + 1] = random();
      seeds[i * 3 + 2] = random();
      if (sweep) {
        for (let tile = 1; tile < 3; tile++) {
          const copy = (i + tile * sweepCount) * 3;
          p[copy] = p[i * 3];
          p[copy + 1] = p[i * 3 + 1];
          p[copy + 2] = tile - 1;
          seeds.set(seeds.subarray(i * 3, i * 3 + 3), copy);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 3));
    geo.setAttribute(
      "aOrbit",
      new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
    return geo;
  }, [settings.particles, sweep]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const orbits = useMemo(
    () =>
      new StellarOrbits(
        geometry.attributes.position.array,
        geometry.attributes.aSeed.array,
        geometry.attributes.aOrbit.array,
      ),
    [geometry],
  );
  const uniforms = useMemo(
    () => ({
      uSkyAngle: { value: 0 },
      uSweepArch: { value: 0 },
      uSkyPole: { value: new THREE.Vector2() },
      uSkyOffset: { value: new THREE.Vector2() },
      uSkyTile: { value: 10 },
      uOrbitDepth: { value: clipDepth(INTERACTION_Z + 0.15) },
      uCameraLocked: { value: false },
      uFluidStars: { value: !!wakeTexture },
      uStarWake: { value: wakeTexture },
      uStrength: { value: 1 },
      uRadius: { value: 0.5 },
      uExposure: { value: 1 },
      uWall: { value: new THREE.Vector2(8, 2.25) },
      uCount: { value: 0 },
      uMoon: { value: new THREE.Vector4() },
      uBottles: { value: Array.from({ length: MAX_LIVE_BOTTLES }, () => new THREE.Vector4()) },
      uA: {
        value: Array.from({ length: MAX_SEGMENTS }, () => new THREE.Vector4()),
      },
      uB: {
        value: Array.from({ length: MAX_SEGMENTS }, () => new THREE.Vector4()),
      },
      uCold: { value: new THREE.Color(getPalette(settings.palette).cold) },
      uMid: { value: new THREE.Color(getPalette(settings.palette).mid) },
      uHot: { value: new THREE.Color(getPalette(settings.palette).hot) },
    }),
    [wakeTexture],
  );
  useFrame((_, dt) => {
    const u = points.current.material.uniforms;
    u.uCameraLocked.value = cameraLocked;
    u.uSkyAngle.value = engine.skyAngle;
    u.uSweepArch.value = sweep?.archHeight ?? 0;
    u.uWall.value.set(engine.wall.width, engine.wall.height);
    u.uStrength.value = settings.strength;
    u.uRadius.value = settings.radius;
    u.uExposure.value = settings.exposure * 2;
    const system = engine.interactions,
      m = system.moon;
    const showVisitors = !ambient && productsVisible(system.config.scene);
    const visitors = engine.visitorBottles.slots;
    const links = showVisitors ? system.bottles.flatMap(b => {
      const visitor = visitors.find(slot => slot && slot.id === b.owner && slot.displayPosition);
      return visitor && b.linkTarget && b.hand ? [{
        key: `${engine.source}:${system.config.scene}:${b.hand}`,
        strength: b.attraction * .82 * (visitor.displayOpacity ?? visitor.opacity),
        hand: b.linkTarget,
        bottle: visitor.displayPosition,
      }] : [];
    }) : [];
    if (
      orbits.update(engine.paused ? 0 : dt, links, {
        angle: engine.skyAngle,
        pole: m,
        offset: { x: engine.skyView.offsetX, y: engine.skyView.offsetY },
        tile: engine.skyView.tile,
        width: engine.wall.width,
        height: engine.wall.height,
        moon: moonVisible(system.config.scene)
          ? { x: engine.skyView.x, y: engine.skyView.y, radius: m.radius }
          : null,
      })
    )
      geometry.attributes.aOrbit.needsUpdate = true;
    u.uSkyPole.value.set(m.x, m.y);
    if (sweep) {
      const tile = (engine.wall.width + 1.4) * (sweep.periodFraction ?? .5);
      u.uSkyTile.value = tile;
      u.uSkyOffset.value.set(tile * (.5 - (engine.skyTime % sweep.backgroundLoopSeconds) / sweep.backgroundLoopSeconds), 0);
    } else {
      u.uSkyOffset.value.set(engine.skyView.offsetX, engine.skyView.offsetY);
      u.uSkyTile.value = engine.skyView.tile;
    }
    u.uMoon.value.set(
      engine.skyView.x,
      engine.skyView.y,
      !ambient && moonVisible(system.config.scene) ? m.radius : 0,
      m.radius,
    );
    visitors.forEach((visitor, index) => {
      const uniform = u.uBottles.value[index];
      const opacity = visitor?.displayOpacity ?? visitor?.opacity ?? 0;
      if (showVisitors && visitor?.displayPosition && opacity > .002) {
        const screen = worldToScreen(visitor.displayPosition);
        uniform.set(screen.x, screen.y, .14 * opacity, .19 * opacity);
      } else uniform.set(0, 0, 0, 0);
    });
    const palette = getPalette(settings.palette);
    u.uCold.value.set(palette.cold);
    u.uMid.value.set(palette.mid);
    u.uHot.value.set(palette.hot);
    const { project, minVisibility } = effectProjection(
      engine.wall,
      engine.source === "kinect" ? engine.kinectOutputFraming : null,
      0.4,
    );
    const segments = starSegments.current;
    const active = new Set();
    const blend = -Math.expm1(-(engine.paused ? 0 : Math.min(dt, 0.1)) / STAR_RESPONSE_SECONDS);
    let n = 0;
    const write = ({ a, b }) => {
      u.uA.value[n].copy(a);
      u.uB.value[n].copy(b);
      n++;
    };
    for (const person of engine.people.slice(0, MAX_PEOPLE))
      for (const [ai, bi] of BONES) {
        const a = person.joints[ai],
          b = person.joints[bi];
        if (!a?.p3 || !b?.p3 || a.vis < minVisibility || b.vis < minVisibility) continue;
        const pa = project(a.p3), pb = project(b.p3);
        const key = `${person.id}:${ai}:${bi}`;
        let segment = segments.get(key);
        if (!segment) {
          segment = {
            a: new THREE.Vector4(pa.x, pa.y, 0, 0),
            b: new THREE.Vector4(pb.x, pb.y, 0, 0),
          };
          segments.set(key, segment);
        }
        segment.a.x += (pa.x - segment.a.x) * blend;
        segment.a.y += (pa.y - segment.a.y) * blend;
        segment.a.w += (pa.influence - segment.a.w) * blend;
        segment.b.x += (pb.x - segment.b.x) * blend;
        segment.b.y += (pb.y - segment.b.y) * blend;
        segment.b.w += (pb.influence - segment.b.w) * blend;
        active.add(key);
        write(segment);
      }
    for (const [key, segment] of segments) {
      if (active.has(key)) continue;
      segment.a.w *= 1 - blend;
      segment.b.w *= 1 - blend;
      if (Math.max(segment.a.w, segment.b.w) < 0.001) segments.delete(key);
      else if (n < MAX_SEGMENTS) write(segment);
    }
    if (cursor && n < MAX_SEGMENTS) {
      const point = cursor.current;
      cursorPresence.current = THREE.MathUtils.damp(cursorPresence.current, Number(point.active), 9, dt);
      if (cursorPresence.current > .001) {
        const a = u.uA.value[n];
        a.set(point.x * engine.wall.width, point.y * engine.wall.height, 0, cursorPresence.current);
        u.uB.value[n].copy(a);
        n++;
      }
    }
    u.uCount.value = n;
  }, -.4);
  return (
    <points name="PulseStars" ref={points} geometry={geometry} frustumCulled={false}>
      <shaderMaterial
        uniforms={uniforms}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        transparent
        blending={THREE.AdditiveBlending}
        depthWrite={false}
        depthTest={true}
      />
    </points>
  );
}

function Skeletons({ engine, visible }) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(BONES.length * MAX_TRACKED_PEOPLE * 6), 3),
    );
    return geo;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(() => {
    const p = geometry.attributes.position.array;
    let n = 0;
    if (visible)
      for (const person of engine.people)
        for (const [a, b] of BONES) {
          const ja = person.joints[a],
            jb = person.joints[b];
          if (!ja?.p3 || !jb?.p3 || ja.vis < 0.4 || jb.vis < 0.4) continue;
          for (const j of [ja, jb]) {
            const q = projectJoint(j.p3, engine.wall);
            p[n++] = q.x / (engine.wall.width * 0.5);
            p[n++] = q.y / (engine.wall.height * 0.5);
            p[n++] = 0;
          }
        }
    geometry.setDrawRange(0, n / 3);
    geometry.attributes.position.needsUpdate = true;
  }, -1);
  return (
    <lineSegments
      name="SkeletonOverlay"
      geometry={geometry}
      visible={visible}
      renderOrder={900}
      frustumCulled={false}
    >
      <shaderMaterial
        vertexShader="void main(){gl_Position=vec4(position,1.);}"
        fragmentShader="void main(){gl_FragColor=vec4(.70,.65,1.,.65);}"
        transparent
        depthTest={false}
        depthWrite={false}
      />
    </lineSegments>
  );
}

const INK_CLOUD_COUNT = 6;
function updateInkClouds(clouds, styles, time, wall) {
  const hash = seed => {
    const value = Math.sin(seed * 79.13 + 5.78) * 43758.55;
    return value - Math.floor(value);
  };
  clouds.forEach((cloud, index) => {
    const life = time / (45 + index * 3.4) + (index + .71) / INK_CLOUD_COUNT;
    const cycle = Math.floor(life);
    const age = life - cycle;
    const seed = index * 9.17 + cycle * 41.92;
    const x = ((index + .5 + (hash(seed) - .5) * .90) / INK_CLOUD_COUNT - .5) * wall.width;
    const y = (hash(seed + 4) - .5) * .72 * wall.height;
    const radius = (.19 + Math.sqrt(age) * .75) * (.74 + .53 * hash(seed + 6));
    const opacity = THREE.MathUtils.smoothstep(age, 0, .18) * (1 - THREE.MathUtils.smoothstep(age, .59, 1));
    cloud.set(x - age * (.20 + .60 * hash(seed + 9)), y + .16 * Math.sin(age * 2.8 + index), radius, opacity);
    const hue = hash(seed + 7);
    const blue = hash(seed + 11) * .7;
    styles[index].set(
      THREE.MathUtils.lerp(.28 + hue * .40, .14, blue),
      THREE.MathUtils.lerp(.081 + hue * .034, .33, blue),
      THREE.MathUtils.lerp(.73 - hue * .19, .81, blue),
      .67 + .29 * hash(seed + 1),
    );
  });
}

export function Atmosphere({ engine, settings, sweep, wakeTexture = null }) {
  const material = useRef();
  const noise = useMemo(() => {
    const size = 256,
      data = new Uint8Array(size * size * 4);
    let state = 4127;
    for (let i = 0; i < data.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      data[i] = state >>> 24;
    }
    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  }, []);
  useEffect(() => () => noise.dispose(), [noise]);
  const uniforms = useMemo(
    () => ({
      uSkyAngle: { value: 0 },
      uSkyPole: { value: new THREE.Vector2() },
      uSkyOffset: { value: new THREE.Vector2() },
      uSkyTile: { value: 10 },
      uWall: { value: new THREE.Vector2() },
      uCold: { value: new THREE.Color() },
      uMid: { value: new THREE.Color() },
      uHot: { value: new THREE.Color() },
      uNoise: { value: noise },
      uNebula: { value: 0.7 },
      uNebulaPeriod: { value: 0 },
      uNebulaWrapBlend: { value: 0 },
      uSoftNebula: { value: false },
      uInkClouds: { value: !!wakeTexture },
      uInkWake: { value: wakeTexture },
      uInkCloud: { value: Array.from({ length: INK_CLOUD_COUNT }, () => new THREE.Vector4()) },
      uInkStyle: { value: Array.from({ length: INK_CLOUD_COUNT }, () => new THREE.Vector4()) },
    }),
    [noise, wakeTexture],
  );
  useFrame(() => {
    const u = material.current.uniforms;
    const palette = getPalette(settings.palette);
    u.uNebula.value = settings.nebula ?? 0.7;
    u.uSoftNebula.value = !!sweep?.softNebula;
    if (wakeTexture) updateInkClouds(u.uInkCloud.value, u.uInkStyle.value, engine.skyTime, engine.wall);
    u.uSkyAngle.value = sweep ? 0 : engine.skyAngle;
    u.uSkyOffset.value.set(engine.skyView.offsetX, engine.skyView.offsetY);
    if (sweep) {
      const phase = (engine.skyTime % sweep.backgroundLoopSeconds) / sweep.backgroundLoopSeconds;
      const period = (engine.wall.width + 1.4) * sweep.nebulaSpeed;
      u.uSkyOffset.value.set(-period * phase, 0);
      u.uNebulaPeriod.value = period;
      u.uNebulaWrapBlend.value = THREE.MathUtils.smoothstep(phase, .78, 1);
    }
    u.uSkyTile.value = engine.skyView.tile;
    u.uSkyPole.value.set(
      engine.interactions.moon.x,
      engine.interactions.moon.y,
    );
    u.uWall.value.set(engine.wall.width, engine.wall.height);
    u.uCold.value.set(palette.cold);
    u.uMid.value.set(palette.mid);
    u.uHot.value.set(palette.hot);
  }, -1);
  return (
    <mesh name="PulseAtmosphere" frustumCulled={false} renderOrder={-1}>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        depthWrite={false}
        depthTest={false}
        vertexShader={`varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`}
        fragmentShader={`
        uniform vec3 uCold,uMid,uHot;
        uniform float uSkyAngle;
        uniform vec2 uWall,uSkyPole,uSkyOffset;
        uniform float uSkyTile;
        uniform sampler2D uNoise;
        uniform float uNebula;
        uniform float uNebulaPeriod,uNebulaWrapBlend;
        uniform bool uSoftNebula;
        uniform bool uInkClouds;
        uniform sampler2D uInkWake;
        uniform vec4 uInkCloud[${INK_CLOUD_COUNT}],uInkStyle[${INK_CLOUD_COUNT}];
        varying vec2 vUv;
        vec2 gasNoise(vec2 p){
          vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
          return texture2D(uNoise,(i+f+.5)/256.).rg;
        }
        float gasFbm(vec2 p){
          float sum=0.,weight=.53;
          mat2 turn=mat2(.8,.6,-.6,.8);
          for(int i=0;i<6;i++){sum+=gasNoise(p).r*weight;p=turn*p*2.03+vec2(17.3,9.2);weight*=.5;}
          return sum;
        }
        vec3 bleedInk(vec2 point, vec2 displacement) {
          vec2 grain=point*2.3;
          vec2 turbulence=(gasNoise(grain+7.4)-.5)*.31
            +(gasNoise(grain*2.8+15.6)-.5)*.13;
          float granulation=gasNoise(grain*2.05+vec2(58.,31.)).r;
          vec3 ink=vec3(0.);
          for(int i=0;i<${INK_CLOUD_COUNT};i++){
            vec4 cloud=uInkCloud[i],style=uInkStyle[i];
            vec2 delta=point-cloud.xy;
            if(i%2==0)delta-=displacement;
            delta.x*=style.w;
            float radius=cloud.z;
            if(cloud.w<.001 || max(abs(delta.x),abs(delta.y))>radius+.57)continue;
            float distance=length(delta+turbulence*(.55+radius*.8));
            float body=1.-smoothstep(radius*.34,radius+.25,distance);
            float wash=1.-smoothstep(radius*.82,radius+.15,distance);
            float rim=exp(-abs(distance-radius*.88)*11.)*(.22+.56*granulation);
            ink+=style.rgb*(body*.042+wash*granulation*.028+rim*.020)*cloud.w;
          }
          return ink*uNebula;
        }
        vec3 visitorInk(vec2 point){
          // Break the wake into irregular pools and pull their grain along with the flow.
          vec2 grain=point*4.8;
          vec2 uneven=(gasNoise(grain+37.)-.5)*.23;
          vec4 wake=texture2D(uInkWake,vUv+uneven/uWall);
          float energy=length(wake.xy)+.11*length(wake.zw);
          vec2 displacement=wake.xy*2.7;
          vec3 ink=bleedInk(point,displacement);
          if(energy<.001)return ink;
          vec2 trail=(point-displacement)*6.5;
          float billow=gasFbm(trail+vec2(35.7,16.));
          float fibers=gasNoise(trail*2.8+52.).r;
          float blotch=smoothstep(.30,.68,billow+(fibers-.5)*.085);
          float pooled=smoothstep(.012,.25,energy)*blotch;
          vec3 color=mix(vec3(.21,.08,.75),vec3(.69,.09,.46),smoothstep(.3,.73,billow));
          return ink+color*pooled*uNebula*.072;
        }
        vec3 paintGas(vec2 sky){
          vec2 p=sky/uWall+.5;
          float blue=exp(-dot((p-vec2(.12,.55))*vec2(1.5,1.1),(p-vec2(.12,.55))*vec2(1.5,1.1))*3.);
          float rose=exp(-dot((p-vec2(.95,.4))*vec2(1.8,1.2),(p-vec2(.95,.4))*vec2(1.8,1.2))*3.);
          float ribbon=exp(-pow((p.y-.46-sin(p.x*7.)*.18)*5.,2.));
          vec3 haze=(uCold*blue+uHot*rose)*.022+uMid*ribbon*.009;
          vec2 n=sky*1.65+vec2(27.4,13.8);
          vec2 warp=(gasNoise(n*.65)-.5)*2.4;
          warp+=(gasNoise(n*1.2+warp+12.)-.5)*.9;
          float billows=gasFbm(n*1.9+warp);
          float dust=gasFbm(n*4.1+warp*1.5+31.);
          float fine=gasFbm(n*10.7-warp*1.8+57.);
          float ridges=pow(1.-abs(fine*2.-1.),3.);
          float axis=sky.y-.08-sin(sky.x*.67)*.28-(warp.y*.24);
          float envelope=exp(-axis*axis*1.6);
          float density=smoothstep(.37,.73,billows)*envelope;
          float darkLanes=smoothstep(.43,.64,dust+(fine-.5)*.22);
          if(uSoftNebula){
            vec3 violet=mix(vec3(.23,.075,.39),vec3(.43,.105,.34),rose/(blue+rose));
            float glow=pow(density,1.65)*(.38+.28*ridges)*(1.-darkLanes*.42);
            return haze+violet*glow*uNebula*.048;
          }
          float gas=pow(density,2.1)*(.24+ridges*.92)*(1.-darkLanes*.9);
          vec3 whiteGas=mix(vec3(.82,.86,.96),mix(uCold,uHot,clamp(p.x,0.,1.)),.14);
          vec3 nebula=whiteGas*gas*uNebula*.065;
          return haze+nebula;
        }
        void main(){
          vec2 q=(vUv-.5)*uWall-uSkyOffset;
          vec3 gas;
          if(uNebulaPeriod>0.){
            gas=paintGas(q);
            // Bring in the next cloud layer at the same velocity before the loop wraps.
            if(uNebulaWrapBlend>0.)
              gas=mix(gas,paintGas(q-vec2(uNebulaPeriod,0.)),uNebulaWrapBlend);
          }else{
            float c=cos(uSkyAngle),s=sin(uSkyAngle);
            q=mod(q+uSkyTile*.5,uSkyTile)-uSkyTile*.5-uSkyPole;
            gas=paintGas(mat2(c,-s,s,c)*q+uSkyPole);
          }
          vec3 sky=vec3(.001,.0015,.004)+gas;
          if(uInkClouds)sky+=visitorInk((vUv-.5)*uWall);
          float luminance=dot(sky,vec3(.2126,.7152,.0722));
          // Tint the sky and nebula without lifting their linear luminance.
          vec3 violet=vec3(2.1,.55,2.2)*luminance;
          gl_FragColor=vec4(mix(sky,violet,.17),1.);
        }`}
      />
    </mesh>
  );
}

function InteractivePulseSky({ engine, settings }) {
  const { gl } = useThree();
  const wake = useMemo(() => {
    const motion = new StarWake();
    const texture = new THREE.DataTexture(motion.field, STAR_WAKE_WIDTH, STAR_WAKE_HEIGHT, THREE.RGBAFormat, THREE.FloatType);
    if (gl.extensions.has('OES_texture_float_linear')) texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return { motion, texture };
  }, [gl]);
  useEffect(() => () => wake.texture.dispose(), [wake]);
  useFrame((_, dt) => {
    if (!engine.paused && wake.motion.step(engine.flowImpulses, engine.wall, dt))
      wake.texture.needsUpdate = true;
  }, -2);
  return <>
    <Stars engine={engine} settings={settings} wakeTexture={wake.texture} />
    <Atmosphere engine={engine} settings={settings} wakeTexture={wake.texture} />
  </>;
}

function FrameDriver({ engine, settings, wallRender, astronautBounds }) {
  useFrame((_, dt) => {
    engine.skySpeed = settings.drift * (wallRender ? .5 : 1);
    if (wallRender) choreographWall(engine);
    engine.step(dt, undefined, astronautBounds.current);
  }, -3);
  return null;
}

export function Post({
  bloom, mode, onReady, onModeChange, modeRequest, pulseRoot, blushRoot, setOverlap, wallRender,
  frameSize, blushBloom = .27, blushDof = true, astronautDof = true, exposure = 1,
}) {
  const { gl, scene, camera, viewport } = useThree();
  const pixelRatio = frameSize ? viewport.dpr : 1;
  const width = Math.max(1, Math.round((frameSize?.width ?? wallRender?.width ?? WALL_OUTPUT_WIDTH) * pixelRatio));
  const height = Math.max(1, Math.round((frameSize?.height ?? wallRender?.height ?? WALL_OUTPUT_HEIGHT) * pixelRatio));
  const pipeline = useMemo(() => {
    const alignmentLines = wallRender?.alignmentGuides ? wallRender.wideLayout.alignmentLines : [];
    const composer = new EffectComposer(gl);
    const render = new RenderPass(scene, camera);
    for(const target of [composer.renderTarget1,composer.renderTarget2]) {
      target.depthTexture=new THREE.DepthTexture(width,height,THREE.UnsignedIntType);
    }
    const dof=new FeatherDepthOfField(scene,camera,{aperture:10,maxBlur:16});
    const astronautDof=new FeatherDepthOfField(scene,camera,{layer:2,isolateEnvironment:false,focus:6,
      aperture:34,maxBlur:6,occlude:true,foregroundBlur:.31,focusRange:.20,depthRange:[camera.near,camera.far]});
    const glow = new StableBloomPass(.65,1.15);
    const output = new OutputPass();
    // Full-screen image passes must ignore geometry depth left in ping-pong targets.
    output.material.depthTest=false;output.material.depthWrite=false;
    composer.addPass(render);
    composer.addPass(astronautDof);
    composer.addPass(dof);
    composer.addPass(glow);
    composer.addPass(output);

    composer.copyPass.material.depthTest=false;composer.copyPass.material.depthWrite=false;
    composer.renderToScreen=false;
    const pulseFrame=new THREE.WebGLRenderTarget(width,height,{type:THREE.HalfFloatType,depthBuffer:false});
    const bubbleBackground=new THREE.WebGLRenderTarget(Math.ceil(width/2),Math.ceil(height/2),{type:THREE.HalfFloatType,depthBuffer:true});
    const blend=new THREE.ShaderMaterial({
      depthTest:false,depthWrite:false,toneMapped:false,
      uniforms:{outgoing:{value:null},incoming:{value:null},amount:{value:0},phase:{value:0},unzip:{value:false},
        logoPanels:{value:wallRender ? wallRender.logoEdges ? 3 : 1 : 0},
        logoEdges:{value:new THREE.Vector4(...(wallRender?.logoEdges ?? [0,1,1,1]))},logoField:{value:new THREE.Vector3()},
        logoGuideCount:{value:0},frameSize:{value:new THREE.Vector2(width,height)},
        alignmentLineCount:{value:alignmentLines.length},
        alignmentLines:{value:Array.from({length:18},(_,i)=>{
          const [x,top,bottom]=alignmentLines[i] ?? [0,0,0];
          return new THREE.Vector3(x,top,bottom);
        })},
        logoGuides:{value:Array.from({length:3},(_,i)=>{
          const guide=wallRender?.wideLayout?.logoGuides[i];
          return guide
            ? new THREE.Vector4(guide.x,height-guide.y,guide.size/2,guide.radius)
            : new THREE.Vector4();
        })}},
      vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:sceneBlendFragment,
    });
    const blendQuad=new FullScreenQuad(blend);
    composer.setPixelRatio(1);
    composer.setSize(width, height);
    return { composer, glow, render, output, dof, astronautDof, pulseFrame, bubbleBackground, blend, blendQuad,
      focusPoint:new THREE.Vector3(),headScreen:new THREE.Vector3(),feetScreen:new THREE.Vector3(),boot:new THREE.Vector3() };
  }, [gl, scene, camera, width, height, wallRender]);
  useEffect(() => {
    onReady?.();
    return () => {
      pipeline.composer.dispose();
      pipeline.glow.dispose();
      pipeline.dof.dispose();pipeline.astronautDof.dispose();
      pipeline.output.dispose();
      pipeline.pulseFrame.dispose();pipeline.bubbleBackground.dispose();pipeline.blend.dispose();pipeline.blendQuad.dispose();
    };
  }, [pipeline, onReady]);
  const cycle = useRef({ startedAt: null, switched: false, target: mode });
  useFrame(({ clock }) => {
    const c = cycle.current;
    if (c.startedAt === null) {
      const requested = modeRequest?.current;
      if (requested) modeRequest.current = null;
      if (requested && requested !== mode) {
        c.target = requested;
        c.from = mode;
        setOverlap(true);
        c.startedAt = clock.elapsedTime;
        c.switched = false;
      }
    }
    const frame = c.startedAt === null ? null : transitionFrame(clock.elapsedTime - c.startedAt);
    if (frame) {
      pipeline.blend.uniforms.phase.value = frame.phase;
      if (frame.finished && !c.switched) {
        c.switched = true;
        onModeChange(c.target);
      }
      if (frame.finished) {
        c.startedAt = null;
        setOverlap(false);
      }
    }
    const transitioning = c.startedAt !== null;
    const unzip = transitioning && c.target === "pulse";
    pipeline.blend.uniforms.unzip.value = unzip;
    const astronaut=scene.getObjectByName('SwimmingAstronaut');
    const focusTarget=astronaut?.userData.focusTarget;
    const focusUniforms=pipeline.astronautDof.material.uniforms;
    focusUniforms.footBlur.value=0;
    if(focusTarget){
      focusTarget.getWorldPosition(pipeline.focusPoint);
      pipeline.headScreen.copy(pipeline.focusPoint).project(camera);
      pipeline.focusPoint.applyMatrix4(camera.matrixWorldInverse);
      const near=astronaut.userData.focusNear ?? 0;
      const close=THREE.MathUtils.smoothstep(near,.34,.82);
      focusUniforms.focus.value=THREE.MathUtils.lerp(6,Math.max(.2,-pipeline.focusPoint.z-.08),close);
      const [leftFoot,rightFoot]=astronaut.userData.focusFeet ?? [];
      if(leftFoot && rightFoot){
        leftFoot.getWorldPosition(pipeline.feetScreen);
        rightFoot.getWorldPosition(pipeline.boot);
        pipeline.feetScreen.add(pipeline.boot).multiplyScalar(.5).project(camera);
        const headX=pipeline.headScreen.x*.5+.5,headY=pipeline.headScreen.y*.5+.5;
        const dx=pipeline.feetScreen.x*.5+.5-headX,dy=pipeline.feetScreen.y*.5+.5-headY;
        const lengthSquared=dx*dx+dy*dy;
        if(lengthSquared>.006){
          focusUniforms.focusLine.value.set(headX,headY,dx/lengthSquared,dy/lengthSquared);
          focusUniforms.footBlur.value=close*3.5;
        }
      }
    }
    const renderMode=selected=>{
      if (wallRender) {
        const guides=wallRender.layoutGuides ? wallRender.wideLayout?.logoGuides : null;
        pipeline.blend.uniforms.logoGuideCount.value=guides?.length ?? 0;
        pipeline.blend.uniforms.logoPanels.value=wallRender.wideLayout ? 0 : wallRender.logoEdges ? 3 : 1;
        if (selected === 'blush') pipeline.blend.uniforms.logoField.value.set(.72,.40,.64);
        else pipeline.blend.uniforms.logoField.value.set(.038,.025,.085);
      }
      if(pulseRoot?.current)pulseRoot.current.visible=selected==='pulse';
      if(blushRoot?.current)blushRoot.current.visible=selected==='blush';
      gl.toneMapping=selected==='blush'
        ? (exposure === 1 ? THREE.NoToneMapping : THREE.LinearToneMapping)
        : THREE.ACESFilmicToneMapping;
      gl.toneMappingExposure=exposure;
      pipeline.dof.enabled=selected==='blush' && blushDof;
      pipeline.astronautDof.enabled=astronautDof && selected==='pulse' && !!astronaut;
      pipeline.glow.enabled=true;pipeline.glow.strength=selected==='pulse'?bloom:blushBloom;
      // Capture the scene without bubbles to avoid sampling the active render target.
      // This runs separately for Blush during a scene transition.
      const bubbles=selected==='blush' ? scene.getObjectByName('BlushBubbles') : null;
      if(bubbles && bubbles.count>0){
        const target=gl.getRenderTarget(), visible=bubbles.visible;
        try {
          bubbles.visible=false;
          gl.setRenderTarget(pipeline.bubbleBackground);
          gl.clear();gl.render(scene,camera);
          bubbles.material.uniforms.background.value=pipeline.bubbleBackground.texture;
        } finally {bubbles.visible=visible;gl.setRenderTarget(target);}
      }
      pipeline.composer.render();
      return pipeline.composer.readBuffer.texture;
    };
    const composite=(outgoing,incoming,amount,target=null)=>{
      pipeline.blend.uniforms.outgoing.value=outgoing;
      pipeline.blend.uniforms.incoming.value=incoming;
      pipeline.blend.uniforms.amount.value=amount;
      const unzip=pipeline.blend.uniforms.unzip.value;
      if(target)pipeline.blend.uniforms.unzip.value=false;
      gl.setRenderTarget(target);pipeline.blendQuad.render(gl);
      pipeline.blend.uniforms.unzip.value=unzip;
    };
    if(transitioning && pulseRoot?.current && blushRoot?.current){
      const outgoing=renderMode(c.from);composite(outgoing,outgoing,0,pipeline.pulseFrame);
      const incoming=renderMode(c.target);
      composite(pipeline.pulseFrame.texture,incoming,unzip ? 0 : frame.dissolve);
    }else{
      const texture=renderMode(c.switched?c.target:mode);composite(texture,texture,0);
    }
    // Keep both groups traversable between renders for occupancy and animation.
    if(pulseRoot?.current)pulseRoot.current.visible=true;
    if(blushRoot?.current)blushRoot.current.visible=true;
  }, 1);
  return null;
}

export default function Starfield({
  engine,
  settings,
  mode = "pulse",
  fluidVersion = 0,
  onModeChange,
  modeRequest,
  onReady,
  wallRender,
  offlineRender = false,
  meteorShower = false,
  meteorPreview = false,
}) {
  const [overlap,setOverlap]=useState(false);
  const pulseRoot=useRef(),blushRoot=useRef();
  const astronautBounds=useRef(null);
  const planets=useRef([]);
  // A fixed backing resolution is independent of CSS preview size and device pixel ratio.
  return (
    <Canvas
      dpr={1}
      frameloop={offlineRender ? "never" : "always"}
      resize={{ debounce: 0, offsetSize: true }}
      gl={{
        antialias: false,
        alpha: false,
        powerPreference: "high-performance",
      }}
      onCreated={({ gl, scene, advance }) => {
        gl.setSize(wallRender?.width ?? WALL_OUTPUT_WIDTH, wallRender?.height ?? WALL_OUTPUT_HEIGHT, false);
        gl.setClearColor("#040616");
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        if (offlineRender) window.__LUNAR_ADVANCE_RENDER__ = advance;
        if (import.meta.env.DEV) window.__LUNAR__ = { engine, gl, scene };
      }}
      camera={CAMERA_OPTIONS}
    >
      <FrameDriver engine={engine} settings={settings} wallRender={wallRender} astronautBounds={astronautBounds} />
      <SceneCamera engine={engine}/>
      {(mode==='blush'||overlap) && <group ref={blushRoot} name="BlushScene">
        <Blush key={fluidVersion} engine={engine} settings={settings} renderAspect={wallRender ? wallRender.width/wallRender.height : undefined} wide={!!wallRender?.wideLayout} ambient={!!wallRender} />
        <BlushObjects engine={engine} />
        {!wallRender && <BlushFruit engine={engine} />}
        {(!wallRender || wallRender.wideLayout) && <ModeProducts engine={engine} mode="blush" plate={wallRender}/>}
        {!wallRender && <QuietBrandingOverlay engine={engine} mode="blush"/>}
        {!wallRender && mode === 'blush' && meteorShower && <MeteorShower engine={engine} mode="blush" preview={meteorPreview} />}
      </group>}
      {(mode==='pulse'||overlap) && <group ref={pulseRoot} name="PulseScene">
        {wallRender ? <>
          <Stars engine={engine} settings={settings} sweep={wallRender.pulseSweep} ambient />
          <Atmosphere engine={engine} settings={settings} sweep={wallRender.pulseSweep} />
        </> : <InteractivePulseSky engine={engine} settings={settings} />}
        {!wallRender && <InteractionScene engine={engine} />}
        {(!wallRender || wallRender.pulseProduct) && <ModeProducts engine={engine} mode="pulse" showcase={wallRender?.productArea ?? (wallRender ? 1 : 0)} plate={wallRender?.pulseSweep ? wallRender : undefined} astronautBounds={astronautBounds}/>}
        {(!wallRender || wallRender.pulseSweep) && <Eclipse engine={engine} plate={wallRender} astronautBounds={astronautBounds} planets={planets}/>}
        {!wallRender && <Astronaut engine={engine} screenBounds={astronautBounds} planets={planets}/>}
        {!wallRender && <QuietBrandingOverlay engine={engine} mode="pulse"/>}
        {!wallRender && mode === 'pulse' && meteorShower && <MeteorShower engine={engine} mode="pulse" preview={meteorPreview} />}
      </group>}
      <Skeletons engine={engine} visible={settings.skeletons} />
      <Post wallRender={wallRender} pulseRoot={pulseRoot} blushRoot={blushRoot} setOverlap={setOverlap} bloom={settings.bloom} mode={mode} onReady={onReady} onModeChange={onModeChange} modeRequest={modeRequest} />
    </Canvas>
  );
}
