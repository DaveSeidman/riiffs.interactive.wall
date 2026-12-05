import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { depthScale } from './scene-space.js';
import { WALL_OUTPUT_HEIGHT, WALL_OUTPUT_WIDTH } from './wall-output.js';
import { BubbleMotion } from './bubble-motion.js';

// Fruit rides the guest-driven streams, then settles when the room clears.
const RASPBERRY_COLORS=['#79204c','#922455','#6b1745','#852458','#a02e5e','#742052','#8e1c49','#81284e','#a83961'];
const BLACKBERRY_COLORS=['#1d0e26','#271432','#170f21','#311631','#20112d','#291531','#190d22'];

export function Raspberry({ blackberry = false }) {
  const drupelets=useMemo(()=>{
    const points=[];
    for(let row=0;row<7;row++) {
      const y=blackberry ? -.46+row*.145 : -.39+row*.12;
      // A small rounded tip widens towards the shoulder, then closes at the crown.
      const profile=(blackberry ? [.10,.18,.252,.295,.31,.286,.207] : [.105,.19,.265,.315,.34,.30,.22])[row];
      const count=[4,7,9,10,11,10,8][row];
      for(let i=0;i<count;i++) {
        const a=2*Math.PI*(i/count+(row%2)*.047);
        const variation=Math.sin(i*7.1+row*11.3);
        const radius=profile*(1+.025*variation);
        points.push({p:[radius*Math.cos(a),y+.005*Math.cos(i*4.7+row),radius*Math.sin(a)],
          size:.112+(blackberry?.012:.006)*Math.sin(i*3.3+row*5.1), tilt:.05*Math.sin(i*2.7+row)});
      }
    }
    return points;
  },[blackberry]);
  const colors=blackberry ? BLACKBERRY_COLORS : RASPBERRY_COLORS;
  return <group>
    <mesh scale={blackberry ? [.28,.49,.28] : [.30,.43,.30]}><sphereGeometry args={[1,20,16]}/><meshStandardMaterial color={blackberry?'#110b18':'#4a103d'} emissive="#300929" emissiveIntensity={blackberry?.08:.22} roughness={.48}/></mesh>
    {drupelets.map(({p,size,tilt},i)=><mesh key={i} position={p} rotation={[tilt,0,-tilt*.7]} scale={[size*1.05,size*(.92+.12*Math.sin(i*1.7)),size]}>
      <sphereGeometry args={[1,12,10]}/><meshPhysicalMaterial color={colors[(i*(blackberry?5:7)+Math.floor(i/5))%colors.length]} roughness={blackberry?.26:.38} clearcoat={blackberry?.42:.25} emissive={blackberry?'#180b29':'#480b3b'} emissiveIntensity={blackberry?.16:.3}/>
    </mesh>)}
  </group>;
}
// Temporary art direction toggle for both bubble effects.
const SHOW_BLUSH_BUBBLES = false;
const MAX_BUBBLES=300;
const BERRY_SCALES=[1.9,2,2.1,1.95,2.05];
const BLACKBERRY_SLOTS = new Set([0, 3]);

// A scene-color sample bends the background through each irregular water bubble.
const bubbleVertex=`
 varying vec2 vUv; varying float vSeed;
 void main(){ vUv=uv; vSeed=instanceMatrix[3].x+instanceMatrix[3].y;
  gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.); }
`;
const bubbleFragment=`
 varying vec2 vUv; varying float vSeed;
 uniform sampler2D background; uniform vec2 resolution;
 void main(){
  vec2 p=vUv*2.-1.; float angle=atan(p.y,p.x);
  float shape=1.+.055*sin(angle*3.+vSeed*13.)+.025*sin(angle*5.-vSeed*7.);
  float r=length(p)/shape;
  float edge=1.-smoothstep(.94,1.,r);
  float rim=pow(smoothstep(.55,1.,r),3.);
  float shine=exp(-45.*dot(p-vec2(-.34,.42),p-vec2(-.34,.42)));
  float glint=exp(-90.*dot(p-vec2(.35,-.40),p-vec2(.35,-.40)));
  // UV derivatives recover the projected bubble size, so refraction scales with perspective.
  vec2 screenUV=gl_FragCoord.xy/resolution;
  vec2 projectedSize=1.0/max(fwidth(vUv),vec2(.0001))/resolution;
  vec2 offset=-p*projectedSize*.22*sqrt(max(0.,1.-min(r*r,1.)));
  vec3 refracted=texture2D(background,clamp(screenUV+offset,vec2(.001),vec2(.999))).rgb;
  vec3 tint=mix(vec3(.64,.81,.94),vec3(1.,.83,.95),.5+.5*sin(angle*2.+vSeed));
  vec3 color=refracted+tint*rim*.28+vec3(1.)*shine*.8+vec3(.7,.85,1.)*glint*.35;
  gl_FragColor=vec4(color,edge*.9);
 }
`;

export default function BlushFruit({engine}) {
  const fruit=useRef([]),bubbles=useRef();
  const motion=useMemo(()=>new BubbleMotion(),[]);
  const dummy=useMemo(()=>new THREE.Object3D(),[]);
  const surfaceBubbles=useMemo(()=>Array.from({length:20},(_,i)=>({
    stream:Math.floor(i/4), phase:(i%4)*1.17, age:(i%4)*.85, detached:false,
    anchor:new THREE.Vector3(), local:new THREE.Vector3(),
  })),[]);
  const material=useMemo(()=>new THREE.ShaderMaterial({vertexShader:bubbleVertex,fragmentShader:bubbleFragment,
    transparent:true,depthWrite:false,depthTest:false,side:THREE.DoubleSide,
    uniforms:{background:{value:null},resolution:{value:new THREE.Vector2(WALL_OUTPUT_WIDTH,WALL_OUTPUT_HEIGHT)}}}),[]);
  React.useEffect(()=>()=>material.dispose(),[material]);
  useFrame((_,delta)=>{
    motion.update(engine.people,engine.wall,delta,engine.paused);
    const t=motion.time, wall=engine.wall;
    for(let i=0;i<motion.streams.length;i++) {
      const stream=motion.streams[i];
      const z=-4-i*1.6, depth=depthScale(z);
      const object=fruit.current[i];
      object.position.set((stream.berryX??0)*depth,(stream.berryX===null?-.66*wall.height:stream.berryY)*depth,z);
      object.rotation.set(t*.12+i,t*.16+i*.7,t*.09+.12*Math.sin(t*.7+i)-stream.vx*.55);
      object.scale.setScalar(.22);
    }
    const mesh=bubbles.current;
    if(!mesh)return;
    let count=Math.min(MAX_BUBBLES,motion.bubbles.length);
    for(let i=0;i<count;i++){
      const b=motion.bubbles[i], progress=b.age/b.life, depth=depthScale(-3.8);
      dummy.position.set(b.x*wall.width*depth,
        (-.58+progress*1.2*b.speed)*wall.height*depth,-3.8);
      const fade=Math.min(1,b.age/.22,(b.life-b.age)/.3);
      const size=b.size*wall.height*depth*Math.max(0,fade);
      dummy.scale.set(size*b.aspect,size/b.aspect,1);dummy.rotation.z=.15*Math.sin(b.age*2+b.phase);
      dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
    }
    // Tiny bubbles trace the berry surface before becoming independent rising bubbles.
    for(const bubble of surfaceBubbles){
      const stream=motion.streams[bubble.stream], object=fruit.current[bubble.stream];
      if(stream.lift<.06){bubble.detached=false;continue;}
      if(!engine.paused)bubble.age+=Math.min(delta,.05);
      const cycle=4.8;
      if(bubble.age>=cycle){bubble.age-=cycle;bubble.detached=false;}
      const travel=Math.min(1,bubble.age/3.3);
      const y=-.32+travel*.65;
      const radius=.28+.055*Math.sin(Math.PI*travel);
      const angle=bubble.phase+travel*1.5;
      bubble.local.set(Math.sin(angle)*radius,y,Math.cos(angle)*radius);
      // The fruit's local mesh has its own scale, followed by the animated group scale.
      const berryScale=BERRY_SCALES[bubble.stream]*.22;
      bubble.local.multiplyScalar(berryScale).applyEuler(object.rotation).add(object.position);
      if(bubble.age>=3.3 && !bubble.detached){bubble.anchor.copy(bubble.local);bubble.detached=true;}
      const p=bubble.detached?bubble.anchor:bubble.local;
      const rise=bubble.detached?(bubble.age-3.3)*.13*depthScale(object.position.z):0;
      dummy.position.set(p.x,p.y+rise,p.z+.04);
      const fade=Math.min(1,bubble.age/.3,(cycle-bubble.age)/.4,stream.lift*3);
      const growth=bubble.detached?1+(bubble.age-3.3)*.45:1;
      const size=.012*depthScale(object.position.z)*growth*Math.max(0,fade);
      dummy.scale.set(size*1.05,size*.94,1);dummy.rotation.z=bubble.phase;
      dummy.updateMatrix();if(count<MAX_BUBBLES)mesh.setMatrixAt(count++,dummy.matrix);
    }
    mesh.count=count;mesh.instanceMatrix.needsUpdate=true;
  });
  return <group name="BlushFruit">
    <ambientLight intensity={.8}/><directionalLight position={[-4,5,8]} intensity={2.1} color="#fff1f5"/>
    {BERRY_SCALES.map((scale,i)=>{
      const blackberry = BLACKBERRY_SLOTS.has(i);
      return <group key={i} ref={o=>{fruit.current[i]=o;}}>
        <group scale={scale} name={blackberry ? 'BlushBlackberry' : 'BlushRaspberry'}><Raspberry blackberry={blackberry}/></group>
      </group>;
    })}
    {SHOW_BLUSH_BUBBLES && <instancedMesh name="BlushBubbles" ref={bubbles} args={[null,null,MAX_BUBBLES]} frustumCulled={false} renderOrder={10}>
      <planeGeometry args={[2,2]}/><primitive object={material} attach="material"/>
    </instancedMesh>}
  </group>;
}
