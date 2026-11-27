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

/** Sparse architectural episodes with silent intervals, not normalized noise beds.
 * Smooth envelopes and a low-pass keep paper/wood detail out of the harsh band.
 * No oscillators, beat, knocks or presence voices are part of this layer.
 */
export function synthesizeAmbience(profile:AmbienceProfile,sampleRate:number,seconds:number,seed:number):Float32Array {
  const output=new Float32Array(Math.ceil(sampleRate*seconds));
  const kinds:Texture[]=['vent','pressure','whistle','draft','electric','wood','cavern','strain','duct','mass','paper','hollow'];
  const kind=kinds.indexOf(profile.texture),random=randomStream(seed+kind*3011);
  let time=1+random()*2;
  while(time<seconds-1){
    const woody=['wood','strain','mass'].includes(profile.texture);
    const papery=profile.texture==='paper';
    const duration=papery?.45+random()*1.2:woody?.65+random()*1.8:1.5+random()*3;
    const start=Math.floor(time*sampleRate),length=Math.min(Math.floor(duration*sampleRate),output.length-start);
    const cutoff=Math.min(2200,Math.max(250,profile.high*.48));
    const alpha=1-Math.exp(-2*Math.PI*cutoff/sampleRate);
    const lowAlpha=1-Math.exp(-2*Math.PI*(70+kind*17)/sampleRate);
    let low=0,air=0,grain=0;
    for(let i=0;i<length;i++){
      const t=i/length,white=random()*2-1;
      air+=alpha*(white-air);low+=lowAlpha*(white-low);
      grain+=.003*(random()-grain);
      const envelope=Math.sin(Math.PI*t)**2;
      // Small irregular folds/strain within an episode; never a gated bed.
      const detail=papery?Math.max(.12,grain):woody?Math.max(.2,grain):.7;
      const texture=woody?low*1.3+(air-low)*.16:papery?(air-low)*.7:low*.6+(air-low)*.3;
      output[start+i]+=texture*envelope*detail*.11;
    }
    time+=duration+3.5+random()*(papery?6:11);
  }
  // Leave both edges silent: looping cannot click or form a sustained hiss.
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
      const buffer=ctx.createBuffer(2,Math.ceil(rate*47.3),rate);
      for(let channel=0;channel<2;channel++)buffer.getChannelData(channel).set(synthesizeAmbience(profile,rate,47.3,7919+index*3011+channel*131));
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
      source.start(0,index*2.71%buffer.duration);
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
