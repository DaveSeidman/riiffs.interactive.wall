import { bodyWallDistance, projectJoint } from './body.js';

// Five independent streams retain visitor identity through short tracking gaps.
export class BubbleMotion {
  constructor(random=Math.random) {
    this.random=random; this.time=0;
    this.streams=Array.from({length:5},()=>({id:null,lastSeen:-Infinity,x:0,fruitX:0,lift:0,emit:0}));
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
      stream.lift+=(Number(active)-stream.lift)*(1-Math.exp(-dt/(active?2.4:2.8)));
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
