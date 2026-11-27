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

export interface RunStats {
  maxDistanceMeters: number;
  kindledBeacons: number;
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
  public yaw = 0; // 0 = looking along -Z (straight out from entrance into library!)
  public pitch = -0.05;
  public mouseSensitivity = 1.0;

  // Body dimensions
  private readonly radius = 0.25;
  private readonly standingEyeH = 1.70;
  private readonly crouchEyeH = 1.12;
  private readonly bodyHeight = 1.82;
  private currentEyeH = 1.70;

  // Input state (using physical KeyboardEvent.code -> works in both RU & EN layouts!)
  private keys = new Set<string>();
  public controlsEnabled = false;

  // Grounding & parkour state
  public grounded = true;
  public currentSurface: SurfaceMaterial = 'marble';
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private stepCycle = 0;
  private lastStepIndex = 0;
  private landingDip = 0;
  private landingDipVel = 0;
  private cameraRoll = 0;
  private baseFov = 72;

  // Ledge Grab & Mantle state
  private isMantling = false;
  private mantleTimer = 0;
  private readonly mantleDuration = 0.45;
  private mantleStartPos = new THREE.Vector3();
  private mantleTargetPos = new THREE.Vector3();

  // Flashlight (SpotLight + Volumetric Beam + Smooth Hand Inertia)
  private flashlightOn = false;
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
  public onInteractPressed: (() => void) | null = null;

  // Exploration stats for current dream cycle
  public maxDistanceFromEntrance = 0;

  // Reusable scratch array for collision queries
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
    this.flashlightSpot = new THREE.SpotLight(
      0xffe9c4,
      0,
      48,
      0.56,
      0.46,
      1.42
    );
    this.flashlightSpot.map = cookie;
    this.flashlightSpot.castShadow = false;
    scene.add(this.flashlightSpot);
    scene.add(this.flashlightTarget);
    this.flashlightSpot.target = this.flashlightTarget;

    // Subtle close-range bounce fill when flashlight hits nearby books
    this.flashlightBounce = new THREE.PointLight(0xffdca4, 0, 5.8, 1.8);
    scene.add(this.flashlightBounce);

    // Subtle dusty volumetric beam cone in camera space
    const coneLen = 11.5;
    const coneGeo = new THREE.ConeGeometry(2.6, coneLen, 24, 1, true);
    coneGeo.translate(0, -coneLen * 0.5, 0);
    coneGeo.rotateX(Math.PI * 0.5); // Points toward -Z

    const coneMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(0xffe0ac) },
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
          float alpha = rim * longFade * 0.065;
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
      this.keys.add(e.code);

      if (e.code === 'Space') {
        this.jumpBufferTimer = 0.13;
      } else if (e.code === 'KeyF' && !e.repeat) {
        this.toggleFlashlight();
      } else if (e.code === 'KeyE' && !e.repeat) {
        if (this.onInteractPressed) this.onInteractPressed();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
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
        // Right click convenient toggle for flashlight
        this.toggleFlashlight();
      } else if (e.button === 0 && this.onInteractPressed) {
        this.onInteractPressed();
      }
    });

    window.addEventListener('contextmenu', (e) => {
      if (this.controlsEnabled) e.preventDefault();
    });
  }

  public toggleFlashlight(forceState?: boolean): void {
    if (this.fallPhase === 'dead') return;
    this.flashlightOn = forceState !== undefined ? forceState : !this.flashlightOn;
    this.flashlightSpot.intensity = this.flashlightOn ? 15.5 : 0;
    this.flashlightBounce.intensity = this.flashlightOn ? 0.95 : 0;
    this.flashlightCone.visible = this.flashlightOn;
    this.sound.playFlashlight(this.flashlightOn);
  }

  public isFlashlightOn(): boolean {
    return this.flashlightOn;
  }

  public clearKeys(): void {
    this.keys.clear();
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
    this.fallPhase = 'none';
    this.fallTimer = 0;
    this.landingDip = 0;
    this.landingDipVel = 0;
    this.maxDistanceFromEntrance = 0;
    this.atmosphere.uAbyssCurtain.value = 0;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.syncCameraTransform(0.016, 0);
  }

  public update(dt: number, elapsedTime: number): void {
    const clampedDt = Math.min(dt, 0.05);

    if (this.fallPhase === 'dead') {
      return;
    }

    // Sub-step physics at max 1/120s so high velocities NEVER tunnel through 0.90m shelves!
    const subSteps = Math.max(1, Math.ceil(clampedDt / (1 / 120)));
    const subDt = clampedDt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      if (this.fallPhase === 'none') {
        this.stepNormalParkour(subDt);
      } else {
        this.stepRecursiveAbyssFall(subDt);
        if ((this.fallPhase as FallPhase) === 'dead') return;
      }
    }

    // Track furthest exploration distance from Entrance Terrace lip
    if (this.fallPhase === 'none') {
      const dist = Math.hypot(this.feetPos.x, Math.min(0, this.feetPos.z + 2.6));
      if (dist > this.maxDistanceFromEntrance) {
        this.maxDistanceFromEntrance = dist;
      }
    }

    this.syncCameraTransform(clampedDt, elapsedTime);
    this.updateFlashlightTransform(clampedDt);

    // Update spatial audio engine (including stillness & flashlight state for Unseen Presence!)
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

  private stepNormalParkour(dt: number): void {
    // Handle active Ledge Mantle hoist animation
    if (this.isMantling) {
      this.mantleTimer += dt;
      const t = clamp(this.mantleTimer / this.mantleDuration, 0, 1);
      // Two-stage weighty climb curve: vertical hoist first, then forward shift onto crown
      const easeY = 1 - Math.pow(1 - t, 2.4);
      const easeXZ = smoothCubic(clamp((t - 0.16) / 0.84, 0, 1));

      this.feetPos.x = lerp(this.mantleStartPos.x, this.mantleTargetPos.x, easeXZ);
      this.feetPos.z = lerp(this.mantleStartPos.z, this.mantleTargetPos.z, easeXZ);
      this.feetPos.y = lerp(this.mantleStartPos.y, this.mantleTargetPos.y, easeY);
      this.velocity.set(0, 0, 0);

      if (t >= 1.0) {
        this.isMantling = false;
        this.grounded = true;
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

    const isCrouching = this.keys.has('KeyC') || this.keys.has('ControlLeft');
    const isSprinting =
      !isCrouching &&
      forwardInput > 0 &&
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));

    const targetEye = isCrouching ? this.crouchEyeH : this.standingEyeH;
    this.currentEyeH = lerp(this.currentEyeH, targetEye, 1 - Math.exp(-14 * dt));

    // Wish movement vector in world XZ
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let wishX = fwdX * forwardInput + rightX * strafeInput;
    let wishZ = fwdZ * forwardInput + rightZ * strafeInput;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1e-4) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const targetSpeed = isCrouching ? 1.9 : isSprinting ? 6.15 : 3.65;

    if (this.grounded) {
      this.coyoteTimer = 0.11;
      // Realistic human ground acceleration & friction
      const accel = wishLen > 0 ? 26.0 : 18.5;
      this.velocity.x = moveToward(this.velocity.x, wishX * targetSpeed, accel * dt);
      this.velocity.z = moveToward(this.velocity.z, wishZ * targetSpeed, accel * dt);
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
      // Restrained physical air-control so jumps feel weighty & committed
      if (wishLen > 0) {
        const airAccel = 5.4;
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

    // Jump execution (with Coyote Time + Jump Buffer)
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.velocity.y = 6.65;
      this.grounded = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.sound.playJump(this.currentSurface);
    }

    // Gravity
    this.velocity.y = Math.max(-44.0, this.velocity.y - 19.6 * dt);

    // Move & resolve collisions against nearby AABBs
    const prevVelY = this.velocity.y;
    const wasGrounded = this.grounded;
    this.moveAndCollide(dt);

    // Heavy landing feedback
    if (!wasGrounded && this.grounded && prevVelY < -2.6) {
      const impact = Math.abs(prevVelY);
      this.landingDipVel -= clamp(impact * 0.36, 0.8, 3.8);
      this.sound.playLand(this.currentSurface, impact);
      if (this.currentSurface === 'wood' && impact > 4.2) {
        this.particles.spawnLedgeDust(this.feetPos, 12);
      }
    }

    // Check Ledge Grab / Mantle if airborne near a bookcase crown!
    if (!this.grounded && this.velocity.y < 3.2 && this.velocity.y > -16.5) {
      const wantsClimb =
        forwardInput > 0 ||
        this.keys.has('Space') ||
        Math.hypot(this.velocity.x, this.velocity.z) > 1.1;
      if (wantsClimb) {
        this.tryLedgeMantle(fwdX, fwdZ);
      }
    }

    // Check if player slipped below local shelf crowns into the bottomless 1-meter abyss!
    if (!this.grounded && !this.isMantling) {
      const refY = this.world.getLocalShelfReferenceY(this.feetPos.x, this.feetPos.z);
      if (this.feetPos.y < refY - 5.2 && this.velocity.y < -8.0) {
        this.fallPhase = 'plunging_chasm';
        this.fallTimer = 0;
      }
    }
  }

  private moveAndCollide(dt: number): void {
    const queryPad = 1.6;
    this.world.queryCollidersNear(
      this.feetPos.x - queryPad,
      this.feetPos.x + queryPad,
      this.feetPos.z - queryPad,
      this.feetPos.z + queryPad,
      this.nearbyColliders
    );

    // 1. Horizontal movement + smooth step-up for micro-lips (<= 0.28m)
    this.feetPos.x += this.velocity.x * dt;
    this.feetPos.z += this.velocity.z * dt;

    const stepAllowance = this.grounded ? 0.28 : 0.05;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      // Vertical overlap check
      if (this.feetPos.y + this.bodyHeight <= box.minY || this.feetPos.y >= box.maxY) {
        continue;
      }

      // Closest point on AABB XZ to cylinder center
      const cx = clamp(this.feetPos.x, box.minX, box.maxX);
      const cz = clamp(this.feetPos.z, box.minZ, box.maxZ);
      const dx = this.feetPos.x - cx;
      const dz = this.feetPos.z - cz;
      const distSq = dx * dx + dz * dz;

      if (distSq < this.radius * this.radius) {
        // Can we step smoothly onto this low ledge?
        const heightDiff = box.maxY - this.feetPos.y;
        if (heightDiff > 0 && heightDiff <= stepAllowance && box.climbable) {
          this.feetPos.y = box.maxY;
          this.currentSurface = box.surface;
          continue;
        }

        // Push cylinder horizontally out of AABB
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
          // Center inside box: push out along shallowest axis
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

    // 2. Vertical movement, overhead 3D ceiling/lintel collision, & ground support check
    const prevY = this.feetPos.y;
    this.feetPos.y += this.velocity.y * dt;

    const supportRadius = this.radius * 0.86;

    // Upward head collision against variable-height hanging ceiling bookcases & portal lintels
    if (this.velocity.y > 0 && this.fallPhase === 'none') {
      for (let i = 0; i < this.nearbyColliders.length; i++) {
        const box = this.nearbyColliders[i];
        const cx = clamp(this.feetPos.x, box.minX, box.maxX);
        const cz = clamp(this.feetPos.z, box.minZ, box.maxZ);
        const d2 = (this.feetPos.x - cx) ** 2 + (this.feetPos.z - cz) ** 2;
        if (d2 > supportRadius * supportRadius) continue;

        if (prevY + this.bodyHeight <= box.minY + 0.14 && this.feetPos.y + this.bodyHeight > box.minY) {
          this.feetPos.y = box.minY - this.bodyHeight;
          this.velocity.y = 0;
        }
      }
    }

    this.grounded = false;

    if (this.velocity.y <= 0) {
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

  private tryLedgeMantle(fwdX: number, fwdZ: number): void {
    // Probe 0.44m ahead in look/velocity direction for a climbable bookcase crown
    let dirX = fwdX;
    let dirZ = fwdZ;
    const hv = Math.hypot(this.velocity.x, this.velocity.z);
    if (hv > 0.8) {
      dirX = lerp(fwdX, this.velocity.x / hv, 0.45);
      dirZ = lerp(fwdZ, this.velocity.z / hv, 0.45);
      const l = Math.hypot(dirX, dirZ) || 1;
      dirX /= l;
      dirZ /= l;
    }

    const probeX = this.feetPos.x + dirX * 0.46;
    const probeZ = this.feetPos.z + dirZ * 0.46;

    for (let i = 0; i < this.nearbyColliders.length; i++) {
      const box = this.nearbyColliders[i];
      if (!box.climbable) continue;

      const ledgeRelY = box.maxY - this.feetPos.y;
      // Must hit between knee/waist (+0.30m) and overhead reach (+1.58m)
      if (ledgeRelY < 0.30 || ledgeRelY > 1.58) continue;

      const cx = clamp(probeX, box.minX, box.maxX);
      const cz = clamp(probeZ, box.minZ, box.maxZ);
      const d2 = (probeX - cx) ** 2 + (probeZ - cz) ** 2;
      if (d2 > 0.24 * 0.24) continue;

      // Compute safe standing point on top of this shelf crown
      const margin = Math.min(0.24, (box.maxX - box.minX) * 0.35, (box.maxZ - box.minZ) * 0.35);
      const targetX = clamp(probeX, box.minX + margin, box.maxX - margin);
      const targetZ = clamp(probeZ, box.minZ + margin, box.maxZ - margin);

      // Verify headroom above target point is not blocked by another taller shelf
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
          other.minY < box.maxY + this.bodyHeight
        ) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      // Trigger Ledge Mantle!
      this.isMantling = true;
      this.mantleTimer = 0;
      this.mantleStartPos.copy(this.feetPos);
      this.mantleTargetPos.set(targetX, box.maxY, targetZ);
      this.sound.playMantle();
      this.particles.spawnLedgeDust(new THREE.Vector3(cx, box.maxY, cz), 22);
      return;
    }
  }

  /**
   * Handles the 2-Stage Recursive Abyss Fall:
   *  1) Plunging deep down the 1m chasm between endless vertical shelves (0..4.05s)
   *  2) Seamless mist transition -> bursting out through a shaft in the Book Ceiling
   *     of ANOTHER vast library chamber in a distant sector, falling 3.3s across its full scale,
   *     and dying on impact!
   */
  private stepRecursiveAbyssFall(dt: number): void {
    this.fallTimer += dt;

    if (this.fallPhase === 'plunging_chasm') {
      // Accelerate downward through the endless book canyon
      this.velocity.y = Math.max(-39.0, this.velocity.y - 16.5 * dt);
      this.velocity.x *= Math.exp(-2.5 * dt);
      this.velocity.z *= Math.exp(-2.5 * dt);

      this.feetPos.x += this.velocity.x * dt;
      this.feetPos.z += this.velocity.z * dt;
      this.feetPos.y += this.velocity.y * dt;

      // Keep camera gently pushed outside bookcase walls so we see books rushing past cleanly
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

      // Ramp deep abyssal mist curtain between 3.35s and 4.05s
      this.atmosphere.uAbyssCurtain.value = clamp((this.fallTimer - 3.35) / 0.68, 0, 1);

      if (this.fallTimer >= 4.05) {
        // Seamlessly emerge at the top of a vertical book-shaft piercing the ceiling of ANOTHER distant hall!
        this.fallTarget = this.world.findDramaticFallTargetChamber();
        this.world.setCeilingBreakthroughHole(true, this.fallTarget.x, this.fallTarget.z);
        this.world.preloadAround(new THREE.Vector3(this.fallTarget.x, 0, this.fallTarget.z));

        this.feetPos.set(this.fallTarget.x, 19.5, this.fallTarget.z);
        // Controlled terminal dream-plummet speed (~10.5 -> 15.5 m/s) so player gets ~3.4 breathtaking seconds
        // watching the new chamber unfold beneath its 3D ceiling before fatal impact!
        this.velocity.set(0, -10.5, 0);
        this.fallPhase = 'emerging_ceiling';
        this.fallTimer = 0;
        this.sound.playCeilingBreakthrough();
      }
    } else if (this.fallPhase === 'emerging_ceiling') {
      // Clear the mist curtain rapidly as player bursts downward through the Book Ceiling!
      this.atmosphere.uAbyssCurtain.value = clamp(1.0 - this.fallTimer / 0.48, 0, 1);

      this.velocity.y = Math.max(-16.5, this.velocity.y - 2.4 * dt);
      this.feetPos.y += this.velocity.y * dt;

      // Fatal impact on the shelves/floor of this lower chamber!
      if (this.feetPos.y <= this.fallTarget.impactY + 0.35) {
        this.feetPos.y = this.fallTarget.impactY + 0.35;
        this.fallPhase = 'dead';
        this.atmosphere.uAbyssCurtain.value = 0;
        this.sound.playFatalImpact();
        if (this.onFatalImpact) {
          this.onFatalImpact({
            maxDistanceMeters: Math.round(this.maxDistanceFromEntrance),
            kindledBeacons: this.world.getKindledCount(),
          });
        }
      }
    }
  }

  private syncCameraTransform(dt: number, elapsedTime: number): void {
    // Spring-damper landing knee compression
    const springForce = -this.landingDip * 68.0 - this.landingDipVel * 12.5;
    this.landingDipVel += springForce * dt;
    this.landingDip += this.landingDipVel * dt;

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    let bobY = 0;
    let bobX = 0;

    if (this.grounded && horizSpeed > 0.25 && !this.isMantling && this.fallPhase === 'none') {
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
    } else {
      // Gentle breathing idle
      bobY = Math.sin(elapsedTime * 1.45) * 0.006;
    }

    // Subtle camera roll when strafing or mantling or falling
    const strafeSign =
      (this.keys.has('KeyA') ? 1 : 0) - (this.keys.has('KeyD') ? 1 : 0);
    let targetRoll = strafeSign * 0.014 * clamp(horizSpeed / 4.5, 0, 1);
    if (this.isMantling) {
      targetRoll += Math.sin((this.mantleTimer / this.mantleDuration) * Math.PI) * 0.045;
    }
    this.cameraRoll = lerp(this.cameraRoll, targetRoll, 1 - Math.exp(-10 * dt));

    // Dynamic FOV rush during sprinting & abyssal freefall
    let targetFov = this.baseFov;
    if (this.fallPhase !== 'none') {
      targetFov = this.baseFov + clamp(Math.abs(this.velocity.y) * 0.42, 0, 17);
    } else if (horizSpeed > 4.5) {
      targetFov = this.baseFov + 4.2;
    }
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = lerp(this.camera.fov, targetFov, 1 - Math.exp(-7 * dt));
      this.camera.updateProjectionMatrix();
    }

    // High-speed wind buffeting micro-shake during freefall
    let shakeX = 0;
    let shakeY = 0;
    if (this.fallPhase !== 'none') {
      const amt = clamp(Math.abs(this.velocity.y) / 40, 0.15, 1.0) * 0.032;
      shakeX = Math.sin(elapsedTime * 47.0) * amt;
      shakeY = Math.cos(elapsedTime * 53.0) * amt;
    }

    // Mantle pitch nod when catching cornice
    let mantlePitchAdd = 0;
    if (this.isMantling) {
      const mt = this.mantleTimer / this.mantleDuration;
      mantlePitchAdd = -Math.sin(mt * Math.PI) * 0.09;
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
    this.camera.rotation.x = this.pitch + mantlePitchAdd;
    this.camera.rotation.z = this.cameraRoll;
  }

  private updateFlashlightTransform(dt: number): void {
    const smooth = 1 - Math.exp(-15.5 * dt);
    this.flashLagYaw = lerp(this.flashLagYaw, this.yaw, smooth);
    this.flashLagPitch = lerp(this.flashLagPitch, this.pitch, smooth);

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

function moveToward(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

function smoothCubic(t: number): number {
  return t * t * (3 - 2 * t);
}
