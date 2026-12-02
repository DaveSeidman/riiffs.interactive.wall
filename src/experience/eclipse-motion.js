import { smoothMotion } from './smooth-motion.js';
import { effectProjection } from './effect-projection.js';
export const ECLIPSE_RADIUS_FRACTION = .11;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const POSE_HOLD_SECONDS = .18;
const TARGET_RESPONSE = 6;
const PLANET_RESPONSE = 2.1;
const MAX_HORIZONTAL_SPEED = .55;
const MAX_VERTICAL_SPEED = .35;

function movePlanet(state, axis, target, dt, maxSpeed) {
 const previous = state[axis];
 smoothMotion(state,axis,target,dt,PLANET_RESPONSE);
 const maxStep = maxSpeed * dt;
 state[axis] = previous + clamp(state[axis] - previous,-maxStep,maxStep);
 const velocity = `${axis}Velocity`;
 state[velocity] = clamp(state[velocity]??0,-maxSpeed,maxSpeed);
}
export class EclipseMotion {
 constructor(){this.time=0;this.sun={x:-1.6,y:.2};this.moon={x:-.9,y:.2};this.height={y:.2};this.ids=[];this.controlled=false;}
 update(people,wall,delta,paused=false,framing){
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
  const railExtent=Math.max(0,wall.width/2-radius);
  const separation=wall.height*.43*Math.sin(this.time*.024+.38);
  const travel=Math.max(0,railExtent-Math.hypot(separation,wall.height*.04)/2);
  const center=travel*Math.sin(this.time*.037-.38);
  for(const [body,target,idleX] of [[this.sun,sun,center-separation/2],[this.moon,moon,center+separation/2]]){
   if(target){body.tracked=target;body.seenAt=this.time;}
   else if(this.time-(body.seenAt??-Infinity)>POSE_HOLD_SECONDS)body.tracked=null;
   body.aimX??=body.x;
   smoothMotion(body,'aimX',clamp(body.tracked?.x??idleX,-railExtent,railExtent),dt,TARGET_RESPONSE);
   movePlanet(body,'x',body.aimX,dt,MAX_HORIZONTAL_SPEED);
  }
  // One shared vertical spring keeps their projected centres level, even
  // when wrists or guests are at different heights or a target disappears.
  const pairX=(this.sun.x+this.moon.x)/2;
  const railX=clamp(pairX/Math.max(railExtent,.001),-1,1);
  const railY=wall.height*(.09-.15*railX*railX);
  const targets=[this.sun.tracked,this.moon.tracked].filter(target=>Number.isFinite(target?.y));
  const targetY=targets.length ? targets.reduce((sum,target)=>sum+target.y,0)/targets.length : railY;
  // Leave enough room below the centres for the molten planet's raised crust.
  const minY=-wall.height*.10;
  const maxY=wall.height/2-radius;
  this.height.aimY??=this.height.y;
  smoothMotion(this.height,'aimY',clamp(targetY,minY,maxY),dt,TARGET_RESPONSE);
  movePlanet(this.height,'y',this.height.aimY,dt,MAX_VERTICAL_SPEED);
  const boundedY=clamp(this.height.y,minY,maxY);
  if(boundedY!==this.height.y)Object.assign(this.height,{y:boundedY,yVelocity:0});
  this.sun.y=this.moon.y=this.height.y;
  this.alignment=1-Math.min(1,Math.hypot(this.sun.x-this.moon.x,this.sun.y-this.moon.y)/(radius*.8));
  return this;
 }
}
