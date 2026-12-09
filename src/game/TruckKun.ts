import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VehicleSkin } from '../types';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  kind: 'smoke' | 'spark';
}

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

  private readonly particles: Particle[] = [];
  private readonly particleRoot = new THREE.Group();
  private readonly tireStreakRoot = new THREE.Group();
  private readonly tireStreaks: THREE.Mesh[] = [];
  private readonly streakUnitGeo = new THREE.PlaneGeometry(0.32, 1.0);
  private redStreakDistRemaining = 0;
  private redStreakTotalDist = 14;
  private lastRearLeftPos: THREE.Vector3 | null = null;
  private lastRearRightPos: THREE.Vector3 | null = null;
  private readonly smokeGeo = new THREE.DodecahedronGeometry(0.32, 0);
  private readonly sparkGeo = new THREE.BoxGeometry(0.1, 0.1, 0.45);
  private readonly smokeMat = new THREE.MeshBasicMaterial({
    color: 0xdce7ff,
    transparent: true,
    opacity: 0.55,
  });
  private readonly sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffd54a,
    transparent: true,
    opacity: 0.95,
  });

  private sirenTime = 0;
  private smokeAccum = 0;
  private sparkAccum = 0;
  private currentSkin: VehicleSkin = 'truck';

  constructor(scene: THREE.Scene) {
    this.brakeLightMat = new THREE.MeshBasicMaterial({ color: 0xaa1122 });
    this.sirenLeftMat = new THREE.MeshBasicMaterial({ color: 0xff2a85 });
    this.sirenRightMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    this.coreMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: 0x00aaff,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });

    this.root.add(this.bodyTiltGroup);
    this.bodyTiltGroup.add(this.modelContainer);
    this.buildPlaceholderKeiTruck();
    this.buildWheels();
    this.buildHeadlights();
    scene.add(this.root);
    scene.add(this.particleRoot);
    scene.add(this.tireStreakRoot);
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
    for (const m of this.tireStreaks) {
      this.tireStreakRoot.remove(m);
      (m.material as THREE.Material).dispose();
    }
    this.tireStreaks.length = 0;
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
    const whitePaint = new THREE.MeshStandardMaterial({
      color: 0xf4f7fc,
      roughness: 0.35,
      metalness: 0.15,
    });
    const darkTrim = new THREE.MeshStandardMaterial({
      color: 0x1b202d,
      roughness: 0.65,
      metalness: 0.3,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x10253a,
      emissive: 0x081624,
      roughness: 0.12,
      metalness: 0.8,
    });
    const bumperMat = new THREE.MeshStandardMaterial({
      color: 0x262c3b,
      roughness: 0.5,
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

    // Round retro headlights
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 12), lampMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(side * 0.68, 1.04, 2.04);
      this.modelContainer.add(lamp);

      // Side mirrors
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.1), darkTrim);
      mirror.position.set(side * 1.04, 1.72, 1.68);
      this.modelContainer.add(mirror);
    }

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

    // Rear Brake / Taillights
    for (const side of [-1, 1]) {
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.08), this.brakeLightMat);
      tail.position.set(side * 0.68, 0.74, -2.12);
      this.modelContainer.add(tail);
    }
  }

  /**
   * Secret Final-Stage-Clear Easter Egg: Angular Stainless-Steel Cybertruck!
   */
  private buildCybertruckModel(): void {
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xd0dae6,
      metalness: 0.82,
      roughness: 0.22,
    });
    const darkTrim = new THREE.MeshStandardMaterial({
      color: 0x151923,
      roughness: 0.7,
      metalness: 0.35,
    });
    const armoredGlass = new THREE.MeshStandardMaterial({
      color: 0x0b1524,
      emissive: 0x050e1c,
      roughness: 0.08,
      metalness: 0.9,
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
    // One bright SpotLight casting forward onto the touge road
    const headlight = new THREE.SpotLight(0xfff4d6, 95, 78, Math.PI * 0.29, 0.55, 1.35);
    headlight.position.set(0, 1.25, 2.05);
    const target = new THREE.Object3D();
    target.position.set(0, -0.5, 26);
    this.bodyTiltGroup.add(target);
    headlight.target = target;
    this.bodyTiltGroup.add(headlight);

    // Subtle volumetric headlight beam cones for anime night atmosphere
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xfff3cc,
      transparent: true,
      opacity: 0.075,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coneGeo = new THREE.ConeGeometry(2.1, 14, 12, 1, true);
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

    // Taillight glow
    this.brakeLightMat.color.setHex(braking || isDrifting ? 0xff1e3c : 0x881122);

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
        this.spawnParticle('smoke', -0.88, 0.18, -1.2);
        this.spawnParticle('smoke', 0.88, 0.18, -1.2);
      }
    }

    // Gutter hook or guardrail sparks!
    if ((isGutterHook || wallScraping) && speedMs > 8) {
      this.sparkAccum += dt * 45;
      while (this.sparkAccum >= 1) {
        this.sparkAccum -= 1;
        const side = slipAngle >= 0 ? -0.95 : 0.95;
        this.spawnParticle('spark', side, 0.25, 0.6);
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

    // Update active particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particleRoot.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.mesh.position.addScaledVector(p.vel, dt);
      const frac = p.life / p.maxLife;
      if (p.kind === 'smoke') {
        p.mesh.scale.setScalar(0.6 + (1 - frac) * 2.2);
        p.vel.y += dt * 1.4;
      } else {
        p.vel.y -= dt * 14;
        p.mesh.scale.setScalar(frac);
      }
    }
  }

  private spawnParticle(kind: 'smoke' | 'spark', lx: number, ly: number, lz: number): void {
    if (this.particles.length > 140) return;

    const worldPos = new THREE.Vector3(lx, ly, lz);
    this.root.localToWorld(worldPos);

    const mesh = new THREE.Mesh(
      kind === 'smoke' ? this.smokeGeo : this.sparkGeo,
      kind === 'smoke' ? this.smokeMat : this.sparkMat
    );
    mesh.position.copy(worldPos);

    const vel =
      kind === 'smoke'
        ? new THREE.Vector3((Math.random() - 0.5) * 1.8, 0.7 + Math.random() * 1.1, (Math.random() - 0.5) * 1.8)
        : new THREE.Vector3((Math.random() - 0.5) * 7, 2.5 + Math.random() * 4.5, (Math.random() - 0.5) * 7);

    const maxLife = kind === 'smoke' ? 0.55 + Math.random() * 0.25 : 0.28 + Math.random() * 0.16;
    this.particleRoot.add(mesh);
    this.particles.push({ mesh, vel, life: maxLife, maxLife, kind });
  }
}
