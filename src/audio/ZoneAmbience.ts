import type { ZoneId } from '../world/ZoneSystem';

type Texture = 'vent'|'pressure'|'whistle'|'draft'|'electric'|'wood'|'cavern'|'strain'|'duct'|'mass'|'paper'|'hollow';
interface AmbienceProfile {
  texture:Texture;
  low:number; high:number; grain:number;
  motion:number; depth:number; decay:number; wet:number;
}
// Different source textures, not presets of one band-pass noise bed.
// No pitched oscillators, musical intervals, timed knocks or presence cues.
export const ZONE_AMBIENCE:Record<ZoneId,AmbienceProfile>={
  entrance_amber:{texture:'vent',low:170,high:1200,grain:.12,motion:.19,depth:.25,decay:1.7,wet:.20},
  enclosed_portals:{texture:'pressure',low:310,high:720,grain:.05,motion:.42,depth:.65,decay:.48,wet:.09},
  lattice_canopy:{texture:'whistle',low:540,high:3800,grain:.23,motion:.63,depth:.6,decay:2.6,wet:.26},
  vertigo_canyon:{texture:'draft',low:85,high:1800,grain:.08,motion:.12,depth:.8,decay:4.7,wet:.38},
  fluorescent_void:{texture:'electric',low:260,high:4600,grain:.7,motion:2.3,depth:.25,decay:.85,wet:.12},
  pale_birch_vault:{texture:'wood',low:420,high:2400,grain:.25,motion:.14,depth:.45,decay:.65,wet:.11},
  cathedral_atrium:{texture:'cavern',low:115,high:950,grain:.04,motion:.09,depth:.5,decay:6.2,wet:.48},
  tilted_subsidence:{texture:'strain',low:230,high:1600,grain:.38,motion:.27,depth:.8,decay:1.5,wet:.23},
  catalog_well:{texture:'duct',low:760,high:2100,grain:.19,motion:.51,depth:.5,decay:.32,wet:.07},
  monolith_collapse:{texture:'mass',low:62,high:460,grain:.2,motion:.08,depth:.7,decay:3.8,wet:.36},
  paper_bindery:{texture:'paper',low:1100,high:6800,grain:.8,motion:1.17,depth:.55,decay:.4,wet:.08},
  reading_amphitheater:{texture:'hollow',low:280,high:1300,grain:.06,motion:.16,depth:.65,decay:3.1,wet:.37},
};

function randomStream(seed:number):()=>number {
  return ()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;};
}

/** Offline, deterministic synthesis. Exported for objective signal regression tests.
 * Circular crossfade removes loop-edge clicks; stochastic envelopes avoid a beat.
 */
export function synthesizeAmbience(profile:AmbienceProfile,sampleRate:number,seconds:number,seed:number):Float32Array {
  const count=Math.ceil(sampleRate*seconds),fade=Math.floor(sampleRate*.6);
  const data=new Float32Array(count+fade),random=randomStream(seed);
  const lp=(hz:number)=>1-Math.exp(-2*Math.PI*hz/sampleRate);
  const slow=lp(profile.low),fast=lp(profile.high),drift=lp(profile.motion);
  let bass=0,air=0,flutter=0,pressure=0,last=0;
  for(let i=0;i<data.length;i++){
    const white=random()*2-1;
    bass+=slow*(white-bass);air+=fast*(white-air);
    pressure+=drift*(random()*2-1-pressure);
    flutter+=.018*(Math.abs(white)-flutter);
    const swell=Math.max(.6,Math.min(1.4,1+pressure*Math.sqrt(sampleRate/profile.motion)*profile.depth));
    const grit=(white-last)*Math.pow(Math.max(0,flutter-.43)*9,2);last=white;
    let value=0;
    switch(profile.texture){
      case 'vent':value=bass*2.8+(air-bass)*.45;break;
      case 'pressure':value=bass*2.5*swell+(air-bass)*.1;break;
      case 'whistle':value=(air-bass)*1.6*swell+bass*.3;break;
      case 'draft':value=bass*3.8*swell+air*.55*swell*swell;break;
      case 'electric':value=(air-bass)*.8+Math.tanh(white*9)*profile.grain*(.25+flutter);break;
      case 'wood':value=Math.tanh((air-bass)*5)*.65+grit*.18-bass*.7;break;
      case 'cavern':value=bass*4.5+(air-bass)*.18;break;
      case 'strain':value=Math.tanh(bass*7)*.5*swell+grit*.8;break;
      case 'duct':value=(air-bass)*2.2+bass*.15;break;
      case 'mass':value=Math.tanh(bass*28)*.8+Math.tanh(air*9)*.35*swell;break;
      case 'paper':value=(white-air)*.7+(air-bass)*.9+grit*profile.grain;break;
      case 'hollow':value=bass*2+(air-bass)*.55*swell;break;
    }
    data[i]=value*(.65+.35*swell);
  }
  // Fold the overrun onto the start, including its continuing filter state.
  for(let i=0;i<fade;i++){const t=i/fade;data[i]=data[count+i]*(1-t)+data[i]*t;}
  const output=data.slice(0,count);
  let energy=0;for(const sample of output)energy+=sample*sample;
  const scale=.085/Math.max(.001,Math.sqrt(energy/count));
  for(let i=0;i<count;i++)output[i]=Math.tanh(output[i]*scale);
  return output;
}

export class ZoneAmbience {
  private voices=new Map<ZoneId,{gain:GainNode;wet:GainNode;connected:boolean;lastActive:number;target:number;wetTarget:number}>();
  constructor(private ctx:AudioContext,_noise:AudioBuffer,private dry:AudioNode,_legacyWet:GainNode){
    (Object.entries(ZONE_AMBIENCE) as [ZoneId,AmbienceProfile][]).forEach(([zone,profile],index)=>{
      const source=ctx.createBufferSource();
      // Resample a fixed-rate source instead of building 12 full hardware-rate
      // buffers on the first click (especially costly at 96/192 kHz).
      const rate=Math.min(ctx.sampleRate,16000);
      const buffer=ctx.createBuffer(2,Math.ceil(rate*14.3),rate);
      for(let channel=0;channel<2;channel++)buffer.getChannelData(channel).set(synthesizeAmbience(profile,rate,14.3,7919+index*3011+channel*131));
      source.buffer=buffer;source.loop=true;
      const gain=ctx.createGain();gain.gain.value=0;
      const wet=ctx.createGain();wet.gain.value=profile.wet;
      const reverb=ctx.createConvolver();
      const impulse=ctx.createBuffer(2,Math.ceil(ctx.sampleRate*profile.decay),ctx.sampleRate);
      const random=randomStream(7919+index);
      for(let channel=0;channel<2;channel++){
        const values=impulse.getChannelData(channel);
        for(let i=0;i<values.length;i++){
          const t=i/ctx.sampleRate;
          // Different room sizes and diffuse tails, with a short direct-sound gap.
          values[i]=t<.017?0:(random()*2-1)*Math.exp(-6*t/profile.decay);
        }
      }
      reverb.buffer=impulse;
      source.connect(gain);
      gain.connect(reverb);reverb.connect(wet);
      source.start(0,index*.71%buffer.duration);
      this.voices.set(zone,{gain,wet,connected:false,lastActive:-Infinity,target:0,wetTarget:profile.wet});
    });
  }
  update(primary:ZoneId,secondary:ZoneId,blend:number,intensity:number,anticipation:number,openness=0):void {
    const now=this.ctx.currentTime,t=Math.max(0,Math.min(1,blend));
    // Preserve audibility under tension. Presence still has priority, without
    // turning the architectural background almost off as the previous bed did.
    const duck=1-Math.max(0,Math.min(1,intensity))*.18-Math.max(0,Math.min(1,anticipation))*.12;
    for(const [zone,voice]of this.voices){
      const weight=primary===secondary?(zone===primary?1:0):zone===primary?Math.cos(t*Math.PI/2):zone===secondary?Math.sin(t*Math.PI/2):0;
      if(weight>.0001){
        voice.lastActive=now;
        if(!voice.connected){voice.gain.connect(this.dry);voice.wet.connect(this.dry);voice.connected=true;}
      }
      const target=Math.round(weight*duck*.85*1000)/1000;
      const wetTarget=Math.round(ZONE_AMBIENCE[zone].wet*(.85+Math.max(0,Math.min(1,openness))*.3)*1000)/1000;
      // Do not enqueue 24 redundant AudioParam events every rendered frame.
      if(target!==voice.target){voice.gain.gain.setTargetAtTime(target,now,.8);voice.target=target;}
      if(wetTarget!==voice.wetTarget){voice.wet.gain.setTargetAtTime(wetTarget,now,1.2);voice.wetTarget=wetTarget;}
      // Let the old room decay, then remove both paths from the live graph.
      // Unvisited rooms stay disconnected: their convolvers do no output work.
      if(voice.connected&&weight===0&&now-voice.lastActive>8){voice.gain.disconnect(this.dry);voice.wet.disconnect(this.dry);voice.connected=false;}
    }
  }
}
