import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Golden-hour "action cam" grade: radial speed blur, sun glare, warm split-tone,
 * soft contrast curve, vignette and fine film grain. Runs in linear HDR space,
 * before OutputPass applies ACES tone mapping + sRGB.
 */
const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uSpeedBlur: { value: 0 },
    uBlurCenter: { value: new THREE.Vector2(0.5, 0.46) },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.8) },
    uSunVisible: { value: 0 },
    uSunColor: { value: new THREE.Color(1.0, 0.82, 0.55) },
    uAspect: { value: 16 / 9 },
    uWarmth: { value: 1 },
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
    uniform vec2 uSunScreen;
    uniform float uSunVisible;
    uniform vec3 uSunColor;
    uniform float uAspect;
    uniform float uWarmth;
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
        col += texture2D(tDiffuse, vUv - dir * blurAmt * t * 0.11).rgb;
      }
      col /= float(SAMPLES);

      // Sun glare: broad warm veil + tight core, like a lens pointed into the sun.
      vec2 sd = (vUv - uSunScreen) * vec2(uAspect, 1.0);
      float sdist = length(sd);
      float veil = exp(-sdist * 2.4) * 0.55 + exp(-sdist * 9.0) * 1.1;
      col += uSunColor * veil * uSunVisible;

      // Faint ghost on the opposite side of centre.
      vec2 ghostUv = vec2(1.0) - uSunScreen;
      float ghost = exp(-length((vUv - ghostUv) * vec2(uAspect, 1.0)) * 14.0) * 0.08;
      col += uSunColor * ghost * uSunVisible;

      // Warm split-tone: amber highlights, slightly cool shadows.
      float l = luma(col);
      vec3 shadowTint = vec3(0.92, 0.97, 1.06);
      vec3 highTint = vec3(1.08, 1.0, 0.86);
      col *= mix(shadowTint, highTint, smoothstep(0.05, 0.9, l) * uWarmth);

      // Gentle saturation pull on hot areas (sun-bleached look).
      float l2 = luma(col);
      col = mix(vec3(l2), col, mix(1.05, 0.86, smoothstep(0.6, 2.2, l2)));

      // Lifted blacks for the hazy film look.
      col = col * 0.97 + vec3(0.012, 0.010, 0.008);

      // Danger pulse (cliff edge) as a red vignette instead of neon lines.
      float vig = smoothstep(0.35, 1.05, distC);
      col = mix(col, col * vec3(1.25, 0.55, 0.5), vig * uDanger * 0.8);

      // Vignette.
      col *= 1.0 - vig * 0.38;

      // Fine grain.
      float g = hash(vUv * vec2(1920.0, 1080.0) + fract(uTime * 7.0)) - 0.5;
      col += g * 0.018 * (0.4 + l);

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

export class CinematicPipeline {
  public readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;
  private readonly sunWorld = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private speedBlurSmooth = 0;
  private dangerSmooth = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera
  ) {
    const size = renderer.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.62, 0.72, 0.86);
    this.composer.addPass(this.bloom);

    this.grade = new ShaderPass(CinematicGradeShader);
    this.composer.addPass(this.grade);

    this.composer.addPass(new OutputPass());
  }

  public setSunDirection(dir: THREE.Vector3, color: THREE.Color, warmth: number): void {
    this.sunWorld.copy(dir).normalize();
    (this.grade.uniforms.uSunColor.value as THREE.Color).copy(color);
    this.grade.uniforms.uWarmth.value = warmth;
  }

  public setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.bloom.resolution.set(w, h);
    this.grade.uniforms.uAspect.value = w / Math.max(1, h);
  }

  /** speedNorm: 0..1, danger: 0..1 */
  public render(dt: number, speedNorm: number, danger: number, camera?: THREE.PerspectiveCamera): void {
    if (camera) {
      this.camera = camera;
      this.renderPass.camera = camera;
    }
    const cam = this.camera;

    this.speedBlurSmooth = THREE.MathUtils.lerp(this.speedBlurSmooth, speedNorm, Math.min(1, dt * 4));
    this.dangerSmooth = THREE.MathUtils.lerp(this.dangerSmooth, danger, Math.min(1, dt * 6));

    // Project a point far along the sun direction to find it on screen.
    this.tmp.copy(cam.position).addScaledVector(this.sunWorld, 1000).project(cam);
    const facing = this.tmp.z < 1 ? 1 : 0;
    const onScreen =
      1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(this.tmp.x), Math.abs(this.tmp.y)), 0.9, 1.6);
    this.grade.uniforms.uSunScreen.value.set(this.tmp.x * 0.5 + 0.5, this.tmp.y * 0.5 + 0.5);
    this.grade.uniforms.uSunVisible.value = facing * onScreen;

    this.grade.uniforms.uSpeedBlur.value = this.speedBlurSmooth;
    this.grade.uniforms.uDanger.value = this.dangerSmooth;
    this.grade.uniforms.uTime.value = (this.grade.uniforms.uTime.value + dt) % 1000;

    this.composer.render(dt);
  }
}
