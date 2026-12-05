import { smoothMotion } from './smooth-motion.js';
import { effectProjection } from './effect-projection.js';
import { clearEclipsePair } from './eclipse-clearance.js';
export const ECLIPSE_RADIUS_FRACTION = .11;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const POSE_HOLD_SECONDS = .18;
const TARGET_RESPONSE = 6;
const MAX_HORIZONTAL_SPEED = .55;
export const ECLIPSE_MAX_ACCELERATION = .28;
const MAX_JERK = .55;
const LOCK_IN = .55;
const LOCK_HOLD = 2.4;
const LOCK_OUT = 1.05;
const ease = t => { const a=clamp(t,0,1); return a*a*(3-2*a); };

export function eclipseRailHeight(x, wall) {
 const extent = Math.max(.001, wall.width / 2 - wall.height * ECLIPSE_RADIUS_FRACTION);
 const across = clamp(x / extent, -1, 1);
 return wall.height * (.018 + .062 * (1 - across * across));
}

function movePlanet(body, target, dt, limit) {
 const velocity = body.xVelocity ?? 0;
 const acceleration = body.xAcceleration ?? 0;
 let wantedVelocity = clamp((target - body.x) * 1.05, -MAX_HORIZONTAL_SPEED, MAX_HORIZONTAL_SPEED);
 if (limit) {
  const distance = Math.max(0, (limit.x - body.x) * limit.direction);
  const approachSpeed = Math.min(MAX_HORIZONTAL_SPEED, distance * .65);
  if (wantedVelocity * limit.direction > approachSpeed) wantedVelocity = approachSpeed * limit.direction;
 }
 const wantedAcceleration = clamp((wantedVelocity - velocity) * 2.2, -ECLIPSE_MAX_ACCELERATION, ECLIPSE_MAX_ACCELERATION);
 const nextAcceleration = acceleration + clamp(wantedAcceleration - acceleration, -MAX_JERK * dt, MAX_JERK * dt);
 const nextVelocity = clamp(velocity + nextAcceleration * dt, -MAX_HORIZONTAL_SPEED, MAX_HORIZONTAL_SPEED);
 body.xAcceleration = nextAcceleration;
 body.xVelocity = nextVelocity;
 const step = (velocity + nextVelocity) * .5 * dt;
 const travel = limit ? Math.max(0, (limit.x - body.x) * limit.direction) : Infinity;
 if (limit && step * limit.direction > travel) {
  body.x += travel * limit.direction;
  body.xVelocity = body.xAcceleration = 0;
 } else body.x += step;
}
export class EclipseMotion {
 constructor(){this.time=0;this.sun={x:-1.6,y:.14};this.moon={x:-.9,y:.14};this.ids=[];this.controlled=false;
  this.lockStarted=-Infinity;this.lockReady=true;this.lock=0;}
 update(people,wall,delta,paused=false,framing,astronaut){
  if(paused)return this;
  const dt=Math.min(delta,.05);this.time+=dt;
  const {project,minVisibility}=effectProjection(wall,framing,.4);
  const point=(person,index)=>{
   const joint=person.joints[index];
   return joint?.p3&&joint.vis>=minVisibility ? project(joint.p3) : null;
  };
  const valid=people.filter(p=>[11,12,23,24].some(i=>point(p,i)));
  const ordered=[...this.ids.map(id=>valid.find(p=>p.id===id)).filter(Boolean),...valid.filter(p=>!this.ids.includes(p.id))];
  this.ids=ordered.slice(0,2).map(p=>p.id);
  const torso=p=>{
   const a=point(p,11),b=point(p,12);
   return a&&b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2}:point(p,23);
  };
  let sun,moon;
  if(ordered.length>=2){sun=torso(ordered[0]);moon=torso(ordered[1]);}
  else if(ordered.length===1){sun=point(ordered[0],15);moon=point(ordered[0],16);}
  this.controlled=Boolean(sun||moon);
  const radius=wall.height*ECLIPSE_RADIUS_FRACTION;
  const gap=Math.abs(this.sun.x-this.moon.x);
  const elapsed=this.time-this.lockStarted;
  if(elapsed>LOCK_IN+LOCK_HOLD+LOCK_OUT && gap>radius*.45)this.lockReady=true;
  if(this.lockReady && gap<radius*.17){
   this.lockStarted=this.time;this.lockReady=false;
  }
  const age=this.time-this.lockStarted;
  this.lock=ease(age/LOCK_IN)*(1-ease((age-LOCK_IN-LOCK_HOLD)/LOCK_OUT));
  const planetExtent=radius*1.16;
  const railExtent=Math.max(0,wall.width/2-planetExtent-wall.height*.07);
  const separation=wall.height*.43*Math.sin(this.time*.024-.38);
  const travel=Math.max(0,railExtent-Math.hypot(separation,wall.height*.04)/2);
  const center=travel*Math.sin(this.time*.037-.38);
  for(const [body,target,idleX] of [[this.sun,sun,center-separation/2],[this.moon,moon,center+separation/2]]){
   if(target){body.tracked=target;body.seenAt=this.time;}
   else if(this.time-(body.seenAt??-Infinity)>POSE_HOLD_SECONDS)body.tracked=null;
   body.aimX??=body.x;
   smoothMotion(body,'aimX',clamp(body.tracked?.x??idleX,-railExtent,railExtent),dt,TARGET_RESPONSE);
  }
  const midpoint=(this.sun.aimX+this.moon.aimX)*.5;
  const currentMidpoint=(this.sun.x+this.moon.x)*.5;
  const detour=clearEclipsePair(this.sun.aimX,this.moon.aimX,eclipseRailHeight(midpoint,wall),
   planetExtent,astronaut,wall,currentMidpoint-midpoint);
  // Tracking and collision avoidance steer the same inertia, so a retarget
  // cannot overwrite the planets' displayed positions or their velocity.
  const limit = body => {
   if (!astronaut) return null;
   const onLeft = body.x < (astronaut.left + astronaut.right) * .5;
   return { x: onLeft ? astronaut.left - planetExtent : astronaut.right + planetExtent, direction: onLeft ? 1 : -1 };
  };
  const sunLimit = limit(this.sun), moonLimit = limit(this.moon);
  if (sunLimit && sunLimit.direction !== moonLimit.direction) this.lock = 0;
  movePlanet(this.sun,this.sun.aimX+(midpoint-this.sun.aimX)*this.lock+detour,dt,sunLimit);
  movePlanet(this.moon,this.moon.aimX+(midpoint-this.moon.aimX)*this.lock+detour,dt,moonLimit);
  // A shared rail keeps the two centres level as their horizontal paths cross.
  this.sun.y=this.moon.y=eclipseRailHeight((this.sun.x+this.moon.x)/2,wall);
  this.alignment=1-Math.min(1,Math.abs(this.sun.x-this.moon.x)*(1-this.lock)/(radius*.8));
  return this;
 }
}
