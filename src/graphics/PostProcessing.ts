import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GraphicsQuality } from '../world/WorldGenerator';

const LiminalCinemaShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVertigoIntensity: { value: 0 }, // Increases with narrow-ledge lookdown & abyssal freefall
    uGrainAmount: { value: 0.017 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVertigoIntensity;
    uniform float uGrainAmount;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Subtle peripheral radial chromatic rush during freefall or sprint-jump vertigo
      float ca = r2 * (0.0022 + uVertigoIntensity * 0.016);
      vec2 dir = centered * ca;

      float cr = texture2D(tDiffuse, vUv + dir).r;
      vec4 base = texture2D(tDiffuse, vUv);
      float cb = texture2D(tDiffuse, vUv - dir).b;
      vec3 col = vec3(cr, base.g, cb);

      // Subtle photorealistic contrast curve (grounded blacks, natural highlights across both warm & cold zones)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, 0.94); // Slight cinematic desaturation for uncanny realism!
      col = pow(max(col, vec3(0.0)), vec3(1.035));

      // Organic cinema vignette (deepens slightly during freefall)
      float vigStrength = 0.62 + uVertigoIntensity * 0.55;
      float vig = clamp(1.0 - r2 * vigStrength, 0.22, 1.0);
      col *= vig;

      // Fine 35mm film grain to eliminate any 8-bit banding in smooth golden mist
      float grain = (hash12(vUv * 1280.0 + fract(uTime * 17.3)) - 0.5) * uGrainAmount;
      col += grain * (0.35 + 0.65 * (1.0 - clamp(luma, 0.0, 1.0)));

      gl_FragColor = vec4(max(col, vec3(0.0)), base.a);
    }
  `,
};

export class PostProcessingPipeline {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private cinemaPass: ShaderPass;
  private renderTarget: THREE.WebGLRenderTarget;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());

    this.renderTarget = new THREE.WebGLRenderTarget(size.x, size.y, {
      type: THREE.HalfFloatType,
      samples: 4, // 4x hardware MSAA!
    });

    this.composer = new EffectComposer(renderer, this.renderTarget);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      0.34, // strength: warm atmospheric bloom on lamps & marble reflections
      0.62, // radius
      0.78  // threshold: keeps book spines crisp!
    );
    this.composer.addPass(this.bloomPass);

    this.cinemaPass = new ShaderPass(LiminalCinemaShader);
    this.composer.addPass(this.cinemaPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  public setQuality(q: GraphicsQuality): void {
    this.bloomPass.enabled = q !== 'medium';
    const dpr =
      q === 'ultra'
        ? Math.min(window.devicePixelRatio || 1, 2.0)
        : q === 'high'
        ? Math.min(window.devicePixelRatio || 1, 1.5)
        : 1.0;
    this.renderer.setPixelRatio(dpr);
    this.resize(window.innerWidth, window.innerHeight);
  }

  public resize(width: number, height: number): void {
    this.renderer.setSize(width, height);
    const pr = this.renderer.getPixelRatio();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width * pr, height * pr);
  }

  public render(time: number, vertigoIntensity: number): void {
    this.cinemaPass.uniforms.uTime.value = time;
    this.cinemaPass.uniforms.uVertigoIntensity.value = vertigoIntensity;
    this.composer.render();
  }
}
