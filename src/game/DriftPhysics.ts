import * as THREE from 'three';
import { ControlInput } from '../types';
import { START_SAMPLE_INDEX, TougeTrack, TrackQuery } from './Track';

export interface PhysicsState {
  position: THREE.Vector3;
  travelYaw: number;
  slipAngle: number;
  visualYaw: number;
  pitch: number; // road slope pitch or airborne tumble
  roll: number; // airborne tumble roll
  speedMs: number;
  gear: number;
  rpmNorm: number;
  isDrifting: boolean;
  isGutterHook: boolean;
  isCliffDanger: boolean;
  wallScraping: boolean;
  hitBlockerThisFrame: boolean;
  isFalling: boolean;
  fallTimer: number;
  fallVelocity: THREE.Vector3;
  fallSpin: THREE.Vector3;
  trackQuery: TrackQuery;
}

/**
 * Initial D Arcade Stage inspired downhill touge drift controller
 * with gravity assist, gutter hooking (mizo-otoshi), and open-cliff wipeouts.
 */
export class DriftPhysics {
  public readonly state: PhysicsState;

  private readonly baseMaxSpeedMs = 45.0;
  private readonly baseGutterMaxSpeedMs = 49.5;
  private readonly accelRate = 21.0;
  private readonly brakeRate = 31.5;
  private readonly coastDrag = 3.5;

  private track: TougeTrack;
  private driftHoldCharge = 0;
  private lateralSlideVel = 0;
  private blockerCooldown = 0;

  constructor(track: TougeTrack) {
    this.track = track;
    const start = track.samples[START_SAMPLE_INDEX];
    const startYaw = Math.atan2(start.tangent.x, start.tangent.z);
    const pos = start.center.clone();
    const query = track.getClosestSample(pos, START_SAMPLE_INDEX);

    this.state = {
      position: pos,
      travelYaw: startYaw,
      slipAngle: 0,
      visualYaw: startYaw,
      pitch: 0,
      roll: 0,
      speedMs: 0,
      gear: 1,
      rpmNorm: 0.18,
      isDrifting: false,
      isGutterHook: false,
      isCliffDanger: false,
      wallScraping: false,
      hitBlockerThisFrame: false,
      isFalling: false,
      fallTimer: 0,
      fallVelocity: new THREE.Vector3(),
      fallSpin: new THREE.Vector3(),
      trackQuery: query,
    };
  }

  public setTrack(track: TougeTrack, carrySpeedMs = 0): void {
    this.track = track;
    this.resetToTrack(START_SAMPLE_INDEX, carrySpeedMs);
  }

  public resetToTrack(sampleIndex = START_SAMPLE_INDEX, initialSpeedMs = 0): void {
    const idx = THREE.MathUtils.clamp(sampleIndex, 0, this.track.samples.length - 1);
    const s = this.track.samples[idx];
    this.state.position.copy(s.center);
    this.state.travelYaw = Math.atan2(s.tangent.x, s.tangent.z);
    this.state.slipAngle = 0;
    this.state.visualYaw = this.state.travelYaw;
    this.state.pitch = Math.asin(THREE.MathUtils.clamp(-s.slopeY, -0.4, 0.4));
    this.state.roll = 0;
    this.state.speedMs = initialSpeedMs;
    this.state.isDrifting = false;
    this.state.isGutterHook = false;
    this.state.isCliffDanger = false;
    this.state.wallScraping = false;
    this.state.hitBlockerThisFrame = false;
    this.state.isFalling = false;
    this.state.fallTimer = 0;
    this.state.fallVelocity.set(0, 0, 0);
    this.state.fallSpin.set(0, 0, 0);
    this.state.trackQuery = this.track.getClosestSample(this.state.position, idx);
    this.driftHoldCharge = 0;
    this.lateralSlideVel = 0;
    this.blockerCooldown = 0;
  }

  public step(dt: number, input: ControlInput): PhysicsState {
    const st = this.state;
    st.hitBlockerThisFrame = false;
    if (this.blockerCooldown > 0) this.blockerCooldown -= dt;

    // Airborne Cliff Wipeout Physics!
    if (st.isFalling) {
      st.fallTimer += dt;
      st.fallVelocity.y -= 24.0 * dt;
      st.position.addScaledVector(st.fallVelocity, dt);
      st.pitch += st.fallSpin.x * dt;
      st.visualYaw += st.fallSpin.y * dt;
      st.roll += st.fallSpin.z * dt;
      st.isDrifting = false;
      st.isGutterHook = false;
      st.wallScraping = false;
      st.isCliffDanger = true;
      st.rpmNorm = Math.max(0.18, st.rpmNorm - dt * 0.5);
      return st;
    }

    const prevQuery = st.trackQuery;
    const cfg = this.track.config;
    const maxSpeedMs = this.baseMaxSpeedMs + cfg.speedBonusMs;
    const gutterMaxSpeedMs = this.baseGutterMaxSpeedMs + cfg.speedBonusMs;

    // 1. Speed + Downhill Gravity Assist
    const topSpeed = st.isGutterHook ? gutterMaxSpeedMs : maxSpeedMs;
    const downhillAccel = Math.max(0, -prevQuery.sample.slopeY) * 14.5;

    if (input.throttle > 0) {
      const speedRatio = THREE.MathUtils.clamp(st.speedMs / topSpeed, 0, 1);
      const torqueCurve = 1.18 - speedRatio * 0.62;
      st.speedMs += (this.accelRate * input.throttle * torqueCurve + downhillAccel) * dt;
    } else if (input.brake > 0) {
      if (st.speedMs > 1.5) {
        st.speedMs -= this.brakeRate * input.brake * dt;
      } else {
        st.speedMs = Math.max(-10, st.speedMs - 14 * input.brake * dt);
      }
    } else {
      // Coasting downhill still picks up a little momentum!
      if (st.speedMs > 0) {
        st.speedMs = Math.max(0, st.speedMs + (downhillAccel - this.coastDrag) * dt);
      } else {
        st.speedMs = Math.min(0, st.speedMs + this.coastDrag * 2 * dt);
      }
    }

    // 2. Drift initiation & slip-angle control (kept snappy & intuitive)
    const absSpeed = Math.abs(st.speedMs);
    const speedFactor = THREE.MathUtils.clamp(absSpeed / 13, 0, 1);
    const wantsDrift =
      absSpeed > 12 &&
      (input.drift || (Math.abs(input.steer) > 0.64 && absSpeed > 23 && Math.abs(prevQuery.sample.curvature) > 0.0055));

    if (wantsDrift && Math.abs(input.steer) > 0.08) {
      this.driftHoldCharge = Math.min(1, this.driftHoldCharge + dt * 5.2);
    } else if (!input.drift) {
      this.driftHoldCharge = Math.max(0, this.driftHoldCharge - dt * 3.5);
    }

    const driftActive = this.driftHoldCharge > 0.2 && absSpeed > 10;
    st.isDrifting = driftActive;

    const maxSlip = 0.72; // ~41 deg dramatic anime drift angle
    let targetSlip = 0;
    if (driftActive) {
      targetSlip = -input.steer * maxSlip * (0.65 + 0.35 * speedFactor);
      const driftDrag = st.isGutterHook ? 0.35 : 1.9;
      st.speedMs = Math.max(10, st.speedMs - Math.abs(st.slipAngle) * driftDrag * dt);
    }
    st.slipAngle = THREE.MathUtils.lerp(st.slipAngle, targetSlip, dt * (driftActive ? 6.8 : 8.2));

    // 3. Steering / Turning Rate
    const baseTurnRate = 1.72;
    const driftTurnBonus = driftActive ? 1.52 : 1.0;
    const gutterTurnBonus = st.isGutterHook ? 1.32 : 1.0;
    const reverseSign = st.speedMs >= -0.1 ? 1 : -1;
    const turnRate = baseTurnRate * driftTurnBonus * gutterTurnBonus * speedFactor;

    st.travelYaw -= input.steer * turnRate * reverseSign * dt;

    // Centrifugal outward push on hairpins (escalates each stage for maximum rage-bait!)
    if (!st.isGutterHook && absSpeed > 21 && Math.abs(prevQuery.sample.curvature) > 0.0068) {
      const overSpeed = Math.max(0, absSpeed - 23) / 22;
      const outerDir = prevQuery.sample.curvature > 0 ? -1 : 1;
      const targetOutward =
        outerDir *
        Math.min(1.15, Math.abs(prevQuery.sample.curvature) * 58) *
        overSpeed *
        (driftActive ? 5.2 : 7.0) *
        cfg.centrifugalMult;
      this.lateralSlideVel = THREE.MathUtils.lerp(this.lateralSlideVel, targetOutward, dt * 4.0);
    } else {
      this.lateralSlideVel = THREE.MathUtils.lerp(this.lateralSlideVel, 0, dt * 6.5);
    }

    // Gutter Hook rail-assist & boost
    if (st.isGutterHook && st.speedMs > 12) {
      const tangentYaw = Math.atan2(prevQuery.sample.tangent.x, prevQuery.sample.tangent.z);
      const yawDiff = normalizeAngle(tangentYaw - st.travelYaw);
      if (Math.abs(yawDiff) < Math.PI * 0.45) {
        st.travelYaw += yawDiff * dt * 1.85;
        st.speedMs = Math.min(gutterMaxSpeedMs, st.speedMs + 7.5 * dt);
      }
    }

    if (st.speedMs > topSpeed) {
      st.speedMs = THREE.MathUtils.lerp(st.speedMs, topSpeed, dt * 3.0);
    }

    // 4. Advance Position in XZ (forward velocity + subtle centrifugal corner slide)
    const moveX = (Math.sin(st.travelYaw) * st.speedMs + prevQuery.sample.right.x * this.lateralSlideVel) * dt;
    const moveZ = (Math.cos(st.travelYaw) * st.speedMs + prevQuery.sample.right.z * this.lateralSlideVel) * dt;
    st.position.x += moveX;
    st.position.z += moveZ;

    // 4b. Rage-bait "COMMUNITY NOTE" roadblock chicane bump!
    if (this.blockerCooldown <= 0 && this.track.blockers.length > 0) {
      for (const blk of this.track.blockers) {
        const dx = st.position.x - blk.position.x;
        const dz = st.position.z - blk.position.z;
        const dy = Math.abs(st.position.y - blk.position.y);
        if (dx * dx + dz * dz < blk.radius * blk.radius && dy < 3.0) {
          // Shove Truck-kun sideways AWAY from the barrier (often straight toward the open cliff!!)
          const shoveDir = -blk.side;
          this.lateralSlideVel += shoveDir * 11.5;
          st.speedMs *= 0.78;
          st.slipAngle += shoveDir * 0.35;
          st.hitBlockerThisFrame = true;
          this.blockerCooldown = 0.55;
          break;
        }
      }
    }

    // 5. Query Touge Spline (height, gutter, solid wall, or OPEN CLIFF FALL!)
    const query = this.track.getClosestSample(st.position, prevQuery.sample.index);
    st.trackQuery = query;
    st.isCliffDanger = query.cliffDanger;

    if (query.fellOffCliff) {
      // TRIGGER CLIFF WIPEOUT!!
      st.isFalling = true;
      st.fallTimer = 0;
      const launchX = Math.sin(st.travelYaw) * st.speedMs + query.sample.right.x * (this.lateralSlideVel + (query.lateralOffset >= 0 ? 5.5 : -5.5));
      const launchZ = Math.cos(st.travelYaw) * st.speedMs + query.sample.right.z * (this.lateralSlideVel + (query.lateralOffset >= 0 ? 5.5 : -5.5));
      st.fallVelocity.set(launchX * 0.85, 3.2, launchZ * 0.85);
      st.fallSpin.set(
        2.2 + Math.random() * 2.0,
        (st.slipAngle >= 0 ? 1 : -1) * (2.5 + Math.random() * 2.5),
        (query.lateralOffset >= 0 ? -1 : 1) * (3.6 + Math.random() * 2.2)
      );
      return st;
    }

    // Snap Y to road elevation + match road pitch cleanly
    st.position.y = THREE.MathUtils.lerp(st.position.y, query.sample.center.y, Math.min(1, dt * 26));
    const roadPitch = Math.asin(THREE.MathUtils.clamp(-query.sample.slopeY, -0.35, 0.35));
    st.pitch = THREE.MathUtils.lerp(st.pitch, roadPitch, Math.min(1, dt * 10));
    st.roll = THREE.MathUtils.lerp(st.roll, 0, Math.min(1, dt * 10));

    st.isGutterHook = query.inGutter && st.speedMs > 13;

    // Solid Barrier (mountain cliff wall or guardrail) slide deflection
    st.wallScraping = false;
    if (query.outOfBounds > 0) {
      st.wallScraping = true;
      const maxLat = this.track.shoulderHalfWidth - 0.95;
      const clampedPos = query.sample.center
        .clone()
        .addScaledVector(query.sample.right, query.barrierSide * maxLat);
      st.position.x = clampedPos.x;
      st.position.z = clampedPos.z;

      const tangentYaw = Math.atan2(query.sample.tangent.x, query.sample.tangent.z);
      const revTangentYaw = normalizeAngle(tangentYaw + Math.PI);
      const fwdDiff = normalizeAngle(tangentYaw - st.travelYaw);
      const revDiff = normalizeAngle(revTangentYaw - st.travelYaw);
      const alignDiff = Math.abs(fwdDiff) <= Math.abs(revDiff) ? fwdDiff : revDiff;
      st.travelYaw += alignDiff * Math.min(1, dt * 9.0);
      st.speedMs *= 1 - Math.min(0.24, dt * 1.6);
      st.slipAngle *= 0.84;
      this.lateralSlideVel *= 0.3;
    }

    st.visualYaw = st.travelYaw + st.slipAngle;

    // 6. Arcade 5-Speed Gearbox + RPM
    const kmh = Math.abs(st.speedMs) * 3.6;
    const gearThresholds = [0, 38, 72, 108, 140, 195];
    let gear = 1;
    for (let g = 1; g <= 5; g++) {
      if (kmh >= gearThresholds[g - 1]) gear = g;
    }
    st.gear = gear;
    const gMin = gearThresholds[gear - 1];
    const gMax = gearThresholds[gear];
    const gearFrac = THREE.MathUtils.clamp((kmh - gMin) / Math.max(1, gMax - gMin), 0, 1);
    st.rpmNorm = THREE.MathUtils.clamp(0.22 + gearFrac * 0.78, 0.16, 1.0);

    return st;
  }
}

function normalizeAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
