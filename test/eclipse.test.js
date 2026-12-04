import test from 'node:test';
import assert from 'node:assert/strict';
import {EclipseMotion,ECLIPSE_MAX_ACCELERATION,eclipseRailHeight} from '../src/experience/eclipse-motion.js';
import {clearEclipsePair} from '../src/experience/eclipse-clearance.js';
import {DEFAULT_WALL as wall,makePerson} from '../src/experience/body.js';
import {kinectOutputFraming} from '../src/kinect/render-poses.js';
const advance=(m,p,n=240)=>{for(let i=0;i<n;i++)m.update(p,wall,1/60);};
test('the eclipse pair clears an astronaut by sliding together along the rail',()=>{
 const sun={x:-.35,y:0}, moon={x:.35,y:0}, radius=.25;
 const astronaut={left:-.4,right:.4,bottom:-1,top:1};
 const offset=clearEclipsePair(sun.x,moon.x,0,radius,astronaut,wall,0);
 assert.ok(moon.x+offset+radius<=astronaut.left || sun.x+offset-radius>=astronaut.right);
 assert.ok(Math.abs(offset)+moon.x+radius<=wall.width/2);
 assert.equal(clearEclipsePair(sun.x,moon.x,0,radius,null,wall,offset),0);
});
test('the eclipse pair stays on its side when a new target would cross the astronaut',()=>{
 const astronaut={left:-.4,right:.4,bottom:-1,top:1};
 const radius=.25,sun=-1.8,moon=-1.2;
 const offset=clearEclipsePair(sun,moon,0,radius,astronaut,wall,3);
 assert.ok(sun+offset-radius>=astronaut.right);
 assert.equal(clearEclipsePair(sun,moon,0,radius,astronaut,wall,0),0);
});
test('one guest moves both eclipse bodies with their hands and can create totality',()=>{
 const p=makePerson(1,0,.7,0,wall),m=new EclipseMotion();
 p.joints[15].p3={x:-1,y:0,z:3};p.joints[16].p3={x:1,y:0,z:3};
 advance(m,[p],420);assert.ok(m.sun.x<-.9&&m.moon.x>.9);assert.equal(m.controlled,true);
 p.joints[15].p3.x=0;p.joints[16].p3.x=0;advance(m,[p],480);assert.ok(m.alignment>.95);
});
test('a jump in the tracked pose cannot make a planet rush across the wall',()=>{
 const p=makePerson(1,0,.7,0,wall),m=new EclipseMotion();
 p.joints[15].p3={x:3,y:-1,z:3};
 p.joints[16].p3={x:3,y:-1,z:3};
 advance(m,[p],1);
 for(let i=0;i<240;i++){
  const {x,y}=m.sun;
  m.update([p],wall,1/60);
  assert.ok(Math.abs(m.sun.x-x)<=.55/60+1e-9);
  assert.ok(Math.abs(m.sun.y-y)<=.35/60+1e-9);
 }
 assert.ok(m.sun.x>-.5);
});
test('a change of tracked guest brakes the planets before either reverses',()=>{
 const right=makePerson(1,3,.7,0,wall),left=makePerson(2,-3,.7,0,wall);
 for(const joint of [15,16]){
  right.joints[joint].p3.x=3;
  left.joints[joint].p3.x=-3;
 }
 const motion=new EclipseMotion(),dt=1/60;
 advance(motion,[right],180);
 for(const planet of [motion.sun,motion.moon]) assert.ok(planet.xVelocity>.50);
 for(let frame=0;frame<270;frame++){
  const previous=[motion.sun,motion.moon].map(planet=>[planet.xVelocity,planet.xAcceleration]);
  motion.update([left],wall,dt);
  [motion.sun,motion.moon].forEach((planet,index)=>{
   assert.ok(Math.abs(planet.xVelocity-previous[index][0])<=ECLIPSE_MAX_ACCELERATION*dt+1e-9);
   assert.ok(Math.abs(planet.xAcceleration-previous[index][1])<=.55*dt+1e-9);
   if(frame<75)assert.ok(planet.xVelocity>0);
  });
 }
 for(const planet of [motion.sun,motion.moon]) assert.ok(planet.xVelocity<-.45);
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

test('the live idle motion reaches totality after the planets settle',()=>{
 const motion=new EclipseMotion();
 let bestAlignment=0;
 for(let frame=0;frame<25*60;frame++){
  advance(motion,[],1);
  if(frame>10*60)bestAlignment=Math.max(bestAlignment,motion.alignment);
 }
 assert.ok(bestAlignment>.99);
});

test('the rail keeps the live planets near mid-height with a shallow central arch',()=>{
 const center = eclipseRailHeight(0,wall);
 const edge = eclipseRailHeight(wall.width/2,wall);
 const middle = eclipseRailHeight(wall.width/4,wall);
 assert.ok(edge>=0);
 assert.ok(center<wall.height*.10);
 assert.ok(edge<middle && middle<center);
 assert.equal(middle,eclipseRailHeight(-wall.width/4,wall));
});

test('low Kinect hands still align the eclipse near the vertical centre',()=>{
 const person=makePerson(1,0,.7,0,wall),motion=new EclipseMotion();
 person.joints[15].p3={x:-1,y:3.2,z:2};
 person.joints[16].p3={x:-1,y:3.2,z:2};
 const framing=kinectOutputFraming({span:3,cx:-1});
 for(let i=0;i<480;i++){
  motion.update([person],wall,1/60,false,framing);
  assert.ok(motion.sun.y>=0 && motion.sun.y<wall.height*.10);
  assert.equal(motion.sun.y,motion.moon.y);
 }
 assert.ok(Math.abs(motion.sun.x)<.01);
 assert.ok(motion.alignment>.98);
});

test('totality locks both displayed centres for between two and three seconds',()=>{
 const motion=new EclipseMotion(),dt=1/60;
 let held=0, released=false;
 for(let frame=0;frame<60*30;frame++){
  advance(motion,[],1);
  if(motion.lock===1){
   held+=dt;
   assert.equal(motion.alignment,1);
  }else if(held>0 && motion.lock===0){
   released=true;
   break;
  }
 }
 assert.ok(held>=2 && held<=3);
 assert.ok(released);
});

test('a brief wrist dropout keeps the last target and a longer dropout eases back to the rail',()=>{
 const person=makePerson(1,0,.7,0,wall),motion=new EclipseMotion();
 person.joints[15].p3.x=1.2;
 advance(motion,[person],480);
 const initialX=motion.sun.x;
 const priorTarget=motion.sun.tracked;
 person.joints[15].vis=0;
 advance(motion,[person],8);
 assert.equal(motion.sun.tracked,priorTarget);
 let previous=motion.sun.x;
 for(let i=0;i<210;i++){
  advance(motion,[person],1);
  assert.ok(Math.abs(motion.sun.x-previous)<.04);
  previous=motion.sun.x;
 }
 assert.equal(motion.sun.tracked,null);
 assert.ok(Math.abs(motion.sun.x-initialX)>.2);
});
