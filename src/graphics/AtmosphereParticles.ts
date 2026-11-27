import * as THREE from 'three';

interface BurstMote {
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

export class AtmosphereParticles {
  private dustPoints: THREE.Points;
  private dustUniforms: {
    uTime: { value: number };
    uCenter: { value: THREE.Vector3 };
    uPixelRatio: { value: number };
  };

  // Short-lived fine wood/paper dust burst on ledge mantle, wallrun step, or slide
  private burstGeo: THREE.BufferGeometry;
  private burstPositions: Float32Array;
  private burstAlphas: Float32Array;
  private burstPoints: THREE.Points;
  private burstUniforms: {
    uPixelRatio: { value: number };
  };
  private bursts: BurstMote[] = [];
  private readonly maxBurstCount = 56;

  constructor(scene: THREE.Scene, _dustTexture: THREE.Texture) {
    const count = 820;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count * 2);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 38.0;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 24.0;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 38.0;
      phases[i * 2] = Math.random() * Math.PI * 2;
      phases[i * 2 + 1] = 0.45 + Math.random() * 0.75; // subtle fine mote scale
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 2));

    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.dustUniforms = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uPixelRatio: { value: pr },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms: this.dustUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec2 aPhase;
        uniform float uTime;
        uniform vec3 uCenter;
        uniform float uPixelRatio;
        varying float vAlpha;

        void main() {
          vec3 boxSpan = vec3(38.0, 24.0, 38.0);
          vec3 drift = vec3(
            sin(uTime * 0.20 + aPhase.x) * 0.75,
            -uTime * 0.11 + cos(uTime * 0.28 + aPhase.x * 1.7) * 0.38,
            cos(uTime * 0.17 + aPhase.x * 0.8) * 0.75
          );
          vec3 rel = mod(position + drift - uCenter + boxSpan * 0.5, boxSpan) - boxSpan * 0.5;
          vec3 worldPos = uCenter + rel;

          vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
          float viewDepth = -mvPos.z;
          float dist = length(rel);

          // Strict near-plane fade so sprinting through motes NEVER produces large sprites!
          float nearCameraFade = smoothstep(1.15, 2.85, viewDepth);
          float farEdgeFade = smoothstep(18.5, 6.5, dist);
          float twinkle = 0.55 + 0.45 * sin(uTime * 1.4 + aPhase.x * 3.1);
          vAlpha = nearCameraFade * farEdgeFade * twinkle * 0.30;

          gl_PointSize = clamp((13.0 * aPhase.y * uPixelRatio) / max(1.8, viewDepth), 1.0, 4.2);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying float vAlpha;

        void main() {
          if (vAlpha < 0.004) discard;
          // Pure analytical soft radial falloff -> zero square texture borders ever!
          vec2 uv = gl_PointCoord - vec2(0.5);
          float r = length(uv) * 2.0;
          if (r >= 1.0) discard;
          float radial = pow(1.0 - r * r, 2.2);
          gl_FragColor = vec4(vec3(0.84, 0.81, 0.75), radial * vAlpha);
        }
      `,
    });

    this.dustPoints = new THREE.Points(geo, mat);
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);

    // Custom clamped shader for Mantle / Landing / Slide Dust Bursts (fixes oversized sprint-quad bug!)
    this.burstPositions = new Float32Array(this.maxBurstCount * 3);
    this.burstAlphas = new Float32Array(this.maxBurstCount);
    for (let i = 0; i < this.maxBurstCount; i++) {
      this.burstPositions[i * 3 + 1] = -9999;
      this.burstAlphas[i] = 0;
      this.bursts.push({ vel: new THREE.Vector3(), life: 0, maxLife: 1 });
    }
    this.burstGeo = new THREE.BufferGeometry();
    this.burstGeo.setAttribute('position', new THREE.BufferAttribute(this.burstPositions, 3));
    this.burstGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.burstAlphas, 1));

    this.burstUniforms = {
      uPixelRatio: { value: pr },
    };

    const burstMat = new THREE.ShaderMaterial({
      uniforms: this.burstUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      vertexShader: `
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying float vAlpha;

        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          float viewDepth = -mvPos.z;
          // Fade out completely if camera sprints closer than 0.85m to burst particles!
          float nearFade = smoothstep(0.65, 1.75, viewDepth);
          vAlpha = aAlpha * nearFade * 0.36;
          gl_PointSize = clamp((10.5 * uPixelRatio) / max(1.6, viewDepth), 1.0, 3.8);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying float vAlpha;

        void main() {
          if (vAlpha < 0.004) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float r = length(uv) * 2.0;
          if (r >= 1.0) discard;
          float radial = pow(1.0 - r * r, 2.0);
          gl_FragColor = vec4(vec3(0.72, 0.69, 0.63), radial * vAlpha);
        }
      `,
    });

    this.burstPoints = new THREE.Points(this.burstGeo, burstMat);
    this.burstPoints.frustumCulled = false;
    scene.add(this.burstPoints);
  }

  public setPixelRatio(pr: number): void {
    const clamped = Math.min(pr, 2);
    this.dustUniforms.uPixelRatio.value = clamped;
    this.burstUniforms.uPixelRatio.value = clamped;
  }

  public triggerWoodDustBurst(origin: THREE.Vector3, count = 14): void {
    let spawned = 0;
    for (let i = 0; i < this.maxBurstCount && spawned < count; i++) {
      if (this.bursts[i].life <= 0) {
        this.burstPositions[i * 3] = origin.x + (Math.random() - 0.5) * 0.48;
        this.burstPositions[i * 3 + 1] = origin.y + Math.random() * 0.14;
        this.burstPositions[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.48;

        this.bursts[i].vel.set(
          (Math.random() - 0.5) * 0.9,
          0.18 + Math.random() * 0.55,
          (Math.random() - 0.5) * 0.9
        );
        this.bursts[i].maxLife = 0.45 + Math.random() * 0.45;
        this.bursts[i].life = this.bursts[i].maxLife;
        this.burstAlphas[i] = 1.0;
        spawned++;
      }
    }
    this.burstGeo.attributes.position.needsUpdate = true;
    this.burstGeo.attributes.aAlpha.needsUpdate = true;
  }

  public update(dt: number, elapsedTime: number, cameraPos: THREE.Vector3): void {
    this.dustUniforms.uTime.value = elapsedTime;
    this.dustUniforms.uCenter.value.copy(cameraPos);

    let anyAlive = false;
    for (let i = 0; i < this.maxBurstCount; i++) {
      const b = this.bursts[i];
      if (b.life > 0) {
        anyAlive = true;
        b.life -= dt;
        if (b.life <= 0) {
          this.burstPositions[i * 3 + 1] = -9999;
          this.burstAlphas[i] = 0;
        } else {
          this.burstPositions[i * 3] += b.vel.x * dt;
          this.burstPositions[i * 3 + 1] += b.vel.y * dt;
          this.burstPositions[i * 3 + 2] += b.vel.z * dt;
          b.vel.y -= 0.75 * dt;
          this.burstAlphas[i] = Math.sin((b.life / b.maxLife) * Math.PI);
        }
      }
    }

    if (anyAlive) {
      this.burstPoints.visible = true;
      this.burstGeo.attributes.position.needsUpdate = true;
      this.burstGeo.attributes.aAlpha.needsUpdate = true;
    } else {
      this.burstPoints.visible = false;
    }
  }
}
