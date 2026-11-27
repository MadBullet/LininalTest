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
    uMap: { value: THREE.Texture };
    uPixelRatio: { value: number };
  };

  // Short-lived wood/page dust burst on ledge mantle or heavy shelf landing
  private burstGeo: THREE.BufferGeometry;
  private burstPositions: Float32Array;
  private burstPoints: THREE.Points;
  private bursts: BurstMote[] = [];
  private readonly maxBurstCount = 48;

  constructor(scene: THREE.Scene, dustTexture: THREE.Texture) {
    const count = 900;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count * 2);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 38.0;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 24.0;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 38.0;
      phases[i * 2] = Math.random() * Math.PI * 2;
      phases[i * 2 + 1] = 0.55 + Math.random() * 1.15; // size scale
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 2));

    this.dustUniforms = {
      uTime: { value: 0 },
      uCenter: { value: new THREE.Vector3() },
      uMap: { value: dustTexture },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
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
            sin(uTime * 0.22 + aPhase.x) * 0.85,
            -uTime * 0.14 + cos(uTime * 0.31 + aPhase.x * 1.7) * 0.45,
            cos(uTime * 0.19 + aPhase.x * 0.8) * 0.85
          );
          // Wrap infinitely around camera center!
          vec3 rel = mod(position + drift - uCenter + boxSpan * 0.5, boxSpan) - boxSpan * 0.5;
          vec3 worldPos = uCenter + rel;

          vec4 mvPos = modelViewMatrix * vec4(worldPos, 1.0);
          float dist = length(rel);
          float edgeFade = smoothstep(18.5, 6.0, dist) * smoothstep(0.6, 2.2, dist);
          float twinkle = 0.55 + 0.45 * sin(uTime * 1.6 + aPhase.x * 3.1);
          vAlpha = edgeFade * twinkle * 0.42;

          gl_PointSize = clamp((24.0 * aPhase.y * uPixelRatio) / max(1.0, -mvPos.z), 1.2, 9.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying float vAlpha;

        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          if (tex.a < 0.02) discard;
          gl_FragColor = vec4(tex.rgb * vec3(1.0, 0.86, 0.62), tex.a * vAlpha);
        }
      `,
    });

    this.dustPoints = new THREE.Points(geo, mat);
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);

    // Mantle / Landing Wood Dust Burst
    this.burstPositions = new Float32Array(this.maxBurstCount * 3);
    for (let i = 0; i < this.maxBurstCount; i++) {
      this.burstPositions[i * 3 + 1] = -9999;
      this.bursts.push({ vel: new THREE.Vector3(), life: 0, maxLife: 1 });
    }
    this.burstGeo = new THREE.BufferGeometry();
    this.burstGeo.setAttribute('position', new THREE.BufferAttribute(this.burstPositions, 3));

    const burstMat = new THREE.PointsMaterial({
      map: dustTexture,
      color: 0xe6be84,
      size: 0.11,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.burstPoints = new THREE.Points(this.burstGeo, burstMat);
    this.burstPoints.frustumCulled = false;
    scene.add(this.burstPoints);
  }

  public spawnLedgeDust(origin: THREE.Vector3, count = 18): void {
    let spawned = 0;
    for (let i = 0; i < this.maxBurstCount && spawned < count; i++) {
      if (this.bursts[i].life <= 0) {
        this.burstPositions[i * 3] = origin.x + (Math.random() - 0.5) * 0.55;
        this.burstPositions[i * 3 + 1] = origin.y + (Math.random() - 0.2) * 0.18;
        this.burstPositions[i * 3 + 2] = origin.z + (Math.random() - 0.5) * 0.55;
        this.bursts[i].vel.set(
          (Math.random() - 0.5) * 1.1,
          0.35 + Math.random() * 0.75,
          (Math.random() - 0.5) * 1.1
        );
        this.bursts[i].maxLife = 0.55 + Math.random() * 0.45;
        this.bursts[i].life = this.bursts[i].maxLife;
        spawned++;
      }
    }
    this.burstGeo.attributes.position.needsUpdate = true;
  }

  public update(dt: number, time: number, cameraPos: THREE.Vector3): void {
    this.dustUniforms.uTime.value = time;
    this.dustUniforms.uCenter.value.copy(cameraPos);

    let anyAlive = false;
    for (let i = 0; i < this.maxBurstCount; i++) {
      const b = this.bursts[i];
      if (b.life > 0) {
        anyAlive = true;
        b.life -= dt;
        if (b.life <= 0) {
          this.burstPositions[i * 3 + 1] = -9999;
        } else {
          this.burstPositions[i * 3] += b.vel.x * dt;
          this.burstPositions[i * 3 + 1] += b.vel.y * dt;
          this.burstPositions[i * 3 + 2] += b.vel.z * dt;
          b.vel.multiplyScalar(Math.max(0, 1 - dt * 2.6));
          b.vel.y -= 1.2 * dt;
        }
      }
    }
    if (anyAlive) {
      this.burstGeo.attributes.position.needsUpdate = true;
    }
  }

  public setPixelRatio(pr: number): void {
    this.dustUniforms.uPixelRatio.value = pr;
  }
}
