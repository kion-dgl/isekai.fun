import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Single-pass arcade speed blur + subtle edge chromatic accent + vignette + tone mapping.
 * - Center pixels where blurAmt is ~0 early-out to a single texture tap (saves ~35% bandwidth).
 * - Folds ACES tone mapping and sRGB output into this pass so no separate OutputPass is needed.
 * - Only runs while speed blur is visible; at low speed renders straight to the canvas.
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
      float blurAmt = uSpeedBlur * smoothstep(0.20, 0.82, distC);
      vec3 col;

      if (blurAmt < 0.002) {
        col = texture2D(tDiffuse, vUv).rgb;
      } else {
        col = vec3(0.0);
        float jitter = hash(vUv * 917.0 + uTime) * 0.5;
        const int SAMPLES = 5;
        for (int i = 0; i < SAMPLES; i++) {
          float t = (float(i) + jitter) / float(SAMPLES);
          col += texture2D(tDiffuse, vUv - dir * blurAmt * t * 0.085).rgb;
        }
        col /= float(SAMPLES);

        // Very subtle anime edge chromatic split at high speed
        float ca = blurAmt * 0.0045;
        col.r = mix(col.r, texture2D(tDiffuse, vUv + dir * ca).r, 0.35);
        col.b = mix(col.b, texture2D(tDiffuse, vUv - dir * ca).b, 0.35);
      }

      // Gentle speed vignette that frames the road without muddying daylight
      float vig = 1.0 - smoothstep(0.55, 1.25, distC) * (0.14 * uSpeedBlur);
      col *= vig;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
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
    // No offscreen MSAA resolve: only runs at high speed when edges are motion-blurred anyway.
    const target = new THREE.WebGLRenderTarget(size.x * renderer.getPixelRatio(), size.y * renderer.getPixelRatio(), {
      type: THREE.HalfFloatType,
      samples: 0,
    });
    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.grade = new ShaderPass(CinematicGradeShader);
    // Enable Three.js built-in ACES tone mapping & sRGB output inside this single pass
    this.grade.material.toneMapped = true;
    this.composer.addPass(this.grade);
  }

  public setSize(w: number, h: number): void {
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.grade.uniforms.uAspect.value = w / Math.max(1, h);
  }

  /** speedNorm: 0..1 */
  public render(dt: number, speedNorm: number, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.speedBlurSmooth = THREE.MathUtils.lerp(this.speedBlurSmooth, speedNorm, Math.min(1, dt * 4));
    if (this.speedBlurSmooth < 0.05) {
      // Fast direct path: straight to the canvas (native antialiasing, zero FBO copy).
      this.renderer.render(scene, camera);
      return;
    }
    this.renderPass.camera = camera;
    this.grade.uniforms.uSpeedBlur.value = this.speedBlurSmooth;
    this.grade.uniforms.uTime.value = (this.grade.uniforms.uTime.value + dt) % 1000;
    this.composer.render(dt);
  }
}
