const overlaps=(a,b,pad=0)=>Math.abs(a.x-b.x)<a.hw+b.hw+pad&&Math.abs(a.y-b.y)<a.hh+b.hh+pad;
export class QuietBranding {
 constructor({hw=.48,hh=.22,alternate=false,padding=.20,wait=2,fadeIn=3.5,cooldown=2,centerVertical=false,columns=[.13,.30,.5,.70,.87],bottomFraction=0,topFraction=0}={}){this.hw=hw;this.hh=hh;this.alternate=alternate;this.lastSide=0;this.slot=null;this.alpha=0;this.clearTime=0;this.cooldown=cooldown;this.padding=padding;this.wait=wait;this.fadeIn=fadeIn;this.centerVertical=centerVertical;this.columns=columns;this.bottomFraction=bottomFraction;this.topFraction=topFraction;}
 update(obstacles,wall,delta,paused=false,side=0,allowOtherSide=false){
  if(paused)return this;
  const dt=Math.min(delta,.1);this.cooldown=Math.max(0,this.cooldown-dt);
  const hw=Math.min(this.hw,wall.width*.1),hh=this.hh;
  const onPreferredSide=slot=>!side || slot.x*side-slot.hw>=wall.width*.04;
  const free=slot=>(allowOtherSide || onPreferredSide(slot)) && !obstacles.some(o=>overlaps(slot,o,this.padding));
  if(this.slot&&!free(this.slot))this.clearTime=0;
  else if(this.slot)this.clearTime+=dt;
  const target=this.slot&&this.clearTime>this.wait?1:0;
  // Smoothstep envelopes have zero initial and final fade velocity.
  if(target)this.alpha=Math.min(1,this.alpha+dt/this.fadeIn);
  else this.alpha=Math.max(0,this.alpha-dt/.85);
  if(this.alpha===0&&(!this.slot||!free(this.slot))&&this.cooldown===0){
   const candidates=[];
   const bottom=(this.bottomFraction-.5)*wall.height+hh;
   const top=(.5-this.topFraction)*wall.height-hh;
   for(const u of this.columns)for(const v of [.23,.5,.77-this.topFraction]){
    if(this.topFraction>0&&top<bottom)continue;
    const slot={x:(u-.5)*wall.width,y:Math.max(bottom,Math.min(top,(v-.5)*wall.height)),hw,hh};
    if(free(slot)){
     const clearance=Math.min(wall.width,...obstacles.map(o=>Math.hypot(o.x-slot.x,o.y-slot.y)-Math.hypot(o.hw,o.hh)));
     candidates.push({...slot,score:clearance});
    }
   }
   const rank=(a,b)=>(Number(onPreferredSide(b))-Number(onPreferredSide(a))) ||
    (this.centerVertical ? Math.abs(a.y)-Math.abs(b.y) || b.score-a.score : b.score-a.score);
   if(this.alternate){
    const sideCandidates=candidates.filter(c=>Math.sign(c.x)!==this.lastSide);
    this.slot=(sideCandidates.length?sideCandidates:candidates).sort(rank)[0]??null;
    if(this.slot)this.lastSide=Math.sign(this.slot.x)||-this.lastSide;
   }else this.slot=candidates.sort(rank)[0]??null;
   this.clearTime=0;this.cooldown=.5;
  }
  this.opacity=this.alpha*this.alpha*(3-2*this.alpha);
  return this;
 }
}
