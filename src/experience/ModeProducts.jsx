import React,{Suspense,useMemo,useRef,useEffect,useState} from 'react';
import {useLoader,useFrame,useThree} from '@react-three/fiber';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {ProductBottle} from './InteractionScene.jsx';
import {conformBottleLabels,prepareBlushBottleMaterials,prepareBottleMaterials} from './bottle-materials.js';
import {QuietBranding} from './quiet-branding.js';
import {ProductFloor,PRODUCT_FLOOR_FRACTION} from './product-floor.js';
import {blushBottleFraming,CAMERA_Z,depthScale,screenToWorld} from './scene-space.js';
import {bodyWallDistance,projectJoint} from './body.js';
import {smoothMotion} from './smooth-motion.js';
import {applyBottleReflections,createBlushReflections} from './blush-reflections.js';
import {wideWallBottle} from './wall-render.js';
import {advanceHeroBottleTilt,heroBottleWobble} from './hero-bottle-motion.js';
import {productsVisible} from './interactions.js';
import {MAX_LIVE_BOTTLES} from './visitor-bottle-motion.js';
import {WALL_TOP_SAFE_FRACTION} from './wall-output.js';

const LIVE_HERO_SCALE = .92;
const LIVE_HERO_TOP_FRACTION = WALL_TOP_SAFE_FRACTION + .035;

function fadeHero(model,opacity){
 model.traverse(o=>{if(o.isMesh)for(const mat of [o.material].flat()){
  mat.opacity=mat.userData.heroOpacity*opacity;
  if(mat.userData.heroCapture){
   // Alpha hashing fades the core while keeping it visible in the opaque refraction pass.
   const fading=opacity<.999;
   if(mat.alphaHash!==fading){mat.alphaHash=fading;mat.needsUpdate=true;}
  }else{
   mat.depthWrite=mat.userData.heroDepthWrite&&opacity>.99;
  }
 }});
}

function useDisplayBottle(mode, height, reflectionMap, crispGlass = false){
 const gltf=useLoader(GLTFLoader,`${import.meta.env.BASE_URL}models/products/product-0${mode==='pulse'?1:2}.glb`);
 const model=useMemo(()=>{
  const clone=gltf.scene.clone(true);
  clone.traverse(o=>{if(o.isMesh)o.material=Array.isArray(o.material)?o.material.map(m=>m.clone()):o.material.clone();});
  prepareBottleMaterials(clone,mode);
  conformBottleLabels(clone);
  if(mode==='blush')prepareBlushBottleMaterials(clone);
  const box=new THREE.Box3().setFromObject(clone),center=box.getCenter(new THREE.Vector3());
  const scale=height/box.getSize(new THREE.Vector3()).y;
  clone.scale.setScalar(scale);clone.position.copy(center).multiplyScalar(-scale);
  clone.traverse(o=>{if(o.isMesh)for(const m of [o.material].flat()){
   m.userData.heroOpacity=m.opacity;m.userData.heroDepthWrite=m.depthWrite;
   m.userData.heroCapture=['liquid','shimmer'].includes(o.userData.role);
   m.transparent=!m.userData.heroCapture;
   if (crispGlass && o.userData.role === 'glass' && m.transmission > 0) {
     // Cut transmission mip blur and normal distortion on the small bottles.
     m.roughness = mode === 'blush' ? .025 : .035;
     m.clearcoatRoughness = .035;
     m.normalScale.multiplyScalar(.5);
     m.clearcoatNormalScale.multiplyScalar(.5);
   }
  }});
  return clone;
 },[gltf,mode,height,crispGlass]);
 useEffect(()=>{
  if(reflectionMap)applyBottleReflections(model,reflectionMap);
 },[model,reflectionMap]);
 useEffect(()=>()=>model.traverse(o=>{
  if(!o.isMesh)return;
  if(o.geometry.userData.bottleGeometryCopy)o.geometry.dispose();
  for(const m of [o.material].flat())m.dispose();
 }),[model]);
 return model;
}

function VisitorBottle({ engine, mode, index, reflectionMap, astronautBounds }) {
 const root = useRef();
 const rotation = useRef({pitch:.12,yaw:-.15,roll:0,clearance:1});
 const model = useDisplayBottle(mode, .35, reflectionMap, true);
 const floor = useMemo(() => new ProductFloor(), []);
 useFrame((_,delta) => {
   const slots = engine.visitorBottles.slots;
   const bottle = slots[index];
   const object = root.current;
   object.visible = productsVisible(engine.interactions.config.scene) && (bottle?.opacity ?? 0) > .002;
   if (!object.visible) {
     object.userData.slot = null;
     return;
   }
   const t = engine.time;
   const dt = engine.paused ? 0 : Math.min(delta,.05);
   const pose = rotation.current;
   let neighbor = -1, nearest = .85;
   slots.forEach((other, otherIndex)=>{
     if(!other || otherIndex===index || other.opacity<.1)return;
     const distance=Math.hypot(other.x-bottle.x,other.y-bottle.y);
     if(distance<nearest){nearest=distance;neighbor=otherIndex;}
   });
   const phase=index*2.399963+bottle.id*.41;
   const contrast=neighbor<0?0:(index<neighbor?-1:1)*(1-nearest/.85);
   smoothMotion(pose,'pitch',.12+.12*Math.sin(t*.64+phase)-.06*contrast,dt,3.5);
   smoothMotion(pose,'yaw',-.13+.20*Math.sin(t*.36+phase)+.24*contrast,dt,3.5);
   smoothMotion(pose,'roll',.11*Math.cos(t*.46+phase)+.11*contrast,dt,3.5);
   const z = 2.5;
   screenToWorld({ x: bottle.x, y: bottle.y + .026 * Math.sin(t * 1.3 + index) }, z, object.position);
   object.scale.setScalar(depthScale(z));
   const yaw = Math.atan2(-object.position.x, CAMERA_Z - z);
   object.rotation.set(pose.pitch,yaw+pose.yaw,pose.roll,'YXZ');
   floor.apply(object, engine.wall.height);
   const y=object.position.y/depthScale(z);
   const bounds=astronautBounds?.current;
   const gap=bounds?Math.max(bounds.left-bottle.x,bottle.x-bounds.right,bounds.bottom-y,y-bounds.top):Infinity;
   smoothMotion(pose,'clearance',THREE.MathUtils.smoothstep(gap,-.05,.14),dt,8);
   object.visible = bottle.opacity*pose.clearance>.002;
   object.userData.slot = object.visible ? { x: bottle.x, y, hw: .14, hh: .19 } : null;
   bottle.displayPosition = object.position;
   bottle.displayOpacity = bottle.opacity*pose.clearance;
   fadeHero(model, bottle.displayOpacity);
 }, -.55);
 return <group ref={root} name="VisitorBottle" visible={false} userData={{productFloor:true}}>
   <primitive object={model}/>
 </group>;
}

function Hero({engine,mode,reflectionMap,extra=0,plate,astronautBounds}){
 const {scene}=useThree(),root=useRef(),pose=useRef(),title=useRef();
 const floor=useMemo(()=>new ProductFloor(LIVE_HERO_TOP_FRACTION),[]);
 const model=useDisplayBottle(mode,(extra ? .62 : .88)*(plate ? 1 : LIVE_HERO_SCALE),reflectionMap);
 const label=useMemo(()=>{
  if(extra||plate)return null;
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=180;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.textAlign='center';
  ctx.font='500 54px Arial';ctx.fillText(`LUNAR ${mode.toUpperCase()}`,512,77);
  ctx.font='23px Arial';ctx.fillText('EXTRAIT DE PARFUM',512,131);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;return texture;
 },[mode,extra,plate]);
 useEffect(()=>()=>label?.dispose(),[label]);
 const state=useMemo(()=>new QuietBranding({
  hw:extra ? .34 : .54,
  hh:extra ? .38 : .64,
  alternate:!extra,
  centerVertical:mode==='blush',
  bottomFraction:PRODUCT_FLOOR_FRACTION,
  columns:[.09,.13,.16,.23,.30,.37,.43,.57,.63,.70,.77,.84,.87,.91],
  fadeIn:extra ? 1.65 : 2.0,
  ...(extra && {wait:.8,cooldown:2.5}),
 }),[extra,mode]);
 const temp=useMemo(()=>({
  p:new THREE.Vector3(),s:new THREE.Vector3(),hold:0,last:null,presence:extra?0:1,
  side:mode==="pulse"?1:-1,appearance:0,poseAge:0,tilt:{pitch:0,yaw:0,roll:0},
 }),[extra,mode]);
 const phase=mode==='blush' ? 2.6 : .8;
 useFrame((_,delta)=>{
  if(plate){
   const bottle=wideWallBottle(engine.skyTime,plate.wideLayout,mode);
   root.current.visible=!!bottle?.opacity;
   if(!bottle?.opacity)return;
   const pixel=engine.wall.height/plate.height;
   const position=root.current.position;
   screenToWorld({x:(bottle.x-plate.width/2)*pixel,y:(plate.height/2-bottle.y)*pixel},3,position);
   root.current.scale.setScalar(plate.height*.49*pixel*depthScale(3)/.88);
   const viewerYaw=Math.atan2(-position.x,CAMERA_Z-position.z);
   const pitch=mode==='blush' ? .16 : -.10;
   const wobble=heroBottleWobble(phase+bottle.start*.34,bottle.age);
   pose.current.rotation.set(pitch+wobble.pitch,viewerYaw-.24+wobble.yaw,-.06+wobble.roll,'YXZ');
   fadeHero(model,bottle.opacity);
   return;
  }
  const dt=engine.paused?0:Math.min(delta,.05);
  const closeGuests=extra ? engine.people.filter(person=>bodyWallDistance(person,engine.wall)<Math.min(2.2,engine.wall.far)).length : 0;
  const visitors = engine.visitorBottles.slots.filter(Boolean).length;
  if(extra)smoothMotion(temp,"presence",Number(closeGuests>extra),dt,4);
  if (visitors + extra >= MAX_LIVE_BOTTLES) {
   state.alpha=0;
   root.current.visible=false;root.current.userData.slot=null;return;
  }
  if(extra && temp.presence<.002 && closeGuests<=extra){
   root.current.visible=false;root.current.userData.slot=null;return;
  }
  const obstacles=[];
  const astronaut=astronautBounds?.current;
  if(astronaut)obstacles.push({x:(astronaut.left+astronaut.right)*.5,y:(astronaut.top+astronaut.bottom)*.5,
   hw:(astronaut.right-astronaut.left)*.5,hh:(astronaut.top-astronaut.bottom)*.5});
  for(const person of engine.people){
   const points=person.joints.filter(j=>j?.p3&&j.vis>.4).map(j=>projectJoint(j.p3,engine.wall));
   if(points.length){const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    obstacles.push({x:(Math.min(...xs)+Math.max(...xs))/2,y:(Math.min(...ys)+Math.max(...ys))/2,hw:(Math.max(...xs)-Math.min(...xs))/2,hh:(Math.max(...ys)-Math.min(...ys))/2});}
  }
  scene.traverse(o=>{
   let parent=o;while(parent){if((parent.name==='PulseScene'&&mode!=='pulse')||(parent.name==='BlushScene'&&mode!=='blush'))return;parent=parent.parent;}
   if(o!==root.current&&o.userData.slot&&(o.name==='HeroProduct'||o.name==='VisitorBottle'||(o.name==='QuietBranding'&&o.visible))){
    obstacles.push(o.userData.slot);return;
   }

   if(!o.visible||!['lunar-moon','CrustedGasPlanet','EclipseSilhouette','perfume-1'].includes(o.name))return;
   o.getWorldPosition(temp.p);o.getWorldScale(temp.s);const d=depthScale(temp.p.z);if(d<=0)return;
   let hw=temp.s.x/d,hh=temp.s.y/d;
   if(o.name==='perfume-1'){hw*=.4;hh*=.65;}
   obstacles.push({x:temp.p.x/d,y:temp.p.y/d,hw,hh});
  });
  if(state.opacity>.95)temp.hold+=dt;
  // Retire a hero after a short hold, and reserve the old position until it has
  // faded completely. A new placement is chosen only while invisible.
  if(temp.hold>10 && !temp.last && state.slot){temp.last={...state.slot};temp.side*=-1;}
  root.current.userData.side=temp.side;
  if(temp.last)obstacles.push(temp.last);
  const previous=state.slot;
  const m=state.update(obstacles,engine.wall,dt,engine.paused,extra ? 0 : temp.side,true);
  if(m.slot!==previous){
   temp.hold=0;temp.last=null;temp.appearance++;temp.poseAge=0;
   temp.tilt={pitch:0,yaw:0,roll:0};
  }
  const opacity=(m.opacity??0)*temp.presence;
  root.current.visible=!!m.slot&&opacity>.002;
  root.current.userData.slot=m.slot;
  if(m.slot){
   const p=root.current.position;
   screenToWorld({x:m.slot.x,y:0},3,p);
   const framing=mode==='blush' ? blushBottleFraming(p.x,p.z,engine.wall.width) : null;
   const scale=depthScale(3)*(.97+.03*(m.opacity??0))*(framing?.sizeScale??1);
   // Reserve room for the lockup when the closer view enlarges the bottle.
   const margin=(extra ? .39 : .66)*(framing ? framing.sizeScale/framing.positionScale : 1);
   const yLimit=Math.max(0,engine.wall.height/2-margin);
   const y=Math.min(m.slot.y,yLimit)-engine.wall.height*.045;
   screenToWorld({x:m.slot.x,y:y+(mode==='blush'?0:.09)},framing?.z??3,p);
   root.current.scale.setScalar(scale);
   temp.poseAge+=dt;
   const wobble=heroBottleWobble(phase+temp.appearance*2.4+extra*1.83,temp.poseAge);
   advanceHeroBottleTilt(temp.tilt,m.slot.x,p.y/depthScale(p.z),engine.wall,engine.flowImpulses,dt);
   const pitch=mode==='blush'?.25:-.10;
   const viewerYaw=Math.atan2(-p.x,CAMERA_Z-p.z);
   pose.current.rotation.set(
    pitch+wobble.pitch+temp.tilt.pitch,
    viewerYaw-.24+wobble.yaw+temp.tilt.yaw,
    -.06+wobble.roll+temp.tilt.roll,
    'YXZ',
   );
   floor.apply(root.current,engine.wall.height);
   root.current.userData.slot={...m.slot,y:p.y/depthScale(p.z)};
  }
  fadeHero(model,opacity);
  if(title.current)title.current.material.opacity=opacity*.85;
 },-.25);
 return <group ref={root} name="HeroProduct" visible={false} userData={{productFloor:true}}>
  <group ref={pose}><primitive object={model}/></group>
  {label && <mesh ref={title} position={[0,-.53,.18]}><planeGeometry args={[.93,.164]}/>
   <meshBasicMaterial map={label} transparent opacity={0} depthWrite={false} toneMapped={false}/>
  </mesh>}
 </group>;
}
export default function ModeProducts({engine,mode,showcase=0,plate,astronautBounds}){
 const index=mode==='pulse'?0:1;
 const {gl,scene}=useThree();
 const [reflectionMap,setReflectionMap]=useState(null);
 useEffect(()=>{
  if (mode==='pulse') {
   setReflectionMap(scene.environment);
   return;
  }
  const target=createBlushReflections(gl);
  setReflectionMap(target.texture);
  return ()=>target.dispose();
 },[gl,scene,mode]);
 if(plate)return <Suspense fallback={null}><Hero engine={engine} mode={mode} plate={plate} reflectionMap={reflectionMap}/></Suspense>;
 if(showcase)return <ProductBottle engine={engine} index={0} modelIndex={index} reflectionMap={reflectionMap} showcase={showcase} name={`Lunar ${mode==='pulse'?'Pulse':'Blush'}`} color={index?'#e879b4':'#8f7afa'}/>;
 return <Suspense fallback={null}>
   {Array.from({length:MAX_LIVE_BOTTLES}, (_, index)=><VisitorBottle key={index} index={index} engine={engine} mode={mode} reflectionMap={reflectionMap} astronautBounds={astronautBounds}/>)}
   <Hero engine={engine} mode={mode} reflectionMap={reflectionMap} astronautBounds={astronautBounds}/>
   {mode==='blush' && [1,2].map(extra=><Hero key={extra} engine={engine} mode={mode} reflectionMap={reflectionMap} extra={extra}/>)}
 </Suspense>;
}
