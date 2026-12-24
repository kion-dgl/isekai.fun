import * as THREE from 'three';
import {
  CliffFallMarker,
  ControlInput,
  GameMode,
  IsekaiEvent,
  MootProfile,
  RunOutcome,
  RunSummary,
  StageConfig,
  TelemetrySnapshot,
  VehicleSkin,
} from '../types';
import { generateIsekaiTitle } from '../data/mockMoots';
import { getStageConfig, MAX_STAGES } from '../data/stages';
import { AudioEngine } from './AudioEngine';
import { CliffGhosts } from './CliffGhosts';
import { DriftPhysics } from './DriftPhysics';
import {
  ClipRenderMode,
  HighlightRankContext,
  RenderedClipResult,
  renderHighlightClip,
  ReplayFrame,
  ReplayHit,
} from './HighlightRecorder';
import { MootManager } from './MootManager';
import { MusicPlayer } from './MusicPlayer';
import { START_SAMPLE_INDEX, SUN_DIRECTION, TougeTrack } from './Track';
import { TruckKun } from './TruckKun';
import { CinematicPipeline } from './CinematicPipeline';

interface StageLighting {
  background: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  exposure: number;
}

// Same sky/fog palette as before, with a stronger key light (now casting shadows)
// and a bit less flat fill so surfaces read with real form.
const STAGE_LIGHTING: Record<StageConfig['theme'], StageLighting> = {
  // Stage 1: bright, hazy daytime mountain pass.
  sunset: {
    background: 0xc9dbe8,
    fogColor: 0xc3d2d6,
    fogDensity: 0.0015,
    sunColor: 0xfff3dc,
    sunIntensity: 2.7,
    hemiSky: 0xd6e8ff,
    hemiGround: 0x4f5f3a,
    hemiIntensity: 1.35,
    rimColor: 0xcfe3ff,
    rimIntensity: 0.5,
    exposure: 1.05,
  },
  cyber_dusk: {
    background: 0x472870,
    fogColor: 0x9e4b8a,
    fogDensity: 0.00115,
    sunColor: 0xffc08a,
    sunIntensity: 2.6,
    hemiSky: 0xb7a8ff,
    hemiGround: 0x5a3f58,
    hemiIntensity: 1.15,
    rimColor: 0xff6ec7,
    rimIntensity: 1.0,
    exposure: 1.1,
  },
  neon_storm: {
    background: 0x21447a,
    fogColor: 0x3b6fa3,
    fogDensity: 0.0011,
    sunColor: 0xd6f4ff,
    sunIntensity: 2.4,
    hemiSky: 0x9fd2ff,
    hemiGround: 0x3e4a5c,
    hemiIntensity: 1.3,
    rimColor: 0x66f7ff,
    rimIntensity: 1.1,
    exposure: 1.1,
  },
  overdrive: {
    background: 0x5c1845,
    fogColor: 0xb8385a,
    fogDensity: 0.00115,
    sunColor: 0xffb070,
    sunIntensity: 2.7,
    hemiSky: 0xffb3c8,
    hemiGround: 0x5a3040,
    hemiIntensity: 1.15,
    rimColor: 0xff4757,
    rimIntensity: 1.0,
    exposure: 1.1,
  },
};

// Shared sun direction so directional light, PMREM reflections, and visible sun match.
const SUN_OFFSET = SUN_DIRECTION;

export interface GameCallbacks {
  onTelemetry: (snap: TelemetrySnapshot) => void;
  onIsekai: (event: IsekaiEvent) => void;
  onStageAdvance: (stage: StageConfig, timeAddedSec: number, checkpointBonus: number) => void;
  onCliffFallStart: (fallSpot: Omit<CliffFallMarker, 'handle'>) => void;
  onRunComplete: (summary: RunSummary) => void;
  onQuickRestartRequest: () => void;
}

type CameraPreset = 'chase' | 'far' | 'bumper';

export class GameEngine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public track: TougeTrack;
  public readonly truck: TruckKun;
  public readonly physics: DriftPhysics;
  public readonly moots: MootManager;
  public readonly cliffGhosts: CliffGhosts;
  public readonly audio = new AudioEngine();
  public readonly music = new MusicPlayer();

  private readonly speedlinesCanvas: HTMLCanvasElement;
  private readonly pipeline: CinematicPipeline;
  private readonly sunLight = new THREE.DirectionalLight(0xffd9a8, 2.9);
  private readonly hemiLight = new THREE.HemisphereLight(0xbcd8ff, 0x6b5c4f, 1.2);
  private readonly rimLight = new THREE.DirectionalLight(0x88c4ff, 0.9);
  private pmrem: THREE.PMREMGenerator | null = null;
  // Dynamic resolution: cap at 1.5x on HiDPI (cuts Retina fillrate 44% while staying crisp).
  private readonly maxPixelRatio = Math.min(window.devicePixelRatio, 1.5);
  private pixelRatio = Math.min(window.devicePixelRatio, 1.5);
  private frameMsAvg = 16.7;
  private lastResChange = 0;
  private fastSince = 0;
  private ceilingRatio = Math.min(window.devicePixelRatio, 1.5);
  private ceilingUntil = 0;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private readonly speedlinesCtx: CanvasRenderingContext2D;
  private speedlinesDirty = false;
  private skipNextResSample = false;
  private readonly _desiredCamPos = new THREE.Vector3();
  private readonly _desiredCamLook = new THREE.Vector3();

  private keys = new Set<string>();
  private touchState = { gas: 0, brake: 0, steer: 0, drift: false };

  private running = false;
  private mode: GameMode = 'downhill';
  private stageNumber = 1;
  private stageConfig: StageConfig = getStageConfig(1);
  private currentRoster: MootProfile[] = [];

  private timeRemaining = 46;
  private timeElapsed = 0;
  private mootPoints = 0;
  private driftPointsFloat = 0;
  private clearBonusPoints = 0;
  private driftSeconds = 0;
  private maxSlipAngleDeg = 0;
  private combo = 0;
  private maxCombo = 1;
  private comboTimer = 0;
  private readonly comboDuration = 5.2;
  private topSpeedKmh = 0;
  private events: IsekaiEvent[] = [];
  private wasFalling = false;
  private lastFallSpot: Omit<CliffFallMarker, 'handle'> | null = null;
  private cliffFallsByStage: Record<number, CliffFallMarker[]> = { 1: [], 2: [], 3: [], 4: [] };
  private inputTickCount = 0;
  private inputEvents: Array<[number, number]> = [];
  private lastPackedInput = -1;

  private cameraPreset: CameraPreset = 'chase';
  private camPosSmooth = new THREE.Vector3(0, 124, 12);
  private camLookSmooth = new THREE.Vector3(0, 118, -10);
  private screenShake = 0;
  private hitStopTimer = 0;
  private replayFrames: ReplayFrame[] = [];
  private replayHits: ReplayHit[] = [];
  private replayClock = 0;
  private replaySampleAccum = 0;
  private isRenderingHighlight = false;

  private lastTime = performance.now();
  private hornCooldown = 0;

  constructor(
    canvas: HTMLCanvasElement,
    speedlinesCanvas: HTMLCanvasElement,
    private readonly callbacks: GameCallbacks
  ) {
    this.speedlinesCanvas = speedlinesCanvas;
    this.speedlinesCtx = speedlinesCanvas.getContext('2d')!;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.25, 1100);

    this.setupLighting();
    this.pipeline = new CinematicPipeline(this.renderer, this.scene, this.camera);
    this.applyStageAtmosphere(this.stageConfig);

    this.track = new TougeTrack(this.stageConfig);
    this.scene.add(this.track.group);
    this.updateEnvironment();

    this.truck = new TruckKun(this.scene);
    this.truck.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material) && !(m.material as THREE.Material).transparent) {
        m.castShadow = true;
      }
    });
    this.physics = new DriftPhysics(this.track);
    this.moots = new MootManager(this.scene, this.track);
    this.cliffGhosts = new CliffGhosts(this.scene);

    this.syncTruckTransform();
    this.resize();
    this.bindEvents();

    // Lightweight read-only perf diagnostics hook
    (window as unknown as Record<string, unknown>).__isekaiPerf = () => ({
      fps: Number((1000 / Math.max(1, this.frameMsAvg)).toFixed(1)),
      frameMs: Number(this.frameMsAvg.toFixed(2)),
      pixelRatio: Number(this.pixelRatio.toFixed(2)),
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
    });

    requestAnimationFrame(this.loop);
  }

  private applyStageAtmosphere(cfg: StageConfig): void {
    const l = STAGE_LIGHTING[cfg.theme] ?? STAGE_LIGHTING.sunset;
    this.scene.background = new THREE.Color(l.background);
    this.scene.fog = new THREE.FogExp2(l.fogColor, l.fogDensity);
    this.sunLight.color.setHex(l.sunColor);
    this.sunLight.intensity = l.sunIntensity;
    this.hemiLight.color.setHex(l.hemiSky);
    this.hemiLight.groundColor.setHex(l.hemiGround);
    this.hemiLight.intensity = l.hemiIntensity;
    this.rimLight.color.setHex(l.rimColor);
    this.rimLight.intensity = l.rimIntensity;
    this.renderer.toneMappingExposure = l.exposure;
  }

  private setupLighting(): void {
    this.scene.add(this.hemiLight);

    const sun = this.sunLight;
    sun.castShadow = true;
    // Tight frustum + narrow depth range around Truck-kun & overhead gantries/torii/galleries
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -16;
    sun.shadow.camera.right = 16;
    sun.shadow.camera.top = 16;
    sun.shadow.camera.bottom = -16;
    sun.shadow.camera.near = 250;
    sun.shadow.camera.far = 390;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    this.scene.add(sun);
    this.scene.add(sun.target);

    this.rimLight.position.set(-220, 140, -180);
    this.scene.add(this.rimLight);
  }

  /**
   * Reflections: render the stage's sky + sun disk + stage-matched ground into a prefiltered
   * environment map once per stage, so clearcoat paint, glass, guardrails, and road sheen
   * pick up accurate sky reflections and crisp specular sun glints.
   */
  private updateEnvironment(): void {
    if (!this.pmrem) this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const l = STAGE_LIGHTING[this.stageConfig.theme] ?? STAGE_LIGHTING.sunset;
    const envScene = new THREE.Scene();

    const skyGeo = new THREE.SphereGeometry(50, 32, 16);
    envScene.add(new THREE.Mesh(skyGeo, this.track.skyDome.material));

    const groundGeo = new THREE.CircleGeometry(48, 24);
    const groundMat = new THREE.MeshBasicMaterial({ color: l.hemiGround });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -6;
    envScene.add(ground);

    // Bright sun disk in the PMREM scene gives crisp specular glints aligned with SUN_OFFSET
    const sunDiskGeo = new THREE.SphereGeometry(4.2, 12, 12);
    const sunDiskColor = new THREE.Color(l.sunColor).multiplyScalar(5.5);
    const sunDiskMat = new THREE.MeshBasicMaterial({ color: sunDiskColor });
    const sunDisk = new THREE.Mesh(sunDiskGeo, sunDiskMat);
    sunDisk.position.copy(SUN_OFFSET).multiplyScalar(42);
    envScene.add(sunDisk);

    const target = this.pmrem.fromScene(envScene, 0.02, 0.1, 120);
    skyGeo.dispose();
    groundGeo.dispose();
    groundMat.dispose();
    sunDiskGeo.dispose();
    sunDiskMat.dispose();

    this.envTarget?.dispose();
    this.envTarget = target;
    this.scene.environment = target.texture;
    this.scene.environmentIntensity = 0.62;
  }

  /** Keep the shadow frustum centred on Truck-kun. */
  private updateSun(): void {
    const p = this.physics.state.position;
    this.sunLight.target.position.copy(p);
    this.sunLight.position.copy(p).addScaledVector(SUN_OFFSET, 320);
    this.sunLight.target.updateMatrixWorld();
  }

  private renderFrame(dt: number, speedKmh: number, drifting: boolean): void {
    this.updateSun();
    this.track.updateVisibility(this.camera.position);
    const speedNorm =
      THREE.MathUtils.clamp((speedKmh - 92) / 85, 0, 1) * 0.72 + (drifting && speedKmh > 80 ? 0.06 : 0);
    this.pipeline.render(dt, speedNorm, this.scene, this.camera);
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.resize());

    window.addEventListener('keydown', (e) => {
      if (document.activeElement?.tagName === 'TEXTAREA' || document.activeElement?.tagName === 'INPUT') {
        return;
      }
      const code = e.code;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
        e.preventDefault();
      }
      this.keys.add(code);

      if (this.running) {
        if (code === 'KeyR') {
          if (this.mode === 'downhill') {
            this.callbacks.onQuickRestartRequest();
          } else {
            this.physics.resetToTrack(this.physics.state.trackQuery.sample.index);
          }
        } else if (code === 'KeyC') {
          this.cycleCamera();
        } else if (code === 'KeyH' && this.hornCooldown <= 0) {
          this.audio.playHorn();
          this.hornCooldown = 0.32;
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  public setTouchInput(gas: number, brake: number, steer: number, drift: boolean): void {
    this.touchState.gas = gas;
    this.touchState.brake = brake;
    this.touchState.steer = THREE.MathUtils.clamp(steer, -1, 1);
    this.touchState.drift = drift;
  }

  public clearTouchInput(): void {
    this.touchState.gas = 0;
    this.touchState.brake = 0;
    this.touchState.steer = 0;
    this.touchState.drift = false;
  }

  public resumeAudioOnGesture(): void {
    this.audio.resumeIfNeeded();
    this.music.resumeIfNeeded();
  }

  public cycleCamera(): void {
    const order: CameraPreset[] = ['chase', 'far', 'bumper'];
    const idx = order.indexOf(this.cameraPreset);
    this.cameraPreset = order[(idx + 1) % order.length];
  }

  public resetTruck(): void {
    if (this.mode === 'downhill') {
      this.callbacks.onQuickRestartRequest();
    } else {
      this.physics.resetToTrack(this.physics.state.trackQuery.sample.index);
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public setVehicleSkin(skin: VehicleSkin): void {
    this.truck.setVehicleSkin(skin);
  }

  public setCliffFallsPool(stages: Record<number, CliffFallMarker[]>): void {
    this.cliffFallsByStage = {
      1: [...(stages[1] ?? [])],
      2: [...(stages[2] ?? [])],
      3: [...(stages[3] ?? [])],
      4: [...(stages[4] ?? [])],
    };
    if (this.running) {
      this.cliffGhosts.setStageMarkers(this.cliffFallsByStage[this.stageNumber] ?? []);
    }
  }

  public addLocalCliffFall(marker: CliffFallMarker): void {
    const arr = this.cliffFallsByStage[marker.stageNumber] ?? [];
    arr.unshift(marker);
    if (arr.length > 36) arr.pop();
    this.cliffFallsByStage[marker.stageNumber] = arr;
  }

  public updateRosterLive(roster: MootProfile[]): void {
    if (roster.length === 0) return;
    this.currentRoster = roster;
    if (this.running) {
      this.moots.hotSwapAhead(roster, this.physics.state.trackQuery.sample.index);
    }
  }

  private loadStage(stageNum: number, carrySpeedMs = 0): void {
    this.stageNumber = stageNum;
    this.stageConfig = getStageConfig(stageNum);
    this.applyStageAtmosphere(this.stageConfig);

    // Swap track geometry cleanly and free GPU resources from the previous stage
    this.scene.remove(this.track.group);
    this.track.dispose();
    this.track = new TougeTrack(this.stageConfig);
    this.scene.add(this.track.group);
    this.updateEnvironment();

    this.physics.setTrack(this.track, carrySpeedMs);
    this.truck.clearTireStreaks();
    this.moots.setTrack(this.track);
    this.moots.populateStage(this.currentRoster);
    this.cliffGhosts.setStageMarkers(this.cliffFallsByStage[stageNum] ?? []);
    this.syncTruckTransform();

    // Snap camera right behind Truck-kun on the new mountain summit!
    const st = this.physics.state;
    this.camPosSmooth.set(
      st.position.x - Math.sin(st.travelYaw) * 9.5,
      st.position.y + 4.2,
      st.position.z - Math.cos(st.travelYaw) * 9.5
    );
    this.camLookSmooth.copy(st.position);
  }

  public startRun(mode: GameMode, roster: MootProfile[]): void {
    this.audio.unlock();
    this.mode = mode;
    this.currentRoster = roster;
    this.running = true;

    this.timeElapsed = 0;
    this.mootPoints = 0;
    this.driftPointsFloat = 0;
    this.clearBonusPoints = 0;
    this.driftSeconds = 0;
    this.maxSlipAngleDeg = 0;
    this.combo = 0;
    this.maxCombo = 1;
    this.comboTimer = 0;
    this.topSpeedKmh = 0;
    this.events = [];
    this.screenShake = 0;
    this.wasFalling = false;
    this.lastFallSpot = null;
    this.inputTickCount = 0;
    this.inputEvents = [];
    this.lastPackedInput = -1;
    this.replayFrames = [];
    this.replayHits = [];
    this.replayClock = 0;
    this.replaySampleAccum = 0;

    // Shuffle a fresh unique deck once per run so Stages 1->4 never repeat the same moots!
    this.moots.resetRunDeck(roster);
    this.loadStage(1, 0);
    this.timeRemaining = this.stageConfig.timeBonusSec;
    // Keep Eurobeat playing continuously without restarting on retries!
    this.music.ensurePlaying(this.stageConfig.musicBaseRate);
  }

  private advanceToNextStage(): void {
    const nextNum = this.stageNumber + 1;
    const nextCfg = getStageConfig(nextNum);
    const carrySpeed = Math.min(28, Math.max(16, this.physics.state.speedMs * 0.65));

    const checkpointBonus = Math.round(2500 * this.stageConfig.scoreMultiplier);
    this.clearBonusPoints += checkpointBonus;
    this.timeRemaining = Math.min(60, this.timeRemaining + nextCfg.timeBonusSec);
    if (this.combo > 0) {
      this.comboTimer = this.comboDuration;
    }

    this.audio.playFinishFanfare();
    this.screenShake = 0.4;
    this.loadStage(nextNum, carrySpeed);
    // Let the current song finish naturally instead of cutting off mid-chorus!
    this.music.ensurePlaying(nextCfg.musicBaseRate);
    this.callbacks.onStageAdvance(nextCfg, nextCfg.timeBonusSec, checkpointBonus);
  }

  private getLiveScore(): number {
    return this.mootPoints + Math.round(this.driftPointsFloat) + this.clearBonusPoints;
  }

  public stopToMenu(): void {
    this.running = false;
    this.clearTouchInput();
    this.audio.updateContinuous(false, 0, 0, 0, false);
    // Keep Eurobeat looping on the menu at normal speed instead of stopping!
    this.music.settleToNormal();
    this.speedlinesCtx.clearRect(0, 0, this.speedlinesCanvas.width, this.speedlinesCanvas.height);
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.pipeline.setSize(w, h);
    this.speedlinesCanvas.width = w;
    this.speedlinesCanvas.height = h;
  }

  private sampleInput(): ControlInput {
    let throttle = this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : this.touchState.gas;
    let brake = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : this.touchState.brake;
    let steer = this.touchState.steer;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;
    steer = THREE.MathUtils.clamp(steer, -1, 1);
    let drift =
      this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchState.drift;
    const horn = this.keys.has('KeyH');

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (pad) {
      const lx = Math.abs(pad.axes[0] ?? 0) > 0.14 ? pad.axes[0] : 0;
      if (lx !== 0) steer = THREE.MathUtils.clamp(lx, -1, 1);
      if (pad.buttons[7]?.value > 0.1) throttle = Math.max(throttle, pad.buttons[7].value);
      if (pad.buttons[6]?.value > 0.1) brake = Math.max(brake, pad.buttons[6].value);
      if (pad.buttons[0]?.pressed || pad.buttons[1]?.pressed) drift = true;
    }

    return { throttle, brake, steer, drift, horn };
  }

  private syncTruckTransform(): void {
    const st = this.physics.state;
    this.truck.root.position.copy(st.position);
    this.truck.root.rotation.order = 'YXZ';
    this.truck.root.rotation.set(st.pitch, st.visualYaw, st.roll);
  }

  private adaptResolution(frameMs: number, now: number): void {
    if (this.skipNextResSample) {
      this.skipNextResSample = false;
      return;
    }
    if (frameMs > 250) return; // tab switch or a hitch, not a real frame
    this.frameMsAvg += (frameMs - this.frameMsAvg) * 0.05;
    if (now - this.lastResChange < 1500) return;
    const minRatio = 0.6;
    if (this.frameMsAvg > 21 && this.pixelRatio > minRatio) {
      // too slow: drop render scale, and don't climb back above this for a while
      this.ceilingRatio = this.pixelRatio;
      this.ceilingUntil = now + 20000;
      this.setPixelRatio(Math.max(minRatio, this.pixelRatio - 0.2));
      this.fastSince = 0;
      return;
    }
    if (this.frameMsAvg < 17.8) {
      if (!this.fastSince) this.fastSince = now;
      const ceiling = now < this.ceilingUntil ? this.ceilingRatio - 0.01 : this.maxPixelRatio;
      if (now - this.fastSince > 4000 && this.pixelRatio + 0.2 <= ceiling + 1e-6) {
        this.setPixelRatio(Math.min(this.maxPixelRatio, this.pixelRatio + 0.2));
        this.fastSince = 0;
      }
    } else {
      this.fastSince = 0;
    }
  }

  private setPixelRatio(pr: number): void {
    this.pixelRatio = pr;
    this.lastResChange = performance.now();
    this.skipNextResSample = true;
    this.renderer.setPixelRatio(pr);
    this.pipeline.setSize(window.innerWidth, window.innerHeight);
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    if (!this.isRenderingHighlight) this.adaptResolution(now - this.lastTime, now);
    const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    if (this.hornCooldown > 0) this.hornCooldown -= rawDt;

    if (!this.running) {
      if (this.isRenderingHighlight) return;
      const st = this.physics.state;
      const yaw = st.travelYaw;
      this.camera.position.set(
        st.position.x - Math.sin(yaw) * 9.5 + Math.cos(yaw) * 4.5,
        st.position.y + 3.8,
        st.position.z - Math.cos(yaw) * 9.5 - Math.sin(yaw) * 4.5
      );
      this.camera.lookAt(
        st.position.x + Math.sin(yaw) * 6,
        st.position.y + 1.5,
        st.position.z + Math.cos(yaw) * 6
      );
      this.truck.updateVisuals(rawDt, 0, 0, 0, false, false, false, false);
      this.renderFrame(rawDt, 0, false);
      return;
    }

    let simDt = rawDt;
    if (this.physics.state.isFalling) {
      simDt = rawDt * 0.65;
    } else if (this.hitStopTimer > 0) {
      simDt = rawDt * 0.22;
      this.hitStopTimer -= rawDt;
    }

    const input = this.sampleInput();
    // Record compact RLE input log for anti-cheat audit/replay!
    this.inputTickCount += 1;
    const steerQ = Math.max(-2, Math.min(2, Math.round(input.steer * 2))) + 2; // 0..4
    const packed =
      (input.throttle > 0.1 ? 1 : 0) |
      (input.brake > 0.1 ? 2 : 0) |
      (input.drift ? 4 : 0) |
      (steerQ << 3);
    if (packed !== this.lastPackedInput && this.inputEvents.length < 3600) {
      this.inputEvents.push([this.inputTickCount, packed]);
      this.lastPackedInput = packed;
    }

    const st = this.physics.step(simDt, input);
    this.syncTruckTransform();
    this.cliffGhosts.update(rawDt, this.timeElapsed);

    // Record lightweight 30Hz telemetry frame for cinematic MP4 highlight reel!
    this.replayClock += simDt;
    this.replaySampleAccum += rawDt;
    if (this.replaySampleAccum >= 1 / 30 || this.replayFrames.length === 0) {
      this.replaySampleAccum = 0;
      this.replayFrames.push({
        t: this.replayClock,
        stageNumber: this.stageNumber,
        x: st.position.x,
        y: st.position.y,
        z: st.position.z,
        travelYaw: st.travelYaw,
        visualYaw: st.visualYaw,
        pitch: st.pitch,
        roll: st.roll,
        slipAngle: st.slipAngle,
        speedMs: st.speedMs,
        isDrifting: st.isDrifting,
        isGutterHook: st.isGutterHook,
        isFalling: st.isFalling,
        steer: input.steer,
      });
      if (this.replayFrames.length > 6000) {
        this.replayFrames.shift();
      }
    }

    if (st.hitBlockerThisFrame) {
      this.screenShake = Math.min(0.7, this.screenShake + 0.45);
      this.audio.playHorn();
    }

    if (st.isFalling && !this.wasFalling) {
      this.wasFalling = true;
      this.screenShake = 0.55;
      this.audio.playCliffWipeout();
      this.cliffGhosts.triggerWipeoutReveal(st.position);
      this.lastFallSpot = {
        stageNumber: this.stageNumber,
        trackIndex: st.trackQuery.sample.index,
        x: Number(st.position.x.toFixed(2)),
        y: Number(st.position.y.toFixed(2)),
        z: Number(st.position.z.toFixed(2)),
      };
      this.callbacks.onCliffFallStart(this.lastFallSpot);
    }

    if (st.isFalling) {
      if (this.mode === 'downhill' && st.fallTimer >= 1.55) {
        this.finishRun('cliff_fall');
        return;
      } else if (this.mode === 'free' && st.fallTimer >= 1.25) {
        this.wasFalling = false;
        this.physics.resetToTrack(Math.max(START_SAMPLE_INDEX, st.trackQuery.sample.index - 4));
      }
    }

    this.truck.updateVisuals(
      simDt,
      st.speedMs,
      input.steer,
      st.slipAngle,
      input.brake > 0,
      st.isDrifting,
      st.isGutterHook,
      st.wallScraping
    );

    const speedKmh = Math.abs(st.speedMs) * 3.6;
    if (!st.isFalling && speedKmh > this.topSpeedKmh) this.topSpeedKmh = speedKmh;

    const slipDeg = Math.abs(THREE.MathUtils.radToDeg(st.slipAngle));
    if (st.isDrifting && !st.isFalling && speedKmh > 45) {
      this.driftSeconds += simDt;
      if (slipDeg > this.maxSlipAngleDeg) this.maxSlipAngleDeg = slipDeg;
      const cliffRiskMult = st.isCliffDanger ? 1.8 : 1.0;
      const driftRate =
        (130 + Math.abs(st.slipAngle) * 440) *
        (st.isGutterHook ? 2.0 : 1.0) *
        cliffRiskMult *
        this.stageConfig.scoreMultiplier;
      this.driftPointsFloat += driftRate * simDt * Math.max(1, this.combo);
      if (this.combo > 0) {
        this.comboTimer = Math.min(this.comboDuration, this.comboTimer + simDt * 0.65);
      }
    }

    if (this.combo > 0) {
      this.comboTimer -= rawDt;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.comboTimer = 0;
      }
    }

    this.moots.update(
      simDt,
      st.position,
      st.travelYaw,
      st.speedMs,
      st.isFalling,
      (profile, isCliffEdge, hitPos, launchVel, wasDevSplat) => {
        this.combo += 1;
        if (this.combo > this.maxCombo) this.maxCombo = this.combo;
        this.comboTimer = this.comboDuration;

        this.replayHits.push({
          t: this.replayClock,
          stageNumber: this.stageNumber,
          x: hitPos.x,
          y: hitPos.y,
          z: hitPos.z,
          handle: profile.handle,
          accentColor: profile.accentColor,
          avatarUrl: profile.avatarUrl,
          launchVx: launchVel.x,
          launchVy: launchVel.y,
          launchVz: launchVel.z,
          combo: this.combo,
        });

        const basePts = 1000 + Math.round(speedKmh * 5);
        const driftMult = st.isDrifting ? 1.5 : 1.0;
        const gutterMult = st.isGutterHook ? 2.0 : 1.0;
        const cliffMult = isCliffEdge ? 2.5 : 1.0;
        const points = Math.round(
          basePts * driftMult * gutterMult * cliffMult * this.stageConfig.scoreMultiplier * this.combo
        );
        this.mootPoints += points;

        this.hitStopTimer = wasDevSplat ? 0.065 : 0.04;
        this.screenShake = Math.min(0.65, this.screenShake + 0.34);

        if (wasDevSplat) {
          this.truck.triggerRedTireStreaks(14);
          this.audio.playDevSplat();
        } else {
          this.audio.playIsekaiPortal(this.combo);
        }
        const wasWilhelmScream = this.audio.playMootScream();

        const devLines = [
          `@WagieWeeb did NOT get isekai'd. Just flat on the road.`,
          `No portal opened for @WagieWeeb. Truck-kun kept driving.`,
          `The Goddess declined @WagieWeeb's transfer request.`,
        ];
        const animeTitle = wasDevSplat
          ? devLines[Math.floor(Math.random() * devLines.length)]
          : generateIsekaiTitle(profile.handle, speedKmh);

        const ev: IsekaiEvent = {
          moot: profile,
          animeTitle,
          points,
          combo: this.combo,
          speedKmh: Math.round(speedKmh),
          stageNumber: this.stageNumber,
          wasDrifting: st.isDrifting,
          wasGutterHook: st.isGutterHook,
          wasCliffEdge: isCliffEdge,
          wasWilhelmScream,
          wasDevSplat,
          timestamp: performance.now(),
        };
        this.events.push(ev);
        this.callbacks.onIsekai(ev);
      }
    );

    this.audio.updateContinuous(!st.isFalling, st.rpmNorm, st.speedMs, st.slipAngle, st.isDrifting);
    this.music.updateDynamic(rawDt, st.isDrifting, st.isGutterHook, st.isFalling, this.stageConfig.musicBaseRate);
    this.updateCamera(rawDt, speedKmh);
    this.renderSpeedlines(speedKmh, st.isDrifting, st.isGutterHook, st.isCliffDanger);

    // Checkpoint Portal -> Seamless Stage Transition (Eurobeat never stops!!)
    if (!st.isFalling) {
      this.timeElapsed += rawDt;

      if (st.trackQuery.reachedCheckpoint) {
        if (this.stageNumber >= MAX_STAGES) {
          if (this.mode === 'downhill') {
            this.clearBonusPoints += 10000;
            this.audio.playFinishFanfare();
            this.finishRun('cleared');
            return;
          } else {
            this.audio.playFinishFanfare();
            this.loadStage(1, Math.min(24, st.speedMs * 0.6));
          }
        } else {
          this.advanceToNextStage();
        }
      } else if (this.mode === 'downhill') {
        this.timeRemaining = Math.max(0, this.timeRemaining - rawDt);
        if (this.timeRemaining <= 0) {
          this.finishRun('timeout');
          return;
        }
      }
    }

    const latestSt = this.physics.state;
    this.callbacks.onTelemetry({
      speedKmh: Math.round(Math.abs(latestSt.speedMs) * 3.6),
      rpmNorm: latestSt.rpmNorm,
      gear: latestSt.gear,
      slipAngleDeg: Math.round(Math.abs(THREE.MathUtils.radToDeg(latestSt.slipAngle))),
      isDrifting: latestSt.isDrifting,
      isGutterHook: latestSt.isGutterHook,
      isCliffDanger: latestSt.isCliffDanger,
      isFalling: latestSt.isFalling,
      score: this.getLiveScore(),
      combo: this.combo,
      comboTimerNorm: this.combo > 0 ? this.comboTimer / this.comboDuration : 0,
      isekaiCount: this.events.length,
      timeRemaining: this.timeRemaining,
      progressNorm: latestSt.trackQuery.progressNorm,
      stageNumber: this.stageNumber,
      stageLabel: this.stageConfig.stageLabel,
      stageTitle: this.stageConfig.stageTitle,
      sectorName: latestSt.trackQuery.sample.sector,
      mode: this.mode,
      truckTrackIndex: latestSt.trackQuery.sample.index,
      truckHeading: latestSt.visualYaw,
      truckX: latestSt.position.x,
      truckZ: latestSt.position.z,
    });

    this.renderFrame(
      rawDt,
      Math.abs(latestSt.speedMs) * 3.6,
      latestSt.isDrifting
    );
  };

  private updateCamera(dt: number, speedKmh: number): void {
    const st = this.physics.state;

    if (st.isFalling) {
      this.camLookSmooth.lerp(st.position, Math.min(1, dt * 10));
      this.camera.position.copy(this.camPosSmooth);
      this.camera.lookAt(this.camLookSmooth);
      return;
    }

    const camYaw = st.travelYaw + st.slipAngle * 0.32;
    const sinY = Math.sin(camYaw);
    const cosY = Math.cos(camYaw);

    if (this.cameraPreset === 'bumper') {
      this.camPosSmooth.set(
        st.position.x + Math.sin(st.visualYaw) * 1.9,
        st.position.y + 1.85,
        st.position.z + Math.cos(st.visualYaw) * 1.9
      );
      this.camLookSmooth.set(
        st.position.x + Math.sin(st.visualYaw) * 24,
        st.position.y + 1.2,
        st.position.z + Math.cos(st.visualYaw) * 24
      );
    } else {
      const dist = this.cameraPreset === 'far' ? 12.0 : 8.3;
      const height = this.cameraPreset === 'far' ? 5.8 : 3.7;
      const speedPull = THREE.MathUtils.clamp((speedKmh - 70) / 90, 0, 1) * 1.4;

      this._desiredCamPos.set(
        st.position.x - sinY * (dist + speedPull),
        st.position.y + height,
        st.position.z - cosY * (dist + speedPull)
      );
      this._desiredCamLook.set(
        st.position.x + sinY * 12,
        st.position.y + 1.2,
        st.position.z + cosY * 12
      );

      this.camPosSmooth.lerp(this._desiredCamPos, Math.min(1, dt * 8.5));
      this.camLookSmooth.lerp(this._desiredCamLook, Math.min(1, dt * 11));
    }

    let shakeX = 0;
    let shakeY = 0;
    if (this.screenShake > 0.005) {
      shakeX = (Math.random() - 0.5) * this.screenShake;
      shakeY = (Math.random() - 0.5) * this.screenShake;
      this.screenShake = Math.max(0, this.screenShake - dt * 2.2);
    } else if (st.isGutterHook || st.isCliffDanger) {
      shakeX = (Math.random() - 0.5) * 0.1;
      shakeY = (Math.random() - 0.5) * 0.1;
    }

    this.camera.position.set(
      this.camPosSmooth.x + shakeX,
      this.camPosSmooth.y + shakeY,
      this.camPosSmooth.z
    );
    this.camera.lookAt(this.camLookSmooth);

    const targetFov = 62 + THREE.MathUtils.clamp((speedKmh - 40) / 130, 0, 1) * 18 + (st.isGutterHook ? 5 : 0);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, dt * 6);
    this.camera.updateProjectionMatrix();
  }

  private renderSpeedlines(
    speedKmh: number,
    isDrifting: boolean,
    isGutterHook: boolean,
    isCliffDanger: boolean
  ): void {
    const ctx = this.speedlinesCtx;
    const w = this.speedlinesCanvas.width;
    const h = this.speedlinesCanvas.height;
    const intensity =
      THREE.MathUtils.clamp((speedKmh - 90) / 65, 0, 1) +
      (isDrifting ? 0.28 : 0) +
      (isGutterHook ? 0.35 : 0) +
      (isCliffDanger ? 0.35 : 0);
    if (intensity <= 0.08) {
      if (this.speedlinesDirty) {
        ctx.clearRect(0, 0, w, h);
        this.speedlinesDirty = false;
      }
      return;
    }
    ctx.clearRect(0, 0, w, h);
    this.speedlinesDirty = true;

    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(cx, cy);
    const lineCount = Math.floor(14 + intensity * 26);

    ctx.save();
    ctx.strokeStyle = isCliffDanger
      ? `rgba(255, 42, 85, ${Math.min(0.5, intensity * 0.38)})`
      : isGutterHook
        ? `rgba(0, 240, 255, ${Math.min(0.45, intensity * 0.35)})`
        : `rgba(255, 255, 255, ${Math.min(0.3, intensity * 0.22)})`;
    ctx.lineWidth = isGutterHook || isCliffDanger ? 2.4 : 1.6;

    for (let i = 0; i < lineCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const innerR = maxR * (0.58 + Math.random() * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
      ctx.lineTo(cx + Math.cos(angle) * maxR, cy + Math.sin(angle) * maxR);
      ctx.stroke();
    }
    ctx.restore();
  }

  public async exportHighlightClip(
    mode: ClipRenderMode,
    summary: RunSummary,
    rankCtx: HighlightRankContext | null,
    onProgress?: (pct: number) => void
  ): Promise<RenderedClipResult> {
    this.isRenderingHighlight = true;
    const savedStageNum = this.stageNumber;
    const replayTrackCache = new Map<number, TougeTrack>([[savedStageNum, this.track]]);

    const switchReplayStage = (targetStage: number) => {
      const cfg = getStageConfig(targetStage);
      this.applyStageAtmosphere(cfg);
      this.scene.remove(this.track.group);
      let cached = replayTrackCache.get(targetStage);
      if (!cached) {
        cached = new TougeTrack(cfg);
        replayTrackCache.set(targetStage, cached);
      }
      this.track = cached;
      this.scene.add(this.track.group);
    };

    try {
      return await renderHighlightClip({
        mode,
        renderer: this.renderer,
        scene: this.scene,
        truck: this.truck,
        liveMootsGroup: this.moots.group,
        currentStageNumber: savedStageNum,
        switchReplayStage,
        frames: this.replayFrames,
        hits: this.replayHits,
        summary,
        rankCtx,
        onProgress,
      });
    } finally {
      for (const [stageIdx, cachedTrack] of replayTrackCache) {
        if (cachedTrack !== this.track) {
          cachedTrack.dispose();
        }
        void stageIdx;
      }
      this.isRenderingHighlight = false;
      this.resize();
    }
  }

  private finishRun(outcome: RunOutcome): void {
    this.running = false;
    this.clearTouchInput();
    this.audio.updateContinuous(false, 0, 0, 0, false);
    // Recover from cliff tape-stop and let the Eurobeat track keep playing!
    this.music.settleToNormal();
    this.speedlinesCtx.clearRect(0, 0, this.speedlinesCanvas.width, this.speedlinesCanvas.height);

    const st = this.physics.state;
    const roundedTopSpeed = Math.round(this.topSpeedKmh);
    const driftPoints = Math.round(this.driftPointsFloat);
    const speedBonus = roundedTopSpeed * 25;
    const timeBonus = outcome === 'cleared' ? Math.round(this.timeRemaining * 150) : 0;
    const totalScore =
      this.mootPoints + driftPoints + speedBonus + timeBonus + this.clearBonusPoints;

    // S / S+ are exclusively awarded for clearing all 4 stages!
    const grade: RunSummary['grade'] =
      outcome === 'cleared'
        ? totalScore >= 160000
          ? 'S+'
          : 'S'
        : totalScore >= 85000
          ? 'A'
          : totalScore >= 40000
            ? 'B'
            : totalScore >= 15000
              ? 'C'
              : 'D';

    this.callbacks.onRunComplete({
      mode: this.mode,
      outcome,
      stageNumber: this.stageNumber,
      stageLabel: this.stageConfig.stageLabel,
      sectorReached: st.trackQuery.sample.sector,
      progressPct: Math.round(st.trackQuery.progressNorm * 100),
      score: totalScore,
      breakdown: {
        mootPoints: this.mootPoints,
        driftPoints,
        speedBonus,
        timeBonus,
        clearBonus: this.clearBonusPoints,
        totalScore,
      },
      grade,
      isekaiCount: this.events.length,
      maxCombo: this.maxCombo,
      topSpeedKmh: roundedTopSpeed,
      driftSeconds: Number(this.driftSeconds.toFixed(1)),
      maxSlipAngleDeg: Math.round(this.maxSlipAngleDeg),
      timeElapsedSec: Number(this.timeElapsed.toFixed(1)),
      timeRemainingSec: Number(this.timeRemaining.toFixed(1)),
      events: [...this.events],
      inputLog: {
        ticks: this.inputTickCount,
        events: this.inputEvents,
      },
      fallSpot: this.lastFallSpot ?? undefined,
      dateIso: new Date().toISOString(),
    });
  }
}
