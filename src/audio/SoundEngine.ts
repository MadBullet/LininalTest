import { clamp } from '../math/SeededRandom';

export type SurfaceMaterial = 'marble' | 'wood';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain!: GainNode;
  private reverbNode!: ConvolverNode;
  private reverbGain!: GainNode;
  private dryGain!: GainNode;
  private noiseBuffer!: AudioBuffer;

  // Dynamic continuous layers
  private abyssWindGain: GainNode | null = null;
  private abyssWindFilter: BiquadFilterNode | null = null;
  private droneGain: GainNode | null = null;
  private dissonanceGain: GainNode | null = null;
  private dissonanceFilter: BiquadFilterNode | null = null;
  private fluorescentGain: GainNode | null = null;
  private latticeAirGain: GainNode | null = null;

  private initialized = false;
  private muted = false;
  private volume = 0.82;

  // Acoustic directors
  private distantEventTimer = 9.0;
  private presenceCooldown = 8.5;
  private stillnessTimer = 0.0;
  private whooshAccum = 0.0;
  private activePhantomTimer: number | null = null;
  private activePageFlipTimer: number | null = null;
  private playerMovingFlag = false;
  private flashlightOnFlag = false;
  private presenceDeck: number[] = [];

  public init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 14;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.22;

    this.masterGain.connect(compressor);
    compressor.connect(this.ctx.destination);

    this.dryGain = this.ctx.createGain();
    this.dryGain.gain.value = 0.85;
    this.dryGain.connect(this.masterGain);

    this.reverbGain = this.ctx.createGain();
    this.reverbGain.gain.value = 0.54;
    this.reverbNode = this.createCathedralReverb(4.1);
    this.reverbNode.connect(this.reverbGain);
    this.reverbGain.connect(this.masterGain);

    this.noiseBuffer = this.createPinkBrownNoiseBuffer(4.5);
    this.setupContinuousAmbience();

    this.initialized = true;
  }

  public resume(): void {
    if (!this.initialized) {
      this.init();
      return;
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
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
        const env = Math.pow(1 - t / duration, 2.65) * Math.exp(-t * 1.05);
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

    // 1. Deep architectural sub-drone (A0/A1 27.5Hz + 55Hz + dark fifth 82.4Hz)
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

    // 2. Ominous Uncanny Dissonance Layer (tritone Eb2 77.78Hz + minor ninth Bb2 116.54Hz + slow pitch drift)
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

    // 3. Cold Fluorescent 100Hz/200Hz Ballast Hum Layer (for Zone V & flickering tubes!)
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

    // 4. Eerie High Glassy Lattice Draft (for Zone III pale sky trusses & Zone IV high gorges!)
    this.latticeAirGain = ctx.createGain();
    this.latticeAirGain.gain.value = 0.008;
    const latSrc = this.ctx!.createBufferSource();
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
  }

  public setZoneAudioMood(
    darkness: number,
    dissonance: number,
    fluorescentHum: number,
    highLatticeAir: number,
    seamIntensity: number
  ): void {
    if (!this.initialized || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // Seam glitches spike eerie dissonance subtly!
    const effDiss = clamp(dissonance + seamIntensity * 0.35, 0, 1);

    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime(0.11 + darkness * 0.09, now, 0.4);
    }
    if (this.dissonanceGain && this.dissonanceFilter) {
      this.dissonanceGain.gain.setTargetAtTime(0.015 + effDiss * 0.095, now, 0.4);
      this.dissonanceFilter.frequency.setTargetAtTime(150 + effDiss * 210, now, 0.5);
    }
    if (this.fluorescentGain) {
      this.fluorescentGain.gain.setTargetAtTime(fluorescentHum * 0.085, now, 0.35);
    }
    if (this.latticeAirGain) {
      this.latticeAirGain.gain.setTargetAtTime(0.005 + highLatticeAir * 0.048, now, 0.5);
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
      this.abyssWindGain.gain.setTargetAtTime(targetWindGain, now, 0.08);
      this.abyssWindFilter.frequency.setTargetAtTime(targetWindFreq, now, 0.08);
    }

    // Passing shelf Doppler whooshes during freefall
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

    // 1. Distant ominous library echoes (creaks, falling books, deep structural groans)
    this.distantEventTimer -= dt;
    if (this.distantEventTimer <= 0) {
      this.distantEventTimer = 9 + Math.random() * 13;
      this.playDistantLibraryEcho();
    }

    // 2. "Unseen Presence" Director: 12 diverse shuffled cues ("ты здесь не один" without cheap jumpscares!)
    const paceBoost = (flashlightOn ? 1.0 : 1.32) * (this.stillnessTimer > 1.8 ? 1.28 : 1.0);
    this.presenceCooldown -= dt * paceBoost;

    if (this.presenceCooldown <= 0) {
      this.presenceCooldown = 10.5 + Math.random() * 11.5;
      this.triggerNextShuffledPresenceEvent();
    }
  }

  private drawFromPresenceDeck(): number {
    if (this.presenceDeck.length === 0) {
      this.presenceDeck = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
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
    const randSide = (Math.random() < 0.5 ? -1 : 1) * (0.42 + Math.random() * 0.52);

    switch (cue) {
      case 0:
        this.triggerPhantomAisleFootsteps();
        break;
      case 1:
        this.triggerCeilingFootstepsOverhead();
        break;
      case 2:
        this.playBookPulledAndReturned(randSide);
        break;
      case 3:
        this.triggerRapidPageFlipping(randSide);
        break;
      case 4:
        this.playDistinctWhisperCluster(randSide);
        break;
      case 5:
        this.playDistantMuffledCough(randSide);
        break;
      case 6:
        this.playRareShadowBreath(randSide);
        break;
      case 7:
        this.playOldSwitchClick(randSide, 0.55);
        break;
      case 8:
        this.playInternalWoodKnock(randSide);
        break;
      case 9:
        this.playCatalogDrawerSlide(randSide);
        break;
      case 10:
        this.playPeripheralShadowVanish(randSide);
        break;
      default:
        this.playUnseenPageRustle(randSide);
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

      // Muffled resonant wood ceiling thump directly overhead!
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

      // Slight ceiling board creak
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

    // 1. Dry cardboard/cloth scrape of pulling a tome out from tight neighbors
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

    // 2. 1.15s later: sliding book back in + soft wooden back-panel stop thud!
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
      // If player turns ON the flashlight in response to the sound, the unseen reader freezes abruptly!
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

  private playDistinctWhisperCluster(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    const dry = ctx.createGain();
    dry.gain.value = 0.48;
    pan.connect(dry);
    dry.connect(this.dryGain);

    // 3-syllable dry sibilant whisper behind a bookcase row
    const syllables = [0.0, 0.24, 0.52];
    syllables.forEach((offset, i) => {
      const t = now + offset;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.setValueAtTime(1950 + i * 420, t);
      f1.frequency.linearRampToValueAtTime(2850 - i * 310, t + 0.19);
      f1.Q.value = 6.2;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0008, t);
      g.gain.linearRampToValueAtTime(0.095 - i * 0.015, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.22);

      src.connect(f1);
      f1.connect(g);
      g.connect(pan);
      src.start(t, Math.random() * 2.0, 0.25);
    });
  }

  private playDistantMuffledCough(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode); // Heavy hall reverb -> sounds 25-40m away across the chasm!
    const dry = ctx.createGain();
    dry.gain.value = 0.16;
    pan.connect(dry);
    dry.connect(this.dryGain);

    // Two muffled vocal-tract chest bursts (520Hz + 1150Hz)
    [0.0, 0.23].forEach((off, idx) => {
      const t = now + off;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(idx === 0 ? 540 : 460, t);
      bp.frequency.exponentialRampToValueAtTime(320, t + 0.15);
      bp.Q.value = 3.8;

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(idx === 0 ? 0.14 : 0.095, t + 0.022);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);

      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      src.start(t, Math.random() * 2.0, 0.20);
    });
  }

  public playOldSwitchClick(panVal: number, gainScale = 1.0): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    pan.connect(this.dryGain);

    // Sharp Bakelite mechanical snap (two micro-transients 28ms apart)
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

  private playInternalWoodKnock(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    const dry = ctx.createGain();
    dry.gain.value = 0.62;
    pan.connect(dry);
    dry.connect(this.dryGain);

    // Hollow double-knock from inside a wooden cabinet upright
    [0.0, 0.19].forEach((off, idx) => {
      const t = now + off;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 215 : 192, t);
      osc.frequency.exponentialRampToValueAtTime(78, t + 0.075);

      const g = ctx.createGain();
      g.gain.setValueAtTime(idx === 0 ? 0.16 : 0.11, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

      osc.connect(g);
      g.connect(pan);
      osc.start(t);
      osc.stop(t + 0.095);
    });
  }

  private playCatalogDrawerSlide(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    const dry = ctx.createGain();
    dry.gain.value = 0.45;
    pan.connect(dry);
    dry.connect(this.dryGain);

    // Wooden runner rumble + tiny tarnished brass pull-ring clink
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(380, now);
    bp.frequency.linearRampToValueAtTime(620, now + 0.42);
    bp.Q.value = 3.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.13, now + 0.09);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    src.start(now, Math.random() * 2.0, 0.50);

    const clink = ctx.createOscillator();
    clink.type = 'triangle';
    clink.frequency.setValueAtTime(2780, now + 0.41);
    clink.frequency.exponentialRampToValueAtTime(1920, now + 0.48);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.045, now + 0.41);
    cg.gain.exponentialRampToValueAtTime(0.0005, now + 0.49);
    clink.connect(cg);
    cg.connect(pan);
    clink.start(now + 0.41);
    clink.stop(now + 0.50);
  }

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

    // Quick coat/cloth rustle + soft retreating floorboard tap as shadow slips behind shelf corner!
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1250, now);
    bp.frequency.exponentialRampToValueAtTime(640, now + 0.22);
    bp.Q.value = 2.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.10, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    src.start(now, Math.random() * 2.0, 0.26);
  }

  private triggerPhantomAisleFootsteps(): void {
    if (this.activePhantomTimer !== null) return;
    const sidePan = (Math.random() < 0.5 ? -1 : 1) * (0.58 + Math.random() * 0.34);
    const totalSteps = 3 + Math.floor(Math.random() * 3);
    let step = 0;

    const tick = () => {
      // If player starts sprinting/moving briskly, the unseen walker abruptly stops!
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

    // Muffled hollow wooden step two rows away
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

  private playUnseenPageRustle(panVal: number): void {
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
    bp.frequency.setValueAtTime(1450, now);
    bp.frequency.linearRampToValueAtTime(2400, now + 0.18);
    bp.frequency.linearRampToValueAtTime(950, now + 0.45);
    bp.Q.value = 2.4;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0005, now);
    g.gain.linearRampToValueAtTime(0.048, now + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0005, now + 0.48);

    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    src.start(now, Math.random() * 2.0, 0.5);
  }

  private playRareShadowBreath(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);

    const drySend = ctx.createGain();
    drySend.gain.value = 0.55;
    pan.connect(drySend);
    drySend.connect(this.dryGain);
    pan.connect(this.reverbNode);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    // Formant-like bandpass suggesting a slow quiet exhale behind a shelf
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(680, now);
    bp.frequency.exponentialRampToValueAtTime(430, now + 1.35);
    bp.Q.value = 3.8;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0003, now);
    g.gain.linearRampToValueAtTime(0.052, now + 0.35);
    g.gain.exponentialRampToValueAtTime(0.0003, now + 1.45);

    src.connect(bp);
    bp.connect(g);
    g.connect(pan);
    src.start(now, Math.random() * 1.5, 1.5);
  }

  public playSubtleShiftBehind(panVal: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -1, 1);
    pan.connect(this.reverbNode);
    pan.connect(this.dryGain);

    // Distinct heavy wooden bookcase drag + low structural thud right behind the player!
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

  public playWallrunStep(stepIndex: number): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Crisp sole + palm thud against vertical book spines (Mirror's Edge cadence!)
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

    // Book-cover scuff transient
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

    // Energetic boot push-off creak + cloth burst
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

    // Tactile trouser-cloth & boot friction glide across dusty oak/stone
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

    // Reverse-envelope ghostly paper murmur inside an anomalous bookcase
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
    if (r < 0.38) {
      // Distant heavy tome dropping / settling in a far chasm
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(98 + Math.random() * 30, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.28);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.085, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0006, now + 0.38);
      osc.connect(g);
      g.connect(pan);
      osc.start(now);
      osc.stop(now + 0.40);
    } else if (r < 0.72) {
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
      g.gain.linearRampToValueAtTime(0.038, now + 0.20);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 0.72);
      osc.connect(lp);
      lp.connect(g);
      g.connect(pan);
      osc.start(now);
      osc.stop(now + 0.75);
    } else {
      // Eerie metallic/wooden Bowed-Megastructure low moan echoing across sectors
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      const f = 65.41 * (Math.random() < 0.5 ? 1 : 1.189); // C2 or Eb2
      osc1.frequency.setValueAtTime(f, now);
      osc2.frequency.setValueAtTime(f * 1.008, now);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(240, now);
      lp.frequency.exponentialRampToValueAtTime(95, now + 2.2);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0004, now);
      g.gain.linearRampToValueAtTime(0.048, now + 0.65);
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

    // Turning OFF flashlight in a dark zone hastens the chance of hearing unseen footsteps!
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

  public playBeaconKindle(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Mysterious haunting minor-add9 glass resonance (D3, A3, F4, G4, A4)
    const notes = [146.83, 220.0, 349.23, 392.0, 440.0];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = i < 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.065);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0005, now + i * 0.065);
      g.gain.linearRampToValueAtTime(0.08 / (1 + i * 0.28), now + i * 0.065 + 0.09);
      g.gain.exponentialRampToValueAtTime(0.0004, now + 3.6 + i * 0.25);
      osc.connect(g);
      g.connect(this.dryGain);
      g.connect(this.reverbNode);
      osc.start(now + i * 0.065);
      osc.stop(now + 4.0 + i * 0.25);
    });
  }

  public playPageTurn(): void {
    if (!this.initialized || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600, now);
    bp.frequency.exponentialRampToValueAtTime(3200, now + 0.09);
    bp.frequency.exponentialRampToValueAtTime(1100, now + 0.22);
    bp.Q.value = 1.3;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.dryGain);
    g.connect(this.reverbNode);
    src.start(now, Math.random() * 1.5, 0.26);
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
