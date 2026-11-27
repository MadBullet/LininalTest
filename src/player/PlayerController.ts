import * as THREE from 'three';
import {
  WorldGenerator,
  AABBCollider,
} from '../world/WorldGenerator';
import { SoundEngine, SurfaceMaterial } from '../audio/SoundEngine';
import { AtmosphereParticles } from '../graphics/AtmosphereParticles';
import { AtmosphereUniforms } from '../graphics/AtmosphereShader';
import { clamp, lerp } from '../math/SeededRandom';

export type FallPhase = 'none' | 'plunging_chasm' | 'emerging_ceiling' | 'dead';
const FLASHLIGHT_WIDE_INTENSITY = 46.5;
const FLASHLIGHT_FOCUS_INTENSITY = 90;
const FLASHLIGHT_BOUNCE_INTENSITY = 1.8;

export type WallrunMode = 'none' | 'horizontal' | 'vertical';

export interface RunStats {
  maxDistanceMeters: number;
}

export class PlayerController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly feetPos = new THREE.Vector3(0, 0, 4.8);
  public readonly velocity = new THREE.Vector3(0, 0, 0);

  private world: WorldGenerator;
  private sound: SoundEngine;
  private particles: AtmosphereParticles;
  private atmosphere: AtmosphereUniforms;

  // Look & orientation
  public yaw = 0;
  public pitch = -0.05;
  public mouseSensitivity = 1.0;

  // Body dimensions
  private readonly radius = 0.25;
  private readonly standingEyeH = 1.70;
  private readonly crouchEyeH = 1.12;
  private readonly slideEyeH = 0.74;
  private readonly standingBodyH = 1.80;
  private readonly crouchBodyH = 1.20;
  private readonly slideBodyH = 0.86;
  private currentEyeH = 1.70;

  // Input state
  private keys = new Set<string>();
  private crouchPressedEdge = false;
  public controlsEnabled = false;

  // Grounding & camera spring state
  public grounded = true;
  public personalAbyss=false;
  public currentSurface: SurfaceMaterial = 'marble';
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private stepCycle = 0;
  private lastStepIndex = 0;
  private landingDip = 0;
  private landingDipVel = 0;
  private cameraRoll = 0;
  private baseFov = 72;

  // Mirror's Edge 1 Parkour: Horizontal Wallrun, Vertical Wallrun & Sprint Slide!
  public wallrunMode: WallrunMode = 'none';
  private wallrunTimer = 0;
  private wallrunMaxDuration = 1.65;
  private verticalEntryY = 0;
  private wallNormalX = 0;
  private wallNormalZ = 0;
  private wallTangentX = 0;
  private wallTangentZ = 0;
  private wallSideSign = 0; // +1 = wall on right (tilt left), -1 = wall on left (tilt right)
  private wallEntrySpeed = 5.5;
  private wallStepAccum = 0;
  private lastHorizWallNX = 0;
  private lastHorizWallNZ = 0;
  private hasLastHorizWall = false;
  private usedVertWallrun = false;

  // Sprint Slide state
  public isSliding = false;
  private slideTimer = 0;
  private readonly slideDuration = 0.82;
  private slideCooldown = 0;
  private slideDirX = 0;
  private slideDirZ = -1;
  private slideStartSpeed = 6.35;

  // Ledge Grab & Mantle state
  private isMantling = false;
  private mantleTimer = 0;
  private readonly mantleDuration = 0.44;
  private mantleStartPos = new THREE.Vector3();
  private mantleTargetPos = new THREE.Vector3();

  // Flashlight
  private flashlightOn = false;
  private focusHeld = false;
  private focusAmount = 0;
  private flashlightSpot!: THREE.SpotLight;
  private flashlightTarget = new THREE.Object3D();
  private flashlightBounce!: THREE.PointLight;
  private flashlightCone!: THREE.Mesh;
  private flashLagYaw = 0;
  private flashLagPitch = -0.05;

  // Recursive Abyss Fall state
  public fallPhase: FallPhase = 'none';
  private fallTimer = 0;
  private fallTarget = { x: 0, z: 0, impactY: -15 };
  public onFatalImpact: ((stats: RunStats) => void) | null = null;

  public maxDistanceFromEntrance = 0;
  private nearbyColliders: AABBCollider[] = [];

  constructor(
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    world: WorldGenerator,
    sound: SoundEngine,
    particles: AtmosphereParticles,
    atmosphere: AtmosphereUniforms,
    flashlightCookie: THREE.Texture
  ) {
    this.camera = camera;
    this.world = world;
    this.sound = sound;
    this.particles = particles;
    this.atmosphere = atmosphere;

    this.setupFlashlight(scene, flashlightCookie);
    this.bindInputs();
    this.resetToEntrance();
  }

  private setupFlashlight(scene: THREE.Scene, cookie: THREE.Texture): void {
    this.flashlightSpot = new THREE.SpotLight(0xfff0d8, 0, 48, 0.56, 0.46, 1.42);
    this.flashlightSpot.map = cookie;
    this.flashlightSpot.castShadow = false;
    scene.add(this.flashlightSpot);
    scene.add(this.flashlightTarget);
    this.flashlightSpot.target = this.flashlightTarget;

    this.flashlightBounce = new THREE.PointLight(0xefe2cc, 0, 5.8, 1.8);
    scene.add(this.flashlightBounce);

    const coneLen = 11.5;
    const coneGeo = new THREE.ConeGeometry(2.6, coneLen, 24, 1, true);
    coneGeo.translate(0, -coneLen * 0.5, 0);
    coneGeo.rotateX(Math.PI * 0.5);

    const coneMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(0xefe3ce) },
      },
      vertexShader: `
        varying float vDist;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vDist = clamp(-position.z / 11.5, 0.0, 1.0);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vDist;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec3 vd = normalize(vViewPos);
          float rim = pow(abs(dot(vNormalView, vd)), 1.9);
          float longFade = (1.0 - vDist) * (1.0 - vDist) * smoothstep(0.0, 0.14, vDist);
          float alpha = rim * longFade * 0.055;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });

    this.flashlightCone = new THREE.Mesh(coneGeo, coneMat);
    this.flashlightCone.visible = false;
    this.flashlightCone.frustumCulled = false;
    scene.add(this.flashlightCone);
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.controlsEnabled) return;
      if (!e.repeat && (e.code === 'KeyC' || e.code === 'ControlLeft' || e.code === 'ControlRight')) {
        this.crouchPressedEdge = true;
      }
      this.keys.add(e.code);

      if (e.code === 'Space' && !e.repeat) {
        this.jumpBufferTimer = 0.14;
      } else if (e.code === 'KeyF' && !e.repeat) {
        this.toggleFlashlight();
      } else if (e.code === 'KeyG' && !e.repeat && this.fallPhase === 'none') {
        this.world.throwBook(this.camera.position, this.camera.getWorldDirection(new THREE.Vector3()));
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.focusHeld = false;
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.controlsEnabled || document.pointerLockElement === null) return;
      if (this.fallPhase === 'dead') return;

      const sens = 0.0019 * this.mouseSensitivity;
      this.yaw -= e.movementX * sens;
      this.pitch = clamp(this.pitch - e.movementY * sens, -Math.PI * 0.485, Math.PI * 0.485);
    });

    window.addEventListener('mousedown', (e) => {
      if (!this.controlsEnabled || document.pointerLockElement === null) return;
      if (e.button === 2) {
        this.focusHeld = true;
        this.sound.playFlashlightFocus(true);
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) { this.focusHeld = false; this.sound.playFlashlightFocus(false); }
    });
    document.addEventListener('pointerlockchange', () => { this.focusHeld = false; });

    window.addEventListener('contextmenu', (e) => {
      if (this.controlsEnabled) e.preventDefault();
    });
  }

  public toggleFlashlight(forceState?: boolean): void {
    if (this.fallPhase === 'dead') return;
    this.flashlightOn = forceState !== undefined ? forceState : !this.flashlightOn;
    this.flashlightSpot.intensity = this.flashlightOn ? FLASHLIGHT_WIDE_INTENSITY : 0;
    this.flashlightBounce.intensity = this.flashlightOn ? FLASHLIGHT_BOUNCE_INTENSITY : 0;
    this.flashlightCone.visible = this.flashlightOn;
    this.sound.playFlashlight(this.flashlightOn);
  }

  public getFlashlightFocus():number{return this.focusAmount;}
  public isFlashlightOn(): boolean {
    return this.flashlightOn;
  }

  public clearKeys(): void {
    this.focusHeld = false;
    this.keys.clear();
    this.crouchPressedEdge = false;
  }

  public getNetworkMotion():string {
    if(this.isMantling)return 'mantle';if(this.wallrunMode!=='none')return 'wallrun';
    if(this.isSliding)return 'slide';if(!this.grounded)return 'jump';
    return Math.hypot(this.velocity.x,this.velocity.z)>.3?'walk':'idle';
  }
  public resetToEntrance(): void {
    this.feetPos.set(0, 0.02, 5.2);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = -0.06;
    this.flashLagYaw = 0;
    this.flashLagPitch = -0.06;
    this.grounded = true;
    this.currentSurface = 'marble';
    this.isMantling = false;
    this.isSliding = false;
    this.wallrunMode = 'none';
    this.hasLastHorizWall = false;
    this.usedVertWallrun = false;
    this.fallPhase = 'none';
    this.fallTimer = 0;
    this.landingDip = 0;
    this.landingDipVel = 0;
    this.cameraRoll = 0;
    this.maxDistanceFromEntrance = 0;
    this.atmosphere.uAbyssCurtain.value = 0;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.syncCameraTransform(0.016, 0);
  }

  public teleportTo(position:THREE.Vector3):void {
    this.feetPos.copy(position);this.velocity.set(0,0,0);this.isMantling=false;this.isSliding=false;
    this.wallrunMode='none';this.grounded=true;this.fallPhase='none';this.fallTimer=0;
    this.hasLastHorizWall=false;this.usedVertWallrun=false;this.landingDip=0;this.landingDipVel=0;
    this.atmosphere.uAbyssCurtain.value=0;this.syncCameraTransform(.016,0);
  }
  public update(dt: number, elapsedTime: number): void {
    const clampedDt = Math.min(dt, 0.05);
    if (this.fallPhase === 'dead') return;

    const subSteps = Math.max(1, Math.ceil(clampedDt / (1 / 120)));
    const subDt = clampedDt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      if (this.fallPhase === 'none') {
        this.stepNormalParkour(subDt);
      } else {
        this.stepRecursiveAbyssFall(subDt);
        if ((this.fallPhase as FallPhase) === 'dead') return;
      }
      this.crouchPressedEdge = false;
    }

    if (!this.personalAbyss && this.fallPhase === 'none') {
      const dist = Math.hypot(this.feetPos.x, Math.min(0, this.feetPos.z + 2.6));
      if (dist > this.maxDistanceFromEntrance) {
        this.maxDistanceFromEntrance = dist;
      }
    }

    this.syncCameraTransform(clampedDt, elapsedTime);
    this.updateFlashlightTransform(clampedDt);

    const horizSpd = Math.hypot(this.velocity.x, this.velocity.z);
    const overAbyss = this.grounded && this.currentSurface === 'wood' ? 0.65 : !this.grounded ? 1.0 : 0.15;
    this.sound.update(
      clampedDt,
      this.velocity.y,
      horizSpd,
      this.pitch,
      overAbyss,
      this.fallPhase !== 'none',
      this.flashlightOn
    );
  }

  private getActiveBodyHeight(crouchHeld: boolean): number {
    if (this.isSliding) return this.slideBodyH;
    if (crouchHeld) return this.crouchBodyH;
    return this.standingBodyH;
  }

  private hasOverheadClearance(heightNeeded: number): boolean {
    const pad = this.radius * 0.8;
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      if (
        this.feetPos.x + pad > box.minX &&
        this.feetPos.x - pad < box.maxX &&
        this.feetPos.z + pad > box.minZ &&
        this.feetPos.z - pad < box.maxZ &&
        box.minY > this.feetPos.y + 0.45 &&
        box.minY < this.feetPos.y + heightNeeded
      ) {
        return false;
      }
    }
    return true;
  }

  private stepNormalParkour(dt: number): void {
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    // 1. Active Ledge Mantle hoist
    if (this.isMantling) {
      this.mantleTimer += dt;
      const t = clamp(this.mantleTimer / this.mantleDuration, 0, 1);
      const easeY = 1 - Math.pow(1 - t, 2.4);
      const easeXZ = smoothCubic(clamp((t - 0.16) / 0.84, 0, 1));

      this.feetPos.x = lerp(this.mantleStartPos.x, this.mantleTargetPos.x, easeXZ);
      this.feetPos.z = lerp(this.mantleStartPos.z, this.mantleTargetPos.z, easeXZ);
      this.feetPos.y = lerp(this.mantleStartPos.y, this.mantleTargetPos.y, easeY);
      this.velocity.set(0, 0, 0);

      if (t >= 1.0) {
        this.isMantling = false;
        this.grounded = true;
        this.hasLastHorizWall = false;
        this.usedVertWallrun = false;
        this.currentSurface = 'wood';
        this.landingDip = -0.07;
      }
      return;
    }

    const forwardInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafeInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    // Refresh nearby colliders around player
    this.world.queryCollidersNear(
      this.feetPos.x - 1.75,
      this.feetPos.x + 1.75,
      this.feetPos.z - 1.75,
      this.feetPos.z + 1.75,
      this.nearbyColliders
    );

    // 2. Active Mirror's Edge Wallrun (Horizontal Arc OR Vertical Surge!)
    if (this.wallrunMode !== 'none') {
      this.stepActiveWallrun(dt, fwdX, fwdZ, forwardInput);
      return;
    }

    const rawCrouchKey =
      this.keys.has('KeyC') || this.keys.has('ControlLeft') || this.keys.has('ControlRight');

    // 3. Trigger Sprint Slide ("подкат со спринта")!
    const curHorizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (
      this.grounded &&
      !this.isSliding &&
      this.crouchPressedEdge &&
      curHorizSpeed >= 4.45 &&
      this.slideCooldown <= 0
    ) {
      this.isSliding = true;
      this.slideTimer = 0;
      this.slideDirX = this.velocity.x / curHorizSpeed;
      this.slideDirZ = this.velocity.z / curHorizSpeed;
      this.slideStartSpeed = Math.max(curHorizSpeed * 1.14, 6.40);
      this.sound.playSlideStart();
      this.particles.triggerWoodDustBurst(this.feetPos, 10);
    }

    // 4. Step Active Sprint Slide
    if (this.isSliding) {
      this.slideTimer += dt;
      const st = clamp(this.slideTimer / this.slideDuration, 0, 1);
      const slideSpd = lerp(this.slideStartSpeed, 2.75, Math.pow(st, 0.78));
      this.velocity.x = this.slideDirX * slideSpd;
      this.velocity.z = this.slideDirZ * slideSpd;

      // Jump out of slide into a crisp low leap!
      if (this.jumpBufferTimer > 0 && this.hasOverheadClearance(this.crouchBodyH)) {
        this.isSliding = false;
        this.slideCooldown = 0.38;
        this.velocity.y = 6.55;
        this.grounded = false;
        this.jumpBufferTimer = 0;
        this.sound.playJump(this.currentSurface);
      } else if (st >= 1.0 || !this.grounded || Math.hypot(this.velocity.x, this.velocity.z) < 1.8) {
        // Keep low if still underneath a 1.08m slide-beam!
        if (this.hasOverheadClearance(this.crouchBodyH)) {
          this.isSliding = false;
          this.slideCooldown = 0.42;
        } else {
          // Crawl out from under low beam safely
          this.velocity.x = fwdX * forwardInput * 2.1;
          this.velocity.z = fwdZ * forwardInput * 2.1;
        }
      }
    }

    // Check if overhead beam forces crouch even after releasing C
    const forcedLow = !this.isSliding && !this.hasOverheadClearance(this.standingBodyH);
    const isCrouching = !this.isSliding && (rawCrouchKey || forcedLow);
    const isSprinting =
      !this.isSliding &&
      !isCrouching &&
      forwardInput > 0 &&
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));

    const targetEye = this.isSliding
      ? this.slideEyeH
      : isCrouching
      ? this.crouchEyeH
      : this.standingEyeH;
    this.currentEyeH = lerp(this.currentEyeH, targetEye, 1 - Math.exp(-15 * dt));

    // 5. Standard Horizontal Movement (when not locked in slide)
    if (!this.isSliding) {
      let wishX = fwdX * forwardInput + rightX * strafeInput;
      let wishZ = fwdZ * forwardInput + rightZ * strafeInput;
      const wishLen = Math.hypot(wishX, wishZ);
      if (wishLen > 1e-4) {
        wishX /= wishLen;
        wishZ /= wishLen;
      }

      const targetSpeed = isCrouching ? 1.95 : isSprinting ? 6.20 : 3.65;

      if (this.grounded) {
        this.coyoteTimer = 0.11;
        this.hasLastHorizWall = false;
        this.usedVertWallrun = false;
        const accel = wishLen > 0 ? 26.0 : 18.5;
        this.velocity.x = moveToward(this.velocity.x, wishX * targetSpeed, accel * dt);
        this.velocity.z = moveToward(this.velocity.z, wishZ * targetSpeed, accel * dt);
      } else {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
        if (wishLen > 0) {
          const airAccel = 5.6;
          const maxAirSpeed = Math.max(targetSpeed, Math.hypot(this.velocity.x, this.velocity.z));
          this.velocity.x += wishX * airAccel * dt;
          this.velocity.z += wishZ * airAccel * dt;
          const newHoriz = Math.hypot(this.velocity.x, this.velocity.z);
          if (newHoriz > maxAirSpeed) {
            this.velocity.x = (this.velocity.x / newHoriz) * maxAirSpeed;
            this.velocity.z = (this.velocity.z / newHoriz) * maxAirSpeed;
          }
        }
      }
    }

    // 6. Ground Jump
    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0 && !this.isSliding) {
      if (this.hasOverheadClearance(this.standingBodyH)) {
        this.velocity.y = 6.55;
        this.grounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        this.sound.playJump(this.currentSurface);
      }
    }

    // Gravity
    this.velocity.y = Math.max(-44.0, this.velocity.y - 19.6 * dt);

    // Move & resolve AABB collisions
    const prevVelY = this.velocity.y;
    const wasGrounded = this.grounded;
    const activeBodyH = this.getActiveBodyHeight(isCrouching);
    this.moveAndCollide(dt, activeBodyH);

    // Landing feedback
    if (!wasGrounded && this.grounded && prevVelY < -2.6) {
      const impact = Math.abs(prevVelY);
      this.landingDipVel -= clamp(impact * 0.36, 0.8, 3.8);
      this.sound.playLand(this.currentSurface, impact);
      if (this.currentSurface === 'wood' && impact > 4.2) {
        this.particles.triggerWoodDustBurst(this.feetPos, 10);
      }
    }

    // 7. Airborne Parkour Checks:
    //    (a) Assisted direct mantle for ledges up to +1.10m
    //    (b) Vertical Wallrun (face-on jump at tall wall -> 2-3 steps up -> mantle at peak!)
    //    (c) Horizontal Parabolic Wallrun (angled sprint-jump along tall bookcase wall!)
    if (!this.grounded && this.velocity.y > -15.5) {
      const wantsParkour =
        forwardInput > 0 ||
        this.keys.has('Space') ||
        Math.hypot(this.velocity.x, this.velocity.z) > 1.2;

      if (wantsParkour && this.velocity.y < 3.0) {
        this.tryLedgeMantle(fwdX, fwdZ, 1.10);
      }

      if (!this.isMantling && forwardInput > 0) {
        this.tryInitiateWallrun(fwdX, fwdZ, rightX, rightZ);
      }
    }

    // 8. Abyss Plunge Trigger
    if (!this.personalAbyss && !this.grounded && !this.isMantling && this.wallrunMode === 'none') {
      const refY = this.world.getLocalShelfReferenceY(this.feetPos.x, this.feetPos.z);
      if (this.feetPos.y < refY - 5.2 && this.velocity.y < -8.0) {
        this.fallPhase = 'plunging_chasm';
        this.fallTimer = 0;
      }
    }
  }

  /**
   * Probes nearby vertical bookcase walls to initiate either:
   *  - Mirror's Edge Vertical Wallrun (face-on jump toward tall wall -> 2-3 upward steps -> ledge grab!)
   *  - Mirror's Edge Horizontal Wallrun (angled sprint-jump along wall -> ~1.2..1.85s parabolic arc!)
   */
  private tryInitiateWallrun(
    fwdX: number,
    fwdZ: number,
    rightX: number,
    rightZ: number
  ): void {
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    // A. Check Vertical Wallrun first (jumping face-on into a tall shelf whose top is > +0.92m above feet!)
    if (!this.usedVertWallrun && this.velocity.y > -2.0 && this.velocity.y < 5.8) {
      const vProbeDist = this.radius + 0.30;
      const px = this.feetPos.x + fwdX * vProbeDist;
      const pz = this.feetPos.z + fwdZ * vProbeDist;

      for (let i = 0; i < this.nearbyColliders.length; i++) {
        const box = this.nearbyColliders[i];
        // Wall must rise higher than direct-mantle reach (+0.92m) and cover chest height
        if (box.maxY <= this.feetPos.y + 0.92 || box.minY > this.feetPos.y + 0.45) continue;

        const cx = clamp(px, box.minX, box.maxX);
        const cz = clamp(pz, box.minZ, box.maxZ);
        if ((px - cx) ** 2 + (pz - cz) ** 2 > 0.14 * 0.14) continue;

        // Compute outward wall normal from closest face
        const { nx, nz } = computeBoxFaceNormal(this.feetPos.x, this.feetPos.z, box);
        const intoWallDot = -(fwdX * nx + fwdZ * nz);
        if (intoWallDot < 0.68) continue; // Must face the wall reasonably squarely!

        this.wallrunMode = 'vertical';
        this.usedVertWallrun = true;
        this.wallrunTimer = 0;
        this.wallrunMaxDuration = 1.25;
        this.verticalEntryY = this.feetPos.y;
        this.wallNormalX = nx;
        this.wallNormalZ = nz;
        this.wallStepAccum = 0.75;
        // Powerful upward foot-plant surge up the book shelves!
        this.velocity.x = 0;
        this.velocity.z = 0;
        this.wallEntrySpeed = horizSpeed;
        this.velocity.y = clamp(4.4 + horizSpeed * 0.06, 4.4, 4.8);
        this.sound.playWallrunStep(0);
        this.particles.triggerWoodDustBurst(
          new THREE.Vector3(cx, this.feetPos.y + 0.5, cz),
          8
        );
        return;
      }
    }

    // B. Check Horizontal Parabolic Wallrun (sprinting/jumping alongside a sheer wall!)
    if (horizSpeed < 2.4 || this.velocity.y < -4.6 || this.velocity.y > 5.6) return;
    // Must be genuinely airborne (at least 0.25m above any floor right under feet)
    if (this.coyoteTimer > 0.04) return;

    const moveDirX = this.velocity.x / horizSpeed;
    const moveDirZ = this.velocity.z / horizSpeed;

    // Probe left (-1) and right (+1)
    for (const side of [-1, 1] as const) {
      const dirX = rightX * side;
      const dirZ = rightZ * side;
      const probeX = this.feetPos.x + dirX * (this.radius + 0.36);
      const probeZ = this.feetPos.z + dirZ * (this.radius + 0.36);

      for (let i = 0; i < this.nearbyColliders.length; i++) {
        const box = this.nearbyColliders[i];
        if (box.maxY < this.feetPos.y + 1.32 || box.minY > this.feetPos.y + 0.35) continue;
        // Need a wall long enough (> 1.4m) to actually run along
        if (Math.max(box.maxX - box.minX, box.maxZ - box.minZ) < 1.4) continue;

        const cx = clamp(probeX, box.minX, box.maxX);
        const cz = clamp(probeZ, box.minZ, box.maxZ);
        if ((probeX - cx) ** 2 + (probeZ - cz) ** 2 > 0.18 * 0.18) continue;

        const { nx, nz } = computeBoxFaceNormal(this.feetPos.x, this.feetPos.z, box);

        // Prevent re-attaching to the SAME wall orientation before touching ground (allows Left <-> Right chains!)
        if (this.hasLastHorizWall && nx * this.lastHorizWallNX + nz * this.lastHorizWallNZ > 0.78) {
          continue;
        }

        // Wall tangent oriented with player's forward look/motion
        let tx = -nz;
        let tz = nx;
        if (tx * fwdX + tz * fwdZ < 0) {
          tx = -tx;
          tz = -tz;
        }

        const alignFwd = tx * fwdX + tz * fwdZ;
        const alignVel = tx * moveDirX + tz * moveDirZ;
        if (alignFwd < 0.42 || alignVel < 0.32) continue;

        this.wallrunMode = 'horizontal';
        this.wallrunTimer = 0;
        // Duration scales up to ~1.88s with entry sprint speed (Mirror's Edge ~2s max feel!)
        this.wallrunMaxDuration = clamp(1.18 + (horizSpeed / 6.2) * 0.70, 1.22, 1.88);
        this.wallNormalX = nx;
        this.wallNormalZ = nz;
        this.wallTangentX = tx;
        this.wallTangentZ = tz;
        // Determine which side of camera the wall sits on for authentic camera roll away from wall!
        const wallToPlayerRight = (-nx) * rightX + (-nz) * rightZ;
        this.wallSideSign = wallToPlayerRight >= 0 ? 1 : -1;
        this.wallEntrySpeed = horizSpeed;
        this.wallStepAccum = 0.8;
        this.lastHorizWallNX = nx;
        this.lastHorizWallNZ = nz;
        this.hasLastHorizWall = true;

        // Snug player cleanly beside the wall
        this.feetPos.x = cx + nx * (this.radius + 0.03);
        this.feetPos.z = cz + nz * (this.radius + 0.03);
        this.sound.playWallrunStep(0);
        return;
      }
    }
  }

  /**
   * Steps active Horizontal Parabolic Wallrun or Vertical Wallclimb!
   */
  private stepActiveWallrun(dt: number, fwdX: number, fwdZ: number, forwardInput: number): void {
    this.wallrunTimer += dt;
    this.currentEyeH = lerp(this.currentEyeH, this.standingEyeH, 1 - Math.exp(-14 * dt));

    if (this.wallrunMode === 'vertical') {
      // Vertical Wallrun: strong initial upward surge decelerating under gravity (2-3 steps!)
      this.velocity.y = Math.max(0, this.velocity.y - 4.6 * dt);
      this.velocity.x = 0;
      this.velocity.z = 0;

      this.wallStepAccum += dt * 3.4;
      if (this.wallStepAccum >= 1.0) {
        this.wallStepAccum -= 1.0;
        this.sound.playWallrunStep(Math.round(this.wallrunTimer * 10));
      }

      this.moveAndCollide(dt, this.standingBodyH);

      // Assisted grab when the cornice is within +1.15m.
      this.tryLedgeMantle(-this.wallNormalX, -this.wallNormalZ, 1.15);
      if (this.isMantling) {
        this.wallrunMode = 'none';
        return;
      }

      // Mirror's Edge Wall-Kick / Back-Jump if player presses Space during vertical climb!
      if (this.jumpBufferTimer > 0 && this.wallrunTimer > 0.14) {
        this.wallrunMode = 'none';
        this.jumpBufferTimer = 0;
        const lookAway = fwdX * this.wallNormalX + fwdZ * this.wallNormalZ;
        const kickDirX = lookAway > 0.2 ? lerp(this.wallNormalX, fwdX, 0.55) : this.wallNormalX;
        const kickDirZ = lookAway > 0.2 ? lerp(this.wallNormalZ, fwdZ, 0.55) : this.wallNormalZ;
        const kl = Math.hypot(kickDirX, kickDirZ) || 1;
        this.velocity.x = (kickDirX / kl) * 4.65;
        this.velocity.z = (kickDirZ / kl) * 4.65;
        this.velocity.y = 5.05;
        this.sound.playWallJump();
        return;
      }

      if (this.wallrunTimer >= this.wallrunMaxDuration || this.feetPos.y - this.verticalEntryY >= 2.5 || this.velocity.y <= 0.15 || forwardInput < 0) {
        this.wallrunMode = 'none';
      }
      return;
    }

    // HORIZONTAL PARABOLIC WALLRUN ("по дуге: вверх и потихоньку вниз", up to ~1.88s!)
    const u = clamp(this.wallrunTimer / this.wallrunMaxDuration, 0, 1);
    const arcSpeed = Math.min(6.20, this.wallEntrySpeed + this.wallrunTimer * 1.5) * (1 - u * 0.10);

    // Parabolic vertical velocity: rises smoothly (+1.92 m/s -> 0 at u~0.38 -> curves down to -2.85 m/s)
    this.velocity.y = lerp(Math.min(1.92, this.wallEntrySpeed * 0.3), -Math.min(2.85, this.wallEntrySpeed * 0.46), Math.pow(u, 0.86));
    this.velocity.x = this.wallTangentX * Math.sqrt(Math.max(0, arcSpeed * arcSpeed - this.velocity.y * this.velocity.y));
    this.velocity.z = this.wallTangentZ * Math.sqrt(Math.max(0, arcSpeed * arcSpeed - this.velocity.y * this.velocity.y));

    // Rapid Mirror's Edge wall-step cadence
    this.wallStepAccum += dt * (4.2 + (arcSpeed / 6.0) * 1.6);
    if (this.wallStepAccum >= 1.0) {
      this.wallStepAccum -= 1.0;
      this.sound.playWallrunStep(Math.round(this.wallrunTimer * 12));
    }

    // Walljump off Horizontal Wallrun (enables chaining to opposite chasm wall!)
    if (this.jumpBufferTimer > 0) {
      this.wallrunMode = 'none';
      this.jumpBufferTimer = 0;
      // Blend outward wall normal + forward tangent (and player look if aiming across chasm)
      let jx = this.wallNormalX * 4.35 + this.wallTangentX * 4.65;
      let jz = this.wallNormalZ * 4.35 + this.wallTangentZ * 4.65;
      if (fwdX * this.wallNormalX + fwdZ * this.wallNormalZ > 0.25) {
        jx = lerp(jx, fwdX * 5.9, 0.35);
        jz = lerp(jz, fwdZ * 5.9, 0.35);
      }
      const cap = Math.min(1, 6.20 / (Math.hypot(jx, jz) || 1));
      this.velocity.x = jx * cap;
      this.velocity.z = jz * cap;
      this.velocity.y = 5.45;
      this.sound.playWallJump();
      this.particles.triggerWoodDustBurst(
        new THREE.Vector3(
          this.feetPos.x - this.wallNormalX * 0.25,
          this.feetPos.y + 0.6,
          this.feetPos.z - this.wallNormalZ * 0.25
        ),
        9
      );
      return;
    }

    this.moveAndCollide(dt, this.standingBodyH);

    // Check if wall still exists beside us; if shelf ended, peel off smoothly with momentum!
    const checkX = this.feetPos.x - this.wallNormalX * (this.radius + 0.34);
    const checkZ = this.feetPos.z - this.wallNormalZ * (this.radius + 0.34);
    let stillTouchingWall = false;
    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const b = this.nearbyColliders[i];
      if (b.maxY < this.feetPos.y + 1.1 || b.minY > this.feetPos.y + 0.5) continue;
      const cx = clamp(checkX, b.minX, b.maxX);
      const cz = clamp(checkZ, b.minZ, b.maxZ);
      if ((checkX - cx) ** 2 + (checkZ - cz) ** 2 < 0.20 * 0.20) {
        stillTouchingWall = true;
        break;
      }
    }

    // Also allow mantling if a perpendicular shelf crown appears right ahead at the end of a wallrun!
    this.tryLedgeMantle(this.wallTangentX, this.wallTangentZ, 0.92);
    if (this.isMantling) {
      this.wallrunMode = 'none';
      return;
    }

    if (
      !stillTouchingWall ||
      this.grounded ||
      u >= 1.0 ||
      forwardInput < 0 ||
      Math.hypot(this.velocity.x, this.velocity.z) < 1.8
    ) {
      this.wallrunMode = 'none';
      // Redirect the remaining horizontal budget; leaving the wall grants no boost.
      const remaining = Math.hypot(this.velocity.x, this.velocity.z);
      const ex = this.wallTangentX * .92 + this.wallNormalX * .15;
      const ez = this.wallTangentZ * .92 + this.wallNormalZ * .15;
      const length = Math.hypot(ex, ez) || 1;
      this.velocity.x = ex / length * remaining;
      this.velocity.z = ez / length * remaining;
    }
  }

  private moveAndCollide(dt: number, activeBodyH: number): void {
    this.feetPos.x += this.velocity.x * dt;
    this.feetPos.z += this.velocity.z * dt;

    const stepAllowance = this.grounded ? 0.28 : 0.05;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      if (this.feetPos.y + activeBodyH <= box.minY || this.feetPos.y >= box.maxY) {
        continue;
      }

      const cx = clamp(this.feetPos.x, box.minX, box.maxX);
      const cz = clamp(this.feetPos.z, box.minZ, box.maxZ);
      const dx = this.feetPos.x - cx;
      const dz = this.feetPos.z - cz;
      const distSq = dx * dx + dz * dz;

      if (distSq < this.radius * this.radius) {
        const heightDiff = box.maxY - this.feetPos.y;
        if (heightDiff > 0 && heightDiff <= stepAllowance && box.climbable) {
          this.feetPos.y = box.maxY;
          this.currentSurface = box.surface;
          continue;
        }

        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = this.radius - dist;
          const nx = dx / dist;
          const nz = dz / dist;
          this.feetPos.x += nx * overlap;
          this.feetPos.z += nz * overlap;
          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < 0) {
            this.velocity.x -= vn * nx;
            this.velocity.z -= vn * nz;
          }
        } else {
          const penLeft = this.feetPos.x - box.minX;
          const penRight = box.maxX - this.feetPos.x;
          const penBack = this.feetPos.z - box.minZ;
          const penFront = box.maxZ - this.feetPos.z;
          const minPen = Math.min(penLeft, penRight, penBack, penFront);
          if (minPen === penLeft) this.feetPos.x = box.minX - this.radius;
          else if (minPen === penRight) this.feetPos.x = box.maxX + this.radius;
          else if (minPen === penBack) this.feetPos.z = box.minZ - this.radius;
          else this.feetPos.z = box.maxZ + this.radius;
        }
      }
    }

    const prevY = this.feetPos.y;
    this.feetPos.y += this.velocity.y * dt;

    const supportRadius = this.radius * 0.86;

    if (this.velocity.y > 0 && this.fallPhase === 'none') {
      for (let i = 0; i < this.nearbyColliders.length; i++) {
        const box = this.nearbyColliders[i];
        const cx = clamp(this.feetPos.x, box.minX, box.maxX);
        const cz = clamp(this.feetPos.z, box.minZ, box.maxZ);
        const d2 = (this.feetPos.x - cx) ** 2 + (this.feetPos.z - cz) ** 2;
        if (d2 > supportRadius * supportRadius) continue;

        if (prevY + activeBodyH <= box.minY + 0.14 && this.feetPos.y + activeBodyH > box.minY) {
          this.feetPos.y = box.minY - activeBodyH;
          this.velocity.y = 0;
        }
      }
    }

    this.grounded = false;

    if (this.velocity.y <= 0 && this.wallrunMode !== 'horizontal') {
      let highestFloor = -Infinity;
      let floorSurf: SurfaceMaterial = 'wood';

      for (let i = 0; i < this.nearbyColliders.length; i++) {
        const box = this.nearbyColliders[i];
        const cx = clamp(this.feetPos.x, box.minX, box.maxX);
        const cz = clamp(this.feetPos.z, box.minZ, box.maxZ);
        const d2 = (this.feetPos.x - cx) ** 2 + (this.feetPos.z - cz) ** 2;
        if (d2 > supportRadius * supportRadius) continue;

        if (prevY >= box.maxY - 0.16 && this.feetPos.y <= box.maxY + 0.06) {
          if (box.maxY > highestFloor) {
            highestFloor = box.maxY;
            floorSurf = box.surface;
          }
        }
      }

      if (highestFloor > -Infinity) {
        this.feetPos.y = highestFloor;
        this.velocity.y = 0;
        this.grounded = true;
        this.currentSurface = floorSurf;
      }
    }
  }

  private tryLedgeMantle(fwdX: number, fwdZ: number, maxReachAboveFeet: number): void {
    let dirX = fwdX;
    let dirZ = fwdZ;
    const hv = Math.hypot(this.velocity.x, this.velocity.z);
    if (hv > 0.8 && this.wallrunMode === 'none') {
      dirX = lerp(fwdX, this.velocity.x / hv, 0.45);
      dirZ = lerp(fwdZ, this.velocity.z / hv, 0.45);
      const l = Math.hypot(dirX, dirZ) || 1;
      dirX /= l;
      dirZ /= l;
    }

    const probeX = this.feetPos.x + dirX * 0.48;
    const probeZ = this.feetPos.z + dirZ * 0.48;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      if (!box.climbable) continue;

      const ledgeRelY = box.maxY - this.feetPos.y;
      if (ledgeRelY < 0.26 || ledgeRelY > maxReachAboveFeet) continue;

      const cx = clamp(probeX, box.minX, box.maxX);
      const cz = clamp(probeZ, box.minZ, box.maxZ);
      const d2 = (probeX - cx) ** 2 + (probeZ - cz) ** 2;
      if (d2 > 0.26 * 0.26) continue;

      const margin = Math.min(0.24, (box.maxX - box.minX) * 0.35, (box.maxZ - box.minZ) * 0.35);
      const targetX = clamp(probeX, box.minX + margin, box.maxX - margin);
      const targetZ = clamp(probeZ, box.minZ + margin, box.maxZ - margin);

      let blocked = false;
      for (let j = 0; j < this.nearbyColliders.length; j++) {
        const other = this.nearbyColliders[j];
        if (other === box) continue;
        if (
          targetX + 0.18 > other.minX &&
          targetX - 0.18 < other.maxX &&
          targetZ + 0.18 > other.minZ &&
          targetZ - 0.18 < other.maxZ &&
          other.maxY > box.maxY + 0.25 &&
          other.minY < box.maxY + this.standingBodyH
        ) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      this.isMantling = true;
      this.isSliding = false;
      this.mantleTimer = 0;
      this.mantleStartPos.copy(this.feetPos);
      this.mantleTargetPos.set(targetX, box.maxY, targetZ);
      this.sound.playMantle();
      this.particles.triggerWoodDustBurst(new THREE.Vector3(cx, box.maxY, cz), 14);
      return;
    }
  }

  private stepRecursiveAbyssFall(dt: number): void {
    this.fallTimer += dt;
    this.isSliding = false;
    this.wallrunMode = 'none';

    if (this.fallPhase === 'plunging_chasm') {
      this.velocity.y = Math.max(-39.0, this.velocity.y - 16.5 * dt);
      this.velocity.x *= Math.exp(-2.5 * dt);
      this.velocity.z *= Math.exp(-2.5 * dt);

      this.feetPos.x += this.velocity.x * dt;
      this.feetPos.z += this.velocity.z * dt;
      this.feetPos.y += this.velocity.y * dt;

      this.world.queryCollidersNear(
        this.feetPos.x - 1.0,
        this.feetPos.x + 1.0,
        this.feetPos.z - 1.0,
        this.feetPos.z + 1.0,
        this.nearbyColliders
      );
      for (const box of this.nearbyColliders) {
        if (this.feetPos.y < box.maxY) {
          const cx = clamp(this.feetPos.x, box.minX, box.maxX);
          const cz = clamp(this.feetPos.z, box.minZ, box.maxZ);
          const dx = this.feetPos.x - cx;
          const dz = this.feetPos.z - cz;
          const d2 = dx * dx + dz * dz;
          if (d2 < 0.30 * 0.30 && d2 > 1e-7) {
            const d = Math.sqrt(d2);
            this.feetPos.x += (dx / d) * (0.30 - d);
            this.feetPos.z += (dz / d) * (0.30 - d);
          }
        }
      }

      this.atmosphere.uAbyssCurtain.value = clamp((this.fallTimer - 3.35) / 0.68, 0, 1);

      if (this.fallTimer >= 4.05) {
        this.fallTarget = this.world.findDramaticFallTargetChamber();
        this.world.setCeilingBreakthroughHole(true, this.fallTarget.x, this.fallTarget.z);
        this.world.preloadAround(new THREE.Vector3(this.fallTarget.x, 0, this.fallTarget.z));

        this.feetPos.set(this.fallTarget.x, 19.5, this.fallTarget.z);
        this.velocity.set(0, -10.5, 0);
        this.fallPhase = 'emerging_ceiling';
        this.fallTimer = 0;
        this.sound.playCeilingBreakthrough();
      }
    } else if (this.fallPhase === 'emerging_ceiling') {
      this.atmosphere.uAbyssCurtain.value = clamp(1.0 - this.fallTimer / 0.48, 0, 1);

      this.velocity.y = Math.max(-16.5, this.velocity.y - 2.4 * dt);
      this.feetPos.y += this.velocity.y * dt;

      if (this.feetPos.y <= this.fallTarget.impactY + 0.35) {
        this.feetPos.y = this.fallTarget.impactY + 0.35;
        this.fallPhase = 'dead';
        this.atmosphere.uAbyssCurtain.value = 0;
        this.sound.playFatalImpact();
        if (this.onFatalImpact) {
          this.onFatalImpact({
            maxDistanceMeters: Math.round(this.maxDistanceFromEntrance),
          });
        }
      }
    }
  }

  private syncCameraTransform(dt: number, elapsedTime: number): void {
    const springForce = -this.landingDip * 68.0 - this.landingDipVel * 12.5;
    this.landingDipVel += springForce * dt;
    this.landingDip += this.landingDipVel * dt;

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    let bobY = 0;
    let bobX = 0;

    if (this.wallrunMode === 'horizontal') {
      // Tactile Mirror's Edge wallrun stride vibration
      bobY = Math.sin(this.wallrunTimer * 26.0) * 0.028;
      bobX = Math.cos(this.wallrunTimer * 13.0) * 0.018;
    } else if (this.wallrunMode === 'vertical') {
      bobY = Math.abs(Math.sin(this.wallrunTimer * 18.0)) * 0.036;
    } else if (
      this.grounded &&
      !this.isSliding &&
      horizSpeed > 0.25 &&
      !this.isMantling &&
      this.fallPhase === 'none'
    ) {
      const freq = horizSpeed > 4.6 ? 11.4 : 7.8;
      this.stepCycle += dt * freq;
      const stepIdx = Math.floor((this.stepCycle + Math.PI * 0.5) / Math.PI);
      if (stepIdx > this.lastStepIndex) {
        this.lastStepIndex = stepIdx;
        this.sound.playFootstep(this.currentSurface, horizSpeed > 4.6, stepIdx);
      }
      const amp = clamp(horizSpeed / 5.5, 0.2, 1.15);
      bobY = Math.sin(this.stepCycle * 2.0) * 0.032 * amp;
      bobX = Math.cos(this.stepCycle) * 0.020 * amp;
    } else if (!this.isSliding) {
      bobY = Math.sin(elapsedTime * 1.45) * 0.006;
    }

    // Camera Roll:
    //  - Horizontal Wallrun: ~11.2° tilt away from wall (Mirror's Edge signature!)
    //  - Sprint Slide: very subtle ~2.7° tilt to the LEFT ("совсем чуть-чуть наклоняться влево"!)
    //  - Normal strafe / mantle: delicate physical lean
    const strafeSign =
      (this.keys.has('KeyA') ? 1 : 0) - (this.keys.has('KeyD') ? 1 : 0);
    let targetRoll = strafeSign * 0.014 * clamp(horizSpeed / 4.5, 0, 1);

    if (this.wallrunMode === 'horizontal') {
      // Positive Z-roll in Three.js YXZ tilts top of camera to the LEFT (away from a right-hand wall!)
      targetRoll = this.wallSideSign * 0.195;
    } else if (this.isSliding) {
      // Subtle ~2.75° left tilt during Sprint Slide for grounded physical immersion!
      targetRoll = 0.048;
    } else if (this.isMantling) {
      targetRoll += Math.sin((this.mantleTimer / this.mantleDuration) * Math.PI) * 0.045;
    }
    this.cameraRoll = lerp(this.cameraRoll, targetRoll, 1 - Math.exp(-11.5 * dt));

    // Dynamic FOV rush
    let targetFov = this.baseFov;
    if (this.fallPhase !== 'none') {
      targetFov = this.baseFov + clamp(Math.abs(this.velocity.y) * 0.42, 0, 17);
    } else if (this.wallrunMode === 'horizontal' || this.isSliding) {
      targetFov = this.baseFov + 5.2;
    } else if (horizSpeed > 4.5) {
      targetFov = this.baseFov + 4.0;
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = lerp(this.camera.fov, targetFov, 1 - Math.exp(-7.5 * dt));
      this.camera.updateProjectionMatrix();
    }

    let shakeX = 0;
    let shakeY = 0;
    if (this.fallPhase !== 'none') {
      const amt = clamp(Math.abs(this.velocity.y) / 40, 0.15, 1.0) * 0.032;
      shakeX = Math.sin(elapsedTime * 47.0) * amt;
      shakeY = Math.cos(elapsedTime * 53.0) * amt;
    }

    let extraPitch = 0;
    if (this.isMantling) {
      const mt = this.mantleTimer / this.mantleDuration;
      extraPitch = -Math.sin(mt * Math.PI) * 0.09;
    } else if (this.wallrunMode === 'vertical') {
      extraPitch = 0.065; // Slight upward focus while climbing shelves!
    }

    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);

    this.camera.position.set(
      this.feetPos.x + cosY * bobX + shakeX,
      this.feetPos.y + this.currentEyeH + bobY + this.landingDip + shakeY,
      this.feetPos.z - sinY * bobX
    );

    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch + extraPitch;
    this.camera.rotation.z = this.cameraRoll;
  }

  private updateFlashlightTransform(dt: number): void {
    const smooth = 1 - Math.exp(-15.5 * dt);
    this.flashLagYaw = lerp(this.flashLagYaw, this.yaw, smooth);
    this.flashLagPitch = lerp(this.flashLagPitch, this.pitch, smooth);

    this.focusAmount = lerp(this.focusAmount, this.focusHeld ? 1 : 0, 1 - Math.exp(-8 * dt));
    const anomaly = this.world.getAnomalyIntensity(this.camera.position);
    this.sound.setFlashlightAnomalyBuzz(this.flashlightOn ? anomaly : 0);
    this.flashlightSpot.angle = lerp(0.56, 0.13, this.focusAmount);
    this.flashlightSpot.distance = lerp(48, 105, this.focusAmount);
    this.flashlightSpot.intensity = this.flashlightOn ? lerp(FLASHLIGHT_WIDE_INTENSITY, FLASHLIGHT_FOCUS_INTENSITY, this.focusAmount) * (1 - anomaly * (0.15 + Math.random() * 0.22)) : 0;
    this.flashlightCone.scale.set(1 - this.focusAmount * 0.72, 1, 1 - this.focusAmount * 0.72);
    if (this.grounded) this.world.stepOnFragileLedge(this.feetPos);
    if (!this.flashlightOn) return;

    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(this.flashLagPitch, this.flashLagYaw, 0, 'YXZ')
    );
    const handOffset = new THREE.Vector3(0.22, -0.21, -0.18).applyQuaternion(q);
    const origin = this.camera.position.clone().add(handOffset);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(q);

    this.flashlightSpot.position.copy(origin);
    this.flashlightTarget.position.copy(origin).addScaledVector(dir, 14.0);
    this.flashlightBounce.position.copy(this.camera.position).addScaledVector(dir, 0.9);

    this.flashlightCone.position.copy(origin);
    this.flashlightCone.quaternion.copy(q);
  }

  public getVertigoIntensity(): number {
    if (this.fallPhase !== 'none') {
      return clamp(Math.abs(this.velocity.y) / 36.0, 0.25, 1.0);
    }
    const lookDown = clamp((-this.pitch - 0.55) / 0.85, 0, 1);
    const onNarrowShelf = this.currentSurface === 'wood' ? 0.35 : 0.0;
    return lookDown * onNarrowShelf;
  }
}

function computeBoxFaceNormal(px: number, pz: number, box: AABBCollider): { nx: number; nz: number } {
  const dLeft = Math.abs(px - box.minX);
  const dRight = Math.abs(px - box.maxX);
  const dBack = Math.abs(pz - box.minZ);
  const dFront = Math.abs(pz - box.maxZ);
  const m = Math.min(dLeft, dRight, dBack, dFront);
  if (m === dLeft) return { nx: -1, nz: 0 };
  if (m === dRight) return { nx: 1, nz: 0 };
  if (m === dBack) return { nx: 0, nz: -1 };
  return { nx: 0, nz: 1 };
}

function moveToward(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

function smoothCubic(t: number): number {
  return t * t * (3 - 2 * t);
}
