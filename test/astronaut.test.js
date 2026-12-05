import test from 'node:test';
import assert from 'node:assert/strict';
import { AstronautMotion, ASTRONAUT_HEIGHT, ASTRONAUT_CLEARANCE_RATIO, ASTRONAUT_PLANET_YIELD_HEIGHT } from '../src/experience/astronaut-motion.js';
import { EclipseMotion, ECLIPSE_RADIUS_FRACTION } from '../src/experience/eclipse-motion.js';
import { DEFAULT_WALL, makePerson } from '../src/experience/body.js';
import { kinectOutputFraming } from '../src/kinect/render-poses.js';
const wall={...DEFAULT_WALL};
const person=(id,x)=>makePerson(id,x,.7,0,wall);
function advance(m,people,seconds,dt=1/60) { for(let i=0;i<Math.round(seconds/dt);i++)m.update(people,wall,dt); }

test('corner pursuit takes at least fifteen seconds and respects the reduced approach distance',()=>{
 const m=new AstronautMotion(), people=[person(1,-3.6)];
 advance(m,people,10);
 assert.ok(m.x>-2.5,'must not rush across the wall');
 advance(m,people,5);
 assert.ok(m.x>-3.5,'not at the corner before fifteen seconds');
 advance(m,people,19);
 assert.ok(Math.abs(m.height-ASTRONAUT_HEIGHT)<.001);
 assert.ok(m.z>4 && m.z<5);
 assert.ok(m.x<-3.3);
});
test('target lock survives reordering and brief occlusion, then releases and retreats',()=>{
 const m=new AstronautMotion();advance(m,[person(1,-1)],5);
 advance(m,[person(2,0),person(1,-1)],2);assert.equal(m.targetId,1);
 advance(m,[],1);assert.equal(m.targetId,1);
 advance(m,[],3);assert.equal(m.targetId,null);assert.equal(m.target,null);
 advance(m,[],15);assert.ok(m.height<.56);
});
test('pause freezes motion and low-confidence detections are ignored',()=>{
 const m=new AstronautMotion();advance(m,[person(1,2)],3);
 const before=JSON.stringify(m);m.update([],wall,1,true);assert.equal(JSON.stringify(m),before);
 const bad=person(9,0);bad.joints.forEach(j=>j.vis=.1);
 const empty=new AstronautMotion();advance(empty,[bad],3);assert.equal(empty.targetId,null);
});
test('pursuit is consistent at 30 and 60 fps',()=>{
 const a=new AstronautMotion(),b=new AstronautMotion(),people=[person(1,-3)];
 advance(a,people,20,1/30);advance(b,people,20,1/60);
 assert.ok(Math.abs(a.x-b.x)<.01);assert.ok(Math.abs(a.height-b.height)<.005);
});

test('exported skin animates without invalid vertices and settles at the intended screen height',async()=>{
 const {readFileSync}=await import('node:fs');
 const THREE=await import('three');
 const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
 const {AstronautSwimmer}=await import('../src/experience/astronaut-rig.js');
 const bytes=readFileSync(new URL('../public/models/astronaut/astronaut-skinned.glb',import.meta.url));
 const {scene:model}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
 model.updateMatrixWorld(true);
 const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
 model.scale.setScalar(1/size.y);model.position.copy(center).multiplyScalar(-1/size.y);
 const root=new THREE.Group();root.add(model);root.scale.setScalar(1.1);
 const swimmer=new AstronautSwimmer(model),m=new AstronautMotion();
 advance(m,[person(1,-1.8)],35);
 for(let i=0;i<360;i++) {
  const depth=m.depthScale*swimmer.depthCorrection;
  root.position.set(m.x*depth,m.y*depth,10-8*depth);
  root.rotation.set(.8,.2,.08,'YXZ');
  swimmer.update(root,{...m,depthScale:depth});
  swimmer.fitScreenHeight(root,m,1/30);
 }
 let low=Infinity,high=-Infinity,changed=0;
 const p=new THREE.Vector3();root.updateMatrixWorld(true,true);
 for(const mesh of swimmer.meshes) {
  mesh.skeleton.update();
  const positions=mesh.geometry.attributes.position;
  for(let i=0;i<positions.count;i++) {
   p.fromBufferAttribute(positions,i);const rest=p.clone();mesh.applyBoneTransform(i,p);
   if(p.distanceTo(rest)>.02)changed++;
   p.applyMatrix4(mesh.matrixWorld);
   assert.ok(Number.isFinite(p.x+p.y+p.z));
   const y=p.y*8/(10-p.z);low=Math.min(low,y);high=Math.max(high,y);
  }
 }
 assert.ok(changed>1000,'limbs must actually deform');
 assert.ok(Math.abs(high-low-ASTRONAUT_HEIGHT)<.04,`projected height ${high-low}`);
});

test('visitor lingers, retreats with thrust, rests, then can visit again',()=>{
 const m=new AstronautMotion(),people=[person(1,-1)];
 advance(m,people,34);assert.equal(m.phase,'linger');assert.ok(m.height>ASTRONAUT_HEIGHT-.025);
 advance(m,people,6);assert.equal(m.phase,'retreat');assert.ok(m.thrust.z<0);
 assert.equal(m.targetId,null);assert.equal(m.target,null);
 advance(m,people,15);assert.equal(m.phase,'rest');assert.ok(m.height<.6);
 advance(m,people,8);assert.equal(m.phase,'approach');assert.equal(m.targetId,1);
});

test('astronaut stays back beyond two metres and retreats when the room moves out of range',()=>{
 const m=new AstronautMotion();
 const far=makePerson(1,0,2.01,0,wall,'walk');
 advance(m,[far],40);assert.equal(m.phase,'rest');assert.equal(m.targetId,null);assert.ok(m.height<=.55);
 const near=makePerson(1,0,1.99,0,wall,'walk');
 advance(m,[near],20);assert.equal(m.targetId,1);assert.ok(m.height>.8);
 const height=m.height;advance(m,[far],1);
 assert.equal(m.phase,'retreat');assert.equal(m.targetId,null);assert.ok(Math.abs(m.height-height)<.15);
 advance(m,[far],40);assert.equal(m.phase,'rest');assert.ok(m.height<.56);
});

test('a visible Kinect visitor in the output framing brings the astronaut forward and gets a wave',()=>{
 const m=new AstronautMotion(),guest=person(1,-1);
 for(const joint of guest.joints){
  if(joint.p3)joint.p3={...joint.p3,y:joint.p3.y+1.8,z:8};
 }
 const framing=kinectOutputFraming({span:3,cx:-1,cy:1.55});
 let peak=0,swungLeft=false,swungRight=false;
 for(let frame=0;frame<22*60;frame++){
  m.update([guest],wall,1/60,false,framing);
  peak=Math.max(peak,m.wave);
  if(m.wave>.55){
   swungLeft ||= m.waveSwing<-.6;
   swungRight ||= m.waveSwing>.6;
  }
 }
 assert.equal(m.targetId,1);
 assert.ok(m.height>ASTRONAUT_HEIGHT*.87);
 assert.ok(peak>.85 && swungLeft && swungRight);
 assert.ok(m.wave<.01,'the wave should finish while the astronaut is still visiting');
});

test('the astronaut and the displayed planets keep clearance when visitors change sides',()=>{
 const astronaut=new AstronautMotion(), eclipse=new EclipseMotion();
 const radius=wall.height*ECLIPSE_RADIUS_FRACTION*1.16, dt=1/60;
 let planets=[], approachFrames=0, eclipseBehind=false;
 for(let frame=0;frame<60*110;frame++){
  const phase=frame*dt;
  const visitor=person(1,2.6*Math.sin(phase*.13));
  visitor.joints[15].p3.x=Math.sin(phase*.21)*3;
  visitor.joints[16].p3.x=Math.sin(phase*.21+.4)*3;
  astronaut.update([visitor],wall,dt,false,null,planets);
  const active=astronaut.height>ASTRONAUT_PLANET_YIELD_HEIGHT+.02;
  const half=astronaut.height*ASTRONAUT_CLEARANCE_RATIO;
  const bounds=active ? {left:astronaut.x-half,right:astronaut.x+half,bottom:astronaut.y-.7,top:astronaut.y+.7} : null;
  eclipse.update([visitor],wall,dt,false,null,bounds);
  const midpoint=(eclipse.sun.x+eclipse.moon.x)*.5;
  planets=[eclipse.sun,eclipse.moon].map(p=>({x:p.x+(midpoint-p.x)*eclipse.lock,radius}));
  if(active)for(const planet of planets)
   assert.ok(Math.abs(planet.x-astronaut.x)>=radius+half-.02,`collision at ${phase}s`);
  if(astronaut.height>1.2)approachFrames++;
  if(!active&&eclipse.lock===1)eclipseBehind=true;
 }
 assert.ok(approachFrames>60,'the astronaut should still come forward');
 assert.ok(eclipseBehind,'the planets can still lock in eclipse when the astronaut yields');
});

test('the astronaut points toward a nearby group on a greeting visit',()=>{
 const m=new AstronautMotion(),group=[person(1,.5),person(2,1.5),person(3,-3.5)];
 advance(m,group,13);
 assert.equal(m.targetId,1);
 assert.equal(m.gesture,'point');
 assert.ok(Math.abs(m.gestureTarget.x-1)<.15);
 assert.ok(m.point>.8);
 assert.equal(m.wave,0);
 advance(m,group,5);
 assert.ok(m.point<.01);
});
