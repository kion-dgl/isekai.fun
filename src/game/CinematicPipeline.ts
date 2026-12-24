import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Subtle screenshot grade: light radial speed blur at the frame edges, gentle contrast,
 * a faint red edge pulse on cliff danger, vignette and fine grain. Runs in linear HDR
 * space, before OutputPass applies ACES tone mapping + sRGB. Bloom only picks up
 * genuinely bright sources (neon, streetlights, the sun), never the whole sky.
 */
const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uSpeedBlur: { value: 0 },
    uBlurCenter: { value: new THREE.Vector2(0.5, 0.46) },
    uAspect: { value: 16 / 9 },
    uDanger: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uSpeedBlur;
    uniform vec2 uBlurCenter;
    uniform float uAspect;
    uniform float uDanger;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

    void main() {
      vec2 dir = vUv - uBlurCenter;
      float distC = length(dir * vec2(uAspect, 1.0));

      // Radial zoom blur: strongest at the frame edges, centre stays crisp.
      float blurAmt = uSpeedBlur * smoothstep(0.12, 0.85, distC);
      vec3 col = vec3(0.0);
      float jitter = hash(vUv * 917.0 + uTime) * 0.5;
      const int SAMPLES = 12;
      for (int i = 0; i < SAMPLES; i++) {
        float t = (float(i) + jitter) / float(SAMPLES);
        col += texture2D(tDiffuse, vUv - dir * blurAmt * t * 0.06).rgb;
      }
      col /= float(SAMPLES);

      // Gentle contrast around mid-grey and a touch more saturation.
      float l = luma(col);
      col = mix(vec3(l), col, 1.08);
      col = max(col, 0.0);
      col = col * (1.0 + 0.12 * (col - 0.18) / (col + 0.18));

      // Danger pulse (cliff edge) as a red vignette instead of neon lines.
      float vig = smoothstep(0.35, 1.05, distC);
      col = mix(col, col * vec3(1.2, 0.6, 0.6), vig * uDanger * 0.5);

      // Vignette.
      col *= 1.0 - vig * 0.22;

      // Fine grain.
      float g = hash(vUv * vec2(1920.0, 1080.0) + fract(uTime * 7.0)) - 0.5;
      col += g * 0.008 * (0.4 + l);

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

export class CinematicPipeline {
  public readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private speedBlurSmooth = 0;
  private dangerSmooth = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) {
    const size = renderer.getSize(new THREE.Vector2());
    // 4x MSAA HDR target: post-processing bypasses the canvas's own antialiasing.
    const target = new THREE.WebGLRenderTarget(size.x * renderer.getPixelRatio(), size.y * renderer.getPixelRatio(), {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.32, 0.35, 1.0);
    this.composer.addPass(this.bloom);

    this.grade = new ShaderPass(CinematicGradeShader);
    this.composer.addPass(this.grade);

    this.composer.addPass(new OutputPass());
  }

  public setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.bloom.resolution.set(w, h);
    this.grade.uniforms.uAspect.value = w / Math.max(1, h);
  }

  /** speedNorm: 0..1, danger: 0..1 */
  public render(dt: number, speedNorm: number, danger: number, camera?: THREE.PerspectiveCamera): void {
    if (camera) this.renderPass.camera = camera;

    this.speedBlurSmooth = THREE.MathUtils.lerp(this.speedBlurSmooth, speedNorm, Math.min(1, dt * 4));
    this.dangerSmooth = THREE.MathUtils.lerp(this.dangerSmooth, danger, Math.min(1, dt * 6));

    this.grade.uniforms.uSpeedBlur.value = this.speedBlurSmooth;
    this.grade.uniforms.uDanger.value = this.dangerSmooth;
    this.grade.uniforms.uTime.value = (this.grade.uniforms.uTime.value + dt) % 1000;

    this.composer.render(dt);
  }
}
