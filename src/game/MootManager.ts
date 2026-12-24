import * as THREE from 'three';
import { MootProfile } from '../types';
import { TougeTrack } from './Track';

export function isDevCameoHandle(handle: string): boolean {
  return handle.trim().replace(/^@+/, '').toLowerCase() === 'wagieweeb';
}

const WAGIEWEEB_CAMEO_PROFILE: MootProfile = {
  handle: '@WagieWeeb',
  displayName: 'Kion',
  accentColor: '#ff2a55',
  avatarUrl: `/api/avatar?url=${encodeURIComponent(
    'https://pbs.twimg.com/profile_images/2129806643961495552/81n70SPJ_200x200.jpg'
  )}`,
};

interface MootEntity {
  profile: MootProfile;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  targetRing: THREE.Mesh;
  nametagSprite: THREE.Sprite;
  bloodPool: THREE.Group | null;
  isDevCameo: boolean;
  trackIndex: number;
  baseLateral: number;
  patrolPhase: number;
  patrolAmp: number;
  isCliffEdge: boolean;
  state: 'active' | 'launched' | 'splatted' | 'done';
  launchVel: THREE.Vector3;
  launchSpin: THREE.Vector3;
  stateTimer: number;
}

interface BloodDroplet {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  groundY: number;
  settled: boolean;
}

interface IsekaiPortalFx {
  group: THREE.Group;
  ring: THREE.Mesh;
  beam: THREE.Mesh;
  age: number;
  maxAge: number;
}

export class MootManager {
  public readonly group = new THREE.Group();
  private moots: MootEntity[] = [];
  private portals: IsekaiPortalFx[] = [];
  private droplets: BloodDroplet[] = [];
  private runDeck: MootProfile[] = [];
  private deckCursor = 0;
  private usedHandlesThisRun = new Set<string>();
  private devProfileCache: MootProfile = WAGIEWEEB_CAMEO_PROFILE;

  private readonly portalRingGeo = new THREE.TorusGeometry(2.1, 0.22, 10, 28);
  private readonly portalBeamGeo = new THREE.CylinderGeometry(1.75, 2.35, 38, 16, 1, true);
  private readonly bloodDropGeo = new THREE.SphereGeometry(0.11, 6, 6);
  private readonly legGeo = new THREE.BoxGeometry(0.28, 0.65, 0.28);
  private readonly torsoGeo = new THREE.BoxGeometry(0.86, 0.92, 0.52);
  private readonly armGeo = new THREE.BoxGeometry(0.24, 0.72, 0.24);
  private readonly headGeo = new THREE.BoxGeometry(0.95, 0.95, 0.95);
  private readonly ringGeo = new THREE.RingGeometry(0.95, 1.22, 24);
  private readonly cliffRingGeo = new THREE.RingGeometry(0.95, 1.45, 24);
  private readonly pantsMat = new THREE.MeshStandardMaterial({ color: 0x202636, roughness: 0.8 });
  private readonly bloodPoolMat = new THREE.MeshStandardMaterial({
    color: 0x8f0612,
    emissive: 0x2a0004,
    roughness: 0.18,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  private track: TougeTrack;

  constructor(scene: THREE.Scene, track: TougeTrack) {
    this.track = track;
    scene.add(this.group);
  }

  public setTrack(track: TougeTrack): void {
    this.track = track;
  }

  private shuffleInPlace<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Builds a deduplicated, shuffled deck for an entire 4-stage run (~178 slots)
   * keeping the player's closest personal moots prioritized in the first band
   * while guaranteeing NO repeats across Stage 1 -> 2 -> 3 -> 4!
   */
  public resetRunDeck(profiles: MootProfile[]): void {
    this.usedHandlesThisRun.clear();
    this.deckCursor = 0;

    const existingDev = profiles.find((p) => isDevCameoHandle(p.handle));
    this.devProfileCache = existingDev
      ? {
          ...WAGIEWEEB_CAMEO_PROFILE,
          avatarUrl: existingDev.avatarUrl || WAGIEWEEB_CAMEO_PROFILE.avatarUrl,
        }
      : WAGIEWEEB_CAMEO_PROFILE;

    const seen = new Set<string>();
    const unique: MootProfile[] = [];
    for (const p of profiles) {
      if (isDevCameoHandle(p.handle)) continue;
      const key = p.handle.trim().replace(/^@+/, '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(p);
    }

    const pool = unique.length > 0 ? unique : [...profiles];
    // Shuffle in 2 priority bands: personal mutuals/followings (first 90) appear early,
    // remaining unique moots fill Stages 3-4!
    const primaryBand = this.shuffleInPlace(pool.slice(0, 90));
    const secondaryBand = this.shuffleInPlace(pool.slice(90));
    this.runDeck = [...primaryBand, ...secondaryBand];
  }

  private drawNextUniqueProfile(): MootProfile {
    if (this.runDeck.length === 0) {
      return WAGIEWEEB_CAMEO_PROFILE;
    }
    if (this.deckCursor >= this.runDeck.length) {
      // Only wraps if total pool has fewer accounts than slots in a 4-stage run
      this.shuffleInPlace(this.runDeck);
      this.deckCursor = 0;
    }
    const picked = this.runDeck[this.deckCursor++];
    this.usedHandlesThisRun.add(picked.handle.trim().replace(/^@+/, '').toLowerCase());
    return picked;
  }

  /**
   * Hot-swaps remaining active moots ahead of the player if their personal X moots
   * finish loading right after they clicked START RUN!
   */
  public hotSwapAhead(profiles: MootProfile[], currentTrackIndex: number): void {
    const seen = new Set<string>(this.usedHandlesThisRun);
    const fresh: MootProfile[] = [];
    for (const p of profiles) {
      if (isDevCameoHandle(p.handle)) continue;
      const key = p.handle.trim().replace(/^@+/, '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      fresh.push(p);
    }
    if (fresh.length === 0) return;

    const primaryBand = this.shuffleInPlace(fresh.slice(0, 90));
    const secondaryBand = this.shuffleInPlace(fresh.slice(90));
    this.runDeck = [...primaryBand, ...secondaryBand];
    this.deckCursor = 0;

    let seed = 0;
    for (let i = 0; i < this.moots.length; i++) {
      const m = this.moots[i];
      if (m.state !== 'active' || m.isDevCameo || m.trackIndex <= currentTrackIndex + 10) continue;
      const profile = this.drawNextUniqueProfile();
      seed++;
      this.group.remove(m.root);
      const replacement = this.createMootEntity(
        profile,
        m.trackIndex,
        m.baseLateral,
        m.isCliffEdge,
        m.patrolAmp,
        seed
      );
      this.moots[i] = replacement;
      this.group.add(replacement.root);
    }
  }

  public populateStage(profiles: MootProfile[]): void {
    this.clearAll();
    if (this.runDeck.length === 0) {
      this.resetRunDeck(profiles);
    }
    const devProfile = this.devProfileCache;

    const N = this.track.samples.length;
    const stageNum = this.track.config.stageNumber;

    let seed = 0;
    const spawn = (
      trackIndex: number,
      lateral: number,
      isCliffEdge: boolean,
      patrolAmp: number,
      overrideProfile?: MootProfile
    ) => {
      const idx = THREE.MathUtils.clamp(trackIndex, 14, N - 10);
      const profile = overrideProfile ?? this.drawNextUniqueProfile();
      const entity = this.createMootEntity(profile, idx, lateral, isCliffEdge, patrolAmp, seed);
      seed++;
      this.moots.push(entity);
      this.group.add(entity.root);
    };

    // 1. Safe/mid-lane warm-up & rhythmic touge targets (@WagieWeeb cameo exclusively at the start of Stage 2!)
    const safeIndices = [24, 42, 62, 128, 152, 206, 238, 294, 326, 360, 378];
    const safeOffsets = [0, -1.2, 1.8, -1.3, 1.6, 0.4, -1.8, 1.7, -1.0, 1.9, 0];
    const weaveAmp = stageNum >= 2 ? 1.8 : 1.1;
    safeIndices.forEach((idx, i) => {
      if (stageNum === 2 && i === 0) {
        // Right at the start of Stage 2 so players get the surprise dev cameo once per run!
        spawn(idx, -0.35, false, 0.45, devProfile);
      } else {
        spawn(idx, safeOffsets[i % safeOffsets.length], false, weaveAmp);
      }
    });

    // 2. HIGH-RISK CLIFF-EDGE CLUSTERS (more clusters & closer to the edge on Stage 2+!)
    const clusterCenters =
      stageNum === 1 ? [84, 106, 174, 256, 274, 338] : [68, 96, 148, 184, 224, 266, 308, 344];
    for (const centerIdx of clusterCenters) {
      const s = this.track.samples[centerIdx];
      let cliffSide: -1 | 1 = 1;
      if (s.leftBarrier === 'open_cliff' && s.rightBarrier === 'open_cliff') {
        cliffSide = s.curvature >= 0 ? -1 : 1;
      } else if (s.leftBarrier === 'open_cliff') {
        cliffSide = -1;
      } else if (s.rightBarrier === 'open_cliff') {
        cliffSide = 1;
      } else {
        cliffSide = s.curvature > 0 ? -1 : 1;
      }

      // Razor-close bait placement on higher stages!
      const edgeMargin = stageNum >= 2 ? 0.72 : 1.05;
      const edgeLat = cliffSide * (this.track.roadHalfWidth - edgeMargin);
      spawn(centerIdx - 4, edgeLat * 0.92, true, stageNum >= 3 ? 0.55 : 0.25);
      spawn(centerIdx, edgeLat, true, stageNum >= 3 ? 0.55 : 0.25);
      spawn(centerIdx + 4, edgeLat * 0.92, true, stageNum >= 3 ? 0.55 : 0.25);
    }

    // 3. Final Crosswalk Crowd before the Stage Checkpoint Portal!
    const spread = Math.min(3.6, this.track.roadHalfWidth - 1.1);
    const crosswalkCrowd: Array<[number, number]> = [
      [402, -spread],
      [405, -spread * 0.35],
      [405, spread * 0.45],
      [408, spread],
      [421, -spread * 0.85],
      [424, -spread * 0.1],
      [424, spread * 0.7],
      [427, -spread * 0.55],
      [439, -spread * 0.7],
      [442, 0.1],
      [442, spread * 0.8],
    ];
    for (const [idx, lat] of crosswalkCrowd) {
      spawn(idx, lat, false, 1.5);
    }
  }

  private disposeMootEntity(m: MootEntity): void {
    const disposedMat = new Set<THREE.Material>([this.pantsMat, this.bloodPoolMat]);
    m.root.traverse((obj) => {
      const mat = (obj as THREE.Mesh | THREE.Sprite).material;
      const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (const item of mats) {
        if (disposedMat.has(item)) continue;
        disposedMat.add(item);
        const map = (item as THREE.MeshBasicMaterial).map;
        if (map) map.dispose();
        item.dispose();
      }
    });
  }

  private clearAll(): void {
    for (const m of this.moots) {
      this.group.remove(m.root);
      this.disposeMootEntity(m);
    }
    this.moots = [];
    for (const p of this.portals) {
      this.group.remove(p.group);
      (p.ring.material as THREE.Material).dispose();
      (p.beam.material as THREE.Material).dispose();
    }
    this.portals = [];
    for (const d of this.droplets) {
      this.group.remove(d.mesh);
    }
    this.droplets = [];
  }

  private createFaceTexture(profile: MootProfile, isCliffEdge: boolean): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    const drawBorder = () => {
      ctx.strokeStyle = isCliffEdge ? '#ffd13b' : '#ffffff';
      ctx.lineWidth = 16;
      ctx.strokeRect(8, 8, 240, 240);
    };

    // Draw instant placeholder chibi face first
    ctx.fillStyle = profile.accentColor;
    ctx.fillRect(0, 0, 256, 256);

    const grad = ctx.createRadialGradient(90, 80, 10, 128, 128, 170);
    grad.addColorStop(0, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(0,0,0,0.18)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    ctx.fillStyle = '#111521';
    ctx.beginPath();
    ctx.arc(88, 108, 16, 0, Math.PI * 2);
    ctx.arc(168, 108, 16, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(93, 103, 5, 0, Math.PI * 2);
    ctx.arc(173, 103, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#111521';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(128, 156, 16, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '900 44px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(profile.displayName.slice(0, 2).toUpperCase(), 128, 60);
    drawBorder();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;

    // If a real X PFP avatar URL is available (proxied via /api/avatar), paint it straight onto the 3D head!
    if (profile.avatarUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        ctx.clearRect(0, 0, 256, 256);
        ctx.drawImage(img, 0, 0, 256, 256);
        drawBorder();
        tex.needsUpdate = true;
      };
      img.src = profile.avatarUrl;
    }

    return tex;
  }

  private createNametagSprite(profile: MootProfile, isCliffEdge: boolean): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 112;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = isCliffEdge ? 'rgba(42, 24, 4, 0.92)' : 'rgba(10, 14, 28, 0.86)';
    ctx.beginPath();
    ctx.roundRect(14, 14, 484, 84, 24);
    ctx.fill();

    ctx.strokeStyle = isCliffEdge ? '#ffd13b' : profile.accentColor;
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.fillStyle = isCliffEdge ? '#ffd13b' : '#ffffff';
    ctx.font = '800 40px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const raw = isCliffEdge ? `★ ${profile.handle}` : profile.handle;
    const label = raw.length > 18 ? `${raw.slice(0, 17)}…` : raw;
    ctx.fillText(label, 256, 58);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
    );
    sprite.scale.set(4.1, 0.9, 1);
    sprite.position.set(0, 3.25, 0);
    return sprite;
  }

  private createMootEntity(
    profile: MootProfile,
    trackIndex: number,
    baseLateral: number,
    isCliffEdge: boolean,
    patrolAmp: number,
    seed: number
  ): MootEntity {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const accentMat = new THREE.MeshStandardMaterial({
      color: profile.accentColor,
      roughness: 0.45,
      metalness: 0.1,
    });
    const faceMat = new THREE.MeshBasicMaterial({ map: this.createFaceTexture(profile, isCliffEdge) });

    const legL = new THREE.Mesh(this.legGeo, this.pantsMat);
    legL.position.set(-0.2, 0.34, 0);
    const legR = new THREE.Mesh(this.legGeo, this.pantsMat);
    legR.position.set(0.2, 0.34, 0);

    const torso = new THREE.Mesh(this.torsoGeo, accentMat);
    torso.position.set(0, 1.12, 0);

    const leftArm = new THREE.Mesh(this.armGeo, accentMat);
    leftArm.position.set(-0.6, 1.24, 0);
    const rightArm = new THREE.Mesh(this.armGeo, accentMat);
    rightArm.position.set(0.6, 1.24, 0);

    const head = new THREE.Mesh(this.headGeo, [
      accentMat,
      accentMat,
      accentMat,
      accentMat,
      faceMat,
      faceMat,
    ]);
    head.position.set(0, 2.08, 0);

    bodyGroup.add(legL, legR, torso, leftArm, rightArm, head);
    const nametagSprite = this.createNametagSprite(profile, isCliffEdge);
    root.add(nametagSprite);

    // Gold glowing target ring for high-risk cliff-edge moots!
    const targetRing = new THREE.Mesh(
      isCliffEdge ? this.cliffRingGeo : this.ringGeo,
      new THREE.MeshBasicMaterial({
        color: isCliffEdge ? '#ffd13b' : profile.accentColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      })
    );
    targetRing.rotation.x = -Math.PI / 2;
    targetRing.position.y = 0.08;
    root.add(targetRing);

    const entity: MootEntity = {
      profile,
      root,
      bodyGroup,
      leftArm,
      rightArm,
      targetRing,
      nametagSprite,
      bloodPool: null,
      isDevCameo: isDevCameoHandle(profile.handle),
      trackIndex,
      baseLateral,
      patrolPhase: seed * 1.23,
      patrolAmp,
      isCliffEdge,
      state: 'active',
      launchVel: new THREE.Vector3(),
      launchSpin: new THREE.Vector3(),
      stateTimer: 0,
    };

    this.placeOnTrack(entity);
    return entity;
  }

  private placeOnTrack(m: MootEntity): void {
    const s = this.track.samples[m.trackIndex];
    const lat = THREE.MathUtils.clamp(
      m.baseLateral + Math.sin(m.patrolPhase) * m.patrolAmp,
      -this.track.roadHalfWidth + 0.85,
      this.track.roadHalfWidth - 0.85
    );
    m.root.position.copy(s.center).addScaledVector(s.right, lat);
    m.bodyGroup.rotation.set(0, Math.atan2(-s.tangent.x, -s.tangent.z), 0);
    m.bodyGroup.position.set(0, 0, 0);
    m.targetRing.visible = true;
  }

  public update(
    dt: number,
    truckPos: THREE.Vector3,
    truckYaw: number,
    truckSpeedMs: number,
    truckFalling: boolean,
    onIsekaiHit: (
      profile: MootProfile,
      isCliffEdge: boolean,
      hitPos: THREE.Vector3,
      launchVel: THREE.Vector3,
      wasDevSplat: boolean
    ) => void
  ): void {
    // Generous arcade hit radius so tail-whipping cliff drifts scoop clusters cleanly!
    const hitRadiusSq = 2.9 * 2.9;

    const dodgeSpeed = this.track.config.mootDodgeSpeed;
    const cullDistSq = 185 * 185;
    const tagDistSq = 125 * 125;

    for (const m of this.moots) {
      if (m.state === 'active') {
        const dx = truckPos.x - m.root.position.x;
        const dz = truckPos.z - m.root.position.z;
        const distSq = dx * dx + dz * dz;
        const visible = distSq <= cullDistSq;
        m.root.visible = visible;
        if (!visible) continue;

        m.nametagSprite.visible = distSq <= tagDistSq;
        m.patrolPhase += dt * dodgeSpeed;
        this.placeOnTrack(m);
        m.bodyGroup.position.y = Math.abs(Math.sin(m.patrolPhase * 3.5)) * 0.18;
        m.leftArm.rotation.z = 0.5 + Math.sin(m.patrolPhase * 6.5) * 0.55;
        m.rightArm.rotation.z = -0.5 - Math.sin(m.patrolPhase * 6.5) * 0.55;
        const pulse = 1 + Math.sin(m.patrolPhase * (m.isCliffEdge ? 7 : 4)) * 0.14;
        m.targetRing.scale.setScalar(pulse);

        if (!truckFalling) {
          const dy = Math.abs(truckPos.y - m.root.position.y);
          if (distSq <= hitRadiusSq && dy < 3.6) {
            const hitPos = m.root.position.clone();
            if (m.isDevCameo) {
              this.splatOnAsphalt(m, truckYaw);
              onIsekaiHit(m.profile, m.isCliffEdge, hitPos, new THREE.Vector3(0, 0, 0), true);
            } else {
              this.launchIntoIsekai(m, truckYaw, truckSpeedMs);
              onIsekaiHit(m.profile, m.isCliffEdge, hitPos, m.launchVel.clone(), false);
            }
          }
        }
      } else if (m.state === 'splatted') {
        // @WagieWeeb stays right there on the asphalt as a small crimson pool spreads underneath!
        m.stateTimer += dt;
        if (m.bloodPool) {
          const grow = Math.min(1, 0.16 + m.stateTimer * 1.9);
          m.bloodPool.scale.set(grow, 1, grow);
        }
      } else if (m.state === 'launched') {
        m.stateTimer += dt;
        m.root.position.addScaledVector(m.launchVel, dt);
        m.launchVel.y -= 11.5 * dt;
        m.bodyGroup.rotation.x += m.launchSpin.x * dt;
        m.bodyGroup.rotation.y += m.launchSpin.y * dt;
        m.bodyGroup.rotation.z += m.launchSpin.z * dt;

        const shrink = THREE.MathUtils.clamp(1 - (m.stateTimer - 0.65) / 0.75, 0.02, 1);
        m.bodyGroup.scale.setScalar(shrink);

        if (m.stateTimer >= 1.45) {
          m.state = 'done';
          m.root.visible = false;
        }
      }
    }

    // Settle tiny crimson splash droplets onto the road next to @WagieWeeb
    for (const d of this.droplets) {
      if (d.settled) continue;
      d.vel.y -= 18 * dt;
      d.mesh.position.addScaledVector(d.vel, dt);
      if (d.mesh.position.y <= d.groundY) {
        d.mesh.position.y = d.groundY;
        d.mesh.scale.set(1.8, 0.14, 1.8);
        d.settled = true;
      }
    }

    for (let i = this.portals.length - 1; i >= 0; i--) {
      const fx = this.portals[i];
      fx.age += dt;
      if (fx.age >= fx.maxAge) {
        this.group.remove(fx.group);
        this.portals.splice(i, 1);
        continue;
      }
      const p = fx.age / fx.maxAge;
      const expand = 0.5 + Math.sin(Math.min(1, p * 2.5) * (Math.PI / 2)) * 1.4;
      fx.ring.scale.setScalar(expand);
      fx.ring.rotation.z += dt * 7.5;
      fx.beam.scale.set(1.2 - p * 0.9, 1, 1.2 - p * 0.9);
      (fx.ring.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.95;
      (fx.beam.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.52;
    }
  }

  private splatOnAsphalt(m: MootEntity, truckYaw: number): void {
    m.state = 'splatted';
    m.stateTimer = 0;
    m.targetRing.visible = false;

    // Flatten face-down on the road right where Truck-kun ran over him!
    m.bodyGroup.rotation.order = 'YXZ';
    m.bodyGroup.rotation.set(Math.PI / 2, truckYaw, 0);
    m.bodyGroup.scale.set(1.08, 1.0, 0.25);
    m.bodyGroup.position.set(-Math.sin(truckYaw) * 0.9, 0.16, -Math.cos(truckYaw) * 0.9);
    m.leftArm.rotation.z = 1.32;
    m.rightArm.rotation.z = -1.32;
    m.nametagSprite.position.set(0, 1.55, 0);

    // Small glossy crimson pool spreading under his flattened body
    const poolGroup = new THREE.Group();
    poolGroup.position.set(0, 0.055, 0);
    const blobs: Array<[number, number, number]> = [
      [0, 0, 1.25],
      [0.62, 0.35, 0.68],
      [-0.58, -0.32, 0.62],
      [0.25, -0.68, 0.48],
    ];
    for (const [bx, bz, r] of blobs) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 18), this.bloodPoolMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(bx, 0, bz);
      poolGroup.add(disc);
    }
    poolGroup.scale.set(0.16, 1, 0.16);
    m.root.add(poolGroup);
    m.bloodPool = poolGroup;

    // Small comical crimson splash droplets that land right around him
    for (let i = 0; i < 7; i++) {
      const mesh = new THREE.Mesh(this.bloodDropGeo, this.bloodPoolMat);
      mesh.position.set(
        m.root.position.x + (Math.random() - 0.5) * 0.6,
        m.root.position.y + 0.45,
        m.root.position.z + (Math.random() - 0.5) * 0.6
      );
      const angle = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 3.4;
      this.group.add(mesh);
      this.droplets.push({
        mesh,
        vel: new THREE.Vector3(Math.cos(angle) * spd, 2.5 + Math.random() * 2.8, Math.sin(angle) * spd),
        groundY: m.root.position.y + 0.06,
        settled: false,
      });
    }
  }

  private launchIntoIsekai(m: MootEntity, truckYaw: number, truckSpeedMs: number): void {
    m.state = 'launched';
    m.stateTimer = 0;
    m.targetRing.visible = false;

    const launchSpeed = Math.max(18, Math.abs(truckSpeedMs) * 1.25);
    m.launchVel.set(
      Math.sin(truckYaw) * launchSpeed + (Math.random() - 0.5) * 6,
      20 + Math.min(12, Math.abs(truckSpeedMs) * 0.32),
      Math.cos(truckYaw) * launchSpeed + (Math.random() - 0.5) * 6
    );
    m.launchSpin.set(
      (Math.random() - 0.5) * 18,
      (Math.random() - 0.5) * 22,
      (Math.random() - 0.5) * 18
    );

    this.spawnPortalFx(m.root.position, m.isCliffEdge ? '#ffd13b' : m.profile.accentColor);
  }

  private spawnPortalFx(pos: THREE.Vector3, accentHex: string): void {
    const group = new THREE.Group();
    group.position.copy(pos);

    const ring = new THREE.Mesh(
      this.portalRingGeo,
      new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0.95,
      })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.4;

    const beam = new THREE.Mesh(
      this.portalBeamGeo,
      new THREE.MeshBasicMaterial({
        color: 0x8df6ff,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    beam.position.y = 19;

    group.add(ring, beam);
    this.group.add(group);
    this.portals.push({ group, ring, beam, age: 0, maxAge: 1.25 });
  }

  public getActiveMootPositions(): Array<{ x: number; z: number; color: string; isCliffEdge: boolean }> {
    return this.moots
      .filter((m) => m.state === 'active')
      .map((m) => ({
        x: m.root.position.x,
        z: m.root.position.z,
        color: m.isCliffEdge ? '#ffd13b' : m.profile.accentColor,
        isCliffEdge: m.isCliffEdge,
      }));
  }
}
