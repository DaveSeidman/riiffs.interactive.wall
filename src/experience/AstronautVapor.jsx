import React, {useEffect,useMemo} from 'react';
import {useFrame,useThree} from '@react-three/fiber';
import * as THREE from 'three';
const COUNT=128;
export default function AstronautVapor({root,motion,engine}) {
 const {gl}=useThree();
 const vapor=useMemo(()=>{
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(COUNT*3),3));
  geometry.setAttribute('aLife',new THREE.BufferAttribute(new Float32Array(COUNT),1));
  geometry.setAttribute('aSeed',new THREE.BufferAttribute(
   Float32Array.from({length:COUNT},(_,i)=>(i*.618034)%1),1));
  return {geometry,particles:Array.from({length:COUNT},()=>({age:9,p:new THREE.Vector3(),v:new THREE.Vector3()})),cursor:0,clock:0,lastPhase:null,
   direction:new THREE.Vector3(),nozzle:new THREE.Vector3(),size:new THREE.Vector2(),uniforms:{uHeight:{value:1080}}};
 },[]);
 useEffect(()=>()=>vapor.geometry.dispose(),[vapor]);
 useFrame((_,delta)=>{
  if(!root.current||engine.paused)return;
  const dt=Math.min(delta,.05),m=motion;
  vapor.clock+=dt;
  vapor.direction.set(m.thrust.x*(m.depthScale??1),m.thrust.y*(m.depthScale??1),m.thrust.z);
  const moving=vapor.direction.length()>.015;
  if(m.presence>.1&&moving&&(vapor.clock>.85||vapor.lastPhase!==m.phase)){
   vapor.clock=0;vapor.lastPhase=m.phase;
   vapor.direction.normalize().multiplyScalar(-.28);
   root.current.updateMatrixWorld(true);
   for(const side of [-1,1])for(let j=0;j<5;j++){
    const p=vapor.particles[vapor.cursor++%COUNT],phase=vapor.cursor*2.39996;
    vapor.nozzle.set(side*.13,.04,-.14);root.current.localToWorld(vapor.nozzle);
    p.age=j*.025;p.p.copy(vapor.nozzle);
    p.v.copy(vapor.direction).add(new THREE.Vector3(Math.sin(phase)*.045,Math.cos(phase)*.045,Math.sin(phase*1.7)*.04));
   }
  }
  const position=vapor.geometry.attributes.position,life=vapor.geometry.attributes.aLife;
  vapor.particles.forEach((p,i)=>{p.age+=dt;p.p.addScaledVector(p.v,dt);p.v.multiplyScalar(Math.exp(-dt*.35));position.setXYZ(i,p.p.x,p.p.y,p.p.z);life.setX(i,p.age<3?p.age/3:1);});
  position.needsUpdate=true;life.needsUpdate=true;
  vapor.uniforms.uHeight.value=gl.getDrawingBufferSize(vapor.size).y;
 });
 return <points geometry={vapor.geometry} frustumCulled={false} name="AstronautThrusterVapor">
  <shaderMaterial transparent depthWrite={false} uniforms={vapor.uniforms} toneMapped={false}
   vertexShader={`attribute float aLife,aSeed;uniform float uHeight;varying float life,seed;void main(){life=aLife;seed=aSeed;vec4 mv=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mv;gl_PointSize=clamp((.025+aLife*.16)*uHeight*projectionMatrix[1][1]/max(.1,-mv.z),1.,80.);}`}
   fragmentShader={`
    varying float life,seed;
    float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float noise(vec2 p){
     vec2 cell=floor(p),f=fract(p);
     f=f*f*(3.-2.*f);
     return mix(mix(hash(cell),hash(cell+vec2(1.,0.)),f.x),
                mix(hash(cell+vec2(0.,1.)),hash(cell+1.),f.x),f.y);
    }
    void main(){
     vec2 q=gl_PointCoord*2.-1.;
     vec2 pattern=vec2(seed*19.,seed*31.)+vec2(life*.72,-life*.48);
     float billows=noise(q*3.5+pattern),wisps=noise(q*9.-pattern);
     float radius=length(q)+(billows-.5)*.36+(wisps-.5)*.14;
     float edge=(1.-smoothstep(.44,.79+life*.05,radius))*(1.-smoothstep(.82,1.,length(q)));
     float density=exp(-radius*radius*2.7)*mix(.42,1.3,billows);
     float alpha=edge*density*sin(life*3.14159)*(1.-life)*.24;
     if(alpha<.002)discard;
     gl_FragColor=vec4(.72,.83,.95,alpha);
    }`}/>
 </points>;
}
