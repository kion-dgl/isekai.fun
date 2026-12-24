import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Arcade-style speed blur: the roadside smears radially at speed while the centre of
 * the frame (the car) stays sharp. This pass only runs while the blur is visible; at
 * low speed the scene renders straight to the canvas with no post-processing at all.
 */
const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uSpeedBlur: { value: 0 },
    uBlurCenter: { value: new THREE.Vector2(0.5, 0.46) },
    uAspect: { value: 16 / 9 },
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
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 dir = vUv - uBlurCenter;
      float distC = length(dir * vec2(uAspect, 1.0));

      // Radial zoom blur: strongest at the frame edges, centre stays crisp.
      float blurAmt = uSpeedBlur * smoothstep(0.18, 0.8, distC);
      vec3 col = vec3(0.0);
      float jitter = hash(vUv * 917.0 + uTime) * 0.5;
      const int SAMPLES = 8;
      for (int i = 0; i < SAMPLES; i++) {
        float t = (float(i) + jitter) / float(SAMPLES);
        col += texture2D(tDiffuse, vUv - dir * blurAmt * t * 0.09).rgb;
      }
      col /= float(SAMPLES);

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `,
};

export class CinematicPipeline {
  public readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly grade: ShaderPass;
  private speedBlurSmooth = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera
  ) {
    const size = renderer.getSize(new THREE.Vector2());
    // Light 2x MSAA: at the speeds where this pass runs, the edges are blurred anyway.
    const target = new THREE.WebGLRenderTarget(size.x * renderer.getPixelRatio(), size.y * renderer.getPixelRatio(), {
      type: THREE.HalfFloatType,
      samples: 2,
    });
    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.grade = new ShaderPass(CinematicGradeShader);
    this.composer.addPass(this.grade);

    this.composer.addPass(new OutputPass());
  }

  public setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.grade.uniforms.uAspect.value = w / Math.max(1, h);
  }

  /** speedNorm: 0..1 */
  public render(dt: number, speedNorm: number, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.speedBlurSmooth = THREE.MathUtils.lerp(this.speedBlurSmooth, speedNorm, Math.min(1, dt * 4));
    if (this.speedBlurSmooth < 0.03) {
      // Cheap path: straight to the canvas (native antialiasing, tone mapping in-shader).
      this.renderer.render(scene, camera);
      return;
    }
    this.renderPass.camera = camera;
    this.grade.uniforms.uSpeedBlur.value = this.speedBlurSmooth;
    this.grade.uniforms.uTime.value = (this.grade.uniforms.uTime.value + dt) % 1000;
    this.composer.render(dt);
  }
}
