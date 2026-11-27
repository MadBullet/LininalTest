import { version as gameVersion } from '../package.json';
import { RareVisitor } from './world/RareVisitor';
import { sampleSpaceSurface } from './world/SpatialArchitecture';
import { CoopSession } from './CoopSession';
import { installCoopLobby } from './CoopLobby';
import * as THREE from 'three';
import { createProceduralTextureLibrary } from './graphics/ProceduralTextures';
import { createAtmosphereUniforms } from './graphics/AtmosphereShader';
import { AtmosphereParticles } from './graphics/AtmosphereParticles';
import { PostProcessingPipeline } from './graphics/PostProcessing';
import {
  WorldGenerator,
  CEILING_Y,
  GraphicsQuality,
} from './world/WorldGenerator';
import { PlayerController, RunStats } from './player/PlayerController';
import { SoundEngine } from './audio/SoundEngine';
import { FALL_EPITAPHS } from './world/DreamLore';
import {
  ZoneId,
  ZONE_PROFILES,
  sampleZoneAt,
  BlendedZoneState,
} from './world/ZoneSystem';
import { clamp, lerp } from './math/SeededRandom';

type VendorFullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};
type VendorFullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
};

class LiminalLibraryGame {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private hemiLight!: THREE.HemisphereLight;
  private dirMainLight!: THREE.DirectionalLight;
  private dirFillLight!: THREE.DirectionalLight;

  private sound: SoundEngine;
  private world: WorldGenerator;
  private particles: AtmosphereParticles;
  private postProcessing: PostProcessingPipeline;
  private player: PlayerController;
  private coop: CoopSession;
  private atmosphere = createAtmosphereUniforms(CEILING_Y);
  private blendedZone = new BlendedZoneState();

  private clock = new THREE.Clock();
  private elapsedTime = 0;
  private hasStartedOnce = false;
  private isPaused = true;
  private isDeadScreen = false;

  private currentZoneId: ZoneId = 'entrance_amber';
  private sectorBannerTimeout: number | null = null;
  private toastTimeout: number | null = null;
  private bestDistanceMeters = 0;

  private camForward = new THREE.Vector3(0, 0, -1);
  private camRight = new THREE.Vector3(1, 0, 0);

  private dragLookActive = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  // DOM Elements
  private hudEl = document.getElementById('hud')!;
  private sectorBannerEl = document.getElementById('sector-banner')!;
  private sectorTitleEl = document.getElementById('sector-title')!;
  private sectorSubtitleEl = document.getElementById('sector-subtitle')!;
  private statusZoneEl = document.getElementById('status-zone')!;
  private statusFlashlightEl = document.getElementById('status-flashlight')!;

  private fsToastEl = document.getElementById('fullscreen-toast')!;
  private fsToastTextEl = document.getElementById('fullscreen-toast-text')!;
  private fsToastLinkEl = document.getElementById('fullscreen-toast-link') as HTMLAnchorElement;
  private fsToastCloseEl = document.getElementById('fullscreen-toast-close')!;

  private menuOverlayEl = document.getElementById('menu-overlay')!;
  private btnPlayEl = document.getElementById('btn-play') as HTMLButtonElement;
  private btnFullscreenEl = document.getElementById('btn-fullscreen') as HTMLButtonElement;
  private btnRerollEl = document.getElementById('btn-reroll') as HTMLButtonElement;
  private pauseStatsEl = document.getElementById('pause-stats')!;
  private pauseDistEl = document.getElementById('pause-dist')!;
  private pauseBestEl = document.getElementById('pause-best')!;
  private pauseSeedEl = document.getElementById('pause-seed')!;

  private deathScreenEl = document.getElementById('death-screen')!;
  private deathContentEl = document.getElementById('death-content')!;
  private deathEpitaphEl = document.getElementById('death-epitaph')!;
  private statDistEl = document.getElementById('stat-dist')!;
  private statBestEl = document.getElementById('stat-best')!;
  private btnNewCycleEl = document.getElementById('btn-new-cycle')!;
  private btnSameSeedEl = document.getElementById('btn-same-seed')!;

  constructor() {
    this.container = document.getElementById('canvas-container')!;

    this.renderer = new THREE.WebGLRenderer({
      powerPreference: 'high-performance',
      antialias: false,
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.0));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x524538);

    this.camera = new THREE.PerspectiveCamera(
      72,
      window.innerWidth / window.innerHeight,
      0.08,
      460
    );

    this.setupGlobalLiminalLighting();

    const textures = createProceduralTextureLibrary(this.renderer);
    this.sound = new SoundEngine();

    const initialSeed = 104729 + Math.floor(Math.random() * 890000);
    this.world = new WorldGenerator(
      this.scene,
      textures,
      this.atmosphere,
      this.sound,
      initialSeed
    );

    this.particles = new AtmosphereParticles(this.scene, textures.dustMote);
    this.postProcessing = new PostProcessingPipeline(
      this.renderer,
      this.scene,
      this.camera
    );

    this.player = new PlayerController(
      this.camera,
      this.scene,
      this.world,
      this.sound,
      this.particles,
      this.atmosphere,
      textures.flashlightCookie
    );

    this.visitor=new RareVisitor(this.scene,this.world,this.player);
    this.visitorVeil.style.cssText='position:fixed;inset:0;background:#030204;pointer-events:none;z-index:30;opacity:0';
    document.body.appendChild(this.visitorVeil);
    this.world.preloadAround(this.player.feetPos);

    this.coop = new CoopSession(this.scene, () => this.world.getSeed(), seed => {this.restartDream(seed,true);if(this.hasStartedOnce)this.resumeGame();}, () => {
      this.world.coopRole=null;
      this.pauseGame();
      this.showSectorBanner('Соединение потеряно', 'Хост завершил сеанс. Вы вернулись в одиночный режим.');
    });
    this.coop.footstep=pos=>{
      const delta=pos.clone().sub(this.camera.position),distance=delta.length();if(distance>30)return;
      const candidates:import('./world/WorldGenerator').AABBCollider[]=[];
      this.world.queryCollidersNear(Math.min(pos.x,this.camera.position.x),Math.max(pos.x,this.camera.position.x),Math.min(pos.z,this.camera.position.z),Math.max(pos.z,this.camera.position.z),candidates);
      const ray=new THREE.Ray(this.camera.position,delta.clone().normalize()),hit=new THREE.Vector3();
      const occluded=candidates.some(c=>{const intersection=ray.intersectBox(new THREE.Box3(new THREE.Vector3(c.minX,c.minY,c.minZ),new THREE.Vector3(c.maxX,c.maxY,c.maxZ)),hit);return intersection&&hit.distanceTo(this.camera.position)<distance-.25;});
      this.sound.playRemoteFootstep(delta.normalize().dot(this.camRight),distance,occluded);
    };
    let nextImpact=0;
    this.world.onSharedImpact=value=>{const now=performance.now();if(this.coop.role==='host'&&now>=nextImpact){window.coop?.send(value);nextImpact=now+100;}};
    this.coop.impact=value=>{const delta=new THREE.Vector3(value.x,value.y,value.z).sub(this.camera.position),distance=delta.length();if(distance<70)this.sound.playBookImpact(delta.normalize().dot(this.camRight),distance,value.speed,value.returning);};
    this.world.onSharedDisturbance=value=>{if(this.coop.role==='host')window.coop?.send(value);};
    this.coop.sharedEvent=value=>this.world.showDisturbance(value);
    this.coop.captureState=()=>this.world.captureLooseState();
    this.coop.receiveState=state=>this.world.applyLooseState(state);
    let nextLedgeRequest=0;
    this.world.onCoopAction=action=>{
      if(action.kind==='ledge') {const now=performance.now();if(now<nextLedgeRequest)return;nextLedgeRequest=now+100;}
      window.coop?.send(action);
    };
    this.coop.action=(action,peer)=>{
      if(action.kind==='throw') {
        const origin=new THREE.Vector3().fromArray(action.origin as number[]);
        const direction=new THREE.Vector3().fromArray(action.direction as number[]);
        if(origin.distanceTo(peer)<3&&direction.length()>.5&&direction.length()<1.5) this.world.throwBook(origin,direction.normalize());
      } else if(action.kind==='ledge') {
        const pos=new THREE.Vector3().fromArray(action.position as number[]);
        if(pos.distanceTo(peer)<1) this.world.stepOnFragileLedge(pos);
      }
    };
    this.coop.recovery=near=>{this.world.preloadAround(near);return this.world.findRecoveryPosition(near);};
    this.coop.revive=pos=>{
      if(this.visitor.inside)return;
      this.player.resetToEntrance();this.player.feetPos.copy(pos);this.player.velocity.set(0,0,0);
      this.world.preloadAround(pos);this.isDeadScreen=false;this.resumeGame();
    };
    installCoopLobby(role => {
      this.coop.setRole(role);this.world.coopRole=role;
      this.btnRerollEl.disabled = role !== null;
    });
    this.bindCallbacksAndUI();
    this.checkStandaloneTabHint();
    this.animate();
  }

  private setupGlobalLiminalLighting(): void {
    this.hemiLight = new THREE.HemisphereLight(0xb8a58e, 0x1f1914, 1.04);
    this.hemiLight.position.set(0, 40, 0);
    this.scene.add(this.hemiLight);

    this.dirMainLight = new THREE.DirectionalLight(0xd9c5ab, 1.08);
    this.dirMainLight.position.set(28, 45, -36);
    this.scene.add(this.dirMainLight);

    this.dirFillLight = new THREE.DirectionalLight(0x8a7c6b, 0.45);
    this.dirFillLight.position.set(-32, 18, 26);
    this.scene.add(this.dirFillLight);
  }

  private isCurrentlyFullscreen(): boolean {
    const doc = document as VendorFullscreenDocument;
    return Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
  }

  private syncFullscreenButtonLabel(): void {
    this.btnFullscreenEl.textContent = this.isCurrentlyFullscreen()
      ? 'Оконный режим'
      : 'Полный экран';
  }

  private getStandaloneUrl(): string {
    const url = new URL(window.location.href);
    url.searchParams.set('standalone_fs', '1');
    return url.toString();
  }

  private checkStandaloneTabHint(): void {
    const params = new URLSearchParams(window.location.search);
    if (params.get('standalone_fs') === '1') {
      this.btnPlayEl.textContent = 'Шагнуть в зал (Полный экран)';
      this.btnPlayEl.addEventListener(
        'click',
        () => {
          if (!this.isCurrentlyFullscreen()) {
            void this.tryEnterNativeFullscreen(true);
          }
        },
        { once: true }
      );
    }
  }

  private showFullscreenToast(message: string, showLink: boolean): void {
    this.fsToastTextEl.textContent = message;
    this.fsToastLinkEl.href = this.getStandaloneUrl();
    if (showLink) {
      this.fsToastLinkEl.classList.remove('hidden');
    } else {
      this.fsToastLinkEl.classList.add('hidden');
    }
    this.fsToastEl.classList.remove('hidden');

    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.fsToastEl.classList.add('hidden');
    }, 9500);
  }

  private async tryEnterNativeFullscreen(silentFallback = false): Promise<boolean> {
    const doc = document as VendorFullscreenDocument;
    const root = document.documentElement as VendorFullscreenElement;

    const apiSupported = Boolean(root.requestFullscreen || root.webkitRequestFullscreen);
    const enabledAttr =
      document.fullscreenEnabled !== undefined
        ? document.fullscreenEnabled
        : doc.webkitFullscreenEnabled !== false;

    if (apiSupported && enabledAttr) {
      try {
        if (root.requestFullscreen) {
          await root.requestFullscreen({ navigationUI: 'hide' });
        } else if (root.webkitRequestFullscreen) {
          await root.webkitRequestFullscreen();
        }
        this.syncFullscreenButtonLabel();
        return true;
      } catch {
        // Fall through to embedded-iframe pop-out handler below
      }
    }

    if (silentFallback) return false;

    const standaloneUrl = this.getStandaloneUrl();
    let inIframe = false;
    try {
      inIframe = window.self !== window.top;
    } catch {
      inIframe = true;
    }

    if (inIframe || !enabledAttr) {
      const win = window.open(standaloneUrl, '_blank', 'noopener');
      if (win) {
        this.showFullscreenToast(
          'Встроенное окно предпросмотра ограничивает Fullscreen — игра открыта в отдельной вкладке.',
          true
        );
      } else {
        this.showFullscreenToast(
          'Окно предпросмотра блокирует Fullscreen. Нажмите ссылку рядом, чтобы развернуть игру во весь экран:',
          true
        );
      }
    } else {
      this.showFullscreenToast(
        'Браузер отклонил запрос полного экрана — нажмите F11 или откройте в отдельной вкладке:',
        true
      );
    }
    return false;
  }

  private async toggleFullscreen(): Promise<void> {
    const doc = document as VendorFullscreenDocument;
    if (this.isCurrentlyFullscreen()) {
      try {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore exit errors
      }
      this.syncFullscreenButtonLabel();
    } else {
      await this.tryEnterNativeFullscreen(false);
    }
  }

  private bindCallbacksAndUI(): void {
    const onResize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.postProcessing.resize(window.innerWidth, window.innerHeight);
      this.particles.setPixelRatio(this.renderer.getPixelRatio());
    };
    window.addEventListener('resize', onResize);

    document.addEventListener('fullscreenchange', () => {
      this.syncFullscreenButtonLabel();
      onResize();
    });
    document.addEventListener('webkitfullscreenchange', () => {
      this.syncFullscreenButtonLabel();
      onResize();
    });

    this.fsToastCloseEl.addEventListener('click', () => {
      this.fsToastEl.classList.add('hidden');
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.renderer.domElement;
      if (!locked && !this.isDeadScreen && this.hasStartedOnce) {
        this.pauseGame();
      }
    });

    this.renderer.domElement.addEventListener('mousedown', (e) => {
      if (!this.isPaused && !this.isDeadScreen) {
        if (document.pointerLockElement !== this.renderer.domElement) {
          const lock=this.renderer.domElement.requestPointerLock?.();
    if(lock) void lock.catch(()=>{});
          if (e.button === 0) {
            this.dragLookActive = true;
            this.lastMouseX = e.clientX;
            this.lastMouseY = e.clientY;
          }
        }
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (
        this.dragLookActive &&
        !this.isPaused &&
        document.pointerLockElement !== this.renderer.domElement
      ) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        const sens = 0.0032 * this.player.mouseSensitivity;
        this.player.yaw -= dx * sens;
        this.player.pitch = clamp(this.player.pitch - dy * sens, -1.5, 1.5);
      }
    });

    window.addEventListener('mouseup', () => {
      this.dragLookActive = false;
    });

    this.btnPlayEl.addEventListener('click', () => {
      this.resumeGame();
    });

    this.btnFullscreenEl.addEventListener('click', () => {
      void this.toggleFullscreen();
    });

    this.btnRerollEl.addEventListener('click', () => {
      const newSeed = 100000 + Math.floor(Math.random() * 899999);
      this.restartDream(newSeed);
      this.resumeGame();
    });

    const qualitySelect = document.getElementById('select-quality') as HTMLSelectElement;
    qualitySelect.addEventListener('change', () => {
      const q = qualitySelect.value as GraphicsQuality;
      this.world.setQuality(q);
      this.postProcessing.setQuality(q);
      this.particles.setPixelRatio(this.renderer.getPixelRatio());
    });

    const volRange = document.getElementById('range-volume') as HTMLInputElement;
    const audioStatus=document.createElement('p');audioStatus.id='audio-health';audioStatus.textContent='Звук включается после начала игры';
    const retryAudio=document.createElement('button');retryAudio.textContent='Повторить запуск звука';retryAudio.type='button';retryAudio.addEventListener('click',()=>{this.sound.resume();window.setTimeout(()=>{const h=this.sound.getOutputHealth();audioStatus.textContent=h.error||`Звуковой выход: ${h.state}`;},500);});
    const routeLabel=document.createElement('label');routeLabel.textContent='Звуковой выход';
    const outputRoute=document.createElement('select');outputRoute.id='audio-output-route';
    for(const [value,text]of [['media','Совместимый медиавыход'],['direct','Прямой Web Audio']]){const option=document.createElement('option');option.value=value;option.textContent=text;outputRoute.appendChild(option);}
    outputRoute.addEventListener('change',()=>{this.sound.resume();this.sound.setOutputRoute(outputRoute.value==='direct'?'direct':'media');});routeLabel.appendChild(outputRoute);
    const testAudio=document.createElement('button');testAudio.type='button';testAudio.textContent='Проверить звук — шорох книги';testAudio.addEventListener('click',()=>{this.sound.resume();this.sound.playBookRustleVariant(0,0);window.setTimeout(()=>{const h=this.sound.getOutputHealth();audioStatus.textContent=`Выход: ${h.route}; ${h.state}; громкость ${Math.round(h.volume*100)}%; сигнал ${h.rms.toFixed(4)}; воспроизведение ${h.mediaTime.toFixed(1)} с${h.error?' — '+h.error:''}`;},200);});
    const audioControls=document.createElement('div');audioControls.className='audio-settings';
    retryAudio.className='liminal-btn';testAudio.className='liminal-btn';
    audioControls.append(routeLabel,retryAudio,testAudio,audioStatus);
    volRange.parentElement?.after(audioControls);
    const eyebrow=document.querySelector('.menu-eyebrow');if(eyebrow)eyebrow.textContent=`ЛИМИНАЛЬНОЕ ПРОСТРАНСТВО · ${gameVersion} · ДВЕНАДЦАТЬ СЕКТОРОВ`;
    document.title=`Свод Тысячи Полок — Лиминальная Библиотека (${gameVersion})`;

    volRange.addEventListener('input', () => {
      this.sound.setVolume(Number(volRange.value) / 100);
      const h=this.sound.getOutputHealth();audioStatus.textContent=h.volume===0?'Громкость игры: 0 — звук выключен':`Громкость игры: ${Math.round(h.volume*100)}%, выход: ${h.state}`;
    });

    const sensRange = document.getElementById('range-sens') as HTMLInputElement;
    sensRange.addEventListener('input', () => {
      this.player.mouseSensitivity = Number(sensRange.value) / 100;
    });

    window.addEventListener('keydown', (e) => {
      if (e.altKey && e.code === 'Enter') {
        e.preventDefault();
        void this.toggleFullscreen();
        return;
      }

      if (this.isDeadScreen) {
        if(this.coop.role) return;
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          const newSeed = 100000 + Math.floor(Math.random() * 899999);
          this.restartDream(newSeed);
          this.resumeGame();
        } else if (e.code === 'KeyR') {
          e.preventDefault();
          this.restartDream(this.world.getSeed());
          this.resumeGame();
        }
        return;
      }

      if ((e.code === 'KeyP' || e.code === 'Escape') && this.hasStartedOnce) {
        if (!this.isPaused) {
          this.pauseGame();
        }
      }
    });

    this.player.onFatalImpact = (stats: RunStats) => {
      // Do not expose divergent local restarts while shared recovery is unfinished.
      if(this.coop.role==='host'&&!this.coop.peer()){this.restartDream(this.world.getSeed(),true);this.resumeGame();return;}
      if(this.coop.role) {
        this.isDeadScreen = true;
        this.pauseGame();
        this.showSectorBanner('Падение завершено', 'Ожидание восстановления рядом с напарником…');
        return;
      }
      this.handleFatalImpact(stats);
    };

    this.btnNewCycleEl.addEventListener('click', () => {
      const newSeed = 100000 + Math.floor(Math.random() * 899999);
      this.restartDream(newSeed);
      this.resumeGame();
    });

    this.btnSameSeedEl.addEventListener('click', () => {
      this.restartDream(this.world.getSeed());
      this.resumeGame();
    });
  }

  private resumeGame(): void {
    this.sound.resume();
    window.setTimeout(()=>{
      const health=this.sound.getOutputHealth();
      const status=document.getElementById('audio-health');
      if(status)status.textContent=health.error?'Звуковой выход: ошибка. Нажмите «Повторить запуск звука».':health.state==='running'?(health.volume===0?'Громкость игры: 0 — звук выключен':health.rms>.00001?'Звуковой выход активен, сигнал есть':'Выход активен; сигнал пока не обнаружен'):`Звуковой выход: ${health.state}. Нажмите «Повторить запуск звука».`;
    },1500);
    if (!this.hasStartedOnce) {
      this.hasStartedOnce = true;
      const p = ZONE_PROFILES.entrance_amber;
      this.showSectorBanner(p.title, p.subtitle);
      this.currentZoneId = 'entrance_amber';
    }

    this.isPaused = false;
    this.isDeadScreen = false;
    this.menuOverlayEl.classList.add('hidden');
    this.deathScreenEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');

    this.player.controlsEnabled = true;
    const lock=this.renderer.domElement.requestPointerLock?.();
    if(lock) void lock.catch(()=>{});
  }

  private pauseGame(): void {
    this.isPaused = true;
    this.player.controlsEnabled = false;
    this.player.clearKeys();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    const curDist = Math.round(this.player.maxDistanceFromEntrance);
    if (curDist > this.bestDistanceMeters) {
      this.bestDistanceMeters = curDist;
    }

    this.btnPlayEl.textContent = 'Продолжить путь';
    this.btnRerollEl.classList.remove('hidden');
    this.pauseStatsEl.classList.remove('hidden');
    this.pauseDistEl.textContent = `${curDist} м`;
    this.pauseBestEl.textContent = `${this.bestDistanceMeters} м`;
    this.pauseSeedEl.textContent = `#${this.world.getSeed()}`;

    this.menuOverlayEl.classList.remove('hidden');
  }

  private handleFatalImpact(stats: RunStats): void {
    this.isDeadScreen = true;
    this.player.controlsEnabled = false;
    this.player.clearKeys();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    if (stats.maxDistanceMeters > this.bestDistanceMeters) {
      this.bestDistanceMeters = stats.maxDistanceMeters;
    }

    this.hudEl.classList.add('hidden');
    this.deathContentEl.classList.add('hidden');
    this.deathScreenEl.classList.remove('hidden');

    const epitaph = FALL_EPITAPHS[Math.floor(Math.random() * FALL_EPITAPHS.length)];
    this.deathEpitaphEl.textContent = `«${epitaph}»`;
    this.statDistEl.textContent = `${stats.maxDistanceMeters} м`;
    this.statBestEl.textContent = `${this.bestDistanceMeters} м`;

    window.setTimeout(() => {
      if (this.isDeadScreen) {
        this.deathContentEl.classList.remove('hidden');
      }
    }, 950);
  }

  private restartDream(seed: number, network = false): void {
    if (this.coop?.role && !network) return;
    if (this.coop?.role === 'host') this.pauseGame();
    this.isDeadScreen=false;
    this.visitor?.reset();
    this.world.resetWithNewSeed(seed);
    this.player.resetToEntrance();
    this.world.preloadAround(this.player.feetPos);
    this.currentZoneId = 'entrance_amber';
    this.coop?.publishWorld();
    this.sound.playAwakenBreath();
    this.showSectorBanner('Входная Терраса', 'Сон начался с первой каменной плиты');
  }

  private showSectorBanner(title: string, subtitle: string): void {
    this.sectorTitleEl.textContent = title;
    this.sectorSubtitleEl.textContent = subtitle;
    this.sectorBannerEl.classList.add('visible');

    if (this.sectorBannerTimeout !== null) {
      window.clearTimeout(this.sectorBannerTimeout);
    }
    this.sectorBannerTimeout = window.setTimeout(() => {
      this.sectorBannerEl.classList.remove('visible');
    }, 4400);
  }

  private updateZoneAtmosphereAndAudio(dt: number): void {
    if(this.visitor?.inside){
      (this.scene.background as THREE.Color).setHex(0x040305);
      this.hemiLight.intensity=.18;this.dirMainLight.intensity=.07;this.dirFillLight.intensity=.025;
      this.sound.setPresenceContext(0,0,false);
      this.sound.setZoneAmbience('monolith_collapse','paper_bindery',.35,0);
      this.statusZoneEl.textContent='';return;
    }

    const sample = sampleZoneAt(
      this.camera.position.x,
      this.camera.position.z,
      this.world.getSeed()
    );
    this.blendedZone.evaluate(sample);

    const k = 1 - Math.exp(-Math.min(dt, 0.05) * 2.4);

    (this.scene.background as THREE.Color).lerp(this.blendedZone.skyColor, k);
    this.atmosphere.uFogNearColor.value.lerp(this.blendedZone.fogNearColor, k);
    this.atmosphere.uFogHorizonColor.value.lerp(this.blendedZone.fogHorizonColor, k);
    this.atmosphere.uAbyssColor.value.lerp(this.blendedZone.abyssColor, k);
    this.atmosphere.uShaftColor.value.lerp(this.blendedZone.shaftColor, k);
    this.atmosphere.uWoodTint.value.lerp(this.blendedZone.woodTint, k);
    this.atmosphere.uFogDensity.value = lerp(
      this.atmosphere.uFogDensity.value,
      this.blendedZone.fogDensity,
      k
    );

    this.hemiLight.color.lerp(this.blendedZone.hemiSkyColor, k);
    this.hemiLight.groundColor.lerp(this.blendedZone.hemiGroundColor, k);
    this.hemiLight.intensity = lerp(this.hemiLight.intensity, this.blendedZone.hemiIntensity, k);

    this.dirMainLight.color.lerp(this.blendedZone.dirColor, k);
    this.dirMainLight.intensity = lerp(this.dirMainLight.intensity, this.blendedZone.dirIntensity, k);

    this.dirFillLight.color.lerp(this.blendedZone.hemiSkyColor, k);
    this.dirFillLight.intensity = lerp(
      this.dirFillLight.intensity,
      this.blendedZone.hemiIntensity * 0.42,
      k
    );

    this.renderer.toneMappingExposure = lerp(
      this.renderer.toneMappingExposure,
      this.blendedZone.exposure,
      k
    );

    this.sound.updateRecordedStudy(this.camera.position.x,this.camera.position.y,this.camera.position.z,this.camera.rotation.y);
    this.sound.setZoneAmbience(sample.primary,sample.secondary,sample.blend,((sampleSpaceSurface(this.camera.position.x,this.camera.position.z,this.world.getSeed())?.roof??60)-this.camera.position.y)>18?1:.1);
    this.sound.setZoneAudioMood(
      this.blendedZone.droneDarkness,
      this.blendedZone.droneDissonance,
      this.blendedZone.fluorescentHum,
      this.blendedZone.highLatticeAir,
      sample.seamIntensity
    );

    if (this.hasStartedOnce && sample.primary !== this.currentZoneId && sample.blend < 0.35) {
      this.currentZoneId = sample.primary;
      const profile = ZONE_PROFILES[sample.primary];
      this.statusZoneEl.textContent = profile.title;
      this.showSectorBanner(profile.title, profile.subtitle);
    }
  }

  private updateHUD(): void {
    this.statusFlashlightEl.textContent = this.player.isFlashlightOn()
      ? 'Фонарик: вкл [F]'
      : 'Фонарик: выкл [F]';
  }

  private visitor!:RareVisitor;
  private visitorVeil=document.createElement('div');

  private animate = (): void => {
    requestAnimationFrame(this.animate);

    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    this.elapsedTime += dt;

    this.world.parkourBusy=this.visitor.inside||this.coop.peerBusy||!this.player.grounded||['wallrun','mantle','slide'].includes(this.player.getNetworkMotion());
    this.world.remotePlayerPos=this.coop.role==='host'?this.coop.peer():null;
    this.camera.getWorldDirection(this.camForward);
    this.camRight.crossVectors(this.camForward, THREE.Object3D.DEFAULT_UP).normalize();

    if (!this.isPaused && !this.isDeadScreen) {
      this.player.update(rawDt, this.elapsedTime);
      this.camera.getWorldDirection(this.camForward);
      this.camRight.crossVectors(this.camForward, THREE.Object3D.DEFAULT_UP).normalize();
      this.visitor.update(dt,this.camForward);
      this.coop.localRealm=this.visitor.inside?'wax':'library';
      this.world.update(this.visitor.inside?this.visitor.returnPosition:this.player.feetPos, this.camForward, this.camRight, dt, this.elapsedTime,!this.visitor.inside||this.coop.role==='host');
      this.updateHUD();
    } else if(this.coop.role) {
      // Opening the local menu must not pause authoritative books or the remote player.
      this.world.update(this.visitor.inside?this.visitor.returnPosition:this.player.feetPos,this.camForward,this.camRight,dt,this.elapsedTime,true);
    } else if (!this.hasStartedOnce) {
      this.camera.position.set(
        Math.sin(this.elapsedTime * 0.28) * 0.18,
        1.72 + Math.sin(this.elapsedTime * 0.65) * 0.015,
        4.6
      );
      this.camera.rotation.set(-0.045, Math.sin(this.elapsedTime * 0.2) * 0.025, 0, 'YXZ');
      this.camera.getWorldDirection(this.camForward);
      this.camRight.crossVectors(this.camForward, THREE.Object3D.DEFAULT_UP).normalize();
      this.world.update(this.player.feetPos, this.camForward, this.camRight, dt, this.elapsedTime, false);
    }

    this.coop.localRealm=this.visitor.inside?'wax':'library';
    this.coop.update(dt, {
      kind:'pose', realm:this.visitor.inside?'wax':'library', focus:this.player.getFlashlightFocus(),motion:this.player.getNetworkMotion(), x:this.player.feetPos.x, y:this.player.feetPos.y, z:this.player.feetPos.z,
      yaw:this.player.yaw, pitch:this.player.pitch, flashlight:this.player.isFlashlightOn(),
      crouched:this.camera.position.y-this.player.feetPos.y<1.4, alive:!this.isDeadScreen,
    });
    this.updateZoneAtmosphereAndAudio(dt);
    this.visitorVeil.style.opacity=String(this.visitor.curtain);

    this.atmosphere.uTime.value = this.elapsedTime;
    this.atmosphere.uCameraPos.value.copy(this.camera.position);
    this.particles.update(dt, this.elapsedTime, this.camera.position);

    const vertigo = !this.isPaused ? this.player.getVertigoIntensity() : 0;
    this.postProcessing.render(this.elapsedTime, vertigo);
  };
}

window.addEventListener('DOMContentLoaded', () => {
  const game = new LiminalLibraryGame();
  // Development-only inspection hook for deterministic browser regression tests.
  if(import.meta.env.DEV) Object.assign(window,{__liminalGame:game});
});
