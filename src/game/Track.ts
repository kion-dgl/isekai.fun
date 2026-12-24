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
    this.buildRoadsideTerrainAndForest();
    this.buildDistantCliffsAndWaterfalls();
    this.buildGuardrailBanners();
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

    const roadMat = new THREE.MeshStandardMaterial({
      map: this.createJapaneseRoadTexture(),
      roughness: 0.82,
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
      { idx: 18, text: `ST${this.config.stageNumber}`, sub: 'GO!!', color: '#00f0ff', lane: 0 },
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
      color: 0xf0f4fa,
      metalness: 0.35,
      roughness: 0.35,
      side: THREE.DoubleSide,
    });
    const cliffMat = new THREE.MeshLambertMaterial({
      map: createStoneWallTexture(),
      color: this.config.theme === 'cyber_dusk' ? 0xb0a8bf : 0xc9c6bd,
      vertexColors: true,
      flatShading: true,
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
          const u0 = s0.distance / 4;
          const u1 = s1.distance / 4;
          const h0 = e0.distanceTo(top0) / 4;
          const h1 = e1.distanceTo(top1) / 4;
          cliffUv.push(u0, 0, u0, h0, u1, 0, u1, h1);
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
      this.group.add(cliffMesh);
    }

    if (postMatrices.length > 0) {
      const inst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.14, 0.95, 0.14),
        new THREE.MeshStandardMaterial({ color: 0x677287, metalness: 0.5 }),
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
    const dummy = new THREE.Object3D();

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
    this.group.add(this.createSkyDome());

    const floorColor =
      this.config.theme === 'sunset'
        ? 0x3d5a34
        : this.config.theme === 'cyber_dusk'
          ? 0x2d2445
          : this.config.theme === 'neon_storm'
            ? 0x1d344d
            : 0x3b1f33;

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
        color: this.config.theme === 'neon_storm' ? 0x2678b8 : 0x3b6ea5,
        emissive: 0x2b3e5e,
        normalMap: createWaveNormalTexture(),
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.18,
        metalness: 0.55,
      })
    );
    (bay.material as THREE.MeshStandardMaterial).normalMap!.repeat.set(40, 40);
    bay.rotation.x = -Math.PI / 2;
    bay.position.set(-220, -34.2, 260);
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

    const peakColor =
      this.config.theme === 'cyber_dusk' ? 0x4b3c6e : this.config.theme === 'neon_storm' ? 0x2c4a6b : 0x46644a;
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

    const sunColor =
      this.config.theme === 'neon_storm' ? 0x8ef7ff : this.config.theme === 'overdrive' ? 0xff4757 : 0xfff6e0;
    const sun = new THREE.Mesh(
      new THREE.SphereGeometry(44, 24, 24),
      new THREE.MeshBasicMaterial({ color: sunColor, fog: false })
    );
    sun.position.set(160, 145, 760);
    this.group.add(sun);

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

    // Lateral profile per barrier type: [offset from road edge, height relative to road edge]
    type Prof = Array<[number, number]>;
    const profileFor = (s: TrackSample, side: -1 | 1, i: number): Prof => {
      const b = side === -1 ? s.leftBarrier : s.rightBarrier;
      if (b === 'cliff_wall') {
        const top = 12.5 + ((i * 7) % 5);
        return [[3.6, top - 0.6], [9, top + 2.5], [30, top + 11], [70, top + 22]];
      }
      // Height of the valley floor relative to this stretch of road.
      const floorRel = -35 - s.center.y - 1;
      if (b === 'guardrail') {
        return [[0.2, -0.25], [4, -2.2], [22, Math.max(-9, floorRel)], [70, Math.min(-26, floorRel)]];
      }
      // Open cliff: a near-vertical rock face straight down to the valley, so a truck
      // that goes over the edge falls clear of it.
      return [[0.15, -0.6], [0.9, Math.max(-24, floorRel)], [1.6, floorRel * 0.7], [2.6, floorRel]];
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

    const heightAt = (prof: Prof, d: number): number => {
      if (d <= prof[0][0]) return prof[0][1];
      for (let k = 0; k < prof.length - 1; k++) {
        const [d0, h0] = prof[k];
        const [d1, h1] = prof[k + 1];
        if (d <= d1) return THREE.MathUtils.lerp(h0, h1, (d - d0) / (d1 - d0));
      }
      return prof[prof.length - 1][1];
    };

    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const c = new THREE.Color();
    const grass = new THREE.Color(this.config.theme === 'sunset' ? 0x4f7a34 : 0x3f5236);
    const forestFloor = new THREE.Color(this.config.theme === 'sunset' ? 0x34552a : 0x2c3a2a);
    const rock = new THREE.Color(this.config.theme === 'cyber_dusk' ? 0x5e566b : 0x666a66);

    const placements: Array<{ i: number; side: -1 | 1; prof: Prof; maxD: number }> = [];

    for (const side of [-1, 1] as const) {
      const base = pos.length / 3;
      const cols = 4;
      for (let i = 0; i < N; i++) {
        const s = this.samples[i];
        const b = side === -1 ? s.leftBarrier : s.rightBarrier;
        const prof = profileFor(s, side, i);
        const maxD = Math.min(prof[prof.length - 1][0], clearance(i, side));
        placements.push({ i, side, prof, maxD });
        for (let k = 0; k < cols; k++) {
          const d = Math.min(prof[k][0], maxD);
          const h = heightAt(prof, d) + (k > 0 ? (rand() - 0.5) * 1.6 : 0);
          const x = s.center.x + s.right.x * side * (SH + d);
          const z = s.center.z + s.right.z * side * (SH + d);
          pos.push(x, s.center.y + h, z);
          const t = k / (cols - 1);
          if (b === 'open_cliff') c.copy(rock).lerp(forestFloor, t * 0.4);
          else if (b === 'cliff_wall') c.copy(forestFloor);
          else c.copy(grass).lerp(forestFloor, t);
          const v = 0.88 + rand() * 0.2;
          col.push(c.r * v, c.g * v, c.b * v);
        }
        if (i < N - 1) {
          for (let k = 0; k < cols - 1; k++) {
            const a0 = base + i * cols + k;
            const a1 = a0 + 1;
            const b0 = a0 + cols;
            const b1 = b0 + 1;
            if (side === 1) idx.push(a0, b0, a1, a1, b0, b1);
            else idx.push(a0, a1, b0, a1, b1, b0);
          }
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.group.add(
      new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }))
    );

    // --- Forest: broadleaf trees + cedars + roadside bushes, all on the ground ---
    const dummy = new THREE.Object3D();
    const trunkMats: THREE.Matrix4[] = [];
    const broadMats: THREE.Matrix4[] = [];
    const broadCols: THREE.Color[] = [];
    const cedarMats: THREE.Matrix4[] = [];
    const cedarCols: THREE.Color[] = [];
    const bushMats: THREE.Matrix4[] = [];
    const bushCols: THREE.Color[] = [];
    const palette = this.leafPalette().map((h) => new THREE.Color(h));
    const pick = () => palette[Math.floor(rand() * palette.length)].clone().multiplyScalar(0.85 + rand() * 0.3);

    const plant = (x: number, y: number, z: number, scale: number, cedar: boolean) => {
      // trunk base sunk 0.4 m into the ground
      dummy.position.set(x, y - 0.4, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(scale, scale * (cedar ? 1.3 : 1), scale);
      dummy.updateMatrix();
      trunkMats.push(dummy.matrix.clone());
      if (cedar) {
        dummy.position.set(x, y + 7.5 * scale, z);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        cedarMats.push(dummy.matrix.clone());
        cedarCols.push(pick().multiplyScalar(0.8));
      } else {
        dummy.position.set(x, y + 5.2 * scale, z);
        dummy.rotation.set(rand(), rand() * 6, rand());
        dummy.scale.set(scale * (3.2 + rand() * 1.4), scale * (2.6 + rand() * 1.0), scale * (3.2 + rand() * 1.4));
        dummy.updateMatrix();
        broadMats.push(dummy.matrix.clone());
        broadCols.push(pick());
      }
    };

    for (const pl of placements) {
      const s = this.samples[pl.i];
      const b = pl.side === -1 ? s.leftBarrier : s.rightBarrier;
      if (b === 'open_cliff') continue;
      const start = b === 'cliff_wall' ? 5 : 2.2;
      if (pl.maxD <= start + 1) continue;
      const count = b === 'cliff_wall' ? 3 : 2;
      for (let k = 0; k < count; k++) {
        const d = start + Math.pow(rand(), 1.4) * (pl.maxD - start);
        const along = (rand() - 0.5) * 2.4;
        const x = s.center.x + s.right.x * pl.side * (SH + d) + s.tangent.x * along;
        const z = s.center.z + s.right.z * pl.side * (SH + d) + s.tangent.z * along;
        const y = s.center.y + heightAt(pl.prof, d);
        plant(x, y, z, 0.75 + rand() * 0.7, rand() < 0.35);
      }
      // Low bushes right along the shoulder for that dense, close-to-the-road foliage
      if (b === 'guardrail' && rand() < 0.8) {
        const d = 1.2 + rand() * 2.2;
        const x = s.center.x + s.right.x * pl.side * (SH + d);
        const z = s.center.z + s.right.z * pl.side * (SH + d);
        const y = s.center.y + heightAt(pl.prof, d);
        const sc = 0.9 + rand() * 0.9;
        dummy.position.set(x, y + 0.3 * sc, z);
        dummy.rotation.set(rand(), rand() * 6, rand());
        dummy.scale.set(sc * 1.6, sc, sc * 1.6);
        dummy.updateMatrix();
        bushMats.push(dummy.matrix.clone());
        bushCols.push(pick());
      }
    }

    // Valley-floor forest, kept away from the road and the finish city
    const floorY = -35;
    const endZ = this.samples[N - 1].center.z;
    for (let k = 0; k < 900; k++) {
      const x = this.bounds.minX - 260 + rand() * (this.bounds.maxX - this.bounds.minX + 520);
      const z = this.bounds.minZ - 260 + rand() * (this.bounds.maxZ - this.bounds.minZ + 520);
      if (x < -170 && z > 0) continue; // the bay
      if (z > endZ - 160) continue; // the city
      let near = false;
      for (let j = 0; j < N; j += 3) {
        const cc = this.samples[j].center;
        if ((x - cc.x) ** 2 + (z - cc.z) ** 2 < 900) {
          near = true;
          break;
        }
      }
      if (near) continue;
      plant(x, floorY, z, 1.1 + rand() * 0.9, rand() < 0.4);
    }

    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.42, 6, 5);
    trunkGeo.translate(0, 3, 0);
    const add = (g: THREE.BufferGeometry, mats: THREE.Matrix4[], cols: THREE.Color[] | null, color = 0xffffff) => {
      if (mats.length === 0) return;
      const inst = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ color, flatShading: true }), mats.length);
      mats.forEach((m, i) => {
        inst.setMatrixAt(i, m);
        if (cols) inst.setColorAt(i, cols[i]);
      });
      inst.computeBoundingSphere();
      this.group.add(inst);
    };
    add(trunkGeo, trunkMats, null, 0x4a3828);
    add(new THREE.IcosahedronGeometry(1, 1), broadMats, broadCols);
    add(mergeCedarTiers(), cedarMats, cedarCols);
    add(new THREE.IcosahedronGeometry(1, 0), bushMats, bushCols);
  }

  /** Big rock faces out in the valley with waterfalls pouring down them. */
  private buildDistantCliffsAndWaterfalls(): void {
    const N = this.samples.length;
    const rand = mulberry32(this.config.stageNumber * 71 + 29);
    const cx = (this.bounds.minX + this.bounds.maxX) / 2;
    const cz = (this.bounds.minZ + this.bounds.maxZ) / 2;
    const floorY = -35;

    const rockMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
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
      const face = new THREE.PlaneGeometry(width, height, 24, 18);
      const fp = face.attributes.position as THREE.BufferAttribute;
      const fc: number[] = [];
      const rockC = new THREE.Color(0x77766e);
      const ledgeC = new THREE.Color(this.leafPalette()[0]);
      const tmp = new THREE.Color();
      for (let v = 0; v < fp.count; v++) {
        const vx = fp.getX(v);
        const vy = fp.getY(v);
        const edge = Math.abs(vx) / (width / 2);
        const n =
          Math.sin(vx * 0.11 + vy * 0.05) * 4 + Math.sin(vy * 0.23 + vx * 0.03) * 3 + (rand() - 0.5) * 3.5;
        const topCurve = vy > height / 2 - 1 ? -edge * edge * 30 : 0;
        fp.setXYZ(v, vx, vy + height / 2 + topCurve, n - edge * edge * 25);
        const ledge = Math.max(0, Math.sin(vy * 0.18 + vx * 0.02)) > 0.82 ? 0.6 : 0;
        tmp.copy(rockC).multiplyScalar(0.8 + rand() * 0.3).lerp(ledgeC, ledge);
        fc.push(tmp.r, tmp.g, tmp.b);
      }
      face.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
      face.computeVertexNormals();
      g.add(new THREE.Mesh(face, rockMat));

      // Forest along the clifftop
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(width * 0.48, width * 0.52, 8, 12, 1),
        new THREE.MeshLambertMaterial({ color: this.leafPalette()[2], flatShading: true })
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
    let n = 0;
    for (let i = 20; i < N - 20; i += 11) {
      const s = this.samples[i];
      for (const side of [-1, 1] as const) {
        const b = side === -1 ? s.leftBarrier : s.rightBarrier;
        const bNext = side === -1 ? this.samples[i + 2].leftBarrier : this.samples[i + 2].rightBarrier;
        if (b !== 'guardrail' || bNext !== 'guardrail') continue;
        if ((i + (side > 0 ? 5 : 0)) % 22 > 11) continue;
        const p = s.center.clone().addScaledVector(s.right, side * (this.shoulderHalfWidth + 0.2));
        const m = new THREE.Mesh(geo, mats[n++ % mats.length]);
        m.position.set(p.x, p.y + 1.1, p.z);
        m.lookAt(s.center.x, p.y + 1.1, s.center.z);
        this.group.add(m);
      }
    }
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

/** Two stacked cones in one geometry, same footprint as the old single cone (radius 2.9, height 9.6). */
function mergeCedarTiers(): THREE.BufferGeometry {
  const lower = new THREE.ConeGeometry(2.9, 6.2, 7).toNonIndexed();
  lower.translate(0, -1.7, 0);
  const upper = new THREE.ConeGeometry(2.0, 5.4, 7).toNonIndexed();
  upper.translate(0, 2.1, 0);
  const pos = new Float32Array(lower.attributes.position.array.length + upper.attributes.position.array.length);
  pos.set(lower.attributes.position.array as Float32Array, 0);
  pos.set(upper.attributes.position.array as Float32Array, lower.attributes.position.array.length);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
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
