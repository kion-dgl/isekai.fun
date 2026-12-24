import * as THREE from 'three';
import { SectorName, StageConfig } from '../types';
import { MAX_STAGES } from '../data/stages';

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
    const W = 512;
    const H = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    const rand = mulberry32(this.config.stageNumber * 977 + 13);

    // Sun-bleached asphalt base
    ctx.fillStyle = '#6b6966';
    ctx.fillRect(0, 0, W, H);

    // Large soft tonal patches (repairs, oil, wear)
    for (let i = 0; i < 70; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const r = 30 + rand() * 120;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const dark = rand() < 0.55;
      g.addColorStop(0, dark ? 'rgba(40,40,42,0.22)' : 'rgba(150,146,138,0.16)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Aggregate speckle
    for (let i = 0; i < 26000; i++) {
      const x = rand() * W;
      const y = rand() * H;
      const v = 70 + Math.floor(rand() * 70);
      ctx.fillStyle = `rgba(${v},${v - 2},${v - 6},${0.35 + rand() * 0.4})`;
      ctx.fillRect(x, y, 1 + rand() * 1.6, 1 + rand() * 1.6);
    }

    // Darker tyre-worn lanes
    ctx.fillStyle = 'rgba(30, 30, 32, 0.18)';
    for (const x of [118, 178, 334, 394]) ctx.fillRect(x, 0, 30, H);

    // Tar-sealed cracks
    ctx.strokeStyle = 'rgba(28, 27, 26, 0.55)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 26; i++) {
      let x = 70 + rand() * (W - 140);
      let y = rand() * H;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const steps = 6 + Math.floor(rand() * 10);
      for (let k = 0; k < steps; k++) {
        x += (rand() - 0.5) * 22;
        y += 10 + rand() * 26;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Concrete gutters on both edges
    ctx.fillStyle = '#a49d90';
    ctx.fillRect(0, 0, 50, H);
    ctx.fillRect(W - 50, 0, 50, H);
    ctx.fillStyle = 'rgba(60, 56, 50, 0.6)';
    ctx.fillRect(10, 0, 30, H);
    ctx.fillRect(W - 40, 0, 30, H);
    ctx.fillStyle = 'rgba(70, 66, 58, 0.5)';
    for (let y = 0; y < H; y += 64) {
      ctx.fillRect(0, y, 50, 2);
      ctx.fillRect(W - 50, y, 50, 2);
    }

    const paint = (x: number, w: number, color: string, dash?: [number, number]) => {
      ctx.fillStyle = color;
      if (!dash) {
        ctx.fillRect(x, 0, w, H);
      } else {
        for (let y = 0; y < H; y += dash[0] + dash[1]) ctx.fillRect(x, y, w, dash[0]);
      }
      // worn, speckled paint
      ctx.fillStyle = 'rgba(90, 88, 84, 0.45)';
      for (let i = 0; i < H * 0.9; i++) ctx.fillRect(x + rand() * w, rand() * H, 1.5, 1.5);
    };

    // White fog lines + double yellow centre line
    paint(58, 11, '#eceae4');
    paint(W - 69, 11, '#eceae4');
    paint(W / 2 - 13, 9, '#e5b22e');
    paint(W / 2 + 4, 9, '#e5b22e');

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 16;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createGrassTuftTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const rand = mulberry32(4242);
    for (let i = 0; i < 220; i++) {
      const x = 20 + rand() * 216;
      const h = 90 + rand() * 160;
      const lean = (rand() - 0.5) * 70;
      const tone = rand();
      const r = Math.floor(176 + tone * 60);
      const g = Math.floor(140 + tone * 50);
      const b = Math.floor(70 + tone * 40);
      ctx.strokeStyle = `rgba(${r},${g},${b},${0.7 + rand() * 0.3})`;
      ctx.lineWidth = 1 + rand() * 2.2;
      ctx.beginPath();
      ctx.moveTo(x, 256);
      ctx.quadraticCurveTo(x + lean * 0.3, 256 - h * 0.5, x + lean, 256 - h);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createCloudTexture(seed: number): THREE.CanvasTexture {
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
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.6, 'rgba(255,255,255,0.22)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Shade the underside so clouds read as lit from the low sun.
    const shade = ctx.createLinearGradient(0, 60, 0, 220);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(70,80,110,0.35)');
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 512, 256);
    const tex = new THREE.CanvasTexture(canvas);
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
    ctx.globalAlpha = 0.72;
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

    const roadMat = new THREE.MeshStandardMaterial({
      map: this.createJapaneseRoadTexture(),
      roughness: 0.86,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.group.add(new THREE.Mesh(geo, roadMat));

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
          color: 0x8f8678,
          roughness: 0.95,
          flatShading: true,
          side: THREE.DoubleSide,
        })
      )
    );

    // Japanese asphalt stencils
    const stencilSpecs: Array<{ idx: number; text: string; sub?: string; color: string; lane: number }> = [
      { idx: 18, text: `ST${this.config.stageNumber}`, sub: 'GO!!', color: '#ece9e2', lane: 0 },
      { idx: 68, text: '減速', sub: 'SLOW', color: '#e5b22e', lane: 2.2 },
      { idx: 132, text: '急', sub: 'CURVE', color: '#ece9e2', lane: -2.2 },
      { idx: 208, text: '危険', sub: 'CLIFF', color: '#e5b22e', lane: 0 },
      { idx: 288, text: '40', sub: 'DRIFT', color: '#ece9e2', lane: -2.0 },
      { idx: 365, text: '渋谷', sub: 'GOAL', color: '#ece9e2', lane: 0 },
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

    // Final crosswalks right before checkpoint portal
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf4f8ff });
    for (const idx of [405, 424, 442]) {
      const s = this.samples[idx];
      const cw = new THREE.Group();
      cw.position.copy(s.center).add(new THREE.Vector3(0, 0.06, 0));
      cw.lookAt(s.center.x + s.tangent.x, s.center.y + 0.06, s.center.z + s.tangent.z);
      const count = Math.max(3, Math.floor(this.roadHalfWidth / 1.4));
      for (let k = -count; k <= count; k++) {
        const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 4.2), stripeMat);
        stripe.rotation.x = -Math.PI / 2;
        stripe.position.x = k * 1.2;
        cw.add(stripe);
      }
      this.group.add(cw);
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
      color: 0xb9bcbd,
      metalness: 0.75,
      roughness: 0.42,
      side: THREE.DoubleSide,
    });
    const cliffMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.96,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const hazardMat = new THREE.MeshBasicMaterial({ map: this.createChevronSignTexture() });
    const dangerStripeMat = new THREE.MeshBasicMaterial({ color: 0xff2244, side: THREE.DoubleSide });
    const dangerWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

    const railPos: number[] = [];
    const railIdx: number[] = [];
    const cliffPos: number[] = [];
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
          addQuad(
            railPos,
            railIdx,
            e0.clone().add(new THREE.Vector3(0, 0.42, 0)),
            e0.clone().add(new THREE.Vector3(0, 0.92, 0)),
            e1.clone().add(new THREE.Vector3(0, 0.42, 0)),
            e1.clone().add(new THREE.Vector3(0, 0.92, 0))
          );

          if (i % 3 === 0) {
            dummy.position.set(e0.x, e0.y + 0.45, e0.z);
            dummy.rotation.set(0, Math.atan2(s0.tangent.x, s0.tangent.z), 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            postMatrices.push(dummy.matrix.clone());
          }
        } else if (b0 === 'cliff_wall' && b1 === 'cliff_wall') {
          const top0 = e0
            .clone()
            .addScaledVector(s0.right, side * 3.8)
            .add(new THREE.Vector3(0, 12.5 + ((i * 7) % 5), 0));
          const top1 = e1
            .clone()
            .addScaledVector(s1.right, side * 3.8)
            .add(new THREE.Vector3(0, 12.5 + (((i + 1) * 7) % 5), 0));
          addQuad(
            cliffPos,
            cliffIdx,
            e0.clone().add(new THREE.Vector3(0, -0.4, 0)),
            top0,
            e1.clone().add(new THREE.Vector3(0, -0.4, 0)),
            top1
          );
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
      // Sandstone strata: warm tan rock, darker toward the base, with per-vertex variation.
      const cols: number[] = [];
      const c = new THREE.Color();
      const baseY = this.samples[this.samples.length - 1].center.y;
      for (let k = 0; k < cliffPos.length; k += 3) {
        const y = cliffPos[k + 1];
        const n = Math.sin(y * 0.9 + cliffPos[k] * 0.07) * 0.5 + Math.sin(cliffPos[k + 2] * 0.13) * 0.5;
        const strata = 0.5 + 0.5 * Math.sin((y - baseY) * 1.7);
        c.setRGB(0.52 + n * 0.05 + strata * 0.06, 0.43 + n * 0.04 + strata * 0.04, 0.32 + n * 0.03);
        cols.push(c.r, c.g, c.b);
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      g.setIndex(cliffIdx);
      g.computeVertexNormals();
      const cliffMesh = new THREE.Mesh(g, cliffMat);
      cliffMesh.castShadow = true;
      this.group.add(cliffMesh);
    }

    if (postMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.14, 0.95, 0.14),
        new THREE.MeshStandardMaterial({ color: 0x8a8d8f, metalness: 0.6, roughness: 0.5 }),
        postMatrices.length
      );
      postMatrices.forEach((m, i) => inst.setMatrixAt(i, m));
      this.group.add(inst);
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
          color: 0xf2c55a,
          transparent: true,
          opacity: 0.32,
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
    const dummy = new THREE.Object3D();
    const rand = mulberry32(this.config.stageNumber * 131 + 7);

    // Wooden utility poles with cross-arms and sagging power lines
    const poleGeo = new THREE.CylinderGeometry(0.16, 0.22, 11, 7);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.95 });
    const armGeo = new THREE.BoxGeometry(2.6, 0.16, 0.16);
    const insulatorGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.28, 6);
    const insulatorMat = new THREE.MeshStandardMaterial({ color: 0x6b7b70, roughness: 0.4 });

    const poleMats: THREE.Matrix4[] = [];
    const armMats: THREE.Matrix4[] = [];
    const insMats: THREE.Matrix4[] = [];
    const wireTops: THREE.Vector3[][] = [[], [], []];

    for (let i = 4; i < N - 4; i += 9) {
      const s = this.samples[i];
      const side: -1 | 1 = s.leftBarrier === 'open_cliff' ? 1 : s.rightBarrier === 'open_cliff' ? -1 : 1;
      const base = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 2.2));
      const yaw = Math.atan2(s.tangent.x, s.tangent.z);
      const lean = (rand() - 0.5) * 0.05;

      dummy.position.set(base.x, base.y + 5.2, base.z);
      dummy.rotation.set(lean, yaw, lean * 0.6);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleMats.push(dummy.matrix.clone());

      dummy.position.set(base.x, base.y + 10.1, base.z);
      dummy.rotation.set(0, yaw + Math.PI / 2, 0);
      dummy.updateMatrix();
      armMats.push(dummy.matrix.clone());

      for (let k = 0; k < 3; k++) {
        const off = (k - 1) * 1.1;
        const ip = base.clone().addScaledVector(s.right, off);
        dummy.position.set(ip.x, base.y + 10.32, ip.z);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        insMats.push(dummy.matrix.clone());
        wireTops[k].push(new THREE.Vector3(ip.x, base.y + 10.45, ip.z));
      }
    }

    const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], cast = true) => {
      if (mats.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, mats.length);
      mats.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.castShadow = cast;
      this.group.add(inst);
    };
    addInst(poleGeo, poleMat, poleMats);
    addInst(armGeo, poleMat, armMats);
    addInst(insulatorGeo, insulatorMat, insMats, false);

    // Catenary wires between consecutive poles (skip spans that jump across the road).
    const wirePts: number[] = [];
    for (const line of wireTops) {
      for (let k = 0; k < line.length - 1; k++) {
        const a = line[k];
        const b = line[k + 1];
        if (a.distanceTo(b) > 45) continue;
        const segs = 10;
        for (let t = 0; t < segs; t++) {
          const u0 = t / segs;
          const u1 = (t + 1) / segs;
          const sag0 = Math.sin(u0 * Math.PI) * 0.9;
          const sag1 = Math.sin(u1 * Math.PI) * 0.9;
          wirePts.push(
            THREE.MathUtils.lerp(a.x, b.x, u0), THREE.MathUtils.lerp(a.y, b.y, u0) - sag0, THREE.MathUtils.lerp(a.z, b.z, u0),
            THREE.MathUtils.lerp(a.x, b.x, u1), THREE.MathUtils.lerp(a.y, b.y, u1) - sag1, THREE.MathUtils.lerp(a.z, b.z, u1)
          );
        }
      }
    }
    if (wirePts.length > 0) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
      this.group.add(
        new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x1d1b19, transparent: true, opacity: 0.85 }))
      );
    }

    // Yellow curve-warning signs at the sharper bends
    const signTex = this.createCurveWarningTexture();
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.55 });
    const signPostMat = new THREE.MeshStandardMaterial({ color: 0x8c8f92, metalness: 0.6, roughness: 0.5 });
    for (const idx of [88, 175, 258, 336]) {
      const s = this.samples[idx];
      const side: -1 | 1 = s.curvature > 0 ? -1 : 1;
      const p = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 0.9));
      const g = new THREE.Group();
      g.position.copy(p);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6), signPostMat);
      post.position.y = 1.3;
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 0.05), signMat);
      board.position.y = 2.55;
      board.rotation.z = Math.PI / 4;
      board.castShadow = true;
      const ahead = s.center.clone().addScaledVector(s.tangent, -20);
      g.lookAt(ahead.x, p.y, ahead.z);
      g.add(post, board);
      this.group.add(g);
    }

    // Coast live oaks: twisted trunks under broad clumpy canopies
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.55, 5.2, 6);
    trunkGeo.translate(0, 2.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.95 });
    const canopyGeo = new THREE.IcosahedronGeometry(1, 1);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true });
    const leafPalette = [0x5d6a33, 0x6e7538, 0x4f5c2e, 0x7a7a3e];

    const trunkMats: THREE.Matrix4[] = [];
    const canopyMats: THREE.Matrix4[] = [];
    const canopyCols: THREE.Color[] = [];

    for (let i = 6; i < N - 4; i += 3) {
      const s = this.samples[i];
      for (const side of [-1, 1] as const) {
        const barrier = side === -1 ? s.leftBarrier : s.rightBarrier;
        if (barrier === 'open_cliff') continue;
        if (rand() > (barrier === 'cliff_wall' ? 0.35 : 0.55)) continue;
        const dist = this.shoulderHalfWidth + (barrier === 'cliff_wall' ? 7 : 4) + rand() * 14;
        const p = s.center.clone().addScaledVector(s.right, side * dist);
        const lift = barrier === 'cliff_wall' ? 11 + rand() * 3 : -0.4;
        const scale = 0.8 + rand() * 0.7;
        const baseY = p.y + lift;
        const tilt = (rand() - 0.5) * 0.5;

        dummy.position.set(p.x, baseY, p.z);
        dummy.rotation.set(tilt * 0.4, rand() * Math.PI * 2, tilt);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        trunkMats.push(dummy.matrix.clone());

        const clumps = 4 + Math.floor(rand() * 3);
        for (let k = 0; k < clumps; k++) {
          const a = rand() * Math.PI * 2;
          const r = (1 + rand() * 2.6) * scale;
          dummy.position.set(p.x + Math.cos(a) * r, baseY + (4.6 + rand() * 1.8) * scale, p.z + Math.sin(a) * r);
          dummy.rotation.set(rand(), rand(), rand());
          dummy.scale.set((2.2 + rand() * 1.4) * scale, (1.3 + rand() * 0.7) * scale, (2.2 + rand() * 1.4) * scale);
          dummy.updateMatrix();
          canopyMats.push(dummy.matrix.clone());
          canopyCols.push(new THREE.Color(leafPalette[Math.floor(rand() * leafPalette.length)]));
        }
      }
    }
    addInst(trunkGeo, trunkMat, trunkMats);
    if (canopyMats.length > 0) {
      const inst = new THREE.InstancedMesh(canopyGeo, canopyMat, canopyMats.length);
      canopyMats.forEach((m, i) => {
        inst.setMatrixAt(i, m);
        inst.setColorAt(i, canopyCols[i]);
      });
      inst.castShadow = true;
      this.group.add(inst);
    }

    // Dry golden grass tufts lining the shoulders
    const grassMat = new THREE.MeshStandardMaterial({
      map: this.createGrassTuftTexture(),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 1,
      color: 0xffffff,
    });
    const tuftGeo = new THREE.PlaneGeometry(1.6, 1.1);
    tuftGeo.translate(0, 0.55, 0);
    const crossGeo = tuftGeo.clone().rotateY(Math.PI / 2);
    const tuftMats: THREE.Matrix4[] = [];
    for (let i = 0; i < N - 1; i++) {
      const s = this.samples[i];
      for (const side of [-1, 1] as const) {
        const barrier = side === -1 ? s.leftBarrier : s.rightBarrier;
        const count = barrier === 'open_cliff' ? 2 : 3;
        for (let k = 0; k < count; k++) {
          const along = rand() * 2.6;
          const outward = this.shoulderHalfWidth + 0.5 + rand() * (barrier === 'cliff_wall' ? 2.6 : 5);
          const p = s.center.clone().addScaledVector(s.tangent, along).addScaledVector(s.right, side * outward);
          const sc = 0.7 + rand() * 1.1;
          dummy.position.set(p.x, p.y - 0.15, p.z);
          dummy.rotation.set(0, rand() * Math.PI, 0);
          dummy.scale.set(sc, sc * (0.8 + rand() * 0.6), sc);
          dummy.updateMatrix();
          tuftMats.push(dummy.matrix.clone());
        }
      }
    }
    addInst(tuftGeo, grassMat, tuftMats, false);
    addInst(crossGeo, grassMat, tuftMats, false);

    // Golden grass verge strips either side of the shoulder
    const vergePos: number[] = [];
    const vergeIdx: number[] = [];
    for (const side of [-1, 1] as const) {
      const base = vergePos.length / 3;
      for (let i = 0; i < N; i++) {
        const s = this.samples[i];
        const inner = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 0.15));
        const outer = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 7));
        outer.y -= 0.5;
        vergePos.push(inner.x, inner.y - 0.05, inner.z, outer.x, outer.y, outer.z);
        if (i < N - 1) {
          const a = base + i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          if (side === 1) vergeIdx.push(a, b, c, b, d, c);
          else vergeIdx.push(a, c, b, b, c, d);
        }
      }
    }
    const vg = new THREE.BufferGeometry();
    vg.setAttribute('position', new THREE.Float32BufferAttribute(vergePos, 3));
    vg.setIndex(vergeIdx);
    vg.computeVertexNormals();
    this.group.add(
      new THREE.Mesh(vg, new THREE.MeshStandardMaterial({ color: 0xa88c55, roughness: 1, side: THREE.DoubleSide }))
    );
  }

  private createCurveWarningTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#e8b923';
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 14;
    ctx.strokeRect(14, 14, 228, 228);
    // Arrow drawn rotated back by 45deg so it reads upright on the diamond.
    ctx.translate(128, 128);
    ctx.rotate(-Math.PI / 4);
    ctx.lineWidth = 22;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, 70);
    ctx.lineTo(-10, -5);
    ctx.quadraticCurveTo(-10, -40, 30, -40);
    ctx.stroke();
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.moveTo(26, -72);
    ctx.lineTo(66, -40);
    ctx.lineTo(26, -8);
    ctx.closePath();
    ctx.fill();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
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
      this.samples[4],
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
    const rightP = new THREE.Mesh(new THREE.BoxGeometry(0.75, 8.6, 0.75), pillarMat);
    rightP.position.set(span, 4.3, 0);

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
    const rightCol = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.52, 10.5, 10), redMat);
    rightCol.position.set(span, 5.2, 0);

    const topBeam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 5.2, 1.0, 1.3), redMat);
    topBeam.position.set(0, 10.5, 0);
    const topCap = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 6.0, 0.4, 1.5), darkMat);
    topCap.position.set(0, 11.15, 0);
    const midBeam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 2.4, 0.7, 0.75), redMat);
    midBeam.position.set(0, 8.4, 0);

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

  private createBuildingFacadeTexture(accentHex: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#cdbb9c';
    ctx.fillRect(0, 0, 256, 512);

    for (let y = 24; y < 480; y += 34) {
      for (let x = 18; x < 236; x += 36) {
        const lit = (x * 7 + y * 13) % 5 !== 0;
        ctx.fillStyle = lit ? ((x + y) % 3 === 0 ? '#f3d7a2' : '#5d6b75') : '#3c4148';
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

    const floorColor = 0x9a8350;

    const valleyFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(2600, 2600),
      new THREE.MeshStandardMaterial({ color: floorColor, roughness: 0.92 })
    );
    valleyFloor.rotation.x = -Math.PI / 2;
    valleyFloor.position.set(80, -35, 160);
    this.group.add(valleyFloor);

    const bay = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 900),
      new THREE.MeshStandardMaterial({
        color: 0x2f5670,
        normalMap: createWaveNormalTexture(),
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughness: 0.16,
        metalness: 0.35,
      })
    );
    (bay.material as THREE.MeshStandardMaterial).normalMap!.repeat.set(36, 36);
    bay.rotation.x = -Math.PI / 2;
    bay.position.set(-220, -34.2, 260);
    this.group.add(bay);

    // Sea stacks off the coast
    const stackMat = new THREE.MeshStandardMaterial({ color: 0x7d6a55, roughness: 0.95, flatShading: true });
    const stackRand = mulberry32(this.config.stageNumber * 59 + 3);
    for (let k = 0; k < 7; k++) {
      const geo = new THREE.DodecahedronGeometry(1, 1);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let v = 0; v < pos.count; v++) {
        pos.setXYZ(v, pos.getX(v) * (0.8 + stackRand() * 0.4), pos.getY(v), pos.getZ(v) * (0.8 + stackRand() * 0.4));
      }
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, stackMat);
      const sx = 10 + stackRand() * 18;
      m.scale.set(sx, 14 + stackRand() * 26, sx * (0.7 + stackRand() * 0.5));
      m.position.set(-330 + stackRand() * 220, -36, 140 + stackRand() * 320);
      m.rotation.y = stackRand() * Math.PI;
      this.group.add(m);
    }

    const neonColors = [0xd8c7a8, 0xc9b493, 0xe3d6bd, 0xbfae92, 0xd2c1a0];
    const facadeMats = neonColors.map(
      (c) => new THREE.MeshStandardMaterial({ map: this.createBuildingFacadeTexture(c), roughness: 0.6 })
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
        new THREE.MeshStandardMaterial({ color: neonColors[idx % neonColors.length], roughness: 0.8 })
      );
      trim.position.set(x, yBase + h - 0.8, z);
      this.group.add(trim);
    });

    const peakColor = 0x8c7650;
    const peakMat = new THREE.MeshStandardMaterial({ color: peakColor, roughness: 0.9, flatShading: true });
    const peaks = [
      { x: -190, z: -260, r: 170, h: 240 },
      { x: 260, z: -310, r: 190, h: 265 },
      { x: 380, z: 30, r: 165, h: 215 },
      { x: -240, z: 20, r: 160, h: 195 },
      { x: 340, z: 420, r: 210, h: 245 },
    ];
    for (const p of peaks) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(p.r, p.h, 7), peakMat);
      m.position.set(p.x, -35 + p.h * 0.5, p.z);
      this.group.add(m);
    }

    const cloudTint =
      this.config.theme === 'overdrive' ? 0xffb39a : this.config.theme === 'neon_storm' ? 0xe8ecef : 0xffe6cc;
    const cloudSpots = [
      [-140, 170, 520, 260],
      [280, 150, 560, 300],
      [60, 200, 720, 380],
      [-300, 140, 300, 220],
      [380, 185, 240, 260],
      [-60, 230, 900, 420],
      [180, 120, 860, 300],
    ];
    cloudSpots.forEach(([x, y, z, w], k) => {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.createCloudTexture(900 + k * 17),
          color: cloudTint,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          fog: false,
        })
      );
      sprite.scale.set(w, w * 0.42, 1);
      sprite.position.set(x, y, z);
      this.group.add(sprite);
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
    const rel = new THREE.Vector3().subVectors(pos, sample.center);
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
      progressNorm: bestIdx / (N - 1),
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
      Math.sin(u * 3 + v * 1) * 0.5 +
      Math.sin(u * 5 - v * 4) * 0.3 +
      Math.sin(u * 11 + v * 7) * 0.15 +
      Math.sin(u * 2 - v * 9) * 0.2
    );
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = h(x + 1, y) - h(x - 1, y);
      const dy = h(x, y + 1) - h(x, y - 1);
      const n = new THREE.Vector3(-dx * 2.2, -dy * 2.2, 1).normalize();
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
