export type StudyCue='book'|'page'|'wood';
export interface StudyPosition {x:number;y:number;z:number;}
/** Recorded sources only. No procedural noise fallback if loading fails. */
export class RecordedStudy {
 readonly buffers=new Map<StudyCue,AudioBuffer>();
 error='';
 private nextAt=0;
 private pending:{at:number;cue:StudyCue;point:StudyPosition}[]=[];
 private serial=0;
 private listener:StudyPosition={x:0,y:1.6,z:5};
 private yaw=0;
 constructor(private ctx:AudioContext,private output:AudioNode,private wet?:AudioNode){}
 async load():Promise<void>{
  try{await Promise.all((['book','page','wood'] as StudyCue[]).map(async cue=>{
   // Public files are copied unchanged into the distribution root.
   const response=await fetch('./'+`audio/study/inventory_${cue}.ogg`);
   if(!response.ok)throw new Error(`${cue}: HTTP ${response.status}`);
   this.buffers.set(cue,await this.ctx.decodeAudioData(await response.arrayBuffer()));
  }));}catch(e){this.error=String(e);console.error('Recorded study samples unavailable',e);}
 }
 setListener(point:StudyPosition,yaw:number):void{this.listener={...point};this.yaw=yaw;}
 play(cue:StudyCue,point:StudyPosition,occluded=false):boolean{
  const buffer=this.buffers.get(cue);if(!buffer)return false;
  const source=this.ctx.createBufferSource(),gain=this.ctx.createGain(),filter=this.ctx.createBiquadFilter(),pan=this.ctx.createPanner();
  source.buffer=buffer; // Native timing and pitch: not five fake variants of one recording.
  const dx=point.x-this.listener.x,dz=point.z-this.listener.z;
  pan.panningModel='HRTF';pan.distanceModel='inverse';pan.refDistance=2;pan.maxDistance=32;pan.rolloffFactor=1;
  pan.positionX.value=Math.cos(this.yaw)*dx-Math.sin(this.yaw)*dz;
  pan.positionY.value=point.y-this.listener.y;
  pan.positionZ.value=Math.sin(this.yaw)*dx+Math.cos(this.yaw)*dz;
  filter.type='lowpass';filter.frequency.value=occluded?850:6500;
  gain.gain.value=occluded?.25:.55;
  source.connect(filter);filter.connect(gain);gain.connect(pan);pan.connect(this.output);
  const send=this.ctx.createGain();send.gain.value=.08;
  if(this.wet){pan.connect(send);send.connect(this.wet);}
  source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();pan.disconnect();send.disconnect();};
  source.start();return true;
 }
 update(blocked:(a:StudyPosition,b:StudyPosition)=>boolean):void{
  if(this.ctx.state!=='running'||this.buffers.size!==3)return;
  const now=this.ctx.currentTime;
  if(this.nextAt===0)this.nextAt=now+6;
  if(now>=this.nextAt){
   // Anchors belong to actual shelves in the finite study, never a pan-only random cue.
   const anchors=[{x:-3,y:1.8,z:1},{x:3,y:2,z:-7},{x:-15,y:2,z:-28}];
   const point=anchors[this.serial++%anchors.length];
   if(Math.hypot(point.x-this.listener.x,point.z-this.listener.z)<24){
    this.pending.push({at:now,cue:'book',point},{at:now+2.4,cue:'page',point});
   }
   this.nextAt=now+18+Math.random()*16;
  }
  for(const event of this.pending.filter(e=>e.at<=now))this.play(event.cue,event.point,blocked(this.listener,event.point));
  this.pending=this.pending.filter(e=>e.at>now);
 }
}
