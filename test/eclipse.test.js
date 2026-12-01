import test from 'node:test';
import assert from 'node:assert/strict';
import {EclipseMotion} from '../src/experience/eclipse-motion.js';
import {DEFAULT_WALL as wall,makePerson} from '../src/experience/body.js';
import {kinectOutputFraming} from '../src/kinect/render-poses.js';
const advance=(m,p,n=240)=>{for(let i=0;i<n;i++)m.update(p,wall,1/60);};
test('one guest moves both eclipse bodies with their hands and can create totality',()=>{
 const p=makePerson(1,0,.7,0,wall),m=new EclipseMotion();
 p.joints[15].p3={x:-1,y:0,z:3};p.joints[16].p3={x:1,y:0,z:3};
 advance(m,[p]);assert.ok(m.sun.x<-.9&&m.moon.x>.9);assert.equal(m.controlled,true);
 p.joints[15].p3.x=0;p.joints[16].p3.x=0;advance(m,[p]);assert.ok(m.alignment>.95);
});
test('two guests each move one body and detection ordering does not swap ownership',()=>{
 const a=makePerson(1,-1,.7,0,wall),b=makePerson(2,1,.7,0,wall),m=new EclipseMotion();
 advance(m,[a,b]);advance(m,[b,a]);assert.deepEqual(m.ids,[1,2]);
 assert.ok(m.sun.x<-.8&&m.moon.x>.8);
 const before=JSON.stringify(m);m.update([],wall,1,true);assert.equal(JSON.stringify(m),before);
 advance(m,[]);assert.equal(m.controlled,false);assert.ok(Number.isFinite(m.moon.x));
});

test('eclipse centres stay level throughout pose changes and idle motion',()=>{
 const p=makePerson(1,0,.7,0,wall),m=new EclipseMotion();
 p.joints[15].p3={x:-1,y:-.8,z:3};p.joints[16].p3={x:1,y:.8,z:3};
 for(const people of [[p],[],[p]])for(let i=0;i<240;i++){
  m.update(people,wall,1/60);
  assert.equal(m.sun.y,m.moon.y);
 }
});

test('low Kinect hands keep the eclipse above the lower quarter without breaking alignment',()=>{
 const person=makePerson(1,0,.7,0,wall),motion=new EclipseMotion();
 person.joints[15].p3={x:-1,y:3.2,z:2};
 person.joints[16].p3={x:-1,y:3.2,z:2};
 const framing=kinectOutputFraming({span:3,cx:-1});
 for(let i=0;i<240;i++){
  motion.update([person],wall,1/60,false,framing);
  assert.ok(motion.sun.y>=-.1*wall.height);
  assert.equal(motion.sun.y,motion.moon.y);
 }
 assert.ok(Math.abs(motion.sun.x)<.01);
 assert.ok(motion.alignment>.98);
});

test('a brief wrist dropout keeps the last target and a longer dropout eases back to the rail',()=>{
 const person=makePerson(1,0,.7,0,wall),motion=new EclipseMotion();
 person.joints[15].p3.x=1.2;
 advance(motion,[person],480);
 const initialX=motion.sun.x;
 person.joints[15].vis=0;
 advance(motion,[person],8);
 assert.ok(Math.abs(motion.sun.x-initialX)<.001);
 let previous=motion.sun.x;
 for(let i=0;i<120;i++){
  advance(motion,[person],1);
  assert.ok(Math.abs(motion.sun.x-previous)<.04);
  previous=motion.sun.x;
 }
 assert.ok(Math.abs(motion.sun.x-initialX)>.2);
});
