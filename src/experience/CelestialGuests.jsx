import React, { Suspense, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree, useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { verticalFov, depthScale, screenToWorld, worldToScreen, ASTRONAUT_BACK_Z, CAMERA_Z } from './scene-space.js';
import { ASTRONAUT_CLEARANCE_RATIO, ASTRONAUT_HEIGHT, ASTRONAUT_PLANET_YIELD_HEIGHT, AstronautMotion } from './astronaut-motion.js';
import { AstronautSwimmer } from './astronaut-rig.js';
import { AstronautAttitude } from './astronaut-attitude.js';
import { addPulseVisorInterior, prepareAstronautMaterial } from './astronaut-materials.js';
import AstronautVapor from './AstronautVapor.jsx';
import { lavaPlanetGeometry, lavaPlanetSiteTexture } from './lava-planet-geometry.js';
import { EclipseMotion, ECLIPSE_RADIUS_FRACTION } from './eclipse-motion.js';
import { widePulseMoons } from './wall-render.js';

function AstronautModel({ engine, screenBounds, planets }) {
  const gltf=useLoader(GLTFLoader,`${import.meta.env.BASE_URL}models/astronaut/astronaut-skinned.glb`);
  const root=useRef();
  const motion=useMemo(()=>new AstronautMotion(),[]);
  const attitude=useMemo(()=>new AstronautAttitude(),[]);
  const model=useMemo(()=>{
    const scene=clone(gltf.scene);
    scene.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(scene), size=box.getSize(new THREE.Vector3());
    const center=box.getCenter(new THREE.Vector3());
    const scale=1/Math.max(size.y,.001);
    scene.scale.multiplyScalar(scale);
    scene.position.copy(center).multiplyScalar(-scale);
    scene.traverse(object=>{
      if(!object.isMesh)return;
      object.layers.set(2);
      object.material=Array.isArray(object.material)
        ? object.material.map(prepareAstronautMaterial)
        : prepareAstronautMaterial(object.material);
    });
    addPulseVisorInterior(scene);
    return scene;
  },[gltf]);
  useEffect(()=>()=>model.traverse(o=>{
    if(!o.isMesh)return;
    for(const material of [o.material].flat()) material.dispose();
    if(o.geometry.userData.astronautAccessory)o.geometry.dispose();
  }),[model]);
  const suitLights=useMemo(()=>{
    const uniforms=new Set();
    model.traverse(o=>{if(o.isMesh)for(const material of [o.material].flat()){
      if(material.userData.depthLight)uniforms.add(material.userData.depthLight);
    }});
    return [...uniforms];
  },[model]);
  const swimmer=useMemo(()=>new AstronautSwimmer(model),[model]);
  useFrame((_,dt)=>{
    const framing = engine.source === 'kinect' ? engine.kinectOutputFraming : null;
    const m=motion.update(engine.people,engine.wall,dt,engine.paused,framing,planets.current);
    const near=THREE.MathUtils.clamp((m.height-.55)/(ASTRONAUT_HEIGHT-.55),0,1);
    const illumination=.22+.78*near*near*(3-2*near);
    root.current.visible=true;
    suitLights.forEach(light=>{light.value=illumination;});
    const t=m.time, depth=THREE.MathUtils.clamp((m.depthScale ?? 2)*Math.max(.90,swimmer.depthCorrection),
      1.1/ASTRONAUT_HEIGHT,depthScale(ASTRONAUT_BACK_Z));
    const z=10-8*depth;
    root.current.position.set(
      (m.x+Math.sin(t*.55)*.035)*depth,
      (m.y+Math.sin(t*.43)*.025)*depth,z);
    const pose=attitude.update(m,dt,engine.paused);
    root.current.rotation.set(pose.pitch,pose.yaw,pose.roll,'YXZ');
    root.current.scale.setScalar(1.1);
    swimmer.update(root.current,{...m,depthScale:depth});
    swimmer.fitScreenHeight(root.current,m,engine.paused?0:Math.min(dt,.05));
    const center=worldToScreen(root.current.position);
    const extents=swimmer.screenExtents;
    if (extents) {
      const leadX=m.vx*1.35, leadY=m.vy*1.35, padding=.10+near*.10;
      const suit=m.height*ASTRONAUT_CLEARANCE_RATIO;
      screenBounds.current={
        left:center.x+extents.left+Math.min(0,leadX)-padding,
        right:center.x+extents.right+Math.max(0,leadX)+padding,
        bottom:center.y+extents.bottom+Math.min(0,leadY)-padding,
        top:center.y+extents.top+Math.max(0,leadY)+padding,
        // A distant astronaut can cross in front without disrupting an eclipse.
        planetClearance:m.height>ASTRONAUT_PLANET_YIELD_HEIGHT ? {
          left:center.x+Math.min(-suit,extents.left-.04),
          right:center.x+Math.max(suit,extents.right+.04),
          bottom:center.y+extents.bottom-.08,top:center.y+extents.top+.08,
        } : null,
      };
    }
    root.current.userData.focusTarget=swimmer.bones.get("head")?.bone;
    root.current.userData.focusFeet=[swimmer.bones.get("footL")?.bone,swimmer.bones.get("footR")?.bone];
    root.current.userData.focusNear=near;
    root.current.userData.astronaut={targetId:m.targetId,trackingSeconds:m.attention,apparentHeight:m.height,
      phase:m.phase,waving:m.wave>.15,pointing:m.point>.15};
  }, -.2);
  useEffect(()=>()=>{screenBounds.current=null;},[screenBounds]);
  return <><group ref={root} name="SwimmingAstronaut"><primitive object={model}/></group><AstronautVapor root={root} motion={motion} engine={engine}/></>;
}
export function Astronaut({engine,screenBounds,planets}) {
  return <Suspense fallback={null}><AstronautModel engine={engine} screenBounds={screenBounds} planets={planets}/></Suspense>;
}

// The bodies are true opaque spheres. Only the surrounding corona uses a billboard.
const eclipseVertex = `varying vec2 vUv;
void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const eclipseProjection = `
uniform float uFlattenPerspective;
vec4 globeClipPosition(vec4 viewPosition) {
 vec4 clip=projectionMatrix*viewPosition;
 if(uFlattenPerspective>0.){
   // The globe uses its centre depth for framing and its surface depth for occlusion.
   float centerW=(projectionMatrix*modelViewMatrix[3]).w;
   clip.xy*=mix(1.,clip.w/centerW,uFlattenPerspective);
 }
 return clip;
}
vec3 globeView(vec3 viewPosition) {
 return mix(normalize(-viewPosition),vec3(0.,0.,1.),uFlattenPerspective);
}
`;
export const planetVertex = `
${eclipseProjection}
varying vec3 vGlobe,vView;
varying mat3 vViewRotation;
void main(){
 vGlobe=position;
 vViewRotation=mat3(normalize(modelViewMatrix[0].xyz),normalize(modelViewMatrix[1].xyz),normalize(modelViewMatrix[2].xyz));
 vec4 mv=modelViewMatrix*vec4(position,1.);vView=globeView(mv.xyz);gl_Position=globeClipPosition(mv);
}`;
export const planetFragment = `
uniform sampler2D uSites;
uniform float uDepthSoftness;
varying vec3 vGlobe,vView;
varying mat3 vViewRotation;
vec2 crackField(vec3 globe,out vec3 gradient){
 vec3 point=globe*4.4,cell=floor(point);
 float first=100.,second=100.,rock=0.;
 vec3 closest=vec3(0.),runnerUp=vec3(0.);
 for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
   vec3 site=cell+vec3(float(x),float(y),float(z));
   vec3 index=site+6.;
   vec2 uv=(vec2(index.x+index.y*13.,index.z)+.5)/vec2(169.,13.);
   vec3 jitter=texture2D(uSites,uv).rgb;
   vec3 delta=site+jitter-point;
   float d=dot(delta,delta);
   if(d<first){second=first;runnerUp=closest;first=d;closest=delta;rock=jitter.x;}
   else if(d<second){second=d;runnerUp=delta;}
 }
 gradient=4.4*(closest*inversesqrt(max(first,1e-6))-runnerUp*inversesqrt(max(second,1e-6)));
 return vec2(sqrt(second)-sqrt(first),rock);
}
void main(){
 vec3 globe=normalize(vGlobe),view=normalize(vView),slope;
 vec2 field=crackField(globe,slope);
 float edge=field.x,rock=mix(.5,field.y,smoothstep(.022,.215,edge));
 // Shade the rounded bevel from the continuous field instead of the mesh normals.
 float bevel=clamp((edge-.022)/.193,0.,1.);
 float heightSlope=(.033+field.y*.032)*30.*bevel*bevel*(1.-bevel)*(1.-bevel)/.193;
 vec3 tangentSlope=slope-globe*dot(globe,slope);
 vec3 normal=normalize(vViewRotation*(globe-tangentSlope*heightSlope*.78));
 vec3 key=normalize(mat3(viewMatrix)*vec3(-.6,.85,.6));
 float diffuse=max(0.,dot(normal,key)),rim=pow(1.-max(0.,dot(normal,view)),3.);
 // Focus on the near face and soften the fissures as the globe curves away.
 float defocus=uDepthSoftness*(1.-smoothstep(.18,.86,dot(vViewRotation*globe,view)));
 float aa=max(fwidth(edge),.004)+defocus*.023;
 float fissure=(1.-smoothstep(.025-aa,.075+aa,edge))*(1.-defocus*.17);
 float bevelGlow=exp(-edge*24.);
 // Attenuate texture frequencies smaller than a screen pixel. Unfiltered grain
 // flickers as the raised plates rotate and bloom magnifies those highlights.
 vec3 grainPhase=globe*vec3(170.,193.,157.);
 vec3 footprint=fwidth(grainPhase);
 vec3 grainWave=sin(grainPhase)*exp(-.5*footprint*footprint);
 float grain=.5+.5*grainWave.x*grainWave.y*grainWave.z;
 vec3 crust=mix(vec3(.006,.008,.018),vec3(.045,.028,.085),rock);
 crust*=.24+diffuse*1.5;crust+=vec3(.15,.11,.33)*pow(diffuse,5.)*.5;
 crust*=.925+(grain-.5)*.15*(1.-defocus*.84);
 float gradient=clamp(globe.x*.38+globe.y*.28+.5,0.,1.);
 vec3 lava=mix(vec3(.18,.06,1.),vec3(1.,.025,.3),smoothstep(0.,.55,gradient));
 lava=mix(lava,vec3(1.,.42,.025),smoothstep(.4,1.,gradient));
 float core=1.-smoothstep(max(0.,.006-aa),.028+aa,edge);
 lava=mix(lava,lava+vec3(.8,.45,.15),core*.55);
 lava*=1.7; // Constant emission: rotation should not introduce rhythmic brightness pulses.
 vec3 color=mix(crust,lava,fissure)+lava*bevelGlow*.12;
 color+=vec3(.15,.17,.5)*rim*(.15+diffuse*.55);
 gl_FragColor=vec4(color,1.);
}`;
export const moonVertex = `
${eclipseProjection}
varying vec3 vNormal,vView;
varying vec2 vMoonUv;
void main(){
 vNormal=normalize(normalMatrix*normal);
 vMoonUv=uv;
 vec4 mv=modelViewMatrix*vec4(position,1.);
 vView=globeView(mv.xyz);
 gl_Position=globeClipPosition(mv);
}`;
export const moonFragment = `
uniform float uSunOffset;
uniform sampler2D uMoonHeight;
varying vec3 vNormal,vView;
varying vec2 vMoonUv;
void main(){
 vec3 sphereNormal=normalize(vNormal);
 vec3 view=normalize(vView);
 vec3 dx=dFdx(sphereNormal),dy=dFdy(sphereNormal);
 vec3 tx=cross(dy,sphereNormal),ty=cross(sphereNormal,dx);
 float det=dot(dx,tx);
 float height=texture2D(uMoonHeight,vMoonUv).r;
 vec3 relief=(dFdx(height)*tx+dFdy(height)*ty)*sign(det)*.085/max(abs(det),1.e-8);
 relief*=min(1.,.48/max(length(relief),.0001));
 float edgeFacing=max(0.,dot(sphereNormal,view));
 vec3 normal=normalize(sphereNormal-relief*smoothstep(.02,.25,edgeFacing));
 float facing=mix(edgeFacing,max(0.,dot(normal,view)),.38);
 float rim=pow(1.-facing,4.);
 vec3 key=normalize(vec3(uSunOffset,.72,.10));
 float litSide=smoothstep(-.35,.65,dot(normal,key));
 vec3 cool=vec3(.20,.30,.65);
 vec3 warm=vec3(.66,.37,.57);
 float warmSide=.45+.30*normal.x*uSunOffset;
 vec3 color=mix(cool,warm,warmSide)*(rim*(.10+.85*litSide)+.035*litSide);
 gl_FragColor=vec4(color,1.);
}`;
const eclipseFragment = `
uniform float time;
uniform float uLockStrength;
uniform vec2 uWall,uSun,uMoon;
uniform float uRadius;
varying vec2 vUv;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
void main(){
 vec2 p=((vUv-.5)*uWall-uSun)/uRadius*.83;
 float radius=.83;
 // Drift through both crescents, lingering around totality.
 vec2 center=(uMoon-uSun)/uRadius*.83;
 float offset=length(center);
 float r=length(p), m=length(p-center);
 float aa=max(fwidth(r),.001);
 float disc=1.-smoothstep(radius-aa,radius+aa,r);
 float mask=1.-smoothstep(.855-aa,.855+aa,m);
 float visible=disc*(1.-mask);
 if(r>radius+1.3 && m>.855+aa)discard;
 float alignment=1.-smoothstep(.03,.65,abs(offset));
 float angle=atan(p.y,p.x);
 vec3 blue=vec3(.12,.30,.95), red=vec3(.90,.045,.16);
 vec3 tint=mix(blue,red,smoothstep(-.8,.8,p.x));
 // Angular noise stretches the corona outward into soft, irregular streamers.
 float rays=noise(vec2(cos(angle)*8.,sin(angle)*8.)+time*.018);
 rays=.55*rays+.3*noise(vec2(angle*31.,r*2.-time*.03));
 float ripple=uLockStrength*(.014*sin(angle*19.-time*2.1)+.009*sin(angle*33.+time*1.45));
 float outside=max(0.,r-radius-ripple);
 float corona=exp(-outside*(7.+rays*9.))*(.18+rays*.65);
 corona*=smoothstep(radius-.008,radius+.014,r)*(1.-mask);
 float rim=exp(-abs(r-radius)*150.)*(1.-mask*.94);
 float beads=pow(.5+.5*sin(angle*47.+noise(p*35.)*3.),12.);
 float contact=exp(-abs(m-.855)*95.)*exp(-abs(r-radius)*80.);
 float diamond=contact*(1.-alignment)*2.;
 vec3 light=tint*corona*(.14+alignment*2.8+uLockStrength*1.6);
 light+=mix(tint,vec3(.8,.85,1.),.6)*(rim*(.08+alignment*1.7)+diamond);
 light+=red*beads*rim*alignment*.38;
 vec3 color=light;
 // Opaque black silhouettes remove the stars behind both bodies, with a soft halo outside.
 float haloAlpha=clamp(max(light.r,max(light.g,light.b))*2.,0.,1.);
 float alpha=haloAlpha;
 
 if(alpha<.001)discard;
 gl_FragColor=vec4(color/max(alpha,.001),alpha);
}`;
function EclipseBodies({ engine, plate, astronautBounds, planets }) {
  const group=useRef(),corona=useRef(),sun=useRef(),moon=useRef();
  const moonHeight=useLoader(THREE.TextureLoader,`${import.meta.env.BASE_URL}textures/moon-height.jpg`);
  const motion=useMemo(()=>new EclipseMotion(),[]);
  const uniforms=useMemo(()=>({time:{value:0},uLockStrength:{value:0},uWall:{value:new THREE.Vector2()},
    uSun:{value:new THREE.Vector2()},uMoon:{value:new THREE.Vector2()},uRadius:{value:1}}),[]);
  const planetGeometry=useMemo(()=>lavaPlanetGeometry(),[]);
  useEffect(()=>()=>planetGeometry.dispose(),[planetGeometry]);
  const flattenPerspective = plate ? 0 : .94;
  const planetUniforms=useMemo(()=>({uSites:{value:lavaPlanetSiteTexture()},
    uDepthSoftness:{value:plate ? 0 : 1},
    uFlattenPerspective:{value:flattenPerspective}}),[flattenPerspective]);
  const moonUniforms=useMemo(()=>({uSunOffset:{value:0},uMoonHeight:{value:moonHeight},
    uFlattenPerspective:{value:flattenPerspective}}),[moonHeight,flattenPerspective]);
  useFrame((_,dt)=>{
    const { width, height } = engine.wall;
    let sunCenter, moonCenter, radius, time, lock=0;
    if (plate) {
      time = engine.skyTime;
      const { sun: cracked, moon: silhouette } = widePulseMoons(time, plate);
      const pixel = height / plate.height;
      sunCenter = { x: (cracked.x - plate.width / 2) * pixel, y: (plate.height / 2 - cracked.y) * pixel };
      moonCenter = { x: (silhouette.x - plate.width / 2) * pixel, y: (plate.height / 2 - silhouette.y) * pixel };
      radius = cracked.radius * pixel;
      const orbit = time * 2 * Math.PI / plate.pulseSweep.loopSeconds;
      sun.current.rotation.set(.23 + Math.sin(orbit * 2) * .08, orbit * (plate.wallPanels ? 1 : 3), .38, 'ZXY');
      moon.current.rotation.set(.12 * Math.sin(orbit), plate.wallPanels ? .25 * Math.sin(orbit) : orbit, .15 * Math.cos(orbit * 2));
    } else {
      const framing = engine.source === 'kinect' ? engine.kinectOutputFraming : null;
      const m = motion.update(engine.people, engine.wall, dt, engine.paused, framing, astronautBounds?.current?.planetClearance);
      lock = m.lock;
      const centerX = (m.sun.x + m.moon.x) * .5;
      sunCenter = { x: THREE.MathUtils.lerp(m.sun.x, centerX, lock), y: m.sun.y };
      moonCenter = { x: THREE.MathUtils.lerp(m.moon.x, centerX, lock), y: m.moon.y };
      radius = height * ECLIPSE_RADIUS_FRACTION;
      planets.current = [{ x:sunCenter.x, radius:radius*1.16 }, { x:moonCenter.x, radius:radius*1.16 }];
      time = m.time;
      // Angular velocity gently ramps up from rest.
      const spin = time - 2 * (1 - Math.exp(-time / 2));
      sun.current.rotation.set(.23, spin * .17, .38, 'ZXY');
      moon.current.rotation.set(spin * .009, spin * .012, 0);
      sun.current.userData.eclipse = { controlled: m.controlled, alignment: m.alignment, lock };
    }
    // Match the raised crust, rather than the old unit-sphere silhouette.
    const outerRadius=radius*1.08;
    const sunRadius = radius * depthScale(0);
    const moonRadius = outerRadius * (.855 / .83) * depthScale(.6);
    if (!plate) {
      // Scale about the camera to keep the eclipse framing and put both surfaces
      // behind the astronaut, including its limbs at the end of a retreat.
      const front = Math.max(sunRadius * 1.065, .6 + moonRadius);
      const scale = (CAMERA_Z - ASTRONAUT_BACK_Z + 2) / (CAMERA_Z - front);
      group.current.position.z = CAMERA_Z * (1 - scale);
      group.current.scale.setScalar(scale);
    }
    const coronaUniforms = corona.current.material.uniforms;
    coronaUniforms.time.value = time;
    coronaUniforms.uLockStrength.value = lock;
    coronaUniforms.uWall.value.set(width, height);
    coronaUniforms.uSun.value.set(sunCenter.x, sunCenter.y);
    coronaUniforms.uMoon.value.set(moonCenter.x, moonCenter.y);
    coronaUniforms.uRadius.value = outerRadius;
    corona.current.scale.set(width * depthScale(-.5), height * depthScale(-.5), 1);
    screenToWorld(sunCenter,0,sun.current.position);
    screenToWorld(moonCenter,.6,moon.current.position);
    sun.current.scale.setScalar(sunRadius);
    moon.current.scale.setScalar(moonRadius);
    moon.current.material.uniforms.uSunOffset.value = Math.tanh((sunCenter.x - moonCenter.x) / (radius * 2));
  }, -.15);
  useEffect(()=>()=>{planets.current=[];},[planets]);
  return <group ref={group} name="PoseControlledEclipse">
    <mesh ref={sun} name="CrustedGasPlanet" geometry={planetGeometry}>
      <shaderMaterial vertexShader={planetVertex} fragmentShader={planetFragment}
        uniforms={planetUniforms} toneMapped={false}/>
    </mesh>
    <mesh ref={moon} name="EclipseSilhouette">
      <sphereGeometry args={[1,96,64]}/>
      <shaderMaterial vertexShader={moonVertex} fragmentShader={moonFragment}
        uniforms={moonUniforms} toneMapped={false}/>
    </mesh>
    <mesh ref={corona} position={[0,0,-.5]} name="EclipseCorona">
      <planeGeometry args={[1,1]}/>
      <shaderMaterial vertexShader={eclipseVertex} fragmentShader={eclipseFragment}
        uniforms={uniforms} transparent depthWrite={false} toneMapped={false}/>
    </mesh>
  </group>;
}
export function Eclipse({ engine, plate, astronautBounds, planets }) {
  return <Suspense fallback={null}><EclipseBodies engine={engine} plate={plate} astronautBounds={astronautBounds} planets={planets}/></Suspense>;
}
export function BlushObjects({ engine }) {
  const { camera } = useThree();
  useFrame(() => {
    camera.fov = verticalFov(engine.wall.height);
    camera.aspect = engine.wall.width / engine.wall.height;
    camera.updateProjectionMatrix();
  }, -1.8);
  return null;
}
