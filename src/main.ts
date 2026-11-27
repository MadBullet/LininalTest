import * as THREE from 'three';
import { createProceduralTextureLibrary } from './graphics/ProceduralTextures';
import { createAtmosphereUniforms } from './graphics/AtmosphereShader';
import { AtmosphereParticles } from './graphics/AtmosphereParticles';
import { PostProcessingPipeline } from './graphics/PostProcessing';
import {
  WorldGenerator,
  CEILING_Y,
  GraphicsQuality,
  InteractiveBeacon,
} from './world/WorldGenerator';
import { PlayerController, RunStats } from './player/PlayerController';
import { SoundEngine } from './audio/SoundEngine';
import {
  DREAM_FRAGMENTS,
  FALL_EPITAPHS,
} from './world/DreamLore';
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
  private atmosphere = createAtmosphereUniforms(CEILING_Y);
  private blendedZone = new BlendedZoneState();

  private clock = new THREE.Clock();
  private elapsedTime = 0;
  private hasStartedOnce = false;
  private isPaused = true;
  private isReadingFolio = false;
  private isDeadScreen = false;

  private currentZoneId: ZoneId = 'entrance_amber';
  private sectorBannerTimeout: number | null = null;
  private toastTimeout: number | null = null;
  private bestDistanceMeters = 0;
  private hoveredBeacon: InteractiveBeacon | null = null;

  private camForward = new THREE.Vector3(0, 0, -1);
  private camRight = new THREE.Vector3(1, 0, 0);

  // Fallback drag-look when pointer lock is unavailable in an embedded iframe
  private dragLookActive = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  // DOM Elements
  private hudEl = document.getElementById('hud')!;
  private reticleEl = document.getElementById('reticle')!;
  private interactPromptEl = document.getElementById('interact-prompt')!;
  private interactLabelEl = document.getElementById('interact-label')!;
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
  private pauseLampsEl = document.getElementById('pause-lamps')!;
  private pauseSeedEl = document.getElementById('pause-seed')!;

  private folioModalEl = document.getElementById('folio-modal')!;
  private folioTitleEl = document.getElementById('folio-title')!;
  private folioBodyEl = document.getElementById('folio-body')!;
  private folioMarginEl = document.getElementById('folio-margin')!;
  private folioCloseBtn = document.getElementById('folio-close-btn')!;

  private deathScreenEl = document.getElementById('death-screen')!;
  private deathContentEl = document.getElementById('death-content')!;
  private deathEpitaphEl = document.getElementById('death-epitaph')!;
  private statDistEl = document.getElementById('stat-dist')!;
  private statLampsEl = document.getElementById('stat-lamps')!;
  private statBestEl = document.getElementById('stat-best')!;
  private btnNewCycleEl = document.getElementById('btn-new-cycle')!;
  private btnSameSeedEl = document.getElementById('btn-same-seed')!;

  constructor() {
    this.container = document.getElementById('canvas-container')!;

    this.renderer = new THREE.WebGLRenderer({
      powerPreference: 'high-performance',
      antialias: false, // Handled by 4x MSAA HDR RenderTarget in PostProcessingPipeline
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.0));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x7c674d);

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

    // Preload initial chunks around the Entrance Terrace so frame 1 is fully populated
    this.world.preloadAround(this.player.feetPos);

    this.bindCallbacksAndUI();
    this.checkStandaloneTabHint();
    this.animate();
  }

  private setupGlobalLiminalLighting(): void {
    this.hemiLight = new THREE.HemisphereLight(0xcbb292, 0x241b13, 1.18);
    this.hemiLight.position.set(0, 40, 0);
    this.scene.add(this.hemiLight);

    this.dirMainLight = new THREE.DirectionalLight(0xf2d1a8, 1.25);
    this.dirMainLight.position.set(28, 45, -36);
    this.scene.add(this.dirMainLight);

    this.dirFillLight = new THREE.DirectionalLight(0x8a7258, 0.52);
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

    // Embedded preview <iframe> blocks Fullscreen API via Permissions-Policy:
    // Automatically open a dedicated standalone browser tab where Fullscreen works 100%!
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

    // Pointer lock state synchronization
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.renderer.domElement;
      if (!locked && !this.isReadingFolio && !this.isDeadScreen && this.hasStartedOnce) {
        this.pauseGame();
      }
    });

    // Fallback drag-look if pointer lock is restricted by iframe sandbox
    this.renderer.domElement.addEventListener('mousedown', (e) => {
      if (!this.isPaused && !this.isReadingFolio && !this.isDeadScreen) {
        if (document.pointerLockElement !== this.renderer.domElement) {
          this.renderer.domElement.requestPointerLock?.();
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

    // Play / Resume
    this.btnPlayEl.addEventListener('click', () => {
      this.resumeGame();
    });

    // Fullscreen button (works in standalone browsers AND pops out cleanly from embedded iframes!)
    this.btnFullscreenEl.addEventListener('click', () => {
      void this.toggleFullscreen();
    });

    // Reroll Seed from Pause Menu
    this.btnRerollEl.addEventListener('click', () => {
      const newSeed = 100000 + Math.floor(Math.random() * 899999);
      this.restartDream(newSeed);
      this.resumeGame();
    });

    // Settings controls
    const qualitySelect = document.getElementById('select-quality') as HTMLSelectElement;
    qualitySelect.addEventListener('change', () => {
      const q = qualitySelect.value as GraphicsQuality;
      this.world.setQuality(q);
      this.postProcessing.setQuality(q);
      this.particles.setPixelRatio(this.renderer.getPixelRatio());
    });

    const volRange = document.getElementById('range-volume') as HTMLSelectElement | HTMLInputElement;
    volRange.addEventListener('input', () => {
      this.sound.setVolume(Number(volRange.value) / 100);
    });

    const sensRange = document.getElementById('range-sens') as HTMLInputElement;
    sensRange.addEventListener('input', () => {
      this.player.mouseSensitivity = Number(sensRange.value) / 100;
    });

    // Player interaction with Milk-Glass Beacons & Dream Folios
    this.player.onInteractPressed = () => {
      if (this.isReadingFolio) {
        this.closeFolioModal();
        return;
      }
      if (this.hoveredBeacon && this.player.fallPhase === 'none') {
        const newlyLit = this.world.kindleBeacon(this.hoveredBeacon);
        if (newlyLit) {
          this.sound.playBeaconKindle();
        }
        this.openFolioModal(this.hoveredBeacon.fragmentIndex);
      }
    };

    this.folioCloseBtn.addEventListener('click', () => {
      this.closeFolioModal();
    });

    // Global shortcuts (including Alt+Enter for Fullscreen anywhere!)
    window.addEventListener('keydown', (e) => {
      if (e.altKey && e.code === 'Enter') {
        e.preventDefault();
        void this.toggleFullscreen();
        return;
      }

      if (this.isDeadScreen) {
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

      if (this.isReadingFolio) {
        if (e.code === 'Escape' || e.code === 'Space' || e.code === 'KeyE') {
          e.preventDefault();
          this.closeFolioModal();
        }
        return;
      }

      if ((e.code === 'KeyP' || e.code === 'Escape') && this.hasStartedOnce) {
        if (!this.isPaused) {
          this.pauseGame();
        }
      }
    });

    // Fatal Impact handler (end of Recursive Abyss Fall)
    this.player.onFatalImpact = (stats: RunStats) => {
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
    if (!this.hasStartedOnce) {
      this.hasStartedOnce = true;
      const p = ZONE_PROFILES.entrance_amber;
      this.showSectorBanner(p.title, p.subtitle);
      this.currentZoneId = 'entrance_amber';
    }

    this.isPaused = false;
    this.isDeadScreen = false;
    this.isReadingFolio = false;
    this.menuOverlayEl.classList.add('hidden');
    this.folioModalEl.classList.add('hidden');
    this.deathScreenEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');

    this.player.controlsEnabled = true;
    this.renderer.domElement.requestPointerLock?.();
  }

  private pauseGame(): void {
    this.isPaused = true;
    this.player.controlsEnabled = false;
    this.player.clearKeys();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    this.btnPlayEl.textContent = 'Продолжить путь';
    this.btnRerollEl.classList.remove('hidden');
    this.pauseStatsEl.classList.remove('hidden');
    this.pauseDistEl.textContent = `${Math.round(this.player.maxDistanceFromEntrance)} м`;
    this.pauseLampsEl.textContent = `${this.world.getKindledCount()}`;
    this.pauseSeedEl.textContent = `#${this.world.getSeed()}`;

    this.menuOverlayEl.classList.remove('hidden');
  }

  private openFolioModal(fragmentIndex: number): void {
    this.isReadingFolio = true;
    this.player.controlsEnabled = false;
    this.player.clearKeys();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    const frag = DREAM_FRAGMENTS[fragmentIndex % DREAM_FRAGMENTS.length];
    this.folioTitleEl.textContent = frag.title;
    this.folioBodyEl.textContent = frag.body;
    this.folioMarginEl.textContent = frag.marginNote;
    this.folioModalEl.classList.remove('hidden');
    this.sound.playPageTurn();
  }

  private closeFolioModal(): void {
    this.isReadingFolio = false;
    this.folioModalEl.classList.add('hidden');
    this.sound.playPageTurn();
    this.player.controlsEnabled = true;
    this.renderer.domElement.requestPointerLock?.();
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
    this.statLampsEl.textContent = `${stats.kindledBeacons}`;
    this.statBestEl.textContent = `${this.bestDistanceMeters} м`;

    window.setTimeout(() => {
      if (this.isDeadScreen) {
        this.deathContentEl.classList.remove('hidden');
      }
    }, 950);
  }

  private restartDream(seed: number): void {
    this.world.resetWithNewSeed(seed);
    this.player.resetToEntrance();
    this.world.preloadAround(this.player.feetPos);
    this.currentZoneId = 'entrance_amber';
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

  /**
   * Smoothly blends Fog, Sky, Lighting, Exposure & Ominous Audio across the 5 Stitched Zones!
   */
  private updateZoneAtmosphereAndAudio(dt: number): void {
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
    this.dirFillLight.intensity = lerp(this.dirFillLight.intensity, this.blendedZone.hemiIntensity * 0.42, k);

    this.renderer.toneMappingExposure = lerp(
      this.renderer.toneMappingExposure,
      this.blendedZone.exposure,
      k
    );

    // Feed zone mood & seam glitch intensity into Ominous Audio & Unseen Presence Director!
    this.sound.setZoneAudioMood(
      this.blendedZone.droneDarkness,
      this.blendedZone.droneDissonance,
      this.blendedZone.fluorescentHum,
      this.blendedZone.highLatticeAir,
      sample.seamIntensity
    );

    // Announce crossing into a new stitched sector!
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

    if (this.player.fallPhase !== 'none') {
      this.interactPromptEl.classList.add('hidden');
      this.reticleEl.classList.remove('interactive');
      return;
    }

    this.hoveredBeacon = this.world.findNearestInteractiveBeacon(this.player.feetPos, 2.65);
    if (this.hoveredBeacon) {
      this.reticleEl.classList.add('interactive');
      this.interactLabelEl.textContent = this.hoveredBeacon.kindled
        ? 'Прочитать запись сна'
        : 'Зажечь светильник и прочитать запись';
      this.interactPromptEl.classList.remove('hidden');
    } else {
      this.reticleEl.classList.remove('interactive');
      this.interactPromptEl.classList.add('hidden');
    }
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);

    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    this.elapsedTime += dt;

    this.camera.getWorldDirection(this.camForward);
    this.camRight.crossVectors(this.camForward, THREE.Object3D.DEFAULT_UP).normalize();

    if (!this.isPaused && !this.isReadingFolio && !this.isDeadScreen) {
      this.player.update(rawDt, this.elapsedTime);
      this.camera.getWorldDirection(this.camForward);
      this.camRight.crossVectors(this.camForward, THREE.Object3D.DEFAULT_UP).normalize();
      this.world.update(this.player.feetPos, this.camForward, this.camRight, dt, this.elapsedTime);
      this.updateHUD();
    } else if (!this.hasStartedOnce) {
      this.camera.position.set(
        Math.sin(this.elapsedTime * 0.28) * 0.18,
        1.72 + Math.sin(this.elapsedTime * 0.65) * 0.015,
        4.6
      );
      this.camera.rotation.set(-0.045, Math.sin(this.elapsedTime * 0.2) * 0.025, 0, 'YXZ');
      this.camera.getWorldDirection(this.camForward);
      this.camRight.crossVectors(this.camForward, THREE.Object3D.DEFAULT_UP).normalize();
      this.world.update(this.player.feetPos, this.camForward, this.camRight, dt, this.elapsedTime);
    }

    this.updateZoneAtmosphereAndAudio(dt);

    this.atmosphere.uTime.value = this.elapsedTime;
    this.atmosphere.uCameraPos.value.copy(this.camera.position);
    this.particles.update(dt, this.elapsedTime, this.camera.position);

    const vertigo = !this.isPaused ? this.player.getVertigoIntensity() : 0;
    this.postProcessing.render(this.elapsedTime, vertigo);
  };
}

window.addEventListener('DOMContentLoaded', () => {
  new LiminalLibraryGame();
});
