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

export function eclipseRailHeight(x, wall) {
 const extent = Math.max(.001, wall.width / 2 - wall.height * ECLIPSE_RADIUS_FRACTION);
 const across = clamp(x / extent, -1, 1);
 return wall.height * (.138 + .107 * (1 - across * across));
}

function movePlanet(body, target, dt) {
 const velocity = body.xVelocity ?? 0;
 const acceleration = body.xAcceleration ?? 0;
 const wantedVelocity = clamp((target - body.x) * 1.05, -MAX_HORIZONTAL_SPEED, MAX_HORIZONTAL_SPEED);
 const wantedAcceleration = clamp((wantedVelocity - velocity) * 2.2, -ECLIPSE_MAX_ACCELERATION, ECLIPSE_MAX_ACCELERATION);
 const nextAcceleration = acceleration + clamp(wantedAcceleration - acceleration, -MAX_JERK * dt, MAX_JERK * dt);
 const nextVelocity = clamp(velocity + nextAcceleration * dt, -MAX_HORIZONTAL_SPEED, MAX_HORIZONTAL_SPEED);
 body.xAcceleration = nextAcceleration;
 body.xVelocity = nextVelocity;
 body.x += (velocity + nextVelocity) * .5 * dt;
}
export class EclipseMotion {
 constructor(){this.time=0;this.sun={x:-1.6,y:.35};this.moon={x:-.9,y:.35};this.ids=[];this.controlled=false;}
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
  movePlanet(this.sun,this.sun.aimX+detour,dt);
  movePlanet(this.moon,this.moon.aimX+detour,dt);
  // A shared rail keeps the two centres level as their horizontal paths cross.
  this.sun.y=this.moon.y=eclipseRailHeight((this.sun.x+this.moon.x)/2,wall);
  this.alignment=1-Math.min(1,Math.abs(this.sun.x-this.moon.x)/(radius*.8));
  return this;
 }
}
