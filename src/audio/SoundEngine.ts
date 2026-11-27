import { ZoneAmbience } from './ZoneAmbience';
import type { ZoneId } from '../world/ZoneSystem';
import { clamp, lerp } from '../math/SeededRandom';

export type SurfaceMaterial = 'marble' | 'wood';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain!: GainNode;
  private outputMeter:AnalyserNode|null=null;
  private audioError='';
  private outputPlayer:HTMLAudioElement|null=null;
  private streamOutput:MediaStreamAudioDestinationNode|null=null;
  private outputRoute:'media'|'direct'='media';
  private startOutputPlayer():void {
    if(this.outputRoute!=='media'||!this.outputPlayer||!this.ctx||!this.outputMeter)return;
    const context=this.ctx,player=this.outputPlayer;
    if(!player.paused)return;
    void player.play().catch(error=>{
      if(this.ctx!==context)return;
      this.audioError=`Media output: ${String(error)}`;
      console.error('Media audio output failed; using direct output',error);
      // One route only: do not double the game's volume on fallback.
      this.outputMeter!.disconnect();this.outputMeter!.connect(context.destination);this.outputRoute='direct';
    });
  }
  private requestAudioStart():void {
    if(!this.ctx)return;
    this.startOutputPlayer();
    void this.ctx.resume().then(()=>{if(this.outputRoute==='media')this.startOutputPlayer();}).catch(error=>{this.audioError=String(error);console.error('Audio output resume failed',error);});
  }
  public setOutputRoute(route:'media'|'direct'):void {
    if(!this.ctx||!this.outputMeter)return;
    this.outputMeter.disconnect();this.outputRoute=route;this.audioError='';
    if(route==='media'&&this.streamOutput){this.outputMeter.connect(this.streamOutput);this.startOutputPlayer();}
    else {this.outputPlayer?.pause();this.outputMeter.connect(this.ctx.destination);}
  }
  public getOutputHealth():{state:string;volume:number;rms:number;error:string;route:string;mediaPaused:boolean;mediaTime:number}{
    let rms=0;if(this.outputMeter){const values=new Float32Array(this.outputMeter.fftSize);this.outputMeter.getFloatTimeDomainData(values);for(const value of values)rms+=value*value;rms=Math.sqrt(rms/values.length);}
    return {state:this.ctx?.state??'not-started',volume:this.volume,rms,error:this.audioError,route:this.outputRoute,mediaPaused:this.outputPlayer?.paused??true,mediaTime:this.outputPlayer?.currentTime??0};
  }
  private reverbNode!: ConvolverNode;
  private reverbGain!: GainNode;
  private dryGain!: GainNode;
  private noiseBuffer!: AudioBuffer;
  private vocalSatCurve!: Float32Array<ArrayBuffer>;

  // Dynamic continuous layers
  private abyssWindGain: GainNode | null = null;
  private abyssWindFilter: BiquadFilterNode | null = null;
  private droneGain: GainNode | null = null;
  private dissonanceGain: GainNode | null = null;
  private dissonanceFilter: BiquadFilterNode | null = null;
  private fluorescentGain: GainNode | null = null;
  private latticeAirGain: GainNode | null = null;
  private filamentBuzzGain: GainNode | null = null;

  private zoneAmbience:ZoneAmbience|null=null;
  private initialized = false;
  private legacyBedsMuted=false;
  private muted = false;
  private volume = 0.82;

  // Acoustic directors
  private distantEventTimer = 10.0;
  private presenceCooldown = 9.0;
  private presenceIntensity = 0;
  private roomAnticipation = 0;
  private insideAnomalyRoom = false;
  // Rare distant female scream: once every ~4 to 7 minutes (240s - 420s)
  private rareScreamTimer = 240 + Math.random() * 180;
  private stillnessTimer = 0.0;
  private whooshAccum = 0.0;
  private activePhantomTimer: number | null = null;
  private activePageFlipTimer: number | null = null;
  private playerMovingFlag = false;
  private flashlightOnFlag = false;

  // Strictly the 3 regular presence categories (6 whispers + 6 footsteps + 6 book rustles = 18 cues)
  private presenceDeck: number[] = [];
  // Shuffled 6-variant deck for the rare distant female scream
  private screamDeck: number[] = [];

  public init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
        this.requestAudioStart();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx({latencyHint:'playback',sampleRate:48000});
    // Request output while the click still owns user activation, BEFORE any
    // procedural buffers are built. Do not silently swallow device/policy errors.
    this.requestAudioStart();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 14;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.22;

    this.masterGain.connect(compressor);
    this.outputMeter=this.ctx.createAnalyser();this.outputMeter.fftSize=2048;
    compressor.connect(this.outputMeter);
    // Use the media playback session for the physical output, rather than
    // relying solely on a running WebAudio context as proof of audible output.
    this.streamOutput=this.ctx.createMediaStreamDestination();
    this.outputMeter.connect(this.streamOutput);
    this.outputPlayer=document.createElement('audio');
    this.outputPlayer.autoplay=true;this.outputPlayer.muted=false;this.outputPlayer.volume=1;
    this.outputPlayer.srcObject=this.streamOutput.stream;
    this.outputRoute='media';this.startOutputPlayer();

    this.dryGain = this.ctx.createGain();
    this.dryGain.gain.value = 0.85;
    this.dryGain.connect(this.masterGain);

    this.reverbGain = this.ctx.createGain();
    this.reverbGain.gain.value = 0.56;
    this.reverbNode = this.createCathedralReverb(4.6);
    this.reverbNode.connect(this.reverbGain);
    this.reverbGain.connect(this.masterGain);

    this.noiseBuffer = this.createPinkBrownNoiseBuffer(4.5);
    this.vocalSatCurve = this.createVocalSaturationCurve();
    this.setupContinuousAmbience();
    this.legacyBedsMuted=false;
    const zoneWet=this.ctx.createGain();zoneWet.gain.value=0;zoneWet.connect(this.reverbNode);
    this.zoneAmbience=new ZoneAmbience(this.ctx,this.noiseBuffer,this.dryGain,zoneWet);

    this.initialized = true;
  }

  public resume(): void {
    if(this.ctx?.state==='closed'){this.outputPlayer?.pause();if(this.outputPlayer)this.outputPlayer.srcObject=null;this.outputPlayer=null;this.streamOutput=null;this.ctx=null;this.initialized=false;}
    try {
      if(!this.initialized)this.init();
      this.requestAudioStart();
    } catch(error) {
      this.audioError=String(error);
      console.error('Game audio initialization failed',error);
      // Do not leave a partially built context presented as a working engine.
      this.initialized=false;
      void this.ctx?.close().catch(()=>{});
    }
  }

  public setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  private createVocalSaturationCurve(): Float32Array<ArrayBuffer> {
    const samples = 512;
    const buf = new ArrayBuffer(samples * 4);
    const curve = new Float32Array(buf);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * 2.65) * 0.92;
    }
    return curve;
  }

  private createPinkBrownNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    }
    return buf;
  }

  private createCathedralReverb(duration: number): ConvolverNode {
    const ctx = this.ctx!;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * duration);
    const impulse = ctx.createBuffer(2, len, rate);

    const earlyDelaysMs = [16, 33, 54, 81, 119, 168];
    const earlyGains = [0.42, 0.32, 0.25, 0.19, 0.14, 0.10];

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / rate;
        const env = Math.pow(1 - t / duration, 2.55) * Math.exp(-t * 0.98);
        const white = Math.random() * 2 - 1;
        const damp = clamp(0.16 + 0.52 * Math.exp(-t * 1.7), 0.07, 0.72);
        lp = lp + damp * (white - lp);
        data[i] = lp * env * 0.54;
      }
      for (let e = 0; e < earlyDelaysMs.length; e++) {
        const sampleIdx = Math.floor(((earlyDelaysMs[e] + ch * 4.2) / 1000) * rate);
        if (sampleIdx < len) {
          data[sampleIdx] += (ch === 0 ? 1 : -1) * earlyGains[e] * 0.45;
        }
      }
    }

    const conv = ctx.createConvolver();
    conv.buffer = impulse;
    return conv;
  }

  private setupContinuousAmbience(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // 1. Deep architectural sub-drone
    this.droneGain = ctx.createGain();
    this.droneGain.gain.setValueAtTime(0.001, now);
    this.droneGain.gain.exponentialRampToValueAtTime(0.15, now + 2.5);

    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 155;
    droneFilter.Q.value = 1.6;

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.048;
    lfoGain.gain.value = 38;
    lfo.connect(lfoGain);
    lfoGain.connect(droneFilter.frequency);
    lfo.start();

    const baseFreqs = [36.71, 55.0, 55.24, 82.41];
    const baseAmps = [0.28, 0.34, 0.25, 0.16];
    baseFreqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx < 2 ? 'sine' : 'triangle';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = baseAmps[idx];
      osc.connect(g);
      g.connect(droneFilter);
      osc.start();
    });
    droneFilter.connect(this.droneGain);
    this.droneGain.connect(this.dryGain);

    // 2. Ominous Uncanny Dissonance Layer
    this.dissonanceGain = ctx.createGain();
    this.dissonanceGain.gain.value = 0.025;

    this.dissonanceFilter = ctx.createBiquadFilter();
    this.dissonanceFilter.type = 'bandpass';
    this.dissonanceFilter.frequency.value = 195;
    this.dissonanceFilter.Q.value = 2.4;

    const eerieLfo = ctx.createOscillator();
    const eerieLfoGain = ctx.createGain();
    eerieLfo.frequency.value = 0.031;
    eerieLfoGain.gain.value = 2.2;
    eerieLfo.connect(eerieLfoGain);
    eerieLfo.start();

    [58.27, 77.78, 116.54, 155.56].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.value = f;
      eerieLfoGain.connect(osc.detune);
      const g = ctx.createGain();
      g.gain.value = 0.14 / (1 + idx * 0.45);
      osc.connect(g);
      g.connect(this.dissonanceFilter!);
      osc.start();
    });
    this.dissonanceFilter.connect(this.dissonanceGain);
    this.dissonanceGain.connect(this.reverbNode);
    this.dissonanceGain.connect(this.dryGain);

    // 3. Cold Fluorescent 100Hz/200Hz Ballast Hum Layer
    this.fluorescentGain = ctx.createGain();
    this.fluorescentGain.gain.value = 0.0;
    const humBp = ctx.createBiquadFilter();
    humBp.type = 'bandpass';
    humBp.frequency.value = 200;
    humBp.Q.value = 3.5;
    [100.0, 200.2, 300.1].forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.08 / (i + 1);
      osc.connect(g);
      g.connect(humBp);
      osc.start();
    });
    humBp.connect(this.fluorescentGain);
    this.fluorescentGain.connect(this.dryGain);

    // 4. High Glassy Lattice Draft
    this.latticeAirGain = ctx.createGain();
    this.latticeAirGain.gain.value = 0.008;
    const latSrc = ctx.createBufferSource();
    latSrc.buffer = this.noiseBuffer;
    latSrc.loop = true;
    const latBp = ctx.createBiquadFilter();
    latBp.type = 'bandpass';
    latBp.frequency.value = 740;
    latBp.Q.value = 6.5;
    latSrc.connect(latBp);
    latBp.connect(this.latticeAirGain);
    this.latticeAirGain.connect(this.reverbNode);
    latSrc.start();

    // 5. Dynamic Abyss Wind & Freefall Rush
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    this.abyssWindFilter = ctx.createBiquadFilter();
    this.abyssWindFilter.type = 'bandpass';
    this.abyssWindFilter.frequency.value = 155;
    this.abyssWindFilter.Q.value = 0.9;

    this.abyssWindGain = ctx.createGain();
    this.abyssWindGain.gain.value = 0.025;

    windSrc.connect(this.abyssWindFilter);
    this.abyssWindFilter.connect(this.abyssWindGain);
    this.abyssWindGain.connect(this.dryGain);
    this.abyssWindGain.connect(this.reverbNode);
    windSrc.start();

    // 6. Subtle Analog Flashlight Filament Buzz (audible only when distorting near an anomaly!)
    this.filamentBuzzGain = ctx.createGain();
    this.filamentBuzzGain.gain.value = 0.0;
    const buzzBp = ctx.createBiquadFilter();
    buzzBp.type = 'bandpass';
    buzzBp.frequency.value = 1680;
    buzzBp.Q.value = 4.2;
    [136, 412, 1740].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 2 ? 'sine' : 'sawtooth';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = idx === 2 ? 0.022 : 0.045;
      osc.connect(g);
      g.connect(buzzBp);
      osc.start();
    });
    buzzBp.connect(this.filamentBuzzGain);
    this.filamentBuzzGain.connect(this.dryGain);
  }

  public setFlashlightAnomalyBuzz(intensity: number): void {
    if (!this.initialized || !this.ctx || !this.filamentBuzzGain) return;
    const target = clamp(intensity, 0, 1) * 0.24;
    this.filamentBuzzGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
  }

  public setZoneAudioMood(
    darkness: number,
    dissonance: number,
    fluorescentHum: number,
    highLatticeAir: number,
    seamIntensity: number
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    // Legacy continuous beds are muted: zone-specific material/air layers replace them.
    if(this.legacyBedsMuted)return;this.legacyBedsMuted=true;
    const now=this.ctx.currentTime;
    for(const gain of [this.droneGain,this.dissonanceGain,this.fluorescentGain,this.latticeAirGain,this.filamentBuzzGain]) gain?.gain.setTargetAtTime(0,now,1.5);
  }

  public setZoneAmbience(primary:ZoneId,secondary:ZoneId,blend:number,openness=0):void {
    this.zoneAmbience?.update(primary,secondary,blend,this.presenceIntensity,this.roomAnticipation,openness);
  }

  public setPresenceContext(intensity:number, anticipation:number, inside:boolean): void {
    this.presenceIntensity=clamp(intensity,0,1);
    this.roomAnticipation=clamp(anticipation,0,1);
    this.insideAnomalyRoom=inside;
    if(this.initialized&&this.ctx&&this.reverbGain) {
      this.reverbGain.gain.setTargetAtTime(inside?.78:lerp(.56,.25,this.roomAnticipation),this.ctx.currentTime,1.2);
    }
  }

  public update(
    dt: number,
    playerVelY: number,
    horizSpeed: number,
    cameraPitch: number,
    overAbyssFactor: number,
    isFallingInAbyss: boolean,
    flashlightOn: boolean
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    this.playerMovingFlag = horizSpeed > 0.35;
    this.flashlightOnFlag = flashlightOn;
    if (horizSpeed < 0.2 && !isFallingInAbyss) {
      this.stillnessTimer += dt;
    } else {
      this.stillnessTimer = 0;
    }

    const fallSpeed = Math.max(0, -playerVelY);
    const lookDownFactor = clamp((-cameraPitch - 0.25) / 0.9, 0, 1);

    const targetWindGain = isFallingInAbyss
      ? clamp(0.14 + (fallSpeed / 42) * 0.58, 0.14, 0.72)
      : clamp(0.022 + overAbyssFactor * 0.048 + lookDownFactor * 0.042 + (fallSpeed / 25) * 0.18, 0.02, 0.35);

    const targetWindFreq = isFallingInAbyss
      ? clamp(240 + fallSpeed * 32, 240, 1850)
      : clamp(140 + overAbyssFactor * 80 + lookDownFactor * 95 + fallSpeed * 18, 135, 900);

    if (this.abyssWindGain && this.abyssWindFilter) {
      this.abyssWindGain.gain.setTargetAtTime(targetWindGain*(1-this.roomAnticipation*.65), now, 0.6);
      this.abyssWindFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.08);
    }

    if (isFallingInAbyss && fallSpeed > 9.0) {
      this.whooshAccum += dt * clamp(fallSpeed * 0.24, 1.8, 7.5);
      if (this.whooshAccum >= 1.0) {
        this.whooshAccum -= 1.0;
        this.playPassingShelfWhoosh(clamp(fallSpeed / 42, 0.25, 1.0));
      }
    } else {
      this.whooshAccum = 0;
    }

    if (isFallingInAbyss) return;

    // The wave director gates all regular presence. Approaches fall quiet;
    // player footsteps remain untouched. No extra structural/knock category.
    if (this.presenceIntensity > .45 && this.roomAnticipation < .5) {
      this.presenceCooldown -= dt;
      if(this.presenceCooldown<=0) {
        this.presenceCooldown=9+Math.random()*8;
        this.triggerNextShuffledPresenceEvent();
      }
    }

    // 3. Extremely rare event: Distant Female Scream (6 variants, once every ~4 to 7 minutes!)
    this.rareScreamTimer -= dt;
    if (this.rareScreamTimer <= 0) {
      this.rareScreamTimer = 240 + Math.random() * 180; // 4.0 – 7.0 minutes cooldown
      this.triggerNextRareFemaleScream();
    }
  }

  private drawFromPresenceDeck(): number {
    if (this.presenceDeck.length === 0) {
      // 0..5 = Whispers (6 variants), 6..11 = Footstep rustles (6 variants), 12..17 = Book rustles (6 variants)
      this.presenceDeck = Array.from({ length: 18 }, (_, i) => i);
      for (let i = this.presenceDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = this.presenceDeck[i];
        this.presenceDeck[i] = this.presenceDeck[j];
        this.presenceDeck[j] = tmp;
      }
    }
    return this.presenceDeck.pop()!;
  }

  private triggerNextShuffledPresenceEvent(): void {
    const cue = this.drawFromPresenceDeck();
    const randSide = (Math.random() < 0.5 ? -1 : 1) * (0.44 + Math.random() * 0.50);

    if (cue < 6) {
      this.playWhisperVariant(cue, randSide);
    } else if (cue < 12) {
      this.playFootstepRustleVariant(cue - 6, randSide);
    } else {
      this.playBookRustleVariant(cue - 12, randSide);
    }
  }

  public triggerNextRareFemaleScream(): void {
    if (this.screamDeck.length === 0) {
      this.screamDeck = [0, 1, 2, 3, 4, 5];
      for (let i = this.screamDeck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = this.screamDeck[i];
        this.screamDeck[i] = this.screamDeck[j];
        this.screamDeck[j] = tmp;
      }
    }
    const variant = this.screamDeck.pop()!;
    const panSide = (Math.random() < 0.5 ? -1 : 1) * (0.38 + Math.random() * 0.56);
    this.playDistantFemaleScreamVariant(variant, panSide);
  }

  // ============================================================================
  // CATEGORY 1: WHISPERS BEHIND A CORNER (6 DISTINCT VARIANTS)
  // ============================================================================
  public playWhisperVariant(variant: number, panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const createCornerBus = (p: number, dryAmt: number) => {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3300; // Muffled around a wooden corner
      const pan = ctx.createStereoPanner();
      pan.pan.value = clamp(p, -1, 1);
      lp.connect(pan);
      pan.connect(this.reverbNode);
      const dry = ctx.createGain();
      dry.gain.value = dryAmt;
      pan.connect(dry);
      dry.connect(this.dryGain);
      return lp;
    };

    const spawnSyllable = (
      dest: AudioNode,
      t: number,
      dur: number,
      f1Start: number,
      f1End: number,
      f2Start: number,
      f2End: number,
      peakGain: number
    ) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      // Aspirated throat formant F1 + sibilant consonant formant F2
      const bp1 = ctx.createBiquadFilter();
      bp1.type = 'bandpass';
      bp1.frequency.setValueAtTime(f1Start, t);
      bp1.frequency.linearRampToValueAtTime(f1End, t + dur);
      bp1.Q.value = 4.6;

      const bp2 = ctx.createBiquadFilter();
      bp2.type = 'bandpass';
      bp2.frequency.setValueAtTime(f2Start, t);
      bp2.frequency.linearRampToValueAtTime(f2End, t + dur);
      bp2.Q.value = 6.8;

      const g1 = ctx.createGain();
      g1.gain.value = 0.65;
      const g2 = ctx.createGain();
      g2.gain.value = 0.85;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0005, t);
      env.gain.linearRampToValueAtTime(peakGain, t + dur * 0.28);
      env.gain.exponentialRampToValueAtTime(0.0005, t + dur);

      src.connect(bp1);
      src.connect(bp2);
      bp1.connect(g1);
      bp2.connect(g2);
      g1.connect(env);
      g2.connect(env);
      env.connect(dest);
      src.start(t, Math.random() * 2.4, dur + 0.03);
    };

    switch (variant % 6) {
      case 0: {
        // Variant 0: Frantic rapid 5-syllable whispered phrase behind a row
        const bus = createCornerBus(panVal, 0.44);
        const offsets = [0.0, 0.16, 0.31, 0.50, 0.68];
        offsets.forEach((off, i) => {
          spawnSyllable(
            bus,
            now + off,
            0.17,
            640 + (i % 3) * 140,
            560 + ((i + 1) % 3) * 110,
            2100 + (i % 2) * 680,
            2650 - (i % 3) * 320,
            0.095 - i * 0.01
          );
        });
        break;
      }
      case 1: {
        // Variant 1: Slow drawn-out breathy warning murmur ("шшш-ааа...")
        const bus = createCornerBus(panVal, 0.48);
        spawnSyllable(bus, now, 0.62, 760, 520, 2950, 1850, 0.082);
        spawnSyllable(bus, now + 0.58, 0.92, 540, 410, 1780, 1320, 0.068);
        break;
      }
      case 2: {
        // Variant 2: Two distinct voices whispering back-and-forth across corners
        const busA = createCornerBus(panVal, 0.42);
        const busB = createCornerBus(-panVal * 0.78, 0.35);
        spawnSyllable(busA, now, 0.22, 680, 790, 2350, 2800, 0.085);
        spawnSyllable(busA, now + 0.24, 0.26, 750, 580, 2600, 1950, 0.075);
        spawnSyllable(busB, now + 0.68, 0.20, 880, 960, 3100, 2550, 0.072);
        spawnSyllable(busB, now + 0.90, 0.28, 920, 690, 2750, 2100, 0.068);
        spawnSyllable(busB, now + 1.20, 0.24, 710, 560, 2200, 1750, 0.055);
        break;
      }
      case 3: {
        // Variant 3: Obsessive rhythmic 4-beat whispered counting cadence
        const bus = createCornerBus(panVal, 0.40);
        [0.0, 0.34, 0.68, 1.02].forEach((off, idx) => {
          spawnSyllable(
            bus,
            now + off,
            0.22,
            610 + idx * 45,
            530,
            1950 + (idx % 2) * 540,
            2450,
            0.080 - idx * 0.008
          );
        });
        break;
      }
      case 4: {
        // Variant 4: Close urgent 2-syllable hiss-whisper right around the shelf end, cutting off sharply
        const bus = createCornerBus(clamp(panVal * 1.15, -0.95, 0.95), 0.58);
        spawnSyllable(bus, now, 0.14, 820, 920, 3250, 2900, 0.105);
        spawnSyllable(bus, now + 0.15, 0.13, 890, 640, 2750, 2100, 0.095);
        break;
      }
      default: {
        // Variant 5: Receding drifting chorus-like whisper fading down an aisle
        const bus = createCornerBus(panVal, 0.30);
        [0.0, 0.22, 0.48, 0.78, 1.12].forEach((off, idx) => {
          const att = Math.pow(0.76, idx);
          spawnSyllable(
            bus,
            now + off,
            0.34,
            720 - idx * 35,
            510 - idx * 25,
            2450 - idx * 180,
            1750 - idx * 120,
            0.082 * att
          );
        });
        break;
      }
    }
  }

  // ============================================================================
  // CATEGORY 2: FOOTSTEP RUSTLES (6 DISTINCT VARIANTS)
  // ============================================================================
  public playFootstepRustleVariant(variant: number, panVal: number): void {
    if (!this.initialized || !this.ctx) return;

    switch (variant % 6) {
      case 0: {
        // Variant 0: Slow dragging shuffle steps behind an adjacent bookcase
        const total = 4;
        let idx = 0;
        const tick = () => {
          if (!this.ctx || idx >= total) return;
          const ctx = this.ctx;
          const now = ctx.currentTime;
          const pan = ctx.createStereoPanner();
          pan.pan.value = clamp(panVal + (idx - 1.5) * 0.08, -1, 1);
          pan.connect(this.reverbNode);
          const dry = ctx.createGain();
          dry.gain.value = 0.36;
          pan.connect(dry);
          dry.connect(this.dryGain);

          // Sole/cloth drag rustle + dull thump
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(680, now);
          bp.frequency.linearRampToValueAtTime(980, now + 0.26);
          bp.Q.value = 2.6;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.078, now + 0.08);
          g.gain.exponentialRampToValueAtTime(0.0008, now + 0.32);
          src.connect(bp);
          bp.connect(g);
          g.connect(pan);
          src.start(now, Math.random() * 2.0, 0.35);

          this.playSingleDistantPhantomStep(panVal, 0.78);
          idx++;
          window.setTimeout(tick, 790 + Math.random() * 160);
        };
        tick();
        break;
      }
      case 1: {
        // Variant 1: Hurried overhead footsteps across ceiling shelves
        this.triggerCeilingFootstepsOverhead();
        break;
      }
      case 2: {
        // Variant 2: Hesitant stalking steps in parallel aisle that freeze if player runs
        this.triggerPhantomAisleFootsteps();
        break;
      }
      case 3: {
        // Variant 3: Rapid receding scurrying steps fading into darkness
        const total = 7;
        let idx = 0;
        const tick = () => {
          if (!this.ctx || idx >= total) return;
          const atten = Math.pow(0.74, idx);
          this.playSingleDistantPhantomStep(panVal * (1 - idx * 0.06), atten * 1.05);
          idx++;
          window.setTimeout(tick, 205 + idx * 18);
        };
        tick();
        break;
      }
      case 4: {
        // Variant 4: Soft bare/cloth weight-shift steps right around a nearby corner with board creak
        const ctx = this.ctx;
        const now = ctx.currentTime;
        const pan = ctx.createStereoPanner();
        pan.pan.value = clamp(panVal, -1, 1);
        pan.connect(this.reverbNode);
        const dry = ctx.createGain();
        dry.gain.value = 0.48;
        pan.connect(dry);
        dry.connect(this.dryGain);

        [0.0, 0.46, 0.98].forEach((off, i) => {
          const t = now + off;
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 820 + i * 140;
          bp.Q.value = 2.2;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.072, t + 0.045);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 0.19);
          src.connect(bp);
          bp.connect(g);
          g.connect(pan);
          src.start(t, Math.random() * 2.0, 0.22);
        });

        // Subtle old floorboard creak on 2nd step
        const creak = ctx.createOscillator();
        creak.type = 'sawtooth';
        creak.frequency.setValueAtTime(265, now + 0.48);
        creak.frequency.linearRampToValueAtTime(212, now + 0.76);
        const cf = ctx.createBiquadFilter();
        cf.type = 'bandpass';
        cf.frequency.value = 540;
        cf.Q.value = 6.5;
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.0005, now + 0.48);
        cg.gain.linearRampToValueAtTime(0.036, now + 0.56);
        cg.gain.exponentialRampToValueAtTime(0.0005, now + 0.78);
        creak.connect(cf);
        cf.connect(cg);
        cg.connect(pan);
        creak.start(now + 0.48);
        creak.stop(now + 0.80);
        break;
      }
      default: {
        // Variant 5: Measured deep resonant steps from a lower tier below
        const ctx = this.ctx;
        const now = ctx.currentTime;
        const pan = ctx.createStereoPanner();
        pan.pan.value = clamp(panVal * 0.7, -1, 1);
        pan.connect(this.reverbNode);
        const dry = ctx.createGain();
        dry.gain.value = 0.18;
        pan.connect(dry);
        dry.connect(this.dryGain);

        [0.0, 0.64, 1.30, 1.98].forEach((off, idx) => {
          const t = now + off;
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(78 + (idx % 2) * 8, t);
          osc.frequency.exponentialRampToValueAtTime(34, t + 0.18);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.11 * Math.pow(0.88, idx), t);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 0.21);
          osc.connect(g);
          g.connect(pan);
          osc.start(t);
          osc.stop(t + 0.23);
        });
        break;
      }
    }
  }

  // ============================================================================
  // CATEGORY 3: BOOK & PAGE RUSTLES (6 DISTINCT VARIANTS)
  // ============================================================================
  public playBookRustleVariant(variant: number, panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    switch (variant % 6) {
      case 0: {
        // Variant 0: Slow deliberate turning of 3 heavy archival pages
        const pan = ctx.createStereoPanner();
        pan.pan.value = clamp(panVal, -1, 1);
        pan.connect(this.reverbNode);
        const dry = ctx.createGain();
        dry.gain.value = 0.50;
        pan.connect(dry);
        dry.connect(this.dryGain);

        [0.0, 0.58, 1.22].forEach((off, idx) => {
          const t = now + off;
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(1350 + idx * 180, t);
          bp.frequency.linearRampToValueAtTime(2650, t + 0.14);
          bp.frequency.linearRampToValueAtTime(980, t + 0.34);
          bp.Q.value = 2.1;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0008, t);
          g.gain.linearRampToValueAtTime(0.088, t + 0.06);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 0.36);
          src.connect(bp);
          bp.connect(g);
          g.connect(pan);
          src.start(t, Math.random() * 2.0, 0.38);
        });
        break;
      }
      case 1: {
        // Variant 1: Nervous rapid thumb-riffle through pages (stops if flashlight turns on!)
        this.triggerRapidPageFlipping(panVal);
        break;
      }
      case 2: {
        // Variant 2: Tight book spine pulled from shelf and pushed back in
        this.playBookPulledAndReturned(panVal);
        break;
      }
      case 3: {
        // Variant 3: Cascade of loose paper leaves fluttering down into a chasm
        const pan = ctx.createStereoPanner();
        pan.pan.value = clamp(panVal, -1, 1);
        pan.connect(this.reverbNode);
        const dry = ctx.createGain();
        dry.gain.value = 0.38;
        pan.connect(dry);
        dry.connect(this.dryGain);

        for (let i = 0; i < 8; i++) {
          const t = now + i * (0.09 + Math.random() * 0.04);
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2200 + (i % 3) * 420, t);
          bp.frequency.exponentialRampToValueAtTime(1150, t + 0.12);
          bp.Q.value = 2.4;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0006, t);
          g.gain.linearRampToValueAtTime(0.075 * Math.pow(0.86, i), t + 0.025);
          g.gain.exponentialRampToValueAtTime(0.0006, t + 0.14);
          src.connect(bp);
          bp.connect(g);
          g.connect(pan);
          src.start(t, Math.random() * 2.4, 0.16);
        }
        break;
      }
      case 4: {
        // Variant 4: Heavy hardcover tome snapped shut in the dark + brief page puff
        const pan = ctx.createStereoPanner();
        pan.pan.value = clamp(panVal, -1, 1);
        pan.connect(this.reverbNode);
        const dry = ctx.createGain();
        dry.gain.value = 0.42;
        pan.connect(dry);
        dry.connect(this.dryGain);

        const puff = ctx.createBufferSource();
        puff.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1950, now);
        bp.frequency.exponentialRampToValueAtTime(720, now + 0.14);
        bp.Q.value = 1.8;
        const pg = ctx.createGain();
        pg.gain.setValueAtTime(0.001, now);
        pg.gain.linearRampToValueAtTime(0.11, now + 0.02);
        pg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        puff.connect(bp);
        bp.connect(pg);
        pg.connect(pan);
        puff.start(now, Math.random() * 2.0, 0.18);

        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(142, now + 0.02);
        osc.frequency.exponentialRampToValueAtTime(48, now + 0.13);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.15, now + 0.02);
        og.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.connect(og);
        og.connect(pan);
        osc.start(now + 0.02);
        osc.stop(now + 0.16);
        break;
      }
      default: {
        // Variant 5: Fingers / sleeve trailing across a row of book spines
        const pan = ctx.createStereoPanner();
        pan.pan.value = clamp(panVal, -1, 1);
        pan.connect(this.reverbNode);
        const dry = ctx.createGain();
        dry.gain.value = 0.46;
        pan.connect(dry);
        dry.connect(this.dryGain);

        for (let i = 0; i < 6; i++) {
          const t = now + i * 0.135;
          const src = ctx.createBufferSource();
          src.buffer = this.noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1080 + (i % 3) * 210;
          bp.Q.value = 3.0;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0008, t);
          g.gain.linearRampToValueAtTime(0.068, t + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);
          src.connect(bp);
          bp.connect(g);
          g.connect(pan);
          src.start(t, Math.random() * 2.0, 0.13);
        }
        break;
      }
    }
  }

  // ============================================================================
  // CATEGORY 4: EXTREMELY RARE DISTANT FEMALE SCREAM (6 DISTINCT VARIANTS)
  // Synthesized via glottal harmonics + vocal-cord jitter + female open-throat
  // formant bank (F1/F2/F3) + air absorption + multi-canyon stereo slapback echo.
  // ============================================================================
  public playDistantFemaleScreamVariant(variant: number, panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const triggerVocalBurst = (
      startT: number,
      dur: number,
      f0Start: number,
      f0Peak: number,
      f0End: number,
      peakGain: number,
      distCutoff: number,
      panPos: number
    ) => {
      // Distance air-absorption filter + stereo placement + canyon slapback echo
      const distLp = ctx.createBiquadFilter();
      distLp.type = 'lowpass';
      distLp.frequency.setValueAtTime(distCutoff, startT);
      distLp.frequency.exponentialRampToValueAtTime(Math.max(680, distCutoff * 0.62), startT + dur);

      const pan = ctx.createStereoPanner();
      pan.pan.value = clamp(panPos, -1, 1);
      distLp.connect(pan);

      // Far-away acoustic balance: tiny dry signal, deep cathedral chasm reverb + opposite-wall echo!
      const drySend = ctx.createGain();
      drySend.gain.value = 0.11;
      pan.connect(drySend);
      drySend.connect(this.dryGain);
      pan.connect(this.reverbNode);

      const echoDelay = ctx.createDelay(1.2);
      echoDelay.delayTime.value = 0.44;
      const echoLp = ctx.createBiquadFilter();
      echoLp.type = 'lowpass';
      echoLp.frequency.value = 1150;
      const echoPan = ctx.createStereoPanner();
      echoPan.pan.value = clamp(-panPos * 0.72, -1, 1);
      const echoGain = ctx.createGain();
      echoGain.gain.value = 0.36;
      distLp.connect(echoDelay);
      echoDelay.connect(echoLp);
      echoLp.connect(echoPan);
      echoPan.connect(echoGain);
      echoGain.connect(this.reverbNode);

      // Glottal source (sawtooth + detuned harmonic + vocal roughness LFO + waveshaper)
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';

      osc1.frequency.setValueAtTime(f0Start, startT);
      osc1.frequency.exponentialRampToValueAtTime(f0Peak, startT + dur * 0.24);
      osc1.frequency.exponentialRampToValueAtTime(f0End, startT + dur);

      osc2.frequency.setValueAtTime(f0Start * 1.006, startT);
      osc2.frequency.exponentialRampToValueAtTime(f0Peak * 1.005, startT + dur * 0.24);
      osc2.frequency.exponentialRampToValueAtTime(f0End * 0.996, startT + dur);

      // Human vocal jitter + scream tension vibrato
      const vib = ctx.createOscillator();
      vib.frequency.value = 6.4 + Math.random() * 1.4;
      const vibG = ctx.createGain();
      vibG.gain.value = 14;
      vib.connect(vibG);
      vibG.connect(osc1.frequency);
      vibG.connect(osc2.frequency);

      const rough = ctx.createOscillator();
      rough.frequency.value = 29 + Math.random() * 7;
      const roughG = ctx.createGain();
      roughG.gain.value = 9.5;
      rough.connect(roughG);
      roughG.connect(osc1.frequency);

      // High-pressure vocal breath turbulence
      const breath = ctx.createBufferSource();
      breath.buffer = this.noiseBuffer;
      const breathHp = ctx.createBiquadFilter();
      breathHp.type = 'highpass';
      breathHp.frequency.value = 1350;
      const breathG = ctx.createGain();
      breathG.gain.value = 0.52;
      breath.connect(breathHp);
      breathHp.connect(breathG);

      const shaper = ctx.createWaveShaper();
      shaper.curve = this.vocalSatCurve;

      const srcMix = ctx.createGain();
      srcMix.gain.value = 0.55;
      osc1.connect(srcMix);
      osc2.connect(srcMix);
      breathG.connect(srcMix);
      srcMix.connect(shaper);

      // Parallel Female Open-Throat Scream Formants: F1 (~960Hz), F2 (~1920Hz), F3 (~3150Hz)
      const formants = [
        { freq: 960, q: 4.2, amp: 0.72 },
        { freq: 1920, q: 5.0, amp: 0.58 },
        { freq: 3120, q: 6.0, amp: 0.32 },
      ];

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0004, startT);
      env.gain.linearRampToValueAtTime(peakGain, startT + Math.min(0.09, dur * 0.18));
      env.gain.setValueAtTime(peakGain * 0.92, startT + dur * 0.55);
      env.gain.exponentialRampToValueAtTime(0.0004, startT + dur);

      formants.forEach((fm) => {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(fm.freq, startT);
        bp.frequency.linearRampToValueAtTime(fm.freq * 0.88, startT + dur);
        bp.Q.value = fm.q;
        const fg = ctx.createGain();
        fg.gain.value = fm.amp;
        shaper.connect(bp);
        bp.connect(fg);
        fg.connect(env);
      });

      env.connect(distLp);

      osc1.start(startT);
      osc2.start(startT);
      vib.start(startT);
      rough.start(startT);
      breath.start(startT, Math.random() * 1.8, dur + 0.05);

      const stopAt = startT + dur + 0.04;
      osc1.stop(stopAt);
      osc2.stop(stopAt);
      vib.stop(stopAt);
      rough.stop(stopAt);
    };

    switch (variant % 6) {
      case 0:
        // Variant 0: Sharp terror shriek in a far canyon, abruptly cut short
        triggerVocalBurst(now, 0.88, 640, 880, 760, 0.14, 2150, panVal);
        break;
      case 1:
        // Variant 1: Long falling-into-the-abyss female scream (downward Doppler pitch & darkening cutoff)
        triggerVocalBurst(now, 2.05, 830, 910, 470, 0.13, 1850, panVal);
        break;
      case 2:
        // Variant 2: Double breathless cry muffled behind thick stacks
        triggerVocalBurst(now, 0.38, 690, 820, 740, 0.10, 1550, panVal);
        triggerVocalBurst(now + 0.52, 1.15, 720, 920, 620, 0.135, 1680, panVal * 0.92);
        break;
      case 3:
        // Variant 3: High piercing cathedral-vault wail-scream from upper tiers
        triggerVocalBurst(now, 1.52, 740, 965, 810, 0.125, 2350, panVal);
        break;
      case 4:
        // Variant 4: Trembling breaking-voice cry across the dark void
        triggerVocalBurst(now, 0.62, 660, 890, 790, 0.13, 1950, panVal);
        triggerVocalBurst(now + 0.60, 0.72, 620, 760, 520, 0.095, 1650, panVal);
        break;
      default:
        // Variant 5: Distant desperate cry across a lateral chasm
        triggerVocalBurst(now, 1.18, 780, 870, 650, 0.13, 1900, panVal);
        break;
    }
  }

  private triggerCeilingFootstepsOverhead(): void {
    if (!this.initialized || !this.ctx) return;
    const startPan = (Math.random() < 0.5 ? -1 : 1) * 0.78;
    const endPan = -startPan * (0.5 + Math.random() * 0.4);
    const total = 5 + Math.floor(Math.random() * 3);
    let idx = 0;

    const stepTick = () => {
      if (!this.ctx || idx >= total) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const p = startPan + (endPan - startPan) * (idx / Math.max(1, total - 1));

      const pan = ctx.createStereoPanner();
      pan.pan.value = clamp(p, -1, 1);
      pan.connect(this.reverbNode);
      const dry = ctx.createGain();
      dry.gain.value = 0.45;
      pan.connect(dry);
      dry.connect(this.dryGain);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(104 + (idx % 2) * 11, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.12);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.16, now);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(og);
      og.connect(pan);
      osc.start(now);
      osc.stop(now + 0.15);

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 460 + (idx % 3) * 90;
      bp.Q.value = 4.5;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.055, now + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.13);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(pan);
      src.start(now + 0.02, Math.random() * 2.0, 0.14);

      idx++;
      window.setTimeout(stepTick, 290 + Math.random() * 75);
    };
    stepTick();
  }

  private playBookPulledAndReturned(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    const dry = ctx.createGain();
    dry.gain.value = 0.52;
    pan.connect(dry);
    dry.connect(this.dryGain);

    const s1 = ctx.createBufferSource();
    s1.buffer = this.noiseBuffer;
    const bp1 = ctx.createBiquadFilter();
    bp1.type = 'bandpass';
    bp1.frequency.setValueAtTime(950, now);
    bp1.frequency.linearRampToValueAtTime(1650, now + 0.34);
    bp1.Q.value = 2.4;
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.001, now);
    g1.gain.linearRampToValueAtTime(0.13, now + 0.08);
    g1.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    s1.connect(bp1);
    bp1.connect(g1);
    g1.connect(pan);
    s1.start(now, Math.random() * 2.0, 0.42);

    const t2 = now + 1.15;
    const s2 = ctx.createBufferSource();
    s2.buffer = this.noiseBuffer;
    const bp2 = ctx.createBiquadFilter();
    bp2.type = 'bandpass';
    bp2.frequency.setValueAtTime(1400, t2);
    bp2.frequency.linearRampToValueAtTime(780, t2 + 0.28);
    bp2.Q.value = 2.6;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.001, t2);
    g2.gain.linearRampToValueAtTime(0.11, t2 + 0.06);
    g2.gain.exponentialRampToValueAtTime(0.001, t2 + 0.30);
    s2.connect(bp2);
    bp2.connect(g2);
    g2.connect(pan);
    s2.start(t2, Math.random() * 2.0, 0.34);

    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(125, t2 + 0.25);
    thud.frequency.exponentialRampToValueAtTime(52, t2 + 0.34);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.12, t2 + 0.25);
    tg.gain.exponentialRampToValueAtTime(0.001, t2 + 0.36);
    thud.connect(tg);
    tg.connect(pan);
    thud.start(t2 + 0.25);
    thud.stop(t2 + 0.38);
  }

  private triggerRapidPageFlipping(panVal: number): void {
    if (this.activePageFlipTimer !== null || !this.initialized || !this.ctx) return;
    const totalFlips = 6 + Math.floor(Math.random() * 4);
    let flip = 0;
    const wasLightOnAtStart = this.flashlightOnFlag;

    const tick = () => {
      if (!this.ctx || flip >= totalFlips || (!wasLightOnAtStart && this.flashlightOnFlag)) {
        this.activePageFlipTimer = null;
        return;
      }
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const pan = ctx.createStereoPanner();
      pan.pan.value = clamp(panVal, -1, 1);
      pan.connect(this.reverbNode);
      const dry = ctx.createGain();
      dry.gain.value = 0.55;
      pan.connect(dry);
      dry.connect(this.dryGain);

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1850 + (flip % 3) * 320, now);
      bp.frequency.exponentialRampToValueAtTime(3400, now + 0.06);
      bp.Q.value = 1.9;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.11, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      src.start(now, Math.random() * 2.5, 0.13);

      flip++;
      this.activePageFlipTimer = window.setTimeout(tick, 135 + Math.random() * 85);
    };
    tick();
  }

  private triggerPhantomAisleFootsteps(): void {
    if (this.activePhantomTimer !== null) return;
    const sidePan = (Math.random() < 0.5 ? -1 : 1) * (0.58 + Math.random() * 0.34);
    const totalSteps = 3 + Math.floor(Math.random() * 3);
    let step = 0;

    const tick = () => {
      if (step >= totalSteps || (step >= 1 && this.playerMovingFlag && Math.random() < 0.65)) {
        this.activePhantomTimer = null;
        return;
      }
      this.playSingleDistantPhantomStep(sidePan, 1.0 - step * 0.14);
      step++;
      this.activePhantomTimer = window.setTimeout(tick, 680 + Math.random() * 190);
    };
    tick();
  }

  private playSingleDistantPhantomStep(panVal: number, distAtten: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);

    const lowDry = ctx.createGain();
    lowDry.gain.value = 0.22;
    pan.connect(lowDry);
    lowDry.connect(this.dryGain);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92 + Math.random() * 14, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.12);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.095 * distAtten, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.15);

    osc.connect(g);
    g.connect(pan);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  // ============================================================================
  // ENVIRONMENTAL ANOMALY & NEW v0.04 MECHANICS CUES
  // ============================================================================
  public playPeripheralShadowVanish(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    const dry = ctx.createGain();
    dry.gain.value = 0.42;
    pan.connect(dry);
    dry.connect(this.dryGain);

    // Uncanny spatial-seam air implosion + reversed paper-void warp (not human cloth!)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(31, now + 0.24);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.14, now);
    sg.gain.exponentialRampToValueAtTime(0.0008, now + 0.26);
    sub.connect(sg);
    sg.connect(pan);
    sub.start(now);
    sub.stop(now + 0.28);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(480, now);
    bp.frequency.exponentialRampToValueAtTime(2450, now + 0.19);
    bp.Q.value = 4.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.085, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);
    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    src.start(now, Math.random() * 2.0, 0.24);
  }

  public playOldSwitchClick(panVal: number, gainScale = 1.0): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    pan.connect(this.dryGain);

    [0.0, 0.028].forEach((off, idx) => {
      const t = now + off;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? 1850 : 1240, t);
      osc.frequency.exponentialRampToValueAtTime(340, t + 0.022);

      const g = ctx.createGain();
      g.gain.setValueAtTime((idx === 0 ? 0.14 : 0.09) * gainScale, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.026);

      osc.connect(g);
      g.connect(pan);
      osc.start(t);
      osc.stop(t + 0.03);
    });
  }

  public playSubtleShiftBehind(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    pan.connect(this.dryGain);

    const drag = ctx.createBufferSource();
    drag.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(240, now);
    bp.frequency.linearRampToValueAtTime(420, now + 0.28);
    bp.frequency.exponentialRampToValueAtTime(160, now + 0.48);
    bp.Q.value = 3.0;

    const dg = ctx.createGain();
    dg.gain.setValueAtTime(0.001, now);
    dg.gain.linearRampToValueAtTime(0.22, now + 0.08);
    dg.gain.exponentialRampToValueAtTime(0.001, now + 0.52);

    drag.connect(bp);
    bp.connect(dg);
    dg.connect(pan);
    drag.start(now, Math.random() * 1.8, 0.55);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(108, now + 0.34);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.54);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now + 0.34);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.56);

    osc.connect(g);
    g.connect(pan);
    osc.start(now + 0.34);
    osc.stop(now + 0.58);
  }

  public playFlashlightFocus(focusingIn: boolean): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Tactile metal bezel optical slide
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(focusingIn ? 950 : 1680, now);
    bp.frequency.exponentialRampToValueAtTime(focusingIn ? 1820 : 880, now + 0.09);
    bp.Q.value = 3.8;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.10);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryGain);
    src.start(now, Math.random() * 2.0, 0.11);
  }

  public playBookThrow(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Crisp book-cover grab + forward arm whoosh
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450, now);
    bp.frequency.exponentialRampToValueAtTime(460, now + 0.19);
    bp.Q.value = 1.6;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.035);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.21);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryGain);
    src.start(now, Math.random() * 2.0, 0.23);
  }

  public playBookImpact(
    panVal: number,
    distance: number,
    impactSpeed: number,
    isEerieReturn = false
  ): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const distAtten = clamp(1.0 / (1.0 + distance * 0.055), 0.06, 1.0);
    const velScale = clamp(impactSpeed / 11.0, 0.25, 1.35) * (isEerieReturn ? 1.35 : 1.0);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = clamp(3800 - distance * 42, 520, 3800);

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    lp.connect(pan);
    pan.connect(this.reverbNode);

    const dry = ctx.createGain();
    dry.gain.value = clamp(0.68 * distAtten, 0.05, 0.72);
    pan.connect(dry);
    dry.connect(this.dryGain);

    // Hardcover thud
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(148 + Math.random() * 26, now);
    osc.frequency.exponentialRampToValueAtTime(44, now + 0.12);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.22 * distAtten * velScale, now);
    og.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);
    osc.connect(og);
    og.connect(lp);
    osc.start(now);
    osc.stop(now + 0.15);

    // Fluttering pages slap
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1850, now);
    bp.frequency.exponentialRampToValueAtTime(840, now + 0.16);
    bp.Q.value = 1.9;
    const pg = ctx.createGain();
    pg.gain.setValueAtTime(0.14 * distAtten * velScale, now);
    pg.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
    src.connect(bp);
    bp.connect(pg);
    pg.connect(lp);
    src.start(now, Math.random() * 2.0, 0.20);
  }

  public playLedgeCrack(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    pan.connect(this.dryGain);

    // Sharp dry splintering wood warning snaps (3 progressive cracks!)
    [0.0, 0.14, 0.34].forEach((off, idx) => {
      const t = now + off;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1650 - idx * 240;
      bp.Q.value = 3.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.16 + idx * 0.03, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      src.start(t, Math.random() * 2.0, 0.09);

      const creak = ctx.createOscillator();
      creak.type = 'sawtooth';
      creak.frequency.setValueAtTime(290 - idx * 35, t);
      creak.frequency.exponentialRampToValueAtTime(120, t + 0.12);
      const cf = ctx.createBiquadFilter();
      cf.type = 'bandpass';
      cf.frequency.value = 520;
      cf.Q.value = 4.5;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.065, t);
      cg.gain.exponentialRampToValueAtTime(0.0008, t + 0.13);
      creak.connect(cf);
      cf.connect(cg);
      cg.connect(pan);
      creak.start(t);
      creak.stop(t + 0.14);
    });
  }

  public playLedgeCollapse(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    const dry = ctx.createGain();
    dry.gain.value = 0.65;
    pan.connect(dry);
    dry.connect(this.dryGain);

    // Heavy timber break + cascading books tumbling into the abyss
    const sub = ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(135, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.42);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.32, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    sub.connect(sg);
    sg.connect(pan);
    sub.start(now);
    sub.stop(now + 0.48);

    for (let i = 0; i < 5; i++) {
      const t = now + i * 0.11;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1250 - i * 150, t);
      bp.frequency.exponentialRampToValueAtTime(380, t + 0.22);
      bp.Q.value = 1.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18 * Math.pow(0.78, i), t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.25);
      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      src.start(t, Math.random() * 2.0, 0.28);
    }
  }

  public playWallrunStep(stepIndex: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const baseF = 132 + (stepIndex % 2) * 14;
    osc.frequency.setValueAtTime(baseF, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.085);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.17, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    osc.connect(g);
    g.connect(this.dryGain);
    g.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 0.10);

    const scuff = ctx.createBufferSource();
    scuff.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 920 + (stepIndex % 3) * 180;
    bp.Q.value = 2.1;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.085, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    scuff.connect(bp);
    bp.connect(sg);
    sg.connect(this.dryGain);
    scuff.start(now, Math.random() * 2.0, 0.08);
  }

  public playWallJump(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, now);
    osc.frequency.exponentialRampToValueAtTime(58, now + 0.12);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.24, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(og);
    og.connect(this.dryGain);
    og.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 0.15);

    const air = ctx.createBufferSource();
    air.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(550, now);
    bp.frequency.exponentialRampToValueAtTime(1450, now + 0.14);
    bp.Q.value = 1.6;
    const ag = ctx.createGain();
    ag.gain.setValueAtTime(0.001, now);
    ag.gain.linearRampToValueAtTime(0.14, now + 0.04);
    ag.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    air.connect(bp);
    bp.connect(ag);
    ag.connect(this.dryGain);
    air.start(now, Math.random() * 2.0, 0.21);
  }

  public playSlideStart(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1180, now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.68);
    bp.Q.value = 1.75;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.20, now + 0.055);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryGain);
    g.connect(this.reverbNode);
    src.start(now, Math.random() * 1.5, 0.75);
  }

  public playFluorescentStutter(panVal: number, proximity: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.dryGain);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 100;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1150;
    bp.Q.value = 2.6;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.045 * clamp(proximity, 0.1, 1.0), now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);

    osc.connect(bp);
    bp.connect(g);
    g.connect(pan);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playAnomalyWhisperPulse(panVal: number, proximity: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    pan.connect(this.dryGain);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    const baseF = 780 + Math.random() * 620;
    bp.frequency.setValueAtTime(baseF * 0.75, now);
    bp.frequency.linearRampToValueAtTime(baseF * 1.25, now + 0.52);
    bp.Q.value = 5.5;

    const g = ctx.createGain();
    const peak = 0.042 * clamp(proximity, 0.15, 1.0);
    g.gain.setValueAtTime(0.0004, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.48);
    g.gain.exponentialRampToValueAtTime(0.0004, now + 0.62);

    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    src.start(now, Math.random() * 2.5, 0.65);
  }

  private playPassingShelfWhoosh(intensity: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.8 + Math.random() * 0.5;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(220, now);
    bp.frequency.exponentialRampToValueAtTime(780 + intensity * 500, now + 0.07);
    bp.frequency.exponentialRampToValueAtTime(170, now + 0.22);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() * 2 - 1) * 0.75;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11 * intensity, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    src.connect(bp);
    bp.connect(pan);
    pan.connect(g);
    g.connect(this.dryGain);
    src.start(now, Math.random() * 2.0, 0.28);
  }

  private playDistantLibraryEcho(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() < 0.5 ? -1 : 1) * (0.35 + Math.random() * 0.58);
    pan.connect(this.reverbNode);

    const r = Math.random();
    if (r < 0.5) {
      // Overhead ceiling timber groan
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const baseF = 115 + Math.random() * 65;
      osc.frequency.setValueAtTime(baseF, now);
      osc.frequency.linearRampToValueAtTime(baseF * 0.74, now + 0.65);
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.value = 290;
      lp.Q.value = 4.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0005, now);
      g.gain.linearRampToValueAtTime(0.036, now + 0.20);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 0.72);
      osc.connect(lp);
      lp.connect(g);
      g.connect(pan);
      osc.start(now);
      osc.stop(now + 0.75);
    } else {
      // Megastructure low architectural moan echoing across sectors
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      const f = 65.41 * (Math.random() < 0.5 ? 1 : 1.189);
      osc1.frequency.setValueAtTime(f, now);
      osc2.frequency.setValueAtTime(f * 1.008, now);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(240, now);
      lp.frequency.exponentialRampToValueAtTime(95, now + 2.2);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0004, now);
      g.gain.linearRampToValueAtTime(0.044, now + 0.65);
      g.gain.exponentialRampToValueAtTime(0.0004, now + 2.4);

      osc1.connect(lp);
      osc2.connect(lp);
      lp.connect(g);
      g.connect(pan);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 2.5);
      osc2.stop(now + 2.5);
    }
  }

  public playRemoteFootstep(pan:number,distance:number,occluded:boolean):void {
    if(!this.ctx||!this.initialized||distance>30)return;
    const now=this.ctx.currentTime,source=this.ctx.createBufferSource(),filter=this.ctx.createBiquadFilter(),gain=this.ctx.createGain(),stereo=this.ctx.createStereoPanner();
    source.buffer=this.noiseBuffer;filter.type='lowpass';filter.frequency.value=occluded?360:Math.max(500,1700-distance*35);
    stereo.pan.value=clamp(pan,-1,1);gain.gain.setValueAtTime(.0001,now);
    gain.gain.exponentialRampToValueAtTime(.085/(1+distance*.22)*(occluded?.38:1),now+.018);
    gain.gain.exponentialRampToValueAtTime(.0001,now+.17);
    source.connect(filter).connect(gain).connect(stereo);stereo.connect(this.dryGain);stereo.connect(this.reverbNode);
    source.start(now,Math.random()*2,.2);source.stop(now+.21);
  }

  public playFootstep(surface: SurfaceMaterial, isSprinting: boolean, stepParity: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const pitchJitter = (stepParity % 2 === 0 ? 0.96 : 1.04) * (0.96 + Math.random() * 0.08);
    const power = isSprinting ? 1.28 : 0.85;

    if (surface === 'marble') {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(165 * pitchJitter, now);
      osc.frequency.exponentialRampToValueAtTime(58, now + 0.065);

      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.14 * power, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(thumpGain);
      thumpGain.connect(this.dryGain);
      thumpGain.connect(this.reverbNode);
      osc.start(now);
      osc.stop(now + 0.09);

      const nSrc = ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 1480 * pitchJitter;
      hp.Q.value = 1.9;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.12 * power, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      nSrc.connect(hp);
      hp.connect(ng);
      ng.connect(this.dryGain);
      ng.connect(this.reverbNode);
      nSrc.start(now, Math.random() * 2.0, 0.07);
    } else {
      const bodyOsc = ctx.createOscillator();
      bodyOsc.type = 'sine';
      bodyOsc.frequency.setValueAtTime(108 * pitchJitter, now);
      bodyOsc.frequency.exponentialRampToValueAtTime(44, now + 0.11);

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.22 * power, now);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      bodyOsc.connect(bodyGain);
      bodyGain.connect(this.dryGain);
      bodyGain.connect(this.reverbNode);
      bodyOsc.start(now);
      bodyOsc.stop(now + 0.14);

      const knockSrc = ctx.createBufferSource();
      knockSrc.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 460 * pitchJitter;
      bp.Q.value = 2.4;
      const kg = ctx.createGain();
      kg.gain.setValueAtTime(0.15 * power, now);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      knockSrc.connect(bp);
      bp.connect(kg);
      kg.connect(this.dryGain);
      kg.connect(this.reverbNode);
      knockSrc.start(now, Math.random() * 2.0, 0.09);

      if (Math.random() < 0.42) {
        const creak = ctx.createOscillator();
        creak.type = 'sawtooth';
        const cf = (240 + Math.random() * 90) * pitchJitter;
        creak.frequency.setValueAtTime(cf, now + 0.02);
        creak.frequency.linearRampToValueAtTime(cf * 0.84, now + 0.13);
        const cFilter = ctx.createBiquadFilter();
        cFilter.type = 'bandpass';
        cFilter.frequency.value = 620;
        cFilter.Q.value = 6.0;
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.0005, now + 0.02);
        cg.gain.linearRampToValueAtTime(0.026 * power, now + 0.05);
        cg.gain.exponentialRampToValueAtTime(0.0005, now + 0.14);
        creak.connect(cFilter);
        cFilter.connect(cg);
        cg.connect(this.dryGain);
        creak.start(now + 0.02);
        creak.stop(now + 0.15);
      }
    }
  }

  public playJump(surface: SurfaceMaterial): void {
    this.playFootstep(surface, true, 1);
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 920;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.06, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryGain);
    src.start(now, Math.random() * 2.0, 0.2);
  }

  public playLand(surface: SurfaceMaterial, impactSpeed: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const weight = clamp(impactSpeed / 9.5, 0.35, 1.8);

    this.playFootstep(surface, weight > 0.85, 0);
    setTimeout(() => {
      this.playFootstep(surface, weight > 0.85, 1);
    }, 38);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(86, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.19);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.22 * weight, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    sub.connect(sg);
    sg.connect(this.dryGain);
    sg.connect(this.reverbNode);
    sub.start(now);
    sub.stop(now + 0.24);
  }

  public playMantle(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const slapOsc = ctx.createOscillator();
    slapOsc.type = 'triangle';
    slapOsc.frequency.setValueAtTime(195, now);
    slapOsc.frequency.exponentialRampToValueAtTime(62, now + 0.09);
    const slapGain = ctx.createGain();
    slapGain.gain.setValueAtTime(0.28, now);
    slapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    slapOsc.connect(slapGain);
    slapGain.connect(this.dryGain);
    slapGain.connect(this.reverbNode);
    slapOsc.start(now);
    slapOsc.stop(now + 0.12);

    const scrape = ctx.createBufferSource();
    scrape.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(750, now);
    bp.frequency.linearRampToValueAtTime(420, now + 0.28);
    bp.Q.value = 1.8;
    const scGain = ctx.createGain();
    scGain.gain.setValueAtTime(0.16, now);
    scGain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    scrape.connect(bp);
    bp.connect(scGain);
    scGain.connect(this.dryGain);
    scrape.start(now, Math.random() * 1.5, 0.32);

    const creak = ctx.createOscillator();
    creak.type = 'sawtooth';
    creak.frequency.setValueAtTime(175, now + 0.14);
    creak.frequency.linearRampToValueAtTime(225, now + 0.32);
    const cf = ctx.createBiquadFilter();
    cf.type = 'bandpass';
    cf.frequency.value = 480;
    cf.Q.value = 5.0;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.001, now + 0.14);
    cg.gain.linearRampToValueAtTime(0.048, now + 0.24);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.40);
    creak.connect(cf);
    cf.connect(cg);
    cg.connect(this.dryGain);
    creak.start(now + 0.14);
    creak.stop(now + 0.42);

    setTimeout(() => {
      this.playFootstep('wood', false, 1);
    }, 340);
  }

  public playFlashlight(turnedOn: boolean): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (!turnedOn) {
      this.presenceCooldown = Math.min(this.presenceCooldown, 4.5 + Math.random() * 5.0);
    }

    const f1 = turnedOn ? 2100 : 1750;
    const f2 = turnedOn ? 3100 : 1350;

    [0, 0.026].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(idx === 0 ? f1 : f2, now + offset);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = idx === 0 ? f1 : f2;
      bp.Q.value = 3.0;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.09, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.022);
      osc.connect(bp);
      bp.connect(g);
      g.connect(this.dryGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.025);
    });
  }

  public playCeilingBreakthrough(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 1.6);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    lp.frequency.exponentialRampToValueAtTime(110, now + 1.6);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.18);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.8);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.dryGain);
    g.connect(this.reverbNode);
    osc.start(now);
    osc.stop(now + 1.85);
  }

  public playFatalImpact(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (this.abyssWindGain) {
      this.abyssWindGain.gain.cancelScheduledValues(now);
      this.abyssWindGain.gain.setValueAtTime(0.001, now);
    }

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.45);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.65, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    sub.connect(sg);
    sg.connect(this.dryGain);
    sg.connect(this.reverbNode);
    sub.start(now);
    sub.stop(now + 0.6);

    const burst = ctx.createBufferSource();
    burst.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2800, now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.5);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.55, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    burst.connect(lp);
    lp.connect(bg);
    bg.connect(this.dryGain);
    bg.connect(this.reverbNode);
    burst.start(now, 0.2, 0.6);

    const ring = ctx.createOscillator();
    ring.type = 'sine';
    ring.frequency.value = 1975.5;
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.0005, now + 0.08);
    rg.gain.linearRampToValueAtTime(0.032, now + 0.35);
    rg.gain.exponentialRampToValueAtTime(0.0002, now + 2.8);
    ring.connect(rg);
    rg.connect(this.dryGain);
    ring.start(now + 0.08);
    ring.stop(now + 2.9);
  }

  public playAwakenBreath(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(520, now);
    bp.frequency.linearRampToValueAtTime(880, now + 0.45);
    bp.frequency.linearRampToValueAtTime(420, now + 1.1);
    bp.Q.value = 1.6;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(0.085, now + 0.38);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 1.25);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryGain);
    g.connect(this.reverbNode);
    src.start(now, 0.5, 1.3);
  }
}
