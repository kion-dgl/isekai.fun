import * as THREE from 'three';
import { SectorName, StageConfig } from '../types';
import { MAX_STAGES } from '../data/stages';
import {
  addWindSway,
  createCanopyCardsGeometry,
  createCedarGeometry,
  createConcreteTexture,
  createGrainNormalTexture,
  createGrassCardsGeometry,
  createGrassCardTexture,
  createGroundDetailTexture,
  createLeafCardTexture,
  createLightPoolTexture,
  createTrunkGeometry,
  fbm2,
  heightCanvasToNormalMap,
  tickWind,
} from './SceneryDetail';

/** Shared normalized sun direction so directional light, PMREM reflections, and visible sun align. */
export const SUN_DIRECTION = new THREE.Vector3(190, 240, 320).normalize();

/** Spawn sample index — keeps ~30m of continuous road & scenery behind the starting camera. */
export const START_SAMPLE_INDEX = 10;

interface StagePalette {
  grass: number;
  forestFloor: number;
  rock: number;
  valley: number;
  mountainLow: number;
  mountainHigh: number;
  leaves: number[];
}

export interface TrackSample {
  index: number;
  t: number;
  distance: number;
  center: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number; // positive = turning right, negative = turning left
  slopeY: number; // negative when going downhill
  leftBarrier: 'cliff_wall' | 'guardrail' | 'open_cliff';
  rightBarrier: 'cliff_wall' | 'guardrail' | 'open_cliff';
  sector: SectorName;
}

export interface TrackQuery {
  sample: TrackSample;
  lateralOffset: number; // signed distance from center (+ right, - left)
  roadHalfWidth: number;
  inGutter: boolean;
  gutterSide: -1 | 0 | 1;
  outOfBounds: number; // >0 if touching solid barrier
  barrierSide: -1 | 0 | 1;
  fellOffCliff: boolean;
  cliffDanger: boolean;
  progressNorm: number;
  reachedCheckpoint: boolean;
}

export interface RoadBlocker {
  position: THREE.Vector3;
  radius: number;
  side: -1 | 1;
}

export class TougeTrack {
  public readonly group = new THREE.Group();
  public readonly samples: TrackSample[] = [];
  public readonly blockers: RoadBlocker[] = [];
  public readonly totalLength: number = 0;
  public readonly roadHalfWidth: number;
  public readonly gutterWidth = 1.4;
  public readonly shoulderHalfWidth: number;
  public readonly bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };

  private readonly sampleCount = 460;
  private readonly _relVec = new THREE.Vector3();
  private readonly cullChunks: Array<{ obj: THREE.Object3D; cx: number; cy: number; cz: number; maxDistSq: number }> = [];
  /** Sky dome mesh; the engine renders it into an environment map for reflections. */
  public skyDome!: THREE.Mesh;

  /**
   * Actively hides far foliage/detail chunks each frame so stacked mountain switchbacks
   * don't burn GPU fillrate on sub-pixel grass, trunks, and alpha-tested leaf cards.
   */
  public updateVisibility(camPos: THREE.Vector3): void {
    const px = camPos.x;
    const py = camPos.y;
    const pz = camPos.z;
    for (let i = 0; i < this.cullChunks.length; i++) {
      const c = this.cullChunks[i];
      const dx = c.cx - px;
      const dy = c.cy - py;
      const dz = c.cz - pz;
      c.obj.visible = dx * dx + dy * dy + dz * dz <= c.maxDistSq;
    }
  }

  private cliffWallHeight(i: number): number {
    return 14.0 + fbm2(i * 0.14, this.config.stageNumber * 3.1, 2, 17) * 3.2;
  }

  /** Dispose all GPU resources owned by this stage track to prevent VRAM leaks across stages. */
  public dispose(): void {
    const disposedGeo = new Set<THREE.BufferGeometry>();
    const disposedMat = new Set<THREE.Material>();
    const disposedTex = new Set<THREE.Texture>();

    const disposeMat = (m: THREE.Material) => {
      if (disposedMat.has(m)) return;
      disposedMat.add(m);
      const anyMat = m as unknown as Record<string, unknown>;
      for (const key of ['map', 'normalMap', 'roughnessMap', 'emissiveMap', 'alphaMap']) {
        const tex = anyMat[key] as THREE.Texture | null | undefined;
        if (tex && tex !== waveNormalCache && !disposedTex.has(tex)) {
          disposedTex.add(tex);
          tex.dispose();
        }
      }
      m.dispose();
    };

    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh | THREE.Sprite;
      if ((mesh as THREE.Mesh).geometry && !disposedGeo.has((mesh as THREE.Mesh).geometry)) {
        disposedGeo.add((mesh as THREE.Mesh).geometry);
        (mesh as THREE.Mesh).geometry.dispose();
      }
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) disposeMat(m);
      } else if (mat) {
        disposeMat(mat);
      }
    });
  }

  constructor(public readonly config: StageConfig) {
    this.roadHalfWidth = config.roadHalfWidth;
    this.shoulderHalfWidth = config.roadHalfWidth + 0.9;

    this.buildDownhillSpline();
    this.buildRoadSurfaceAndMarkings();
    this.buildCliffWallsAndGuardrails();
    this.buildJapaneseRoadFurniture();
    this.buildTimelinePersonalityProps();
    if (config.hasChicaneBlockers) {
      this.buildTrollRoadBlockers();
    }
    this.buildMountainValleyAndCityBelow();
    this.buildRoadsideTerrainAndForest();
    this.buildDistantCliffsAndWaterfalls();
    this.buildGuardrailBanners();
    this.buildCrossingStructures();
  }

  private getControlPointsForStage(): THREE.Vector3[] {
    const n = this.config.stageNumber;

    if (n === 1) {
      // FIRST STAGE: Classic Mt. Timeline Downhill -> Shibuya Crossing
      return [
        new THREE.Vector3(0, 118, 0),
        new THREE.Vector3(0, 114, -70),
        new THREE.Vector3(24, 107, -135),
        new THREE.Vector3(92, 98, -162),
        new THREE.Vector3(148, 90, -125),
        new THREE.Vector3(122, 83, -72),
        new THREE.Vector3(54, 76, -64),
        new THREE.Vector3(12, 68, -28),
        new THREE.Vector3(46, 60, 22),
        new THREE.Vector3(122, 52, 34),
        new THREE.Vector3(166, 44, 78),
        new THREE.Vector3(126, 36, 126),
        new THREE.Vector3(56, 29, 124),
        new THREE.Vector3(4, 21, 162),
        new THREE.Vector3(26, 12, 228),
        new THREE.Vector3(64, 4, 292),
        new THREE.Vector3(78, 0, 368),
        new THREE.Vector3(78, 0, 442),
      ];
    }

    if (n === 2) {
      // SECOND STAGE: RATIO SKYWAY — sharper double-apex switchbacks + exposed S-curve viaduct!
      return [
        new THREE.Vector3(0, 134, 0),
        new THREE.Vector3(0, 129, -62),
        new THREE.Vector3(-42, 121, -118),     // Fast left fakeout!
        new THREE.Vector3(16, 112, -166),      // Sharp right snap
        new THREE.Vector3(96, 103, -150),      // Exposed viaduct bridge (BOTH cliffs open!)
        new THREE.Vector3(132, 94, -92),       // Tight right hairpin 1
        new THREE.Vector3(72, 85, -62),        // Short downhill blast
        new THREE.Vector3(14, 76, -98),        // Sneaky back-cut left hairpin!
        new THREE.Vector3(-28, 66, -42),       // Steep cliff S-drop
        new THREE.Vector3(34, 56, 10),         // Double-cliff ridge sweep
        new THREE.Vector3(114, 46, 12),        // Fast speed trap
        new THREE.Vector3(156, 37, 66),        // Hairpin 3 (razor cliff!)
        new THREE.Vector3(92, 28, 104),        // Tight chicane left
        new THREE.Vector3(24, 19, 138),        // Plunge ramp
        new THREE.Vector3(68, 10, 206),        // Sweeping overpass right
        new THREE.Vector3(106, 3, 276),        // Drama Crossing entry
        new THREE.Vector3(88, 0, 354),         // Crosswalk chaos
        new THREE.Vector3(88, 0, 424),         // THIRD STAGE CHECKPOINT PORTAL!
      ];
    }

    // THIRD STAGE & OVERDRIVE (Stage 3+): Relentless corkscrew hairpins + steep S-bends!
    const twist = n % 2 === 0 ? -1 : 1;
    return [
      new THREE.Vector3(0, 148, 0),
      new THREE.Vector3(0, 141, -56),
      new THREE.Vector3(52 * twist, 132, -104),
      new THREE.Vector3(112 * twist, 122, -72),   // Immediate brutal hairpin 1!
      new THREE.Vector3(58 * twist, 112, -26),
      new THREE.Vector3(-12 * twist, 102, -60),   // Back-to-back switchback 2!
      new THREE.Vector3(-56 * twist, 91, -4),
      new THREE.Vector3(8 * twist, 81, 34),       // Corkscrew S-bend
      new THREE.Vector3(84 * twist, 70, 8),
      new THREE.Vector3(136 * twist, 60, 56),     // Razor Hairpin 3
      new THREE.Vector3(76 * twist, 50, 98),
      new THREE.Vector3(4 * twist, 40, 78),       // Switchback 4
      new THREE.Vector3(-42 * twist, 30, 134),    // Steep plunge
      new THREE.Vector3(26 * twist, 20, 186),
      new THREE.Vector3(96 * twist, 10, 232),     // High-speed drift sweeper
      new THREE.Vector3(64 * twist, 3, 306),      // Algo Scramble
      new THREE.Vector3(64 * twist, 0, 380),      // Final Crosswalk
      new THREE.Vector3(64 * twist, 0, 446),      // NEXT STAGE PORTAL!
    ];
  }

  private buildDownhillSpline(): void {
    const controlPoints = this.getControlPointsForStage();
    const curve = new THREE.CatmullRomCurve3(controlPoints, false, 'catmullrom', 0.42);
    const worldUp = new THREE.Vector3(0, 1, 0);

    const rawCenters: THREE.Vector3[] = [];
    for (let i = 0; i < this.sampleCount; i++) {
      const t = i / (this.sampleCount - 1);
      const pt = curve.getPointAt(t);
      rawCenters.push(pt);
      this.bounds.minX = Math.min(this.bounds.minX, pt.x);
      this.bounds.maxX = Math.max(this.bounds.maxX, pt.x);
      this.bounds.minZ = Math.min(this.bounds.minZ, pt.z);
      this.bounds.maxZ = Math.max(this.bounds.maxZ, pt.z);
    }

    let accumDist = 0;
    const [sec1, sec2, sec3] = this.config.sectorNames;

    for (let i = 0; i < this.sampleCount; i++) {
      const prev = rawCenters[Math.max(0, i - 1)];
      const curr = rawCenters[i];
      const next = rawCenters[Math.min(this.sampleCount - 1, i + 1)];

      if (i > 0) accumDist += curr.distanceTo(prev);

      const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
      const right = new THREE.Vector3().crossVectors(tangent, worldUp).normalize();
      const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

      const tPrev = new THREE.Vector3().subVectors(curr, prev).normalize();
      const tNext = new THREE.Vector3().subVectors(next, curr).normalize();
      const crossY = tPrev.z * tNext.x - tPrev.x * tNext.z;
      const segLen = Math.max(0.1, curr.distanceTo(prev));
      const curvature = i === 0 || i === this.sampleCount - 1 ? 0 : -crossY / segLen;

      const t = i / (this.sampleCount - 1);
      const sector: SectorName = t < 0.32 ? sec1 : t < 0.77 ? sec2 : sec3;

      let leftBarrier: TrackSample['leftBarrier'] = 'guardrail';
      let rightBarrier: TrackSample['rightBarrier'] = 'guardrail';

      if (t > 0.85) {
        // City finish crossing has solid guardrails
        leftBarrier = 'guardrail';
        rightBarrier = 'guardrail';
      } else if (t > 0.05) {
        const sharpCorner = Math.abs(curvature) > (this.config.stageNumber >= 2 ? 0.0068 : 0.0082);

        if (this.config.stageNumber >= 3 && t > 0.12 && t < 0.82) {
          // THIRD STAGE+: Almost NO guardrails — open cliffs on BOTH sides through the abyss!!
          leftBarrier = 'open_cliff';
          rightBarrier = 'open_cliff';
        } else if (this.config.doubleOpenCliffs && t > 0.24 && t < 0.56) {
          // SECOND STAGE exposed "No-Guardrail Viaduct": BOTH sides open drop-off!
          leftBarrier = 'open_cliff';
          rightBarrier = 'open_cliff';
        } else if (sharpCorner) {
          if (curvature > 0) {
            rightBarrier = 'cliff_wall';
            leftBarrier = 'open_cliff';
          } else {
            leftBarrier = 'cliff_wall';
            rightBarrier = 'open_cliff';
          }
        } else {
          rightBarrier = 'cliff_wall';
          leftBarrier = (i % 44) > 22 && t > 0.12 ? 'open_cliff' : 'guardrail';
        }
      }

      this.samples.push({
        index: i,
        t,
        distance: accumDist,
        center: curr.clone(),
        tangent,
        right,
        up,
        curvature,
        slopeY: tangent.y,
        leftBarrier,
        rightBarrier,
        sector,
      });
    }

    (this as { totalLength: number }).totalLength = accumDist;
  }

  private createJapaneseRoadTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(1, 2); // keep the original 512x512 layout, drawn at double vertical resolution
    const rand = mulberry32(this.config.stageNumber * 977 + 13);

    const theme = this.config.theme;
    // Always keep asphalt brightly readable (never pitch black!)
    ctx.fillStyle =
      theme === 'sunset'
        ? '#4e5462'
        : theme === 'cyber_dusk'
          ? '#47455e'
          : theme === 'neon_storm'
            ? '#3e4761'
            : '#524056';
    ctx.fillRect(0, 0, 512, 512);

    // Soft tonal patches: resurfacing, oil stains, sun-faded areas
    for (let i = 0; i < 60; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const r = 20 + rand() * 80;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rand() < 0.6 ? 'rgba(18,20,28,0.22)' : 'rgba(140,146,160,0.10)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Fine aggregate
    for (let i = 0; i < 30000; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const v = 56 + Math.floor(rand() * 52);
      ctx.fillStyle = `rgba(${v},${v + 3},${v + 10},${0.35 + rand() * 0.45})`;
      ctx.fillRect(x, y, 0.8 + rand() * 1.4, 0.5 + rand() * 0.7);
    }

    // Tar-sealed cracks
    ctx.strokeStyle = 'rgba(14, 15, 20, 0.5)';
    ctx.lineWidth = 0.9;
    for (let i = 0; i < 22; i++) {
      let x = 70 + rand() * 372;
      let y = rand() * 512;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const steps = 5 + Math.floor(rand() * 8);
      for (let k = 0; k < steps; k++) {
        x += (rand() - 0.5) * 18;
        y += 5 + rand() * 13;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(22, 24, 34, 0.28)';
    ctx.fillRect(108, 0, 36, 512);
    ctx.fillRect(178, 0, 36, 512);
    ctx.fillRect(298, 0, 36, 512);
    ctx.fillRect(368, 0, 36, 512);

    // Concrete U-gutters
    ctx.fillStyle = theme === 'neon_storm' ? '#7a9ec2' : '#9aa3b2';
    ctx.fillRect(0, 0, 54, 512);
    ctx.fillRect(458, 0, 54, 512);

    ctx.fillStyle = '#2d3445';
    ctx.fillRect(7, 0, 36, 512);
    ctx.fillRect(469, 0, 36, 512);
    ctx.fillStyle = '#b0bacb';
    for (let y = 0; y < 512; y += 22) {
      ctx.fillRect(9, y, 32, 6);
      ctx.fillRect(471, y, 32, 6);
    }

    // Bright edge lines (glowing cyan on Stage 3+ for ultra-crisp visibility!)
    ctx.fillStyle = theme === 'neon_storm' ? '#66f7ff' : theme === 'overdrive' ? '#ffeb55' : '#ffffff';
    ctx.fillRect(56, 0, 12, 512);
    ctx.fillRect(444, 0, 12, 512);

    // Center line
    ctx.fillStyle = theme === 'cyber_dusk' ? '#ff4da6' : theme === 'neon_storm' ? '#ff2a85' : '#ffaa14';
    ctx.fillRect(249, 0, 14, 512);

    // Subtle ambient-occlusion darkening where asphalt meets the concrete gutters
    const aoL = ctx.createLinearGradient(54, 0, 96, 0);
    aoL.addColorStop(0, 'rgba(10, 12, 18, 0.38)');
    aoL.addColorStop(1, 'rgba(10, 12, 18, 0)');
    ctx.fillStyle = aoL;
    ctx.fillRect(54, 0, 42, 512);
    const aoR = ctx.createLinearGradient(458, 0, 416, 0);
    aoR.addColorStop(0, 'rgba(10, 12, 18, 0.38)');
    aoR.addColorStop(1, 'rgba(10, 12, 18, 0)');
    ctx.fillStyle = aoR;
    ctx.fillRect(416, 0, 42, 512);

    // Worn, speckled paint on every line
    ctx.fillStyle = 'rgba(60, 62, 72, 0.5)';
    for (const [x0, w] of [[56, 12], [444, 12], [249, 14]] as const) {
      for (let i = 0; i < 900; i++) ctx.fillRect(x0 + rand() * w, rand() * 512, 1.2, 0.8);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 16;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createRoadStencilTexture(text: string, color = '#f4f7ff', subtext?: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 512);

    ctx.fillStyle = color;
    ctx.globalAlpha = 0.85;
    ctx.font = '900 96px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, subtext ? 190 : 256);

    if (subtext) {
      ctx.font = '900 64px system-ui, sans-serif';
      ctx.fillText(subtext, 128, 340);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildRoadSurfaceAndMarkings(): void {
    const N = this.samples.length;
    const halfW = this.shoulderHalfWidth;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < N; i++) {
      const s = this.samples[i];
      const vCoord = s.distance / 12;

      const leftPt = s.center.clone().addScaledVector(s.right, -halfW);
      const rightPt = s.center.clone().addScaledVector(s.right, halfW);

      positions.push(leftPt.x, leftPt.y, leftPt.z);
      positions.push(rightPt.x, rightPt.y, rightPt.z);
      normals.push(s.up.x, s.up.y, s.up.z);
      normals.push(s.up.x, s.up.y, s.up.z);
      uvs.push(0, vCoord);
      uvs.push(1, vCoord);

      if (i < N - 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        // CCW facing +Y
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const roadNormal = createGrainNormalTexture(this.config.stageNumber * 13 + 1, 256, 64, 5);
    roadNormal.repeat.set(5, 5);
    roadNormal.anisotropy = 16;
    const roadRoughness = createRoadRoughnessTexture(this.config.stageNumber, this.config.theme);
    const roadMat = new THREE.MeshStandardMaterial({
      map: this.createJapaneseRoadTexture(),
      roughnessMap: roadRoughness,
      normalMap: roadNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 1.0,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const roadMesh = new THREE.Mesh(geo, roadMat);
    roadMesh.receiveShadow = true; // Truck-kun's shadow lands on the road only
    this.group.add(roadMesh);

    // Concrete roadbed underside deck
    const deckPos: number[] = [];
    const deckIdx: number[] = [];
    for (const side of [-1, 1]) {
      const base = deckPos.length / 3;
      for (let i = 0; i < N; i++) {
        const s = this.samples[i];
        const topEdge = s.center.clone().addScaledVector(s.right, side * (halfW + 0.15));
        const underEdge = topEdge.clone();
        underEdge.y -= 3.2;
        underEdge.addScaledVector(s.right, -side * 1.1);

        deckPos.push(topEdge.x, topEdge.y, topEdge.z);
        deckPos.push(underEdge.x, underEdge.y, underEdge.z);

        if (i < N - 1) {
          const a = base + i * 2;
          const b = base + i * 2 + 1;
          const c = base + (i + 1) * 2;
          const d = base + (i + 1) * 2 + 1;
          if (side === 1) deckIdx.push(a, b, c, b, d, c);
          else deckIdx.push(a, c, b, b, c, d);
        }
      }
    }
    const deckGeo = new THREE.BufferGeometry();
    deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    deckGeo.setIndex(deckIdx);
    deckGeo.computeVertexNormals();
    this.group.add(
      new THREE.Mesh(
        deckGeo,
        new THREE.MeshStandardMaterial({
          color: 0x7b8394,
          roughness: 0.85,
          flatShading: true,
          side: THREE.DoubleSide,
        })
      )
    );

    // Japanese asphalt stencils
    const stencilSpecs: Array<{ idx: number; text: string; sub?: string; color: string; lane: number }> = [
      { idx: START_SAMPLE_INDEX + 10, text: `ST${this.config.stageNumber}`, sub: 'GO!!', color: '#00f0ff', lane: 0 },
      { idx: 68, text: '減速', sub: 'SLOW', color: '#ffd24c', lane: 2.2 },
      { idx: 132, text: '急', sub: 'CURVE', color: '#ff5277', lane: -2.2 },
      { idx: 208, text: '危険', sub: 'CLIFF', color: '#ff2a55', lane: 0 },
      { idx: 288, text: '40', sub: 'DRIFT', color: '#f2f6ff', lane: -2.0 },
      { idx: 365, text: '渋谷', sub: 'GOAL', color: '#00f0ff', lane: 0 },
    ];

    for (const sp of stencilSpecs) {
      const s = this.samples[sp.idx];
      const mat = new THREE.MeshBasicMaterial({
        map: this.createRoadStencilTexture(sp.text, sp.color, sp.sub),
        transparent: true,
        depthWrite: false,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 6.6), mat);
      const pos = s.center.clone().addScaledVector(s.right, sp.lane);
      plane.position.set(pos.x, pos.y + 0.08, pos.z);
      const basis = new THREE.Matrix4().makeBasis(s.right, s.up, s.tangent.clone().negate());
      plane.quaternion.setFromRotationMatrix(basis);
      plane.rotateX(-Math.PI / 2);
      this.group.add(plane);
    }

    // Final crosswalks right before checkpoint portal (single InstancedMesh)
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });
    const stripeGeo = new THREE.PlaneGeometry(0.68, 4.2);
    const stripeMatrices: THREE.Matrix4[] = [];
    const cwDummy = new THREE.Object3D();
    const cwBasis = new THREE.Matrix4();
    const cwLocalX = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    for (const idx of [405, 424, 442]) {
      const s = this.samples[idx];
      const count = Math.max(3, Math.floor(this.roadHalfWidth / 1.4));
      cwBasis.makeBasis(s.right, s.up, s.tangent.clone().negate());
      for (let k = -count; k <= count; k++) {
        cwDummy.position.copy(s.center).addScaledVector(s.right, k * 1.2);
        cwDummy.position.y += 0.06;
        cwDummy.quaternion.setFromRotationMatrix(cwBasis);
        cwDummy.updateMatrix();
        stripeMatrices.push(cwDummy.matrix.clone().multiply(cwLocalX));
      }
    }
    if (stripeMatrices.length > 0) {
      const cwInst = new THREE.InstancedMesh(stripeGeo, stripeMat, stripeMatrices.length);
      stripeMatrices.forEach((m, i) => cwInst.setMatrixAt(i, m));
      cwInst.computeBoundingSphere();
      this.group.add(cwInst);
    }
  }

  private createChevronSignTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffd500';
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#111111';
    ctx.beginPath();
    ctx.moveTo(45, 22);
    ctx.lineTo(135, 22);
    ctx.lineTo(215, 96);
    ctx.lineTo(135, 170);
    ctx.lineTo(45, 170);
    ctx.lineTo(125, 96);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 246, 182);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildCliffWallsAndGuardrails(): void {
    const N = this.samples.length;

    const railMat = new THREE.MeshStandardMaterial({
      color: 0xdfe3e6,
      metalness: 0.85,
      roughness: 0.32,
      side: THREE.DoubleSide,
    });
    // W-beam cross-section: [inward offset toward the road, height]
    const wBeam: Array<[number, number]> = [
      [0, 0.44], [0.05, 0.47], [0.085, 0.53], [0.085, 0.58], [0.03, 0.64], [0.03, 0.69],
      [0.085, 0.75], [0.085, 0.8], [0.05, 0.86], [0, 0.9],
    ];
    const copingPos: number[] = [];
    const copingIdx: number[] = [];
    const stoneTex = createStoneWallTexture();
    const stoneNormal = heightCanvasToNormalMap(stoneTex.image as HTMLCanvasElement, 4);
    const cliffMat = new THREE.MeshLambertMaterial({
      map: stoneTex,
      normalMap: stoneNormal,
      normalScale: new THREE.Vector2(1.2, 1.2),
      color: this.config.theme === 'cyber_dusk' ? 0xb0a8bf : 0xc9c6bd,
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    const hazardMat = new THREE.MeshBasicMaterial({ map: this.createChevronSignTexture() });
    const dangerStripeMat = new THREE.MeshBasicMaterial({ color: 0xff2244, side: THREE.DoubleSide });
    const dangerWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

    const railPos: number[] = [];
    const railIdx: number[] = [];
    const cliffPos: number[] = [];
    const cliffUv: number[] = [];
    const cliffIdx: number[] = [];

    const addQuad = (
      arrPos: number[],
      arrIdx: number[],
      p0: THREE.Vector3,
      p1: THREE.Vector3,
      p2: THREE.Vector3,
      p3: THREE.Vector3
    ) => {
      const base = arrPos.length / 3;
      arrPos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
      arrIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };

    const openCliffRedMarkers: THREE.Matrix4[] = [];
    const openCliffWhiteMarkers: THREE.Matrix4[] = [];
    const gutterMatrices: THREE.Matrix4[] = [];
    const chevronMatrices: THREE.Matrix4[] = [];
    const postMatrices: THREE.Matrix4[] = [];
    const reflectorMatrices: THREE.Matrix4[] = [];

    const dummy = new THREE.Object3D();
    const flatDummy = new THREE.Object3D();
    flatDummy.rotation.order = 'YXZ';

    for (let i = 0; i < N - 1; i++) {
      const s0 = this.samples[i];
      const s1 = this.samples[i + 1];

      for (const side of [-1, 1] as const) {
        const b0 = side === -1 ? s0.leftBarrier : s0.rightBarrier;
        const b1 = side === -1 ? s1.leftBarrier : s1.rightBarrier;
        const offset = side * (this.shoulderHalfWidth + 0.12);

        const e0 = s0.center.clone().addScaledVector(s0.right, offset);
        const e1 = s1.center.clone().addScaledVector(s1.right, offset);

        if (b0 === 'guardrail' && b1 === 'guardrail') {
          const in0 = s0.right.clone().multiplyScalar(-side);
          const in1 = s1.right.clone().multiplyScalar(-side);
          for (let k = 0; k < wBeam.length - 1; k++) {
            const [o0, h0] = wBeam[k];
            const [o1, h1] = wBeam[k + 1];
            addQuad(
              railPos,
              railIdx,
              e0.clone().addScaledVector(in0, o0).add(new THREE.Vector3(0, h0, 0)),
              e0.clone().addScaledVector(in0, o1).add(new THREE.Vector3(0, h1, 0)),
              e1.clone().addScaledVector(in1, o0).add(new THREE.Vector3(0, h0, 0)),
              e1.clone().addScaledVector(in1, o1).add(new THREE.Vector3(0, h1, 0))
            );
          }

          if (i % 3 === 0) {
            dummy.position.set(e0.x, e0.y + 0.45, e0.z);
            dummy.rotation.set(0, Math.atan2(s0.tangent.x, s0.tangent.z), 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            postMatrices.push(dummy.matrix.clone());
            if (i % 6 === 0) {
              const rp = e0.clone().addScaledVector(s0.right, -side * 0.12);
              dummy.position.set(rp.x, rp.y + 1.02, rp.z);
              dummy.rotation.set(0, Math.atan2(-s0.tangent.x, -s0.tangent.z), 0);
              dummy.updateMatrix();
              reflectorMatrices.push(dummy.matrix.clone());
            }
          }
        } else if (b0 === 'cliff_wall' && b1 === 'cliff_wall') {
          const top0 = e0
            .clone()
            .addScaledVector(s0.right, side * 3.8)
            .add(new THREE.Vector3(0, this.cliffWallHeight(i), 0));
          const top1 = e1
            .clone()
            .addScaledVector(s1.right, side * 3.8)
            .add(new THREE.Vector3(0, this.cliffWallHeight(i + 1), 0));
          addQuad(
            cliffPos,
            cliffIdx,
            e0.clone().add(new THREE.Vector3(0, -0.4, 0)),
            top0,
            e1.clone().add(new THREE.Vector3(0, -0.4, 0)),
            top1
          );
          const u0 = s0.distance / 4;
          const u1 = s1.distance / 4;
          const h0 = e0.distanceTo(top0) / 4;
          const h1 = e1.distanceTo(top1) / 4;
          cliffUv.push(u0, 0, u0, h0, u1, 0, u1, h1);
          const out0 = s0.right.clone().multiplyScalar(side);
          const out1 = s1.right.clone().multiplyScalar(side);
          const lip0 = top0.clone().addScaledVector(out0, -0.18);
          const lip1 = top1.clone().addScaledVector(out1, -0.18);
          addQuad(copingPos, copingIdx, lip0.clone().add(new THREE.Vector3(0, -0.55, 0)), lip0, lip1.clone().add(new THREE.Vector3(0, -0.55, 0)), lip1);
          addQuad(copingPos, copingIdx, lip0, lip0.clone().addScaledVector(out0, 1.0), lip1, lip1.clone().addScaledVector(out1, 1.0));
        } else if (b0 === 'open_cliff') {
          const p = s0.center.clone().addScaledVector(s0.right, side * (this.shoulderHalfWidth - 0.32));
          flatDummy.position.set(p.x, p.y + 0.08, p.z);
          flatDummy.rotation.set(-Math.PI / 2, Math.atan2(s0.tangent.x, s0.tangent.z), 0);
          flatDummy.updateMatrix();
          if (i % 2 === 0) openCliffRedMarkers.push(flatDummy.matrix.clone());
          else openCliffWhiteMarkers.push(flatDummy.matrix.clone());

          if (i % 8 === 0 && Math.abs(s0.curvature) > 0.006) {
            const sp = s0.center.clone().addScaledVector(s0.right, side * (this.shoulderHalfWidth + 0.75));
            dummy.position.set(sp.x, sp.y + 1.85, sp.z);
            dummy.rotation.set(0, Math.atan2(-s0.tangent.x, -s0.tangent.z), 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            chevronMatrices.push(dummy.matrix.clone());
          }
        }
      }

      if (Math.abs(s0.curvature) > 0.0075 && i % 2 === 0) {
        const innerSide = s0.curvature > 0 ? 1 : -1;
        const p = s0.center.clone().addScaledVector(s0.right, innerSide * (this.roadHalfWidth - 0.55));
        flatDummy.position.set(p.x, p.y + 0.07, p.z);
        flatDummy.rotation.set(-Math.PI / 2, Math.atan2(s0.tangent.x, s0.tangent.z), 0);
        flatDummy.updateMatrix();
        gutterMatrices.push(flatDummy.matrix.clone());
      }
    }

    if (railPos.length > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(railPos, 3));
      g.setIndex(railIdx);
      g.computeVertexNormals();
      this.group.add(new THREE.Mesh(g, railMat));
    }

    if (cliffPos.length > 0) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(cliffPos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(cliffUv, 2));
      // Rock strata and moss: per-vertex brightness/tint variation on the base colour.
      const cols: number[] = [];
      for (let k = 0; k < cliffPos.length; k += 3) {
        const x = cliffPos[k];
        const y = cliffPos[k + 1];
        const z = cliffPos[k + 2];
        const n = Math.sin(y * 0.85 + x * 0.07) * 0.5 + Math.sin(z * 0.11 + y * 0.3) * 0.5;
        const v = 0.9 + n * 0.08;
        const moss = Math.max(0, Math.sin(x * 0.05 + z * 0.04)) * 0.14;
        cols.push(v - moss, v + moss * 0.6, v - moss);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      g.setIndex(cliffIdx);
      g.computeVertexNormals();
      const cliffMesh = new THREE.Mesh(g, cliffMat);
      if (copingPos.length > 0) {
        const cg = new THREE.BufferGeometry();
        cg.setAttribute('position', new THREE.Float32BufferAttribute(copingPos, 3));
        cg.setIndex(copingIdx);
        cg.computeVertexNormals();
        this.group.add(new THREE.Mesh(cg, new THREE.MeshLambertMaterial({ color: 0xa9a69c, side: THREE.DoubleSide })));
      }
      this.group.add(cliffMesh);
    }

    if (postMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.06, 0.06, 0.95, 10),
        new THREE.MeshStandardMaterial({ color: 0x677287, metalness: 0.5 }),
        postMatrices.length
      );
      postMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
    }

    if (reflectorMatrices.length > 0) {
      const g = new THREE.CircleGeometry(0.075, 14);
      const inst = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffa41c, side: THREE.DoubleSide }), reflectorMatrices.length);
      reflectorMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
      const stem = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.02, 0.16, 6), new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.7, roughness: 0.4 }), reflectorMatrices.length);
      const tmpM = new THREE.Matrix4();
      const off = new THREE.Matrix4().makeTranslation(0, -0.1, 0);
      reflectorMatrices.forEach((m, i) => stem.setMatrixAt(i, tmpM.multiplyMatrices(m, off)));
      this.group.add(stem);
    }

    if (openCliffRedMarkers.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(0.75, 2.2),
        dangerStripeMat,
        openCliffRedMarkers.length
      );
      openCliffRedMarkers.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
    }

    if (openCliffWhiteMarkers.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(0.75, 2.2),
        dangerWhiteMat,
        openCliffWhiteMarkers.length
      );
      openCliffWhiteMarkers.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
    }

    if (chevronMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1.75, 1.25, 0.16),
        hazardMat,
        chevronMatrices.length
      );
      chevronMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
    }

    if (gutterMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(0.85, 2.4),
        new THREE.MeshBasicMaterial({
          color: 0x00f0ff,
          transparent: true,
          opacity: 0.58,
          side: THREE.DoubleSide,
        }),
        gutterMatrices.length
      );
      gutterMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
    }
  }

  /**
   * Stage 2+ Rage-Bait "COMMUNITY NOTE" Roadblock Chicanes!
   * Placed on the safe inside lane right before sharp corners so you either swerve or get bumped toward the cliff!
   */
  private buildTrollRoadBlockers(): void {
    const blockerIndices =
      this.config.stageNumber === 2 ? [76, 162, 244, 326] : [58, 118, 178, 236, 294, 344];

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff6a00';
    ctx.fillRect(0, 0, 512, 192);
    // Diagonal warning stripes
    ctx.fillStyle = '#ffffff';
    for (let x = -192; x < 580; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 28, 0);
      ctx.lineTo(x + 92, 192);
      ctx.lineTo(x + 64, 192);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(14, 18, 32, 0.9)';
    ctx.fillRect(24, 46, 464, 100);
    ctx.fillStyle = '#ffd13b';
    ctx.font = '900 40px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('COMMUNITY NOTE', 256, 94);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('READERS ADDED CONTEXT: SWERVE!', 256, 132);

    const signTex = new THREE.CanvasTexture(canvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const barrierMat = new THREE.MeshBasicMaterial({ map: signTex });
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xff5500, roughness: 0.5 });

    blockerIndices.forEach((idx, k) => {
      const s = this.samples[idx];
      const side: -1 | 1 = k % 2 === 0 ? 1 : -1;
      const lat = side * (this.roadHalfWidth * 0.42);
      const pos = s.center.clone().addScaledVector(s.right, lat);

      const g = new THREE.Group();
      g.position.copy(pos);
      g.lookAt(pos.x - s.tangent.x * 10, pos.y, pos.z - s.tangent.z * 10);

      const board = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.35, 0.45), barrierMat);
      board.position.y = 0.85;
      const coneL = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.95, 8), coneMat);
      coneL.position.set(-1.95, 0.48, 0.35);
      const coneR = new THREE.Mesh(new THREE.ConeGeometry(0.35, 0.95, 8), coneMat);
      coneR.position.set(1.95, 0.48, 0.35);

      g.add(board, coneL, coneR);
      this.group.add(g);

      this.blockers.push({ position: pos, radius: 2.15, side });
    });
  }

  private buildJapaneseRoadFurniture(): void {
    const N = this.samples.length;

    const poleGeo = new THREE.CylinderGeometry(0.1, 0.14, 7.6, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x525d73, metalness: 0.45 });
    const armGeo = new THREE.BoxGeometry(2.5, 0.12, 0.12);
    const bulbGeo = new THREE.BoxGeometry(0.8, 0.2, 0.42);
    const bulbMat = new THREE.MeshBasicMaterial({
      color: this.config.theme === 'neon_storm' ? 0x6bf7ff : 0xffd27a,
    });

    const poleMats: THREE.Matrix4[] = [];
    const armMats: THREE.Matrix4[] = [];
    const bulbMats: THREE.Matrix4[] = [];
    const poolMats: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    const poolBasis = new THREE.Matrix4();
    const poolRotX = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

    for (let i = 6; i < N - 6; i += 14) {
      const s = this.samples[i];
      const side: -1 | 1 = s.leftBarrier === 'open_cliff' ? 1 : -1;
      const base = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 0.85));
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);

      dummy.position.set(base.x, base.y + 3.8, base.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleMats.push(dummy.matrix.clone());

      const armPos = base.clone().addScaledVector(s.right, -side * 1.15);
      dummy.position.set(armPos.x, base.y + 7.4, armPos.z);
      dummy.updateMatrix();
      armMats.push(dummy.matrix.clone());

      const bulbPos = base.clone().addScaledVector(s.right, -side * 2.15);
      dummy.position.set(bulbPos.x, base.y + 7.25, bulbPos.z);
      dummy.updateMatrix();
      bulbMats.push(dummy.matrix.clone());

      // Ground light-pool right under the lamp (zero dynamic PointLights!)
      const poolPos = s.center.clone().addScaledVector(s.right, side * (this.roadHalfWidth * 0.48));
      poolBasis.makeBasis(s.right, s.up, s.tangent.clone().negate());
      dummy.position.set(poolPos.x, poolPos.y + 0.05, poolPos.z);
      dummy.quaternion.setFromRotationMatrix(poolBasis);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poolMats.push(dummy.matrix.clone().multiply(poolRotX));
    }

    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, poleMats.length);
    poleMats.forEach((m, i) => poleInst.setMatrixAt(i, m));
    this.group.add(poleInst);

    const armInst = new THREE.InstancedMesh(armGeo, poleMat, armMats.length);
    armMats.forEach((m, i) => armInst.setMatrixAt(i, m));
    this.group.add(armInst);

    const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbMats.length);
    bulbMats.forEach((m, i) => bulbInst.setMatrixAt(i, m));
    this.group.add(bulbInst);

    if (poolMats.length > 0) {
      const poolOpacity = this.config.theme === 'sunset' ? 0.14 : 0.34;
      const poolMat = new THREE.MeshBasicMaterial({
        map: createLightPoolTexture(),
        color: this.config.theme === 'neon_storm' ? 0x6bf7ff : 0xffcc6e,
        transparent: true,
        opacity: poolOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const poolInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(11.5, 13.5), poolMat, poolMats.length);
      poolMats.forEach((m, i) => poolInst.setMatrixAt(i, m));
      poolInst.computeBoundingSphere();
      this.group.add(poolInst);
    }

    // Orange Convex Hairpin Mirrors
    const mirrorPostMat = new THREE.MeshStandardMaterial({ color: 0xffaa00, roughness: 0.4 });
    const mirrorGlassMat = new THREE.MeshStandardMaterial({ color: 0xdceeff, metalness: 0.9, roughness: 0.1 });
    for (const idx of [88, 175, 258, 336]) {
      const s = this.samples[idx];
      const side: -1 | 1 = s.curvature > 0 ? -1 : 1;
      const p = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 0.7));
      const mGroup = new THREE.Group();
      mGroup.position.copy(p);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.6, 8), mirrorPostMat);
      post.position.y = 1.8;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.12, 16), mirrorPostMat);
      rim.position.y = 3.5;
      rim.rotation.x = Math.PI / 2;
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.14, 16), mirrorGlassMat);
      glass.position.y = 3.5;
      glass.rotation.x = Math.PI / 2;
      mGroup.lookAt(s.center.x, p.y, s.center.z);
      mGroup.add(post, rim, glass);
      this.group.add(mGroup);
    }

  }

  private buildTimelinePersonalityProps(): void {
    const cfg = this.config;
    const isFinalStage = cfg.stageNumber >= MAX_STAGES;
    const nextStageLabel =
      cfg.stageNumber === 1
        ? 'SECOND STAGE'
        : cfg.stageNumber === 2
          ? 'THIRD STAGE'
          : 'FINAL STAGE';

    this.addOverheadGantry(
      this.samples[START_SAMPLE_INDEX + 4],
      `${cfg.stageLabel} // ${cfg.stageTitle}`,
      isFinalStage
        ? `STAGE 4 OF 4  •  x${cfg.scoreMultiplier.toFixed(1)} SCORE  •  REACH GRAND FINISH!`
        : `STAGE ${cfg.stageNumber} OF ${MAX_STAGES}  •  x${cfg.scoreMultiplier.toFixed(1)} SCORE  •  REACH CHECKPOINT!`,
      '#00e5ff',
      '#0b132b'
    );

    this.addOverheadGantry(
      this.samples[145],
      `← ${cfg.sectorNames[1]}  |  ${cfg.sectorNames[2]} ↓`,
      cfg.doubleOpenCliffs
        ? 'WARNING: ZERO GUARDRAILS ON BOTH SIDES!'
        : 'CAUTION: NO GUARDRAILS ON OUTER CLIFFS  •  40 KM/H',
      '#ffffff',
      '#0c5c34'
    );

    this.addToriiGate(this.samples[332]);
    this.addCheckpointPortalGate(this.samples[this.samples.length - 6], isFinalStage ? null : nextStageLabel);

    // Stage-escalating rage-bait billboards!!
    const billboards =
      cfg.stageNumber === 1
        ? [
            { idx: 48, side: 1 as const, headline: 'TRENDING NOW', sub: '#TruckKun  •  24.8K Posts', accent: '#00e5ff' },
            { idx: 112, side: 1 as const, headline: 'RATIO ZONE AHEAD', sub: 'HIGH RISK CLIFF DRIFT ->', accent: '#ff2a85' },
            { idx: 215, side: -1 as const, headline: 'KING STANKY EXPRESS', sub: 'SAME-SECOND ISEKAI DELIVERY', accent: '#ffd13b' },
            { idx: 295, side: 1 as const, headline: 'TOUCH GRASS 200M', sub: 'OR DRIFT INTO ANOTHER WORLD', accent: '#2dff88' },
            { idx: 382, side: -1 as const, headline: 'SHIBUYA FOR YOU', sub: 'CHECKPOINT PORTAL AHEAD!!', accent: '#ff2a85' },
          ]
        : cfg.stageNumber === 2
          ? [
              { idx: 44, side: 1 as const, headline: 'WELCOME TO SECOND STAGE', sub: 'HOPE YOU BROUGHT GRIP', accent: '#ff2a85' },
              { idx: 108, side: -1 as const, headline: 'DEFINITELY A GUARDRAIL', sub: '(THERE IS NO GUARDRAIL)', accent: '#ffd13b' },
              { idx: 196, side: 1 as const, headline: 'DON\'T LIFT, COWARD', sub: 'HOLD GAS ON THE CLIFF ->', accent: '#00e5ff' },
              { idx: 282, side: -1 as const, headline: 'SKILL ISSUE HAIRPIN', sub: '92% OF DRIVERS DIE HERE', accent: '#ff2a55' },
              { idx: 378, side: 1 as const, headline: 'THIRD STAGE AHEAD', sub: 'SURVIVE THE CROSSWALK!', accent: '#2dff88' },
            ]
          : [
              { idx: 42, side: 1 as const, headline: 'YOU ARE SHADOWBANNED', sub: 'ZERO GUARDRAILS ENABLED', accent: '#ff2a55' },
              { idx: 120, side: -1 as const, headline: 'POST YOUR WIPEOUT', sub: 'WE KNOW YOU\'RE FALLING', accent: '#ffd13b' },
              { idx: 210, side: 1 as const, headline: 'RATIO + L + FELL OFF', sub: 'STAY ON THE ASPHALT!!', accent: '#00e5ff' },
              { idx: 310, side: -1 as const, headline: 'PURE EUROBEAT COPE', sub: 'KEEP DRIFTING!!', accent: '#ff2a85' },
            ];

    for (const b of billboards) {
      this.addBillboard(this.samples[b.idx], b.side, b.headline, b.sub, b.accent);
    }
  }

  private addOverheadGantry(s: TrackSample, title: string, subtitle: string, accent: string, bg: string): void {
    const g = new THREE.Group();
    g.position.copy(s.center);
    g.lookAt(s.center.x + s.tangent.x, s.center.y, s.center.z + s.tangent.z);

    const span = this.shoulderHalfWidth + 0.9;
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x455066, metalness: 0.6, roughness: 0.35 });
    const leftP = new THREE.Mesh(new THREE.BoxGeometry(0.75, 8.6, 0.75), pillarMat);
    leftP.position.set(-span, 4.3, 0);
    leftP.castShadow = true;
    const rightP = new THREE.Mesh(new THREE.BoxGeometry(0.75, 8.6, 0.75), pillarMat);
    rightP.position.set(span, 4.3, 0);
    rightP.castShadow = true;

    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 192);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 1008, 176);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 50px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 512, 88);

    ctx.fillStyle = accent;
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText(subtitle, 512, 146);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(span * 2 + 1.1, 2.7, 0.55),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    sign.position.set(0, 7.8, 0);
    sign.castShadow = true;

    g.add(leftP, rightP, sign);
    this.group.add(g);
  }

  private addBillboard(s: TrackSample, side: -1 | 1, headline: string, sub: string, accent: string): void {
    const g = new THREE.Group();
    const pos = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 4.3));
    g.position.set(pos.x, pos.y + 3.2, pos.z);
    g.lookAt(s.center.x - s.tangent.x * 18, pos.y + 3.2, s.center.z - s.tangent.z * 18);

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0d1122';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 12;
    ctx.strokeRect(8, 8, 496, 240);

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(46, 52, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#9aa8c7';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText('@mt_timeline • promoted', 76, 60);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 38px system-ui, sans-serif';
    ctx.fillText(headline, 28, 142);

    ctx.fillStyle = accent;
    ctx.font = 'bold 25px system-ui, sans-serif';
    ctx.fillText(sub, 28, 200);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 3.6, 0.35),
      new THREE.MeshBasicMaterial({ map: tex })
    );
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 5.5, 0.45),
      new THREE.MeshStandardMaterial({ color: 0x30384a })
    );
    leg.position.y = -4.2;

    g.add(board, leg);
    this.group.add(g);
  }

  private addToriiGate(s: TrackSample): void {
    const g = new THREE.Group();
    g.position.copy(s.center);
    g.lookAt(s.center.x + s.tangent.x, s.center.y, s.center.z + s.tangent.z);

    const span = this.shoulderHalfWidth + 1.1;
    const redMat = new THREE.MeshStandardMaterial({
      color: 0xd92626,
      emissive: 0x450808,
      roughness: 0.45,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1a22, roughness: 0.7 });

    const leftCol = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 10.5, 10), redMat);
    leftCol.position.set(-span, 5.2, 0);
    leftCol.castShadow = true;
    const rightCol = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 10.5, 10), redMat);
    rightCol.position.set(span, 5.2, 0);
    rightCol.castShadow = true;

    const topBeam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 5.2, 1.0, 1.3), redMat);
    topBeam.position.set(0, 10.5, 0);
    topBeam.castShadow = true;
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 6.0, 0.4, 1.5), darkMat);
    topCap.position.set(0, 11.15, 0);
    const midBeam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 2.4, 0.7, 0.75), redMat);
    midBeam.position.set(0, 8.4, 0);
    midBeam.castShadow = true;

    g.add(leftCol, rightCol, topBeam, topCap, midBeam);
    this.group.add(g);
  }

  private addCheckpointPortalGate(s: TrackSample, nextStageLabel: string | null): void {
    const g = new THREE.Group();
    g.position.copy(s.center);
    g.lookAt(s.center.x + s.tangent.x, s.center.y, s.center.z + s.tangent.z);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(8.2, 0.65, 14, 42),
      new THREE.MeshBasicMaterial({ color: nextStageLabel ? 0x00f0ff : 0xffd13b })
    );
    ring.position.y = 4.2;
    const innerRing = new THREE.Mesh(
      new THREE.TorusGeometry(6.9, 0.35, 12, 36),
      new THREE.MeshBasicMaterial({ color: 0xff2a85 })
    );
    innerRing.position.y = 4.2;

    const curtain = new THREE.Mesh(
      new THREE.CircleGeometry(6.8, 32),
      new THREE.MeshBasicMaterial({
        color: nextStageLabel ? 0x62d9ff : 0xffe066,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
      })
    );
    curtain.position.y = 4.2;

    g.add(ring, innerRing, curtain);
    this.group.add(g);
    this.addOverheadGantry(
      s,
      nextStageLabel ? `✦ CHECKPOINT → ${nextStageLabel} ✦` : '🏆 GRAND FINISH PORTAL 🏆',
      nextStageLabel ? 'TIME EXTENDED + HIGHER MULTIPLIER!!' : 'CROSS TO BEAT ALL 4 STAGES!!',
      '#ffd13b',
      '#150826'
    );
  }

  private createSkyDome(): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 512);

    if (this.config.theme === 'sunset') {
      grad.addColorStop(0.0, '#5f8fcf');
      grad.addColorStop(0.32, '#8fb4e0');
      grad.addColorStop(0.52, '#cfdff0');
      grad.addColorStop(0.62, '#eef3f6');
      grad.addColorStop(0.7, '#dfe7ea');
      grad.addColorStop(1.0, '#9fb3ad');
    } else if (this.config.theme === 'cyber_dusk') {
      grad.addColorStop(0.0, '#22185c');
      grad.addColorStop(0.32, '#5e2a8c');
      grad.addColorStop(0.52, '#d43d8a');
      grad.addColorStop(0.62, '#ff6e7f');
      grad.addColorStop(0.70, '#ffbe76');
      grad.addColorStop(1.0, '#3e2c59');
    } else if (this.config.theme === 'neon_storm') {
      // Bright electric storm-indigo sky (super visible, NOT pitch black!)
      grad.addColorStop(0.0, '#142454');
      grad.addColorStop(0.35, '#254a8a');
      grad.addColorStop(0.55, '#3b7bb8');
      grad.addColorStop(0.65, '#68d4ff');
      grad.addColorStop(0.72, '#ff66b2');
      grad.addColorStop(1.0, '#253559');
    } else {
      // Overdrive Crimson/Gold Vaporwave
      grad.addColorStop(0.0, '#3a114d');
      grad.addColorStop(0.35, '#8f1d59');
      grad.addColorStop(0.56, '#ff4757');
      grad.addColorStop(0.68, '#ffd32a');
      grad.addColorStop(1.0, '#472042');
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 512);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(980, 28, 20),
      new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false })
    );
    dome.position.set(80, 40, 160);
    return dome;
  }

  private createBuildingFacadeTexture(accentHex: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1c2133';
    ctx.fillRect(0, 0, 256, 512);

    for (let y = 24; y < 480; y += 34) {
      for (let x = 18; x < 236; x += 36) {
        const lit = (x * 7 + y * 13) % 5 !== 0;
        ctx.fillStyle = lit ? ((x + y) % 3 === 0 ? '#ffe8a3' : '#9ee7ff') : '#21273b';
        ctx.fillRect(x, y, 22, 18);
      }
    }

    ctx.fillStyle = `#${accentHex.toString(16).padStart(6, '0')}`;
    ctx.fillRect(0, 0, 256, 18);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildMountainValleyAndCityBelow(): void {
    this.skyDome = this.createSkyDome();
    this.group.add(this.skyDome);

    const floorColor =
      this.config.theme === 'sunset'
        ? 0x3d5a34
        : this.config.theme === 'cyber_dusk'
          ? 0x2d2445
          : this.config.theme === 'neon_storm'
            ? 0x1d344d
            : 0x3b1f33;

    void floorColor;
    const pal = this.palette();
    const floorGeo = new THREE.PlaneGeometry(2600, 2600, 56, 56);
    floorGeo.rotateX(-Math.PI / 2);
    floorGeo.translate(80, 0, 160);
    const fp = floorGeo.attributes.position as THREE.BufferAttribute;
    const fcols: number[] = [];
    const cA = new THREE.Color(pal.valley);
    const cB = new THREE.Color(pal.forestFloor);
    const tmpC = new THREE.Color();
    for (let v = 0; v < fp.count; v++) {
      const x = fp.getX(v);
      const z = fp.getZ(v);
      fp.setY(v, this.floorHeight(x, z));
      const n = fbm2(x * 0.01, z * 0.01, 3, 41) * 0.5 + 0.5;
      tmpC.copy(cA).lerp(cB, n);
      fcols.push(tmpC.r, tmpC.g, tmpC.b);
    }
    floorGeo.setAttribute('color', new THREE.Float32BufferAttribute(fcols, 3));
    floorGeo.computeVertexNormals();
    this.group.add(new THREE.Mesh(floorGeo, new THREE.MeshLambertMaterial({ vertexColors: true })));

    const waveNormal = createWaveNormalTexture();
    waveNormal.repeat.set(40, 40);
    const bay = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 900),
      new THREE.MeshStandardMaterial({
        color: this.config.theme === 'neon_storm' ? 0x2678b8 : 0x3b6ea5,
        emissive: 0x2b3e5e,
        normalMap: waveNormal,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.16,
        metalness: 0.58,
      })
    );
    bay.rotation.x = -Math.PI / 2;
    bay.position.set(-220, -34.2, 260);
    bay.onBeforeRender = () => {
      const t = performance.now() * 0.00018;
      waveNormal.offset.set(t % 1, (t * 0.65) % 1);
    };
    this.group.add(bay);

    const neonColors = [0xff2a85, 0x00e5ff, 0xffd13b, 0x9b5dff, 0x2dff88];
    const facadeMats = neonColors.map(
      (c) => {
        const tex = this.createBuildingFacadeTexture(c);
        return new THREE.MeshStandardMaterial({
          map: tex,
          emissiveMap: tex,
          emissive: 0xffffff,
          emissiveIntensity: 0.55,
          roughness: 0.6,
        });
      }
    );

    const endCenter = this.samples[this.samples.length - 1].center;
    const cx = endCenter.x;

    const cityBlocks: Array<[number, number, number, number, number, number]> = [
      [cx - 32, -2, 336, 18, 48, 22],
      [cx - 34, -2, 380, 22, 62, 24],
      [cx - 33, -2, 428, 20, 54, 24],
      [cx + 32, -2, 336, 20, 56, 22],
      [cx + 34, -2, 384, 24, 70, 26],
      [cx + 32, -2, 430, 20, 48, 24],
      [-185, -35, 250, 34, 88, 34],
      [-220, -35, 340, 42, 110, 42],
      [215, -35, 320, 38, 95, 38],
      [255, -35, 220, 32, 82, 32],
      [-195, -35, 110, 36, 75, 36],
      [240, -35, -30, 44, 72, 44],
    ];

    const isClearOfRoad = (bx: number, bz: number, halfFootprint: number): boolean => {
      const minClearanceSq = Math.pow(halfFootprint + this.shoulderHalfWidth + 8, 2);
      for (let i = 0; i < this.samples.length; i += 2) {
        const c = this.samples[i].center;
        const dx = bx - c.x;
        const dz = bz - c.z;
        if (dx * dx + dz * dz < minClearanceSq) return false;
      }
      return true;
    };

    cityBlocks.forEach(([x, yBase, z, w, h, d], idx) => {
      if (!isClearOfRoad(x, z, Math.max(w, d) * 0.55)) return;

      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), facadeMats[idx % facadeMats.length]);
      b.position.set(x, yBase + h / 2, z);
      this.group.add(b);

      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(w + 0.6, 1.4, d + 0.6),
        new THREE.MeshBasicMaterial({ color: neonColors[idx % neonColors.length] })
      );
      trim.position.set(x, yBase + h - 0.8, z);
      this.group.add(trim);
    });

    this.buildMountainRange();

    const sunColor =
      this.config.theme === 'neon_storm' ? 0x8ef7ff : this.config.theme === 'overdrive' ? 0xff4757 : 0xfff6e0;
    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(44, 24, 24),
      new THREE.MeshBasicMaterial({ color: sunColor, fog: false })
    );
    // Align visible sun & halo with SUN_DIRECTION so specular glints point toward the sun
    sun.position.set(80, 40, 160).addScaledVector(SUN_DIRECTION, 800);
    this.group.add(sun);

    // Low mist drifting through the valley
    const mistColor =
      this.config.theme === 'cyber_dusk' ? 0xe6c3dd : this.config.theme === 'overdrive' ? 0xf0b8a8 : this.config.theme === 'neon_storm' ? 0xbcd6ea : 0xf2f6f8;
    const mistTex = createValleyMistTexture(this.config.stageNumber);
    mistTex.wrapS = THREE.RepeatWrapping;
    mistTex.wrapT = THREE.RepeatWrapping;
    mistTex.repeat.set(3, 3);
    [
      { y: -24, op: 0.28, speed: 0.004 },
      { y: -12, op: 0.16, speed: -0.006 },
    ].forEach((layer) => {
      const tex = mistTex.clone();
      tex.needsUpdate = true;
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(1900, 1900),
        new THREE.MeshBasicMaterial({ map: tex, color: mistColor, transparent: true, opacity: layer.op, depthWrite: false })
      );
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(80, layer.y, 160);
      plane.renderOrder = 2;
      plane.onBeforeRender = () => {
        tex.offset.x = (performance.now() * 0.001 * layer.speed) % 1;
      };
      this.group.add(plane);
    });

    // Soft atmospheric halo around the sun
    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = 256;
    haloCanvas.height = 256;
    const hctx = haloCanvas.getContext('2d')!;
    const hg = hctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    hg.addColorStop(0, 'rgba(255,255,255,0.85)');
    hg.addColorStop(0.18, 'rgba(255,255,255,0.35)');
    hg.addColorStop(0.5, 'rgba(255,255,255,0.08)');
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    hctx.fillStyle = hg;
    hctx.fillRect(0, 0, 256, 256);
    const haloTex = new THREE.CanvasTexture(haloCanvas);
    haloTex.colorSpace = THREE.SRGBColorSpace;
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: haloTex,
        color: sunColor,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    halo.scale.set(420, 420, 1);
    halo.position.copy(sun.position);
    this.group.add(halo);

    const cloudTint =
      this.config.theme === 'neon_storm' ? 0x99d6ff : this.config.theme === 'sunset' ? 0xffffff : 0xffd7c4;
    const cloudSpots = [
      [-140, 210, 420, 230],
      [280, 195, 360, 260],
      [60, 235, 580, 320],
      [-260, 180, 120, 200],
      [340, 220, -140, 240],
      [-40, 250, 760, 360],
    ];
    cloudSpots.forEach(([x, y, z, w], k) => {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: createCloudTexture(900 + k * 17),
          color: cloudTint,
          transparent: true,
          opacity: 0.8,
          depthWrite: false,
          fog: false,
        })
      );
      sprite.scale.set(w, w * 0.4, 1);
      sprite.position.set(x, y, z);
      this.group.add(sprite);
    });
  }


  private palette(): StagePalette {
    switch (this.config.theme) {
      case 'cyber_dusk':
        return { grass: 0x405a3f, forestFloor: 0x2f3d33, rock: 0x6a6472, valley: 0x3c4d3e, mountainLow: 0x3a4a46, mountainHigh: 0x6d6680, leaves: this.leafPalette() };
      case 'neon_storm':
        return { grass: 0x355a4c, forestFloor: 0x26403a, rock: 0x5c6670, valley: 0x30483f, mountainLow: 0x2c4a48, mountainHigh: 0x5d6d7a, leaves: this.leafPalette() };
      case 'overdrive':
        return { grass: 0x55573a, forestFloor: 0x3a3a2a, rock: 0x6e6058, valley: 0x4b4a34, mountainLow: 0x4a4432, mountainHigh: 0x7a6260, leaves: this.leafPalette() };
      default:
        return { grass: 0x5a8a3c, forestFloor: 0x36582c, rock: 0x77756d, valley: 0x4f7a3a, mountainLow: 0x3f6a3a, mountainHigh: 0x8a8c86, leaves: this.leafPalette() };
    }
  }

  /** Valley floor height: gentle rolling ground, dipping under the bay. */
  private floorHeight(x: number, z: number): number {
    let h = -35 + fbm2(x * 0.006, z * 0.006, 3, 7) * 3.5;
    // keep the bay's shoreline under water
    const bx = Math.max(0, Math.abs(x + 220) - 400);
    const bz = Math.max(0, Math.abs(z - 260) - 400);
    const inBay = Math.hypot(bx, bz) < 1 ? 1 : 0;
    if (inBay) h = Math.min(h, -36.5);
    return h;
  }

  /** A continuous, noise-shaped mountain range ringing the valley (replaces the old cone peaks). */
  private buildMountainRange(): void {
    const pal = this.palette();
    const cx = (this.bounds.minX + this.bounds.maxX) / 2;
    const cz = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const seg = 128;
    const rows = 14;
    const r0 = 500;
    const r1 = 900;
    const bayAng = Math.atan2(260 - cz, -220 - cx);
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const low = new THREE.Color(pal.mountainLow);
    const high = new THREE.Color(pal.mountainHigh);
    const c = new THREE.Color();
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      const rad = r0 + (r1 - r0) * t;
      for (let a = 0; a <= seg; a++) {
        const ang = (a / seg) * Math.PI * 2;
        const x = cx + Math.cos(ang) * rad;
        const z = cz + Math.sin(ang) * rad;
        let dAng = Math.abs(((ang - bayAng + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        const bayDip = 1 - 0.85 * Math.exp(-(dAng * dAng) / 0.18);
        const ridge = 1 - Math.abs(fbm2(Math.cos(ang) * 2.2 + 11, Math.sin(ang) * 2.2 + t * 1.5, 4, 3));
        const rise = THREE.MathUtils.smoothstep(t, 0, 0.55);
        const h = -35 + rise * (110 + ridge * ridge * 210) * bayDip + fbm2(x * 0.02, z * 0.02, 3, 5) * 8 * rise;
        pos.push(x, h, z);
        const k = THREE.MathUtils.clamp((h + 35) / 260, 0, 1);
        c.copy(low).lerp(high, k * k);
        col.push(c.r, c.g, c.b);
      }
    }
    const w = seg + 1;
    for (let r = 0; r < rows - 1; r++) {
      for (let a = 0; a < seg; a++) {
        const i0 = r * w + a;
        idx.push(i0, i0 + w, i0 + 1, i0 + 1, i0 + w, i0 + w + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  }

  private leafPalette(): number[] {
    switch (this.config.theme) {
      case 'cyber_dusk':
        return [0x2f4a3e, 0x3a4f5e, 0x34503a, 0x2b4048];
      case 'neon_storm':
        return [0x1f4d48, 0x285a50, 0x1c4440, 0x2f5f55];
      case 'overdrive':
        return [0x3e4a2c, 0x4a4a30, 0x354228, 0x524e33];
      default:
        return [0x3f7a32, 0x4d8a3a, 0x356b2c, 0x5a9440, 0x2f5f2a];
    }
  }

  /**
   * Ground beside the road: forested hillside above the retaining walls, grassy
   * embankments below the guardrails, and rock drop-offs at open cliffs. Every tree
   * and bush is placed on this surface, so nothing floats. The terrain stops short
   * of any other part of the road (hairpins), so it never covers the track.
   */
  private buildRoadsideTerrainAndForest(): void {
    const N = this.samples.length;
    const rand = mulberry32(this.config.stageNumber * 311 + 5);
    const SH = this.shoulderHalfWidth;
    const pal = this.palette();

    // Lateral profile per barrier type: [offset from road edge, height relative to the road]
    type Prof = Array<[number, number]>;
    const profileFor = (s: TrackSample, side: -1 | 1, i: number): Prof => {
      const b = side === -1 ? s.leftBarrier : s.rightBarrier;
      const ox = s.center.x + s.right.x * side * (SH + 40);
      const oz = s.center.z + s.right.z * side * (SH + 40);
      const floorRel = this.floorHeight(ox, oz) - s.center.y - 1;
      if (b === 'cliff_wall') {
        const top = this.cliffWallHeight(i);
        return [[3.6, top - 0.6], [6, top + 0.8], [14, top + 5], [30, top + 12], [50, top + 19], [72, top + 24]];
      }
      if (b === 'guardrail') {
        return [[0.2, -0.25], [2.5, -1.2], [6, -3.2], [14, Math.max(-7, floorRel)], [30, Math.max(-15, floorRel)], [72, Math.min(-28, floorRel)]];
      }
      // Open cliff: a near-vertical rock face straight down, so a truck that goes over falls clear of it.
      return [[0.15, -0.6], [0.6, -6], [0.9, Math.max(-24, floorRel)], [1.3, floorRel * 0.55], [1.8, floorRel * 0.8], [2.6, floorRel]];
    };

    // How far out each side can go before it would reach another stretch of road.
    const clearance = (i: number, side: -1 | 1): number => {
      const s = this.samples[i];
      const minSq = Math.pow(SH + 7, 2);
      for (let d = 4; d <= 72; d += 4) {
        const px = s.center.x + s.right.x * side * (SH + d);
        const pz = s.center.z + s.right.z * side * (SH + d);
        for (let j = 0; j < N; j += 2) {
          if (Math.abs(j - i) < 14) continue;
          const c = this.samples[j].center;
          const dx = px - c.x;
          const dz = pz - c.z;
          if (dx * dx + dz * dz < minSq) return Math.max(2, d - 4);
        }
      }
      return 72;
    };

    // Smooth (cosine) interpolation through the profile so slopes curve instead of kinking.
    const profHeight = (prof: Prof, d: number): number => {
      if (d <= prof[0][0]) return prof[0][1];
      for (let k = 0; k < prof.length - 1; k++) {
        const [d0, h0] = prof[k];
        const [d1, h1] = prof[k + 1];
        if (d <= d1) {
          const t = (d - d0) / (d1 - d0);
          return h0 + (h1 - h0) * (0.5 - 0.5 * Math.cos(t * Math.PI));
        }
      }
      return prof[prof.length - 1][1];
    };

    interface Strip {
      i: number;
      side: -1 | 1;
      prof: Prof;
      maxD: number;
      barrier: TrackSample['leftBarrier'];
    }
    const strips: Strip[] = [];

    // One function decides where the ground is, used by both the mesh and the tree placement.
    const groundPoint = (st: Strip, d: number, out: THREE.Vector3): THREE.Vector3 => {
      const s = this.samples[st.i];
      let dd = d;
      const bx = s.center.x + s.right.x * st.side * (SH + d);
      const bz = s.center.z + s.right.z * st.side * (SH + d);
      let h = profHeight(st.prof, d);
      if (st.barrier === 'open_cliff') {
        // jagged rock: push the face in/out with noise, more the further down it goes
        const depth = THREE.MathUtils.clamp(-h / 20, 0, 1);
        dd = d + Math.max(0, fbm2(bx * 0.15, s.center.y * 0.08 + h * 0.12, 3, 61) + 0.4) * 2.2 * depth;
      } else {
        const amp = THREE.MathUtils.smoothstep(d, 3, 18) * 3.2;
        h += fbm2(bx * 0.035, bz * 0.035, 4, 23) * amp;
      }
      return out.set(s.center.x + s.right.x * st.side * (SH + dd), s.center.y + h, s.center.z + s.right.z * st.side * (SH + dd));
    };

    const K = 12;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const v = new THREE.Vector3();
    for (const side of [-1, 1] as const) {
      const base = pos.length / 3;
      for (let i = 0; i < N; i++) {
        const s = this.samples[i];
        const barrier = side === -1 ? s.leftBarrier : s.rightBarrier;
        const prof = profileFor(s, side, i);
        const maxD = Math.min(prof[prof.length - 1][0], clearance(i, side));
        const st: Strip = { i, side, prof, maxD, barrier };
        strips.push(st);
        const d0 = prof[0][0];
        for (let k = 0; k < K; k++) {
          const d = d0 + (maxD - d0) * Math.pow(k / (K - 1), 1.7);
          groundPoint(st, Math.min(d, maxD), v);
          pos.push(v.x, v.y, v.z);
          uvs.push(s.distance / 6, d / 6);
        }
        if (i < N - 1) {
          for (let k = 0; k < K - 1; k++) {
            const a0 = base + i * K + k;
            const a1 = a0 + 1;
            const b0 = a0 + K;
            const b1 = b0 + 1;
            if (side === 1) idx.push(a0, b0, a1, a1, b0, b1);
            else idx.push(a0, a1, b0, a1, b1, b0);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    // Colour by slope: steep = rock, gentle = grass near the road, forest floor further out.
    const nrm = geo.attributes.normal as THREE.BufferAttribute;
    const cols: number[] = [];
    const cGrass = new THREE.Color(pal.grass);
    const cForest = new THREE.Color(pal.forestFloor);
    const cRock = new THREE.Color(pal.rock);
    const c = new THREE.Color();
    for (let vi = 0; vi < nrm.count; vi++) {
      const ny = Math.abs(nrm.getY(vi));
      const k = vi % K;
      const x = pos[vi * 3];
      const y = pos[vi * 3 + 1];
      const z = pos[vi * 3 + 2];
      const n = fbm2(x * 0.08, z * 0.08, 2, 77) * 0.5 + 0.5;
      c.copy(cGrass).lerp(cForest, THREE.MathUtils.clamp(k / (K * 0.45) + n * 0.3, 0, 1));
      const steep = 1 - THREE.MathUtils.smoothstep(ny, 0.45, 0.7);
      if (steep > 0) {
        const strata = 0.85 + 0.15 * Math.sin(y * 0.9 + n * 3);
        c.lerp(cRock.clone().multiplyScalar(strata), steep);
      }
      cols.push(c.r, c.g, c.b);
    }

    // --- Forest: card-leaf broadleaves, tiered cedars, shoulder bushes; all on the ground ---
    const dummy = new THREE.Object3D();
    const trunkMats: THREE.Matrix4[] = [];
    const broadMats: THREE.Matrix4[] = [];
    const broadCols: THREE.Color[] = [];
    const valleyBroadMats: THREE.Matrix4[] = [];
    const valleyBroadCols: THREE.Color[] = [];
    const cedarMats: THREE.Matrix4[] = [];
    const cedarCols: THREE.Color[] = [];
    const bushMats: THREE.Matrix4[] = [];
    const bushCols: THREE.Color[] = [];
    const leaves = pal.leaves.map((h) => new THREE.Color(h));
    const pick = () => leaves[Math.floor(rand() * leaves.length)].clone().multiplyScalar(0.85 + rand() * 0.3);

    const plant = (
      x: number,
      y: number,
      z: number,
      scale: number,
      cedar: boolean,
      outX = 0,
      outZ = 0,
      distant = false
    ) => {
      if (!distant) {
        dummy.position.set(x, y - 0.35, z);
        dummy.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08);
        dummy.scale.set(scale, scale * (cedar ? 1.35 : 1), scale);
        dummy.updateMatrix();
        trunkMats.push(dummy.matrix.clone());
      }
      if (cedar) {
        dummy.position.set(x, y + 7.6 * scale, z);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        cedarMats.push(dummy.matrix.clone());
        cedarCols.push(pick().multiplyScalar(0.84));
      } else {
        // Distant valley trees use 1 opaque silhouette crown (zero alpha-test overdraw!)
        const clumps = distant ? 1 : 2 + Math.floor(rand() * 1.4);
        const tint = pick();
        const targetMats = distant ? valleyBroadMats : broadMats;
        const targetCols = distant ? valleyBroadCols : broadCols;
        for (let k = 0; k < clumps; k++) {
          const a = rand() * Math.PI * 2;
          const r = (k === 0 ? 0 : 1.3 + rand() * 1.0) * scale;
          let ox = Math.cos(a) * r;
          let oz = Math.sin(a) * r;
          // never let side clumps lean out over the road
          if (ox * outX + oz * outZ < 0) {
            ox = -ox;
            oz = -oz;
          }
          dummy.position.set(x + ox, y + (5.2 + rand() * 1.4 + (k === 0 ? 0.6 : 0)) * scale, z + oz);
          dummy.rotation.set(rand() * 0.6, rand() * Math.PI * 2, rand() * 0.6);
          const cs = (distant ? 3.5 : k === 0 ? 3.2 : 2.4 + rand() * 0.6) * scale;
          dummy.scale.set(cs, cs * 0.82, cs);
          dummy.updateMatrix();
          targetMats.push(dummy.matrix.clone());
          targetCols.push(tint.clone().multiplyScalar(0.92 + rand() * 0.16));
        }
      }
    };

    const gp = new THREE.Vector3();
    for (const st of strips) {
      const s = this.samples[st.i];
      if (st.barrier === 'open_cliff') continue;
      const start = st.barrier === 'cliff_wall' ? 5 : 4.8;
      if (st.maxD <= start + 1) continue;
      // Slightly fuller trees at cleaner spacing: same lush hillside coverage, ~45% fewer draws/overdraw
      const count = st.barrier === 'cliff_wall' ? 2 : 1;
      for (let k = 0; k < count; k++) {
        const d = start + Math.pow(rand(), 1.25) * (st.maxD - start);
        groundPoint(st, d, gp);
        const along = (rand() - 0.5) * 2.8;
        plant(
          gp.x + s.tangent.x * along,
          gp.y,
          gp.z + s.tangent.z * along,
          0.9 + rand() * 0.72,
          rand() < 0.42,
          s.right.x * st.side,
          s.right.z * st.side
        );
      }
      if (st.barrier === 'guardrail' && rand() < 0.62) {
        const d = 0.9 + rand() * 2.0;
        groundPoint(st, d, gp);
        const sc = 0.9 + rand() * 0.8;
        dummy.position.set(gp.x, gp.y + 0.55 * sc, gp.z);
        dummy.rotation.set(rand() * 0.4, rand() * 6, rand() * 0.4);
        dummy.scale.set(sc * 1.55, sc * 0.95, sc * 1.55);
        dummy.updateMatrix();
        bushMats.push(dummy.matrix.clone());
        bushCols.push(pick());
      }
    }

    // Valley-floor forest (opaque crowns + low-poly cedars, kept away from road/bay/city)
    const endZ = this.samples[N - 1].center.z;
    for (let k = 0; k < 650; k++) {
      const x = this.bounds.minX - 300 + rand() * (this.bounds.maxX - this.bounds.minX + 600);
      const z = this.bounds.minZ - 300 + rand() * (this.bounds.maxZ - this.bounds.minZ + 600);
      if (x < -170 && z > 0) continue;
      if (z > endZ - 160) continue;
      let near = false;
      for (let j = 0; j < N; j += 3) {
        const cc = this.samples[j].center;
        if ((x - cc.x) ** 2 + (z - cc.z) ** 2 < 900) {
          near = true;
          break;
        }
      }
      if (near) continue;
      plant(x, this.floorHeight(x, z), z, 1.25 + rand() * 0.95, rand() < 0.45, 0, 0, true);
    }

    // Roadside grass tufts: fuller tufts right along verges and clifftops
    const grassMats: THREE.Matrix4[] = [];
    const grassCols: THREE.Color[] = [];
    const grassTint = new THREE.Color(pal.grass);
    for (const st of strips) {
      if (st.barrier === 'open_cliff') continue;
      const [dMin, dMax, count] = st.barrier === 'guardrail' ? [0.35, 5.5, 3] : [3.9, 12, 2];
      for (let k = 0; k < count; k++) {
        const d = Math.min(st.maxD, dMin + rand() * (dMax - dMin));
        groundPoint(st, d, gp);
        const s = this.samples[st.i];
        const along = (rand() - 0.5) * 2.8;
        const sc = 0.85 + rand() * 0.85;
        dummy.position.set(gp.x + s.tangent.x * along, gp.y - 0.05, gp.z + s.tangent.z * along);
        dummy.rotation.set(0, rand() * Math.PI, 0);
        dummy.scale.set(sc * 1.28, sc, sc * 1.28);
        dummy.updateMatrix();
        grassMats.push(dummy.matrix.clone());
        grassCols.push(grassTint.clone().multiplyScalar(1.1 + rand() * 0.5));
      }
    }

    // Soft ambient occlusion: darken the ground under and around each tree, and in hollows.
    const cell = 6;
    const trunkGrid = new Map<string, Array<[number, number, number]>>();
    for (const m of trunkMats) {
      const e = m.elements;
      const x = e[12];
      const z = e[14];
      const sc = Math.hypot(e[0], e[2]);
      const key = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
      let arr = trunkGrid.get(key);
      if (!arr) trunkGrid.set(key, (arr = []));
      arr.push([x, z, sc]);
    }
    for (let vi = 0; vi < cols.length / 3; vi++) {
      const x = pos[vi * 3];
      const z = pos[vi * 3 + 2];
      const gx = Math.floor(x / cell);
      const gz = Math.floor(z / cell);
      let occ = 0;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const arr = trunkGrid.get(`${gx + ox},${gz + oz}`);
          if (!arr) continue;
          for (const [tx, tz, sc] of arr) {
            const r = 4.2 * sc;
            const dd = Math.hypot(x - tx, z - tz);
            if (dd < r) occ += (1 - dd / r) ** 2;
          }
        }
      }
      const ao = 1 - Math.min(0.5, occ * 0.32);
      cols[vi * 3] *= ao;
      cols[vi * 3 + 1] *= ao;
      cols[vi * 3 + 2] *= ao;
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const grain = createGrainNormalTexture(this.config.stageNumber * 7 + 3, 256, 32, 6);
    const detail = createGroundDetailTexture(this.config.stageNumber * 11 + 4);
    this.group.add(
      new THREE.Mesh(
        geo,
        new THREE.MeshLambertMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
          map: detail,
          normalMap: grain,
          normalScale: new THREE.Vector2(0.9, 0.9),
        })
      )
    );

    const leafMat = new THREE.MeshLambertMaterial({
      map: createLeafCardTexture(this.config.stageNumber * 3 + 1),
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    addWindSway(leafMat, 0.06, { wrapLight: true });
    // Solid opaque canopy core (Early-Z friendly): stays visible at long range when alpha leaf cards cull!
    const coreMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    addWindSway(coreMat, 0.02, { wrapLight: true });
    const cedarMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide });
    addWindSway(cedarMat, 0.03, { wrapLight: true });
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x4a3828 });

    // Split instanced scenery into tight spatial chunks with active distance culling (LOD)!
    const add = (
      g: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
      tints: THREE.Color[] | null,
      sway = false,
      chunkSize = 75,
      maxDist = 0
    ) => {
      if (mats.length === 0) return;
      const buckets = new Map<string, number[]>();
      mats.forEach((m, i) => {
        const key = `${Math.floor(m.elements[12] / chunkSize)},${Math.floor(m.elements[14] / chunkSize)}`;
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = []));
        b.push(i);
      });
      for (const ids of buckets.values()) {
        const inst = new THREE.InstancedMesh(g, mat, ids.length);
        ids.forEach((id, k) => {
          inst.setMatrixAt(k, mats[id]);
          if (tints) inst.setColorAt(k, tints[id]);
        });
        inst.computeBoundingSphere();
        if (sway) inst.onBeforeRender = () => tickWind(mat);
        if (maxDist > 0 && inst.boundingSphere) {
          const sp = inst.boundingSphere;
          const reach = maxDist + sp.radius;
          this.cullChunks.push({
            obj: inst,
            cx: sp.center.x,
            cy: sp.center.y,
            cz: sp.center.z,
            maxDistSq: reach * reach,
          });
        }
        this.group.add(inst);
      }
    };
    const coreGeo = new THREE.IcosahedronGeometry(0.82, 0);
    // Trunks cull beyond 200m (hidden behind canopies at distance)
    add(createTrunkGeometry(6), trunkMat, trunkMats, null, false, 70, 200);
    // Opaque wrap-lit canopy volume stays visible out to 520m (zero alpha-test overdraw!)
    add(coreGeo, coreMat, broadMats, broadCols.map((cc) => cc.clone().multiplyScalar(0.76)), true, 85, 520);
    // High-detail 5-card alpha-tested leaf fringe renders within 185m around Truck-kun!
    add(createCanopyCardsGeometry(5, this.config.stageNumber), leafMat, broadMats, broadCols, true, 65, 185);
    // Valley-floor broadleaves: pure opaque canopy silhouettes (zero alpha-test overdraw across valley!)
    add(coreGeo, coreMat, valleyBroadMats, valleyBroadCols.map((cc) => cc.clone().multiplyScalar(0.8)), false, 140, 680);
    // Sculpted 3-tier cedars (low-poly 7-sided cones, culled past 560m)
    add(createCedarGeometry(), cedarMat, cedarMats, cedarCols, true, 90, 560);
    // Roadside bushes cull past 155m
    add(createCanopyCardsGeometry(4, 40 + this.config.stageNumber), leafMat, bushMats, bushCols, true, 60, 155);
    const grassMat = new THREE.MeshLambertMaterial({
      map: createGrassCardTexture(this.config.stageNumber * 17 + 2),
      alphaTest: 0.4,
      side: THREE.DoubleSide,
    });
    // Grass shrinks smoothly 75m->115m in vertex shader AND whole chunks cull beyond 115m
    addWindSway(grassMat, 0.05, { wrapLight: true, fadeStart: 75, fadeEnd: 115 });
    add(createGrassCardsGeometry(), grassMat, grassMats, grassCols, true, 50, 115);
  }

  /**
   * Where the road passes under itself, give it something real to pass through:
   * the lower road runs through a Japanese rock-shed gallery, and the road above
   * becomes a bridge on tall concrete piers.
   */
  private buildCrossingStructures(): void {
    const N = this.samples.length;
    const SH = this.shoulderHalfWidth;
    const lowerHits: number[] = [];
    const upperHits = new Set<number>();
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (Math.abs(i - j) < 25) continue;
        const a = this.samples[i].center;
        const b = this.samples[j].center;
        if (b.y - a.y < 8) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) < SH * 2 + 6) {
          lowerHits.push(i);
          upperHits.add(j);
          break;
        }
      }
    }
    if (lowerHits.length === 0) return;

    const concreteTex = createConcreteTexture(this.config.stageNumber * 5 + 2);
    concreteTex.repeat.set(0.25, 0.25);
    const concrete = new THREE.MeshLambertMaterial({ map: concreteTex, color: 0xd8d6d0 });
    const sodium = new THREE.MeshBasicMaterial({ color: 0xffb347 });
    const pal = this.palette();

    // Group consecutive lower hits into gallery runs
    const runs: Array<[number, number]> = [];
    for (const i of lowerHits) {
      const last = runs[runs.length - 1];
      if (last && i - last[1] <= 3) last[1] = i;
      else runs.push([i, i]);
    }

    for (const [r0, r1] of runs) {
      const i0 = Math.max(1, r0 - 10);
      const i1 = Math.min(N - 2, r1 + 10);
      const W = SH + 1.1;
      const roofY = 6.6;
      // Roof slab, ribs and soil cap extruded along the road
      const slab: number[] = [];
      const slabIdx: number[] = [];
      const soil: number[] = [];
      const soilIdx: number[] = [];
      const profileSlab: Array<[number, number]> = [[-W - 0.6, roofY], [W + 0.6, roofY], [W + 0.6, roofY + 0.9], [-W - 0.6, roofY + 0.9], [-W - 0.6, roofY]];
      const profileSoil: Array<[number, number]> = [[-W - 1.6, roofY + 0.85], [-W, roofY + 1.5], [0, roofY + 1.9], [W, roofY + 1.5], [W + 1.6, roofY + 0.85]];
      const extrude = (prof: Array<[number, number]>, arr: number[], ia: number[]) => {
        const base = arr.length / 3;
        for (let i = i0; i <= i1; i++) {
          const s = this.samples[i];
          for (const [lat, h] of prof) {
            arr.push(s.center.x + s.right.x * lat, s.center.y + h, s.center.z + s.right.z * lat);
          }
          if (i < i1) {
            const row = (i - i0) * prof.length;
            for (let k = 0; k < prof.length - 1; k++) {
              const a0 = base + row + k;
              const b0 = a0 + prof.length;
              ia.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1);
            }
          }
        }
      };
      extrude(profileSlab, slab, slabIdx);
      extrude(profileSoil, soil, soilIdx);
      const mk = (arr: number[], ia: number[], mat: THREE.Material, castShadow = false) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
        // planar UVs from world xz for the concrete texture
        const uv: number[] = [];
        for (let k = 0; k < arr.length; k += 3) uv.push(arr[k] * 0.5 + arr[k + 1] * 0.5, arr[k + 2] * 0.5);
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.setIndex(ia);
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, mat);
        m.castShadow = castShadow;
        (m.material as THREE.Material).side = THREE.DoubleSide;
        this.group.add(m);
      };
      mk(slab, slabIdx, concrete, true);
      mk(soil, soilIdx, new THREE.MeshLambertMaterial({ color: pal.grass }));

      // Columns on every open or guardrail side, ribs across the ceiling, sodium lights + floor pools
      const colGeo = new THREE.BoxGeometry(0.7, roofY, 0.9);
      const ribGeo = new THREE.BoxGeometry(W * 2 + 1.2, 0.55, 0.6);
      const lampGeo = new THREE.BoxGeometry(0.3, 0.1, 1.6);
      const colM: THREE.Matrix4[] = [];
      const ribM: THREE.Matrix4[] = [];
      const lampM: THREE.Matrix4[] = [];
      const sodiumPoolM: THREE.Matrix4[] = [];
      const d = new THREE.Object3D();
      const sBasis = new THREE.Matrix4();
      const sRotX = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
      for (let i = i0; i <= i1; i++) {
        const s = this.samples[i];
        const yaw = Math.atan2(s.tangent.x, s.tangent.z);
        if ((i - i0) % 3 === 0) {
          for (const side of [-1, 1] as const) {
            const b = side === -1 ? s.leftBarrier : s.rightBarrier;
            if (b === 'cliff_wall') continue;
            // over an open drop the columns stand on the road's edge lip, otherwise behind the rail
            const lat = b === 'open_cliff' ? SH - 0.3 : W + 0.1;
            d.position.set(s.center.x + s.right.x * side * lat, s.center.y + roofY / 2, s.center.z + s.right.z * side * lat);
            d.rotation.set(0, yaw, 0);
            d.scale.set(1, 1, 1);
            d.updateMatrix();
            colM.push(d.matrix.clone());
          }
          d.position.set(s.center.x, s.center.y + roofY - 0.25, s.center.z);
          d.rotation.set(0, yaw + Math.PI / 2, 0);
          d.updateMatrix();
          ribM.push(d.matrix.clone());
        }
        if ((i - i0) % 2 === 1) {
          d.position.set(s.center.x, s.center.y + roofY - 0.08, s.center.z);
          d.rotation.set(0, yaw, 0);
          d.scale.set(1, 1, 1);
          d.updateMatrix();
          lampM.push(d.matrix.clone());

          sBasis.makeBasis(s.right, s.up, s.tangent.clone().negate());
          d.position.set(s.center.x, s.center.y + 0.055, s.center.z);
          d.quaternion.setFromRotationMatrix(sBasis);
          d.scale.set(1, 1, 1);
          d.updateMatrix();
          sodiumPoolM.push(d.matrix.clone().multiply(sRotX));
        }
      }
      for (const [g, mat, ms] of [[colGeo, concrete, colM], [ribGeo, concrete, ribM], [lampGeo, sodium, lampM]] as const) {
        if (ms.length === 0) continue;
        const inst = new THREE.InstancedMesh(g, mat, ms.length);
        ms.forEach((m, k) => inst.setMatrixAt(k, m));
        inst.computeBoundingSphere();
        this.group.add(inst);
      }
      if (sodiumPoolM.length > 0) {
        const sPoolMat = new THREE.MeshBasicMaterial({
          map: createLightPoolTexture(),
          color: 0xffa63d,
          transparent: true,
          opacity: 0.36,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const sPoolInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(10.5, 9.5), sPoolMat, sodiumPoolM.length);
        sodiumPoolM.forEach((m, k) => sPoolInst.setMatrixAt(k, m));
        sPoolInst.computeBoundingSphere();
        this.group.add(sPoolInst);
      }

      // Portal beams with a name plate at each end
      for (const end of [i0, i1]) {
        const s = this.samples[end];
        const beam = new THREE.Mesh(new THREE.BoxGeometry(W * 2 + 2.4, 1.6, 1.2), concrete);
        beam.position.set(s.center.x, s.center.y + roofY + 0.4, s.center.z);
        beam.rotation.y = Math.atan2(s.tangent.x, s.tangent.z) + Math.PI / 2;
        beam.castShadow = true;
        this.group.add(beam);
      }
    }

    // Bridge piers & caps under the road above (instanced for minimal draw calls)
    const pierGeo = new THREE.CylinderGeometry(1.25, 1.6, 1, 20);
    pierGeo.translate(0, 0.5, 0);
    const capGeo = new THREE.BoxGeometry(SH * 2 + 1.5, 1.6, 2.6);
    const pierMatrices: THREE.Matrix4[] = [];
    const capMatrices: THREE.Matrix4[] = [];
    const pDummy = new THREE.Object3D();
    const upper = [...upperHits].sort((a, b) => a - b);
    const placed: number[] = [];
    for (const j of upper) {
      for (let jj = Math.max(0, j - 8); jj <= Math.min(N - 1, j + 8); jj++) {
        if (placed.some((p) => Math.abs(p - jj) < 5)) continue;
        const s = this.samples[jj];
        const sides: number[] = [];
        for (const lat of [-(SH - 1.6), SH - 1.6]) {
          const px = s.center.x + s.right.x * lat;
          const pz = s.center.z + s.right.z * lat;
          let ok = true;
          for (let i = 0; i < N; i++) {
            if (Math.abs(i - jj) < 25) continue;
            const c = this.samples[i].center;
            if (c.y < s.center.y - 6 && Math.hypot(px - c.x, pz - c.z) < SH + 3) {
              ok = false;
              break;
            }
          }
          if (ok) sides.push(lat);
        }
        if (sides.length === 0) continue;
        placed.push(jj);
        for (const lat of sides) {
          const px = s.center.x + s.right.x * lat;
          const pz = s.center.z + s.right.z * lat;
          const bottom = this.floorHeight(px, pz) - 1;
          const top = s.center.y - 3.2;
          if (top - bottom < 4) continue;
          pDummy.position.set(px, bottom, pz);
          pDummy.rotation.set(0, 0, 0);
          pDummy.scale.set(1, top - bottom, 1);
          pDummy.updateMatrix();
          pierMatrices.push(pDummy.matrix.clone());
        }
        pDummy.position.set(s.center.x, s.center.y - 3.4, s.center.z);
        pDummy.rotation.set(0, Math.atan2(s.tangent.x, s.tangent.z) + Math.PI / 2, 0);
        pDummy.scale.set(1, 1, 1);
        pDummy.updateMatrix();
        capMatrices.push(pDummy.matrix.clone());
      }
    }
    if (pierMatrices.length > 0) {
      const pierInst = new THREE.InstancedMesh(pierGeo, concrete, pierMatrices.length);
      pierMatrices.forEach((m, k) => pierInst.setMatrixAt(k, m));
      pierInst.computeBoundingSphere();
      this.group.add(pierInst);
    }
    if (capMatrices.length > 0) {
      const capInst = new THREE.InstancedMesh(capGeo, concrete, capMatrices.length);
      capMatrices.forEach((m, k) => capInst.setMatrixAt(k, m));
      capInst.computeBoundingSphere();
      this.group.add(capInst);
    }
  }

  /** Big rock faces out in the valley with waterfalls pouring down them. */
  private buildDistantCliffsAndWaterfalls(): void {
    const N = this.samples.length;
    const rand = mulberry32(this.config.stageNumber * 71 + 29);
    const cx = (this.bounds.minX + this.bounds.maxX) / 2;
    const cz = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const floorY = -35;

    const rockMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const fallTex = createWaterfallTexture();
    const mistTex = createMistTexture();

    const spots = [
      { ang: -2.2, dist: 330 },
      { ang: -0.9, dist: 380 },
      { ang: 0.6, dist: 340 },
      { ang: 2.5, dist: 360 },
    ];

    for (const sp of spots) {
      const x = cx + Math.cos(sp.ang) * sp.dist;
      const z = cz + Math.sin(sp.ang) * sp.dist;
      let clear = true;
      for (let j = 0; j < N; j += 4) {
        const c = this.samples[j].center;
        if ((x - c.x) ** 2 + (z - c.z) ** 2 < 130 * 130) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;

      const width = 150 + rand() * 60;
      const height = 120 + rand() * 60;
      const g = new THREE.Group();
      g.position.set(x, floorY, z);
      g.lookAt(cx, floorY, cz); // face the track

      // Rugged cliff face: a displaced grid, rock coloured with green on the ledges
      const face = new THREE.PlaneGeometry(width, height, 32, 24);
      const fp = face.attributes.position as THREE.BufferAttribute;
      const fc: number[] = [];
      const rockC = new THREE.Color(this.palette().rock);
      const ledgeC = new THREE.Color(this.leafPalette()[0]);
      const tmp = new THREE.Color();
      for (let v = 0; v < fp.count; v++) {
        const vx = fp.getX(v);
        const vy = fp.getY(v);
        const edge = Math.abs(vx) / (width / 2);
        const n =
          fbm2(vx * 0.03 + sp.ang * 10, vy * 0.03, 5, 13) * 14 + Math.abs(fbm2(vx * 0.12, vy * 0.08, 3, 19)) * 5;
        const topCurve = vy > height / 2 - 1 ? -edge * edge * 30 : 0;
        fp.setXYZ(v, vx, vy + height / 2 + topCurve, n - edge * edge * 25);
        const ledge = THREE.MathUtils.smoothstep(fbm2(vx * 0.05, vy * 0.09, 3, 29), 0.15, 0.45) * 0.7;
        tmp.copy(rockC).multiplyScalar(0.82 + 0.18 * Math.sin(vy * 0.35 + n * 0.2)).lerp(ledgeC, ledge);
        fc.push(tmp.r, tmp.g, tmp.b);
      }
      face.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
      face.computeVertexNormals();
      g.add(new THREE.Mesh(face, rockMat));

      // Forest along the clifftop
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(width * 0.48, width * 0.52, 8, 40, 1),
        new THREE.MeshLambertMaterial({ color: this.leafPalette()[2] })
      );
      cap.scale.set(1, 1, 0.35);
      cap.position.set(0, height + 2, -width * 0.15);
      g.add(cap);

      // Waterfall: scrolling streak texture, mist at the base, a plunge pool
      const fallW = 14 + rand() * 10;
      const tex = fallTex.clone();
      tex.needsUpdate = true;
      tex.repeat.set(1, 3);
      const fall = new THREE.Mesh(
        new THREE.PlaneGeometry(fallW, height * 0.98, 1, 1),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.92, depthWrite: false })
      );
      fall.position.set((rand() - 0.5) * width * 0.3, height * 0.49, 6.5);
      const speed = 0.35 + rand() * 0.2;
      fall.onBeforeRender = () => {
        tex.offset.y = (performance.now() * 0.001 * speed) % 1;
      };
      g.add(fall);

      const mist = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: mistTex, transparent: true, opacity: 0.75, depthWrite: false })
      );
      mist.scale.set(fallW * 3.2, fallW * 1.6, 1);
      mist.position.set(fall.position.x, fallW * 0.5, 10);
      g.add(mist);

      const pool = new THREE.Mesh(
        new THREE.CircleGeometry(fallW * 1.8, 20),
        new THREE.MeshLambertMaterial({ color: 0x3b6f86 })
      );
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(fall.position.x, 0.4, 14);
      g.add(pool);

      this.group.add(g);
    }
  }

  /** Sponsor banners hung on the guardrails, arcade-touge style. */
  private buildGuardrailBanners(): void {
    const N = this.samples.length;
    const brands: Array<[string, string, string]> = [
      ['TRUCK-KUN LOGISTICS', '#d81f2a', '#ffffff'],
      ['ISEKAI TIRE', '#ffffff', '#1a3c8f'],
      ['MOOT OIL', '#ffd200', '#111111'],
      ['GODDESS RACING', '#ffffff', '#c4161c'],
      ['EUROBEAT FM 86.2', '#0f1a2e', '#ffffff'],
      ['RATIO BRAKES', '#ffffff', '#111111'],
    ];
    const mats = brands.map(([text, bg, fg]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 128;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 512, 128);
      ctx.fillStyle = fg;
      ctx.font = '900 italic 58px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 256, 66, 480);
      ctx.strokeStyle = fg;
      ctx.lineWidth = 6;
      ctx.strokeRect(6, 6, 500, 116);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      return new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
    });
    const geo = new THREE.PlaneGeometry(4.4, 1.1);
    const byBrand: THREE.Matrix4[][] = mats.map(() => []);
    const bDummy = new THREE.Object3D();
    let n = 0;
    for (let i = 20; i < N - 20; i += 11) {
      const s = this.samples[i];
      for (const side of [-1, 1] as const) {
        const b = side === -1 ? s.leftBarrier : s.rightBarrier;
        const bNext = side === -1 ? this.samples[i + 2].leftBarrier : this.samples[i + 2].rightBarrier;
        if (b !== 'guardrail' || bNext !== 'guardrail') continue;
        if ((i + (side > 0 ? 5 : 0)) % 22 > 11) continue;
        const p = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 0.2));
        bDummy.position.set(p.x, p.y + 1.1, p.z);
        bDummy.lookAt(s.center.x, p.y + 1.1, s.center.z);
        bDummy.updateMatrix();
        byBrand[n++ % mats.length].push(bDummy.matrix.clone());
      }
    }
    byBrand.forEach((ms, idx) => {
      if (ms.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mats[idx], ms.length);
      ms.forEach((m, k) => inst.setMatrixAt(k, m));
      inst.computeBoundingSphere();
      this.group.add(inst);
    });
  }

  public getClosestSample(pos: THREE.Vector3, hintIndex?: number): TrackQuery {
    const N = this.samples.length;
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintIndex !== undefined) {
      const window = 26;
      const start = Math.max(0, hintIndex - window);
      const end = Math.min(N - 1, hintIndex + window);
      for (let idx = start; idx <= end; idx++) {
        const c = this.samples[idx].center;
        const dx = pos.x - c.x;
        const dz = pos.z - c.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = idx;
        }
      }
    }

    if (bestDistSq > 900) {
      for (let i = 0; i < N; i++) {
        const c = this.samples[i].center;
        const dx = pos.x - c.x;
        const dz = pos.z - c.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    const sample = this.samples[bestIdx];
    const rel = this._relVec.subVectors(pos, sample.center);
    const lateralOffset = rel.dot(sample.right);
    const absLat = Math.abs(lateralOffset);
    const side: -1 | 1 = lateralOffset >= 0 ? 1 : -1;

    const isCorner = Math.abs(sample.curvature) > 0.0075;
    const cornerInnerSide: -1 | 1 = sample.curvature > 0 ? 1 : -1;
    const inGutter =
      isCorner &&
      side === cornerInnerSide &&
      absLat >= this.roadHalfWidth - this.gutterWidth &&
      absLat <= this.shoulderHalfWidth - 0.35;

    const sideBarrier = side === -1 ? sample.leftBarrier : sample.rightBarrier;
    const maxSafeLat = this.shoulderHalfWidth - 0.95;

    let outOfBounds = 0;
    let fellOffCliff = false;
    let cliffDanger = false;

    if (sideBarrier === 'open_cliff') {
      if (absLat > this.shoulderHalfWidth + 0.15) {
        fellOffCliff = true;
      } else if (absLat > this.roadHalfWidth - 1.15) {
        cliffDanger = true;
      }
    } else {
      outOfBounds = Math.max(0, absLat - maxSafeLat);
    }

    return {
      sample,
      lateralOffset,
      roadHalfWidth: this.roadHalfWidth,
      inGutter,
      gutterSide: inGutter ? side : 0,
      outOfBounds,
      barrierSide: outOfBounds > 0 ? side : 0,
      fellOffCliff,
      cliffDanger,
      progressNorm: THREE.MathUtils.clamp(
        (bestIdx - START_SAMPLE_INDEX) / (N - 1 - START_SAMPLE_INDEX),
        0,
        1
      ),
      reachedCheckpoint: bestIdx >= N - 7,
    };
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createCloudTexture(seed: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);
  for (let i = 0; i < 46; i++) {
    const x = 80 + rand() * 352;
    const y = 110 + (rand() - 0.5) * 80;
    const r = 30 + rand() * 70;
    const g = ctx.createRadialGradient(x, y - r * 0.2, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.5)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.2)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const shade = ctx.createLinearGradient(0, 60, 0, 220);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(60,50,90,0.35)');
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 512, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let waveNormalCache: THREE.CanvasTexture | null = null;
/** Tileable choppy-water normal map, generated once. */
function createWaveNormalTexture(): THREE.CanvasTexture {
  if (waveNormalCache) return waveNormalCache;
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const h = (x: number, y: number) => {
    const u = (x / S) * Math.PI * 2;
    const v = (y / S) * Math.PI * 2;
    return (
      Math.sin(u * 3 + v) * 0.5 +
      Math.sin(u * 5 - v * 4) * 0.3 +
      Math.sin(u * 11 + v * 7) * 0.15 +
      Math.sin(u * 2 - v * 9) * 0.2
    );
  };
  const n = new THREE.Vector3();
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = h(x + 1, y) - h(x - 1, y);
      const dy = h(x, y + 1) - h(x, y - 1);
      n.set(-dx * 2.2, -dy * 2.2, 1).normalize();
      const i = (y * S + x) * 4;
      img.data[i] = (n.x * 0.5 + 0.5) * 255;
      img.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
      img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  waveNormalCache = tex;
  return tex;
}

function createStoneWallTexture(): THREE.CanvasTexture {
  // Japanese "kenchi-ishi" retaining wall: diagonal-laid grey stone blocks.
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(777);
  ctx.fillStyle = '#4a4b4a';
  ctx.fillRect(0, 0, S, S);
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.rotate(Math.PI / 4);
  const cell = 64;
  for (let gy = -12; gy <= 12; gy++) {
    for (let gx = -12; gx <= 12; gx++) {
      const v = 128 + Math.floor(rand() * 50);
      ctx.fillStyle = `rgb(${v},${v},${v - 4})`;
      const x = gx * cell + (gy % 2 ? cell / 2 : 0);
      const y = gy * cell * 0.62;
      ctx.beginPath();
      ctx.roundRect(x + 3, y + 3, cell - 6, cell * 0.62 - 6, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fillRect(x + 6, y + 5, cell - 14, 4);
    }
  }
  ctx.restore();
  for (let i = 0; i < 9000; i++) {
    const v = Math.floor(rand() * 70);
    ctx.fillStyle = `rgba(${v},${v},${v},0.25)`;
    ctx.fillRect(rand() * S, rand() * S, 1.5, 1.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createWaterfallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(31337);
  const g = ctx.createLinearGradient(0, 0, 128, 0);
  g.addColorStop(0, 'rgba(220,235,245,0)');
  g.addColorStop(0.18, 'rgba(220,235,245,0.75)');
  g.addColorStop(0.82, 'rgba(220,235,245,0.75)');
  g.addColorStop(1, 'rgba(220,235,245,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 160; i++) {
    const x = 14 + rand() * 100;
    const y = rand() * 256;
    const len = 20 + rand() * 70;
    ctx.strokeStyle = `rgba(255,255,255,${0.35 + rand() * 0.5})`;
    ctx.lineWidth = 1 + rand() * 2.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + len);
    ctx.stroke();
    // wrap so the texture tiles vertically
    ctx.beginPath();
    ctx.moveTo(x, y - 256);
    ctx.lineTo(x, y - 256 + len);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMistTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(2024);
  for (let i = 0; i < 30; i++) {
    const x = 50 + rand() * 156;
    const y = 50 + rand() * 50;
    const r = 20 + rand() * 40;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRoadRoughnessTexture(seed: number, theme: StageConfig['theme']): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed * 101 + 9);
  const dampShift = theme === 'neon_storm' ? -45 : theme === 'cyber_dusk' || theme === 'overdrive' ? -24 : 0;
  const clampV = (v: number) => Math.max(60, Math.min(250, v + dampShift));
  const baseV = clampV(202);
  ctx.fillStyle = `rgb(${baseV},${baseV},${baseV})`;
  ctx.fillRect(0, 0, 256, 512);
  // polished tyre lanes (same lane layout as the colour map, at half width)
  const laneV = clampV(142);
  ctx.fillStyle = `rgb(${laneV},${laneV},${laneV})`;
  for (const x of [54, 89, 149, 184]) ctx.fillRect(x, 0, 18, 512);
  for (let i = 0; i < 48; i++) {
    const x = rand() * 256;
    const y = rand() * 512;
    const r = 10 + rand() * 44;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const v = clampV(rand() < 0.55 ? 118 : 235);
    g.addColorStop(0, `rgba(${v},${v},${v},0.55)`);
    g.addColorStop(1, `rgba(${v},${v},${v},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // gutters and edges stay matte
  ctx.fillStyle = 'rgb(240,240,240)';
  ctx.fillRect(0, 0, 27, 512);
  ctx.fillRect(229, 0, 27, 512);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 16;
  return tex;
}

function createValleyMistTexture(seed: number): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed * 53 + 1);
  for (let i = 0; i < 70; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = 20 + rand() * 60;
    for (const [dx, dy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) {
      const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
      g.addColorStop(0, 'rgba(255,255,255,0.35)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
