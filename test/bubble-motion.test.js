import test from 'node:test';
import assert from 'node:assert/strict';
import { BubbleMotion, MAX_BERRY_SPEED } from '../src/experience/bubble-motion.js';
import { DEFAULT_WALL, makePerson } from '../src/experience/body.js';

const guest=(id,x,distance=1)=>makePerson(id,x,distance,0,DEFAULT_WALL);
const tick=(m,people,n)=>{for(let i=0;i<n;i++)m.update(people,DEFAULT_WALL,.05,false);};
test('visitor drives one stream, which drains on departure and freezes on pause',()=>{
 const m=new BubbleMotion(()=>.5);tick(m,[guest(1,-2)],100);
 assert.ok(m.streams[0].lift>.8);assert.equal(m.streams[1].lift,0);
 assert.ok(m.bubbles.length>10);const age=m.bubbles[0].age,time=m.time;
 m.update([],DEFAULT_WALL,.05,true);assert.equal(m.time,time);assert.equal(m.bubbles[0].age,age);
 tick(m,[],200);assert.ok(m.streams[0].lift<.1);assert.equal(m.bubbles.length,0);
});
test('emitter follows a moving visitor quickly, fruit lags, and existing bubbles stay in place',()=>{
 const m=new BubbleMotion(()=>.5);tick(m,[guest(1,-2)],30);
 const bubble=m.bubbles[0], oldX=bubble.x;
 tick(m,[guest(1,2)],10);
 const s=m.streams[0];assert.ok(s.x>s.fruitX+.1);assert.equal(bubble.x,oldX);
 assert.ok(m.bubbles.some(b=>b.x>oldX+.1));
});
test('distant guests do not activate streams and detection reordering preserves ownership',()=>{
 const m=new BubbleMotion(()=>.5);tick(m,[guest(1,0,DEFAULT_WALL.far+1)],20);
 assert.equal(m.bubbles.length,0);
 tick(m,[guest(1,-2),guest(2,2)],20);
 tick(m,[guest(2,2),guest(1,-2)],20);
 assert.equal(m.streams[0].id,1);assert.equal(m.streams[1].id,2);
});

test('a hand pushes the berry at a capped speed and the berry settles back afterward', () => {
  const motion = new BubbleMotion(() => .5);
  const reference = new BubbleMotion(() => .5);
  const person = guest(1, 0);
  person.joints[15].vis = person.joints[16].vis = 0;
  for (const sample of [motion, reference]) tick(sample, [person], 200);
  const berry = motion.streams[0];
  const rest = reference.streams[0];
  const pushing = guest(1, 0);
  pushing.joints[16].vis = 0;
  let peakSpeed = 0;
  for (let i = 0; i < 10; i++) {
    pushing.joints[15].p3 = {
      x: DEFAULT_WALL.x + berry.berryX - .08,
      y: DEFAULT_WALL.y - berry.berryY,
      z: DEFAULT_WALL.z - .7,
    };
    tick(motion, [pushing], 1);
    tick(reference, [person], 1);
    peakSpeed = Math.max(peakSpeed, Math.hypot(berry.vx, berry.vy));
  }
  assert.ok(berry.berryX - rest.berryX > .25);
  assert.ok(Math.abs(peakSpeed - MAX_BERRY_SPEED) < 1e-9);
  for (const sample of [motion, reference]) tick(sample, [person], 120);
  assert.ok(Math.abs(berry.berryX - rest.berryX) < .01);
});
