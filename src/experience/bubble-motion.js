import { bodyWallDistance, projectJoint } from './body.js';

export const MAX_BERRY_SPEED = 1.05; // metres per second on the wall
const HAND_RADIUS = .27;

// Five independent streams retain visitor identity through short tracking gaps.
export class BubbleMotion {
  constructor(random=Math.random) {
    this.random=random; this.time=0;
    this.streams=Array.from({length:5},()=>({id:null,lastSeen:-Infinity,x:0,fruitX:0,lift:0,emit:0,berryX:null,berryY:0,vx:0,vy:0}));
    this.bubbles=[];
  }
  update(people,wall,delta,paused) {
    if(paused)return;
    const dt=Math.max(0,Math.min(delta,.05)); this.time+=dt;
    const guests=people.filter(p=>bodyWallDistance(p,wall)<wall.far).map(p=>{
      const torso=[11,12,23,24].map(i=>p.joints[i]).filter(j=>j?.p3 && j.vis>=.4);
      return {id:p.id,x:torso.reduce((sum,j)=>sum+projectJoint(j.p3,wall).x,0)/torso.length/wall.width};
    });
    const byId=new Map(guests.map(p=>[p.id,p]));
    const hands = [];
    for (const person of people) {
      for (const index of [15, 16]) {
        const joint = person.joints[index];
        if (!joint?.p3 || joint.vis < .45) continue;
        const point = projectJoint(joint.p3, wall);
        if (point.distance < wall.far) hands.push(point);
      }
    }
    // Keep previous owners while tracked or within the dropout grace period.
    for(const stream of this.streams){
      if(stream.id!==null && !byId.has(stream.id) && this.time-stream.lastSeen>=.75)stream.id=null;
    }
    const claimed=new Set(this.streams.map(s=>s.id).filter(id=>id!==null));
    for(const guest of guests){
      if(claimed.has(guest.id))continue;
      const stream=this.streams.find(s=>s.id===null);
      if(!stream)break;
      stream.id=guest.id;stream.x=guest.x;stream.fruitX=guest.x;stream.lastSeen=this.time;
      if (stream.lift < .05) stream.berryX = null;
      claimed.add(guest.id);
    }
    for(const [i,stream] of this.streams.entries()) {
      const guest=byId.get(stream.id);
      if(guest){
        stream.lastSeen=this.time;
        stream.x+=(guest.x-stream.x)*(1-Math.exp(-dt/.09));
      }
      const active=stream.id!==null && this.time-stream.lastSeen<.75;
      stream.fruitX+=(stream.x-stream.fruitX)*(1-Math.exp(-dt/1.2));
      stream.lift+=(Number(active)-stream.lift)*(1-Math.exp(-dt/(active?2.95:2.8)));
      const targetX = (stream.fruitX + .008 * Math.sin(this.time * .35 + i)) * wall.width;
      const targetY = (-.66 + stream.lift * (.63 + .025 * Math.sin(this.time * 1.1 + i))) * wall.height;
      if (stream.berryX === null) {
        stream.berryX = targetX;
        stream.berryY = targetY;
        stream.vx = stream.vy = 0;
      }
      let ax = 5 * (targetX - stream.berryX);
      let ay = 5 * (targetY - stream.berryY);
      if (stream.lift > .12) {
        for (const hand of hands) {
          const dx = stream.berryX - hand.x, dy = stream.berryY - hand.y;
          const distance = Math.hypot(dx, dy);
          if (distance >= HAND_RADIUS) continue;
          const push = 23 * (1 - distance / HAND_RADIUS);
          ax += push * (distance > .001 ? dx / distance : 1);
          ay += push * (distance > .001 ? dy / distance : 0);
        }
      }
      const drag = Math.exp(-4.6 * dt);
      stream.vx = (stream.vx + ax * dt) * drag;
      stream.vy = (stream.vy + ay * dt) * drag;
      const speed = Math.hypot(stream.vx, stream.vy);
      if (speed > MAX_BERRY_SPEED) {
        stream.vx *= MAX_BERRY_SPEED / speed;
        stream.vy *= MAX_BERRY_SPEED / speed;
      }
      stream.berryX += stream.vx * dt;
      stream.berryY += stream.vy * dt;
      if(!active){stream.emit=0;continue;}
      stream.emit+=dt;
      while(stream.emit>=.17) {
        stream.emit-=.17;
        const r=this.random;
        // Store world-screen position at birth: emitted bubbles do not follow later motion.
        this.bubbles.push({stream:i, age:0, life:4+r()*2, x:stream.x+(r()-.5)*.025,
          size:(.008+r()*.015)*.8, phase:r()*Math.PI*2, speed:.88+r()*.25,
          aspect:.76+r()*.43});
      }
    }
    for(const b of this.bubbles)b.age+=dt;
    this.bubbles=this.bubbles.filter(b=>b.age<b.life);
  }
}
