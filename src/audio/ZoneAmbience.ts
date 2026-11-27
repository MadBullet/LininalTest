import type { ZoneId } from '../world/ZoneSystem';
// Three independently filtered noise beds per family: foundation, material, air.
export const ZONE_AMBIENCE:Record<ZoneId,{bands:[number,number,number];q:[number,number,number];levels:[number,number,number];period:number;wet:number}>={
  entrance_amber:{bands:[95,390,1150],q:[.6,.8,.5],levels:[.035,.012,.014],period:41,wet:.4},
  enclosed_portals:{bands:[140,580,1700],q:[1.6,3,.8],levels:[.022,.019,.008],period:29,wet:.18},
  lattice_canopy:{bands:[170,740,2100],q:[.5,2.3,1.2],levels:[.018,.014,.017],period:53,wet:.5},
  vertigo_canyon:{bands:[72,270,1300],q:[.7,.6,.5],levels:[.035,.015,.013],period:67,wet:.72},
  fluorescent_void:{bands:[110,220,660],q:[7,8,4],levels:[.021,.022,.009],period:19,wet:.24},
  pale_birch_vault:{bands:[190,470,2600],q:[.6,.9,.4],levels:[.009,.006,.008],period:71,wet:.1},
  cathedral_atrium:{bands:[82,164,520],q:[3,2,1],levels:[.03,.02,.009],period:61,wet:.78},
  tilted_subsidence:{bands:[125,340,870],q:[2.4,4,1.8],levels:[.023,.018,.009],period:37,wet:.3},
  catalog_well:{bands:[180,810,1450],q:[1.5,3.5,2.8],levels:[.015,.011,.008],period:31,wet:.22},
  monolith_collapse:{bands:[65,145,440],q:[1.2,2.4,.8],levels:[.028,.019,.012],period:79,wet:.65},
  paper_bindery:{bands:[210,920,1900],q:[.6,.7,.5],levels:[.01,.016,.011],period:23,wet:.16},
  reading_amphitheater:{bands:[98,295,780],q:[2,1.4,.6],levels:[.02,.008,.005],period:83,wet:.6},
};
export class ZoneAmbience {
  private layers:Array<{gain:GainNode;filter:BiquadFilterNode}>=[];
  constructor(private ctx:AudioContext,noise:AudioBuffer,dry:AudioNode,private wet:GainNode){
    for(let i=0;i<3;i++) {
      const source=ctx.createBufferSource();source.buffer=noise;source.loop=true;
      source.playbackRate.value=[.73,1.13,.91][i];
      const filter=ctx.createBiquadFilter();filter.type='bandpass';
      const gain=ctx.createGain();gain.gain.value=0;
      source.connect(filter).connect(gain);gain.connect(dry);gain.connect(wet);
      source.start(0,i*noise.duration/3);this.layers.push({gain,filter});
    }
  }
  private motion(zone:ZoneId,t:number,layer:number):number {
    const wave=(rate:number)=>.5+.5*Math.sin(t*rate+layer*2.13);
    switch(zone) {
      case 'entrance_amber':return .8+.2*wave(.08);
      case 'enclosed_portals':return .65+.35*Math.pow(wave(.21),3);
      case 'lattice_canopy':return .5+.25*wave(.13)+.25*wave(.37);
      case 'vertigo_canyon':return .25+.75*Math.pow(wave(.055),2);
      case 'fluorescent_void':return .78+.12*wave(1.7)+.1*wave(3.13);
      case 'pale_birch_vault':return .8+.2*wave(.035);
      case 'cathedral_atrium':return .6+.4*wave(.069);
      case 'tilted_subsidence':return .25+.75*Math.pow(wave(.12),5);
      case 'catalog_well':return .65+.2*wave(.31)+.15*wave(.49);
      case 'monolith_collapse':return .35+.65*Math.pow(wave(.043),3);
      case 'paper_bindery':return .4+.3*wave(1.21)+.2*wave(2.71)+.1*wave(4.19);
      case 'reading_amphitheater':return .4+.6*Math.pow(wave(.039),4);
    }
  }
  update(primary:ZoneId,secondary:ZoneId,blend:number,intensity:number,anticipation:number,openness=0):void {
    const a=ZONE_AMBIENCE[primary],b=ZONE_AMBIENCE[secondary],now=this.ctx.currentTime;
    const t=Math.max(0,Math.min(1,blend));
    const mix=(x:number,y:number)=>x+(y-x)*t;
    this.layers.forEach((layer,i)=>{
      const period=mix(a.period,b.period)*(1+i*.47);
      // Incommensurate slow envelopes avoid an obvious repeating cue schedule.
      const breath=(mix(this.motion(primary,now,i),this.motion(secondary,now,i)))*(.68+.2*Math.sin(now/period*Math.PI*2+i*2.7)+.12*Math.sin(now/(period*1.731)+i));
      layer.filter.frequency.setTargetAtTime(mix(a.bands[i],b.bands[i])*(1+.035*Math.sin(now/17+i)),now,2.5);
      layer.filter.Q.setTargetAtTime(mix(a.q[i],b.q[i]),now,2.5);
      layer.gain.gain.setTargetAtTime(mix(a.levels[i],b.levels[i])*breath*(1-intensity*.48)*(1-anticipation*.65),now,1.8);
    });
    this.wet.gain.setTargetAtTime(mix(a.wet,b.wet)*(.12+Math.max(0,Math.min(1,openness))*.18),now,2.5);
  }
}
