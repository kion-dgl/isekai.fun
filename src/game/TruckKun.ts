import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VehicleSkin } from '../types';
import { createContactShadowTexture, createLightPoolTexture, createSmokePuffTexture } from './SceneryDetail';

interface PooledParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size0: number;
}

const MAX_SMOKE = 110;
const MAX_SPARKS = 72;
const MAX_SKID_SEGS = 220;
const TRAIL_POINTS = 22;

export class TruckKun {
  public readonly root = new THREE.Group();
  public readonly bodyTiltGroup = new THREE.Group();
  public readonly modelContainer = new THREE.Group();

  private readonly frontLeftWheel = new THREE.Group();
  private readonly frontRightWheel = new THREE.Group();
  private readonly spinningMeshes: THREE.Object3D[] = [];
  private readonly brakeLightMat: THREE.MeshBasicMaterial;
  private readonly sirenLeftMat: THREE.MeshBasicMaterial;
  private readonly sirenRightMat: THREE.MeshBasicMaterial;
  private readonly coreMat: THREE.MeshStandardMaterial;

  private readonly smokePool: PooledParticle[] = [];
  private readonly sparkPool: PooledParticle[] = [];
  private readonly smokeInst: THREE.InstancedMesh;
  private readonly smokeAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly sparkInst: THREE.InstancedMesh;
  private readonly skidInst: THREE.InstancedMesh;
  private skidWriteIdx = 0;
  private skidActiveCount = 0;
  private lastDriftLeftPos: THREE.Vector3 | null = null;
  private lastDriftRightPos: THREE.Vector3 | null = null;
  private readonly particleRoot = new THREE.Group();
  private readonly tireStreakRoot = new THREE.Group();
  private readonly tireStreaks: THREE.Mesh[] = [];
  private readonly streakUnitGeo = new THREE.PlaneGeometry(0.32, 1.0);
  private readonly _pDummy = new THREE.Object3D();
  private readonly _pLook = new THREE.Vector3();
  private readonly _pTmpA = new THREE.Vector3();
  private readonly _pTmpB = new THREE.Vector3();
  private readonly _skidColorDark = new THREE.Color(0x161922);
  private readonly _skidColorRed = new THREE.Color(0x9e0715);
  private readonly tailGlowMat: THREE.MeshBasicMaterial;
  private readonly trailMeshes: Array<{
    mesh: THREE.Mesh;
    posAttr: THREE.BufferAttribute;
    points: THREE.Vector3[];
    active: number;
    sideX: number;
  }> = [];
  private redStreakDistRemaining = 0;
  private redStreakTotalDist = 14;
  private lastRearLeftPos: THREE.Vector3 | null = null;
  private lastRearRightPos: THREE.Vector3 | null = null;

  private sirenTime = 0;
  private smokeAccum = 0;
  private sparkAccum = 0;
  private currentSkin: VehicleSkin = 'truck';

  constructor(scene: THREE.Scene) {
    this.brakeLightMat = new THREE.MeshBasicMaterial({ color: 0xaa1122 });
    this.tailGlowMat = new THREE.MeshBasicMaterial({
      map: createLightPoolTexture(),
      color: 0xff2244,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sirenLeftMat = new THREE.MeshBasicMaterial({ color: 0xff2a85 });
    this.sirenRightMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    this.coreMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00aaff,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });

    // Instanced GPU-billboarded soft tire smoke pool (1 draw call for up to 110 puffs!)
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeAlphas = new Float32Array(MAX_SMOKE);
    this.smokeAlphaAttr = new THREE.InstancedBufferAttribute(smokeAlphas, 1);
    this.smokeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aAlpha', this.smokeAlphaAttr);
    const smokeTex = createSmokePuffTexture();
    const smokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: smokeTex },
        uColor: { value: new THREE.Color(0xe6eefc) },
      },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying vec2 vUv;
        varying float vAlpha;
        void main() {
          vUv = uv;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float scale = length(vec3(instanceMatrix[0].xyz));
          mvPosition.xy += position.xy * scale;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying float vAlpha;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float a = tex.a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(tex.rgb * uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
    this.smokeInst.count = 0;
    this.smokeInst.frustumCulled = false;
    this.particleRoot.add(this.smokeInst);

    // Instanced spark streaks (1 draw call for up to 72 sparks!)
    const sparkGeo = new THREE.BoxGeometry(0.075, 0.075, 0.55);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffd54a,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkInst.count = 0;
    this.sparkInst.frustumCulled = false;
    this.particleRoot.add(this.sparkInst);

    // Pooled 1-draw-call drift skidmark & red tire streak ring buffer
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.skidInst = new THREE.InstancedMesh(this.streakUnitGeo, skidMat, MAX_SKID_SEGS);
    this.skidInst.count = 0;
    this.skidInst.frustumCulled = false;
    this.tireStreakRoot.add(this.skidInst);

    // Soft contact shadow directly under Truck-kun's chassis
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.85, 5.35),
      new THREE.MeshBasicMaterial({
        map: createContactShadowTexture(),
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(0, 0.045, 0.02);
    this.root.add(contactShadow);

    this.root.add(this.bodyTiltGroup);
    this.bodyTiltGroup.add(this.modelContainer);
    this.buildPlaceholderKeiTruck();
    this.buildWheels();
    this.buildHeadlights();
    this.buildTaillightTrails();
    scene.add(this.root);
    scene.add(this.particleRoot);
    scene.add(this.tireStreakRoot);
  }

  private buildTaillightTrails(): void {
    for (const sideX of [-0.68, 0.68]) {
      const vertCount = TRAIL_POINTS * 2;
      const positions = new Float32Array(vertCount * 3);
      const colors = new Float32Array(vertCount * 3);
      const indices: number[] = [];
      for (let i = 0; i < TRAIL_POINTS; i++) {
        const fade = Math.pow(1 - i / (TRAIL_POINTS - 1), 1.6);
        // Additive red ribbon fades smoothly to black (invisible)
        for (let k = 0; k < 2; k++) {
          const vi = (i * 2 + k) * 3;
          colors[vi] = 1.0 * fade;
          colors[vi + 1] = 0.08 * fade;
          colors[vi + 2] = 0.18 * fade;
        }
        if (i < TRAIL_POINTS - 1) {
          const a = i * 2;
          indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setIndex(indices);
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.particleRoot.add(mesh);
      const points = Array.from({ length: TRAIL_POINTS }, () => new THREE.Vector3());
      this.trailMeshes.push({ mesh, posAttr, points, active: 0, sideX });
    }
  }

  public getVehicleSkin(): VehicleSkin {
    return this.currentSkin;
  }

  public setVehicleSkin(skin: VehicleSkin): void {
    if (this.currentSkin === skin) return;
    this.currentSkin = skin;
    this.modelContainer.clear();
    if (skin === 'cybertruck') {
      this.buildCybertruckModel();
    } else {
      this.buildPlaceholderKeiTruck();
    }
  }

  /**
   * Paints fading dark-red tire tracks on the asphalt behind Truck-kun's rear wheels
   * for `distanceMeters` (triggered when running over @WagieWeeb!).
   */
  public triggerRedTireStreaks(distanceMeters = 14): void {
    this.redStreakTotalDist = distanceMeters;
    this.redStreakDistRemaining = distanceMeters;
    this.lastRearLeftPos = this.getRearWheelWorldPos(-0.92);
    this.lastRearRightPos = this.getRearWheelWorldPos(0.92);
  }

  public clearTireStreaks(): void {
    this.redStreakDistRemaining = 0;
    this.lastRearLeftPos = null;
    this.lastRearRightPos = null;
    this.lastDriftLeftPos = null;
    this.lastDriftRightPos = null;
    this.skidWriteIdx = 0;
    this.skidActiveCount = 0;
    this.skidInst.count = 0;
    for (const tr of this.trailMeshes) {
      tr.active = 0;
      tr.mesh.visible = false;
    }
    for (const m of this.tireStreaks) {
      this.tireStreakRoot.remove(m);
      (m.material as THREE.Material).dispose();
    }
    this.tireStreaks.length = 0;
  }

  private pushSkidSegment(prev: THREE.Vector3, curr: THREE.Vector3, isRed: boolean): void {
    const len = prev.distanceTo(curr);
    if (len < 0.14 || len > 5.0) return;

    this._pDummy.position.copy(prev).add(curr).multiplyScalar(0.5);
    this._pDummy.lookAt(curr);
    this._pDummy.rotateX(Math.PI / 2);
    this._pDummy.scale.set(isRed ? 1.15 : 0.95, len + 0.08, 1);
    this._pDummy.updateMatrix();

    const slot = this.skidWriteIdx;
    this.skidInst.setMatrixAt(slot, this._pDummy.matrix);
    this.skidInst.setColorAt(slot, isRed ? this._skidColorRed : this._skidColorDark);
    this.skidWriteIdx = (this.skidWriteIdx + 1) % MAX_SKID_SEGS;
    this.skidActiveCount = Math.min(MAX_SKID_SEGS, this.skidActiveCount + 1);
    this.skidInst.count = this.skidActiveCount;
    this.skidInst.instanceMatrix.needsUpdate = true;
    if (this.skidInst.instanceColor) this.skidInst.instanceColor.needsUpdate = true;
  }

  private getRearWheelWorldPos(sideX: number): THREE.Vector3 {
    const p = new THREE.Vector3(sideX, 0.075, -1.18);
    this.root.localToWorld(p);
    return p;
  }

  private addRedStreakSegment(prev: THREE.Vector3, curr: THREE.Vector3, opacity: number): void {
    const delta = new THREE.Vector3().subVectors(curr, prev);
    const len = delta.length();
    if (len < 0.12) return;

    const mat = new THREE.MeshBasicMaterial({
      color: 0x9e0715,
      transparent: true,
      opacity: Math.max(0.05, Math.min(0.86, opacity)),
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    const quad = new THREE.Mesh(this.streakUnitGeo, mat);
    quad.position.copy(prev).add(curr).multiplyScalar(0.5);
    // Align quad along the exact 3D travel vector on the downhill slope
    const midTarget = curr.clone();
    quad.lookAt(midTarget);
    quad.rotateX(Math.PI / 2);
    quad.scale.set(1, len + 0.08, 1);

    this.tireStreakRoot.add(quad);
    this.tireStreaks.push(quad);
    if (this.tireStreaks.length > 160) {
      const old = this.tireStreaks.shift()!;
      this.tireStreakRoot.remove(old);
      (old.material as THREE.Material).dispose();
    }
  }

  private createSideDecalTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f2f5fa';
    ctx.fillRect(0, 0, 512, 128);

    // Racing accent stripes
    ctx.fillStyle = '#ff2a85';
    ctx.fillRect(0, 86, 512, 18);
    ctx.fillStyle = '#00d9ff';
    ctx.fillRect(0, 108, 512, 10);

    ctx.fillStyle = '#111624';
    ctx.font = 'italic 900 44px system-ui, sans-serif';
    ctx.fillText('TRUCK-KUN 異世界便', 22, 62);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createPlateTexture(topLine = '異世界 480', bottomLine = '15-3K'): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    // Kei truck classic yellow Japanese license plate!
    ctx.fillStyle = '#ffd52e';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#181818';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, 244, 116);
    ctx.fillStyle = '#111';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(topLine, 128, 42);
    ctx.font = '900 50px monospace';
    ctx.fillText(bottomLine, 128, 102);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildPlaceholderKeiTruck(): void {
    // Built facing +Z (front cab at +Z, flatbed at -Z)
    // Automotive clearcoat on the hero cab catches the PMREM sky & sun reflections crisply
    const whitePaint = new THREE.MeshPhysicalMaterial({
      color: 0xf4f7fc,
      roughness: 0.28,
      metalness: 0.12,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    });
    const darkTrim = new THREE.MeshStandardMaterial({
      color: 0x1b202d,
      roughness: 0.62,
      metalness: 0.32,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xe6edf7,
      roughness: 0.16,
      metalness: 0.92,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x10253a,
      emissive: 0x081624,
      roughness: 0.06,
      metalness: 0.78,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    });
    const bumperMat = new THREE.MeshStandardMaterial({
      color: 0x262c3b,
      roughness: 0.48,
      metalness: 0.45,
    });

    // Underbody chassis rail
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.32, 4.1), darkTrim);
    chassis.position.set(0, 0.52, 0);
    chassis.castShadow = true;
    this.modelContainer.add(chassis);

    // Classic flat-nose Japanese Kei Truck Cab (front +Z)
    const cabLower = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.9, 1.55), whitePaint);
    cabLower.position.set(0, 1.05, 1.25);
    cabLower.castShadow = true;
    this.modelContainer.add(cabLower);

    const cabUpper = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.82, 1.38), whitePaint);
    cabUpper.position.set(0, 1.85, 1.15);
    cabUpper.castShadow = true;
    this.modelContainer.add(cabUpper);

    // Front Windshield
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.66, 0.12), glassMat);
    windshield.position.set(0, 1.84, 1.83);
    windshield.rotation.x = -0.18;
    this.modelContainer.add(windshield);

    // Side cab windows
    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.56, 0.85), glassMat);
    sideWin.position.set(0, 1.84, 1.18);
    this.modelContainer.add(sideWin);

    // Front grille + chunky bullbar bumper (ready for loving isekai boops)
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.28, 0.08), darkTrim);
    grille.position.set(0, 1.0, 2.04);
    this.modelContainer.add(grille);

    const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.28, 0.24), bumperMat);
    bumper.position.set(0, 0.64, 2.08);
    this.modelContainer.add(bumper);

    // Yellow Japanese Kei License Plates (front + rear)
    const plateMat = new THREE.MeshBasicMaterial({ map: this.createPlateTexture() });
    const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.23), plateMat);
    frontPlate.position.set(0, 0.64, 2.21);
    this.modelContainer.add(frontPlate);

    const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.23), plateMat);
    rearPlate.position.set(0, 0.62, -2.14);
    rearPlate.rotation.y = Math.PI;
    this.modelContainer.add(rearPlate);

    // Round retro headlights + chrome bezels + wipers + mirrors
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
    for (const side of [-1, 1]) {
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.185, 0.06, 14), chromeMat);
      bezel.rotation.x = Math.PI / 2;
      bezel.position.set(side * 0.68, 1.04, 2.025);
      this.modelContainer.add(bezel);

      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 12), lampMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(side * 0.68, 1.04, 2.04);
      this.modelContainer.add(lamp);

      // Side mirrors + arms
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.1), darkTrim);
      mirror.position.set(side * 1.06, 1.72, 1.68);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.04), darkTrim);
      arm.position.set(side * 0.96, 1.66, 1.68);
      this.modelContainer.add(mirror, arm);

      // Windshield wipers
      const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.03), darkTrim);
      wiper.position.set(side * 0.34, 1.54, 1.91);
      wiper.rotation.z = 0.22;
      this.modelContainer.add(wiper);

      // Rear rubber mudflaps
      const flap = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.32, 0.04), darkTrim);
      flap.position.set(side * 0.86, 0.34, -1.66);
      flap.rotation.x = 0.12;
      this.modelContainer.add(flap);
    }

    // Cab headache rack (classic kei truck steel frame behind cab) + exhaust pipe
    const rackTop = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.07, 0.07), darkTrim);
    rackTop.position.set(0, 2.24, 0.42);
    const rackMid = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.05, 0.05), darkTrim);
    rackMid.position.set(0, 1.86, 0.42);
    const rackL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.92, 0.07), darkTrim);
    rackL.position.set(-0.9, 1.8, 0.42);
    const rackR = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.92, 0.07), darkTrim);
    rackR.position.set(0.9, 1.8, 0.42);
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.42, 8), chromeMat);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(-0.62, 0.44, -2.14);
    this.modelContainer.add(rackTop, rackMid, rackL, rackR, exhaust);

    // Anime Isekai Express Roof Lightbar
    const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 0.26), darkTrim);
    barBase.position.set(0, 2.3, 1.25);
    const barL = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.22), this.sirenLeftMat);
    barL.position.set(-0.3, 2.38, 1.25);
    const barR = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.22), this.sirenRightMat);
    barR.position.set(0.3, 2.38, 1.25);
    this.modelContainer.add(barBase, barL, barR);

    // Flatbed Cargo Box (rear -Z) with decal side panels
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.18, 2.42), darkTrim);
    bedFloor.position.set(0, 0.72, -0.88);
    this.modelContainer.add(bedFloor);

    const decalMat = new THREE.MeshStandardMaterial({
      map: this.createSideDecalTexture(),
      roughness: 0.4,
    });
    const leftGate = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.56, 2.42), decalMat);
    leftGate.position.set(-0.92, 1.08, -0.88);
    const rightGate = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.56, 2.42), decalMat);
    rightGate.position.set(0.92, 1.08, -0.88);
    const rearGate = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.56, 0.1), whitePaint);
    rearGate.position.set(0, 1.08, -2.06);
    this.modelContainer.add(leftGate, rightGate, rearGate);

    // Glowing "Dimensional Portal Generator" cargo in the flatbed
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x2a3145, roughness: 0.6 });
    const crate1 = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.62, 0.75), crateMat);
    crate1.position.set(-0.36, 1.12, -0.45);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.44, 0), this.coreMat);
    core.position.set(0.28, 1.38, -1.12);
    core.name = 'isekai-core';
    this.modelContainer.add(crate1, core);

    // Rear Brake / Taillights + soft additive glow halos
    for (const side of [-1, 1]) {
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.08), this.brakeLightMat);
      tail.position.set(side * 0.68, 0.74, -2.12);
      this.modelContainer.add(tail);

      const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.55), this.tailGlowMat);
      halo.position.set(side * 0.68, 0.74, -2.17);
      halo.rotation.y = Math.PI;
      this.modelContainer.add(halo);
    }
  }

  /**
   * Secret Final-Stage-Clear Easter Egg: Angular Stainless-Steel Cybertruck!
   */
  private buildCybertruckModel(): void {
    const steelMat = new THREE.MeshPhysicalMaterial({
      color: 0xd4dee9,
      metalness: 0.86,
      roughness: 0.19,
      clearcoat: 0.55,
      clearcoatRoughness: 0.18,
    });
    const darkTrim = new THREE.MeshStandardMaterial({
      color: 0x151923,
      roughness: 0.7,
      metalness: 0.35,
    });
    const armoredGlass = new THREE.MeshPhysicalMaterial({
      color: 0x0b1524,
      emissive: 0x050e1c,
      roughness: 0.05,
      metalness: 0.9,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    });

    // Lower armored skid chassis
    const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.44, 4.3), darkTrim);
    lowerHull.position.set(0, 0.62, 0);
    this.modelContainer.add(lowerHull);

    // Iconic triangular wedge stainless-steel exoskeleton (side profile extruded along X)
    const wedgeShape = new THREE.Shape();
    wedgeShape.moveTo(-2.15, 0.72); // rear bumper bottom
    wedgeShape.lineTo(2.18, 0.72); // front bumper bottom
    wedgeShape.lineTo(2.14, 1.24); // sharp front nose
    wedgeShape.lineTo(0.28, 2.06); // iconic sharp roof apex!
    wedgeShape.lineTo(-2.12, 1.46); // long sloped vault tonneau cover
    wedgeShape.closePath();

    const wedgeGeo = new THREE.ExtrudeGeometry(wedgeShape, {
      depth: 1.94,
      bevelEnabled: false,
    });
    // Orient extrusion so X is width (-0.97..+0.97) and +Z is forward!
    wedgeGeo.translate(0, 0, -0.97);
    wedgeGeo.rotateY(-Math.PI / 2);

    const bodyMesh = new THREE.Mesh(wedgeGeo, steelMat);
    bodyMesh.castShadow = true;
    this.modelContainer.add(bodyMesh);

    // Sloped Armored Windshield + Side Glass Triangle
    const glassShape = new THREE.Shape();
    glassShape.moveTo(1.78, 1.38);
    glassShape.lineTo(0.28, 1.98);
    glassShape.lineTo(-0.78, 1.72);
    glassShape.lineTo(-0.78, 1.38);
    glassShape.closePath();
    const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
      depth: 1.97,
      bevelEnabled: false,
    });
    glassGeo.translate(0, 0, -0.985);
    glassGeo.rotateY(-Math.PI / 2);
    this.modelContainer.add(new THREE.Mesh(glassGeo, armoredGlass));

    // Angular Trapezoidal Black Fender Flares over all 4 wheels
    for (const sx of [-1, 1]) {
      for (const sz of [1.32, -1.18]) {
        const flare = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 1.15), darkTrim);
        flare.position.set(sx * 0.99, 0.88, sz);
        this.modelContainer.add(flare);
      }
    }

    // Full-Width Blinding White Cyber Front LED Lightbar!
    const frontLedMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const frontLed = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.1, 0.08), frontLedMat);
    frontLed.position.set(0, 1.22, 2.17);
    this.modelContainer.add(frontLed);

    // Full-Width Glowing Crimson Cyber Rear Taillight Bar!
    const rearLed = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.12, 0.08), this.brakeLightMat);
    rearLed.position.set(0, 1.4, -2.14);
    this.modelContainer.add(rearLed);

    // Subtle Cyan Underglow + Glowing Dimensional Portal Core peeking out of the vault!
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 0), this.coreMat);
    core.position.set(0, 1.88, -1.12);
    core.name = 'isekai-core';
    this.modelContainer.add(core);

    // Neon Roof Strip (flashes like the lightbar)
    const roofL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.08, 0.14), this.sirenLeftMat);
    roofL.position.set(-0.34, 2.09, 0.28);
    const roofR = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.08, 0.14), this.sirenRightMat);
    roofR.position.set(0.34, 2.09, 0.28);
    this.modelContainer.add(roofL, roofR);

    // Cheeky "CYBER 420" Japanese License Plate on rear!
    const plateMat = new THREE.MeshBasicMaterial({ map: this.createPlateTexture('CYBER', '420-X') });
    const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.25), plateMat);
    rearPlate.position.set(0, 0.98, -2.16);
    rearPlate.rotation.y = Math.PI;
    this.modelContainer.add(rearPlate);
  }

  private buildWheels(): void {
    // Wheels (2 steering front, 2 fixed rear)
    const wheelPositions: Array<{ x: number; z: number; front: boolean }> = [
      { x: -0.94, z: 1.32, front: true },
      { x: 0.94, z: 1.32, front: true },
      { x: -0.94, z: -1.18, front: false },
      { x: 0.94, z: -1.18, front: false },
    ];

    const darkTrim = new THREE.MeshStandardMaterial({
      color: 0x1b202d,
      roughness: 0.65,
      metalness: 0.3,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x15171e, roughness: 0.85 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd6deed, metalness: 0.75, roughness: 0.25 });

    for (const wp of wheelPositions) {
      const wheelPivot = wp.front
        ? wp.x < 0
          ? this.frontLeftWheel
          : this.frontRightWheel
        : new THREE.Group();
      wheelPivot.position.set(wp.x, 0.42, wp.z);

      const spinGroup = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 16), tireMat);
      tire.rotation.z = Math.PI / 2;
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.32, 8), rimMat);
      rim.rotation.z = Math.PI / 2;
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.08), darkTrim);
      spinGroup.add(tire, rim, spoke);
      this.spinningMeshes.push(spinGroup);

      wheelPivot.add(spinGroup);
      this.bodyTiltGroup.add(wheelPivot);
    }
  }

  private buildHeadlights(): void {
    // Zero-cost projected road headlight pool (replaces per-pixel SpotLight across entire scene!)
    const roadBeam = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 24),
      new THREE.MeshBasicMaterial({
        map: createLightPoolTexture(),
        color: 0xfff1cc,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      })
    );
    roadBeam.rotation.x = -Math.PI / 2;
    roadBeam.position.set(0, 0.08, 13.5);
    this.root.add(roadBeam);

    // Subtle volumetric headlight beam cones for anime night atmosphere
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xfff3cc,
      transparent: true,
      opacity: 0.075,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coneGeo = new THREE.ConeGeometry(2.1, 14, 10, 1, true);
    for (const side of [-1, 1]) {
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.rotation.x = -Math.PI / 2;
      cone.position.set(side * 0.68, 1.02, 9.0);
      this.bodyTiltGroup.add(cone);
    }
  }

  /**
   * Drop-in hook for Meshy AI .glb models (e.g., generated from kingstanky.com/refs/truckkun.png).
   */
  public async loadCustomGlb(url: string, targetLength = 4.2): Promise<void> {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    const model = gltf.scene;

    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = targetLength / maxDim;
    model.scale.setScalar(scale);

    // Re-center onto ground plane
    const scaledBox = new THREE.Box3().setFromObject(model);
    const center = scaledBox.getCenter(new THREE.Vector3());
    model.position.set(-center.x, -scaledBox.min.y, -center.z);

    this.modelContainer.clear();
    this.modelContainer.add(model);
  }

  public updateVisuals(
    dt: number,
    speedMs: number,
    steerInput: number,
    slipAngle: number,
    braking: boolean,
    isDrifting: boolean,
    isGutterHook: boolean,
    wallScraping: boolean
  ): void {
    // Spin wheels proportionally to speed
    const wheelRot = (speedMs / 0.42) * dt;
    for (const m of this.spinningMeshes) {
      m.rotation.x += wheelRot;
    }

    // Front wheel steering visuals
    const steerVisual = -steerInput * 0.48;
    this.frontLeftWheel.rotation.y = THREE.MathUtils.lerp(this.frontLeftWheel.rotation.y, steerVisual, dt * 14);
    this.frontRightWheel.rotation.y = THREE.MathUtils.lerp(this.frontRightWheel.rotation.y, steerVisual, dt * 14);

    // Tall kei-truck body roll (leans outward during cornering/drifting!)
    const targetRoll = THREE.MathUtils.clamp(-slipAngle * 0.24 - steerInput * (speedMs / 45) * 0.12, -0.22, 0.22);
    const targetPitch = braking ? 0.065 : speedMs > 8 ? -0.03 : 0;
    this.bodyTiltGroup.rotation.z = THREE.MathUtils.lerp(this.bodyTiltGroup.rotation.z, targetRoll, dt * 10);
    this.bodyTiltGroup.rotation.x = THREE.MathUtils.lerp(this.bodyTiltGroup.rotation.x, targetPitch, dt * 8);

    // Taillight glow + additive halo intensity
    const hotBrake = braking || isDrifting;
    this.brakeLightMat.color.setHex(hotBrake ? 0xff1e3c : 0x881122);
    this.tailGlowMat.opacity = hotBrake ? 0.78 : 0.22;

    // Flashing anime roof lightbar + spinning portal core
    this.sirenTime += dt * (isDrifting ? 14 : 6);
    const flash = Math.sin(this.sirenTime) > 0;
    this.sirenLeftMat.color.setHex(flash ? 0xff2a85 : 0x551030);
    this.sirenRightMat.color.setHex(flash ? 0x005577 : 0x00f0ff);

    const core = this.modelContainer.getObjectByName('isekai-core');
    if (core) {
      core.rotation.y += dt * (isGutterHook ? 8 : 2.5);
      core.rotation.x += dt * 1.4;
      this.coreMat.emissiveIntensity = isGutterHook ? 3.2 : isDrifting ? 2.1 : 1.2;
    }

    // Tire smoke when drifting
    if (isDrifting && speedMs > 10) {
      this.smokeAccum += dt * (24 + Math.abs(slipAngle) * 30);
      while (this.smokeAccum >= 1) {
        this.smokeAccum -= 1;
        this.spawnSmoke(-0.88, 0.22, -1.2);
        this.spawnSmoke(0.88, 0.22, -1.2);
      }
    }

    // Pooled dark rubber skidmarks while drifting (1 draw call!)
    if (isDrifting && speedMs > 8 && this.redStreakDistRemaining <= 0) {
      const currL = this.getRearWheelWorldPos(-0.92);
      const currR = this.getRearWheelWorldPos(0.92);
      if (this.lastDriftLeftPos && this.lastDriftRightPos) {
        if (currL.distanceTo(this.lastDriftLeftPos) >= 0.5) {
          this.pushSkidSegment(this.lastDriftLeftPos, currL, false);
          this.pushSkidSegment(this.lastDriftRightPos, currR, false);
          this.lastDriftLeftPos.copy(currL);
          this.lastDriftRightPos.copy(currR);
        }
      } else {
        this.lastDriftLeftPos = currL;
        this.lastDriftRightPos = currR;
      }
    } else {
      this.lastDriftLeftPos = null;
      this.lastDriftRightPos = null;
    }

    // Gutter hook or guardrail sparks!
    if ((isGutterHook || wallScraping) && speedMs > 8) {
      this.sparkAccum += dt * 45;
      while (this.sparkAccum >= 1) {
        this.sparkAccum -= 1;
        const side = slipAngle >= 0 ? -0.95 : 0.95;
        this.spawnSpark(side, 0.25, 0.6);
      }
    }

    // Glowing Initial-D taillight ribbons when drifting or braking at speed
    const emitTrail = hotBrake && speedMs > 12;
    const tailY = this.currentSkin === 'cybertruck' ? 1.4 : 0.74;
    const tailZ = -2.16;
    for (const tr of this.trailMeshes) {
      if (emitTrail) {
        this._pTmpA.set(tr.sideX, tailY, tailZ);
        this.bodyTiltGroup.localToWorld(this._pTmpA);
        if (tr.active === 0) {
          for (let i = 0; i < TRAIL_POINTS; i++) tr.points[i].copy(this._pTmpA);
          tr.active = 2;
        } else {
          for (let i = TRAIL_POINTS - 1; i > 0; i--) tr.points[i].copy(tr.points[i - 1]);
          tr.points[0].copy(this._pTmpA);
          tr.active = Math.min(TRAIL_POINTS, tr.active + 1);
        }
        tr.mesh.visible = true;
      } else if (tr.active > 0) {
        // Collapse tail smoothly when braking/drifting stops
        for (let i = TRAIL_POINTS - 1; i > 0; i--) tr.points[i].copy(tr.points[i - 1]);
        tr.active = Math.max(0, tr.active - 2);
        if (tr.active === 0) tr.mesh.visible = false;
      }
      if (tr.mesh.visible) {
        const halfH = 0.085;
        for (let i = 0; i < TRAIL_POINTS; i++) {
          const pt = tr.points[i];
          const taper = 1 - i / (TRAIL_POINTS - 1);
          const h = halfH * (0.35 + 0.65 * taper);
          tr.posAttr.setXYZ(i * 2, pt.x, pt.y + h, pt.z);
          tr.posAttr.setXYZ(i * 2 + 1, pt.x, pt.y - h, pt.z);
        }
        tr.posAttr.needsUpdate = true;
      }
    }

    // Red tire streaks after running over @WagieWeeb!
    if (this.redStreakDistRemaining > 0 && Math.abs(speedMs) > 0.8) {
      const currL = this.getRearWheelWorldPos(-0.92);
      const currR = this.getRearWheelWorldPos(0.92);
      if (this.lastRearLeftPos && this.lastRearRightPos) {
        const stepDist = currL.distanceTo(this.lastRearLeftPos);
        if (stepDist >= 0.42) {
          const fade = Math.max(0, this.redStreakDistRemaining / Math.max(1, this.redStreakTotalDist));
          const opacity = 0.84 * fade * fade;
          this.addRedStreakSegment(this.lastRearLeftPos, currL, opacity);
          this.addRedStreakSegment(this.lastRearRightPos, currR, opacity);
          this.lastRearLeftPos.copy(currL);
          this.lastRearRightPos.copy(currR);
          this.redStreakDistRemaining = Math.max(0, this.redStreakDistRemaining - stepDist);
          if (this.redStreakDistRemaining <= 0) {
            this.lastRearLeftPos = null;
            this.lastRearRightPos = null;
          }
        }
      } else {
        this.lastRearLeftPos = currL;
        this.lastRearRightPos = currR;
      }
    }

    // Update instanced smoke puffs (1 draw call total)
    let smokeCount = 0;
    for (let i = this.smokePool.length - 1; i >= 0; i--) {
      const p = this.smokePool[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.smokePool[i] = this.smokePool[this.smokePool.length - 1];
        this.smokePool.pop();
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.y += dt * 1.5;
      p.vel.multiplyScalar(Math.max(0.7, 1 - dt * 1.6));
      const frac = p.life / p.maxLife;
      const scale = p.size0 * (0.75 + (1 - frac) * 2.6);
      this._pDummy.position.copy(p.pos);
      this._pDummy.rotation.set(0, 0, 0);
      this._pDummy.scale.setScalar(scale);
      this._pDummy.updateMatrix();
      this.smokeInst.setMatrixAt(smokeCount, this._pDummy.matrix);
      // Soft ease-in, smooth fade-out
      const alpha = Math.min(1, (1 - frac) * 5.0) * frac * 0.56;
      this.smokeAlphaAttr.setX(smokeCount, alpha);
      smokeCount++;
    }
    this.smokeInst.count = smokeCount;
    if (smokeCount > 0) {
      this.smokeInst.instanceMatrix.needsUpdate = true;
      this.smokeAlphaAttr.needsUpdate = true;
    }

    // Update instanced sparks (1 draw call total)
    let sparkCount = 0;
    for (let i = this.sparkPool.length - 1; i >= 0; i--) {
      const p = this.sparkPool[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.sparkPool[i] = this.sparkPool[this.sparkPool.length - 1];
        this.sparkPool.pop();
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.y -= dt * 14;
      const frac = p.life / p.maxLife;
      this._pDummy.position.copy(p.pos);
      this._pLook.copy(p.pos).add(p.vel);
      this._pDummy.lookAt(this._pLook);
      this._pDummy.scale.set(frac, frac, 0.5 + frac * 1.1);
      this._pDummy.updateMatrix();
      this.sparkInst.setMatrixAt(sparkCount, this._pDummy.matrix);
      sparkCount++;
    }
    this.sparkInst.count = sparkCount;
    if (sparkCount > 0) {
      this.sparkInst.instanceMatrix.needsUpdate = true;
    }
  }

  private spawnSmoke(lx: number, ly: number, lz: number): void {
    if (this.smokePool.length >= MAX_SMOKE) return;
    const pos = this._pTmpB.set(lx, ly, lz);
    this.root.localToWorld(pos);
    this.smokePool.push({
      pos: pos.clone(),
      vel: new THREE.Vector3((Math.random() - 0.5) * 1.8, 0.65 + Math.random() * 1.1, (Math.random() - 0.5) * 1.8),
      life: 0.55 + Math.random() * 0.28,
      maxLife: 0.55 + Math.random() * 0.28,
      size0: 0.95 + Math.random() * 0.4,
    });
    const last = this.smokePool[this.smokePool.length - 1];
    last.maxLife = last.life;
  }

  private spawnSpark(lx: number, ly: number, lz: number): void {
    if (this.sparkPool.length >= MAX_SPARKS) return;
    const pos = this._pTmpB.set(lx, ly, lz);
    this.root.localToWorld(pos);
    const maxLife = 0.26 + Math.random() * 0.16;
    this.sparkPool.push({
      pos: pos.clone(),
      vel: new THREE.Vector3((Math.random() - 0.5) * 7.2, 2.5 + Math.random() * 4.5, (Math.random() - 0.5) * 7.2),
      life: maxLife,
      maxLife,
      size0: 1,
    });
  }
}
