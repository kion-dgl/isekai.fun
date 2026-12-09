export type GameMode = 'downhill' | 'free';

export type VehicleSkin = 'truck' | 'cybertruck';

export type RunOutcome = 'cleared' | 'cliff_fall' | 'timeout';

export interface RunInputLog {
  ticks: number;
  events: Array<[number, number]>; // RLE [tickIndex, packedInputBits]
}

export interface CliffFallMarker {
  stageNumber: number;
  trackIndex: number;
  x: number;
  y: number;
  z: number;
  handle: string;
}

export type SectorName = string;

export interface StageConfig {
  stageNumber: number;
  stageLabel: string; // e.g., "FIRST STAGE", "SECOND STAGE"
  stageTitle: string; // e.g., "MT. TIMELINE"
  roadHalfWidth: number;
  timeBonusSec: number;
  scoreMultiplier: number;
  speedBonusMs: number;
  centrifugalMult: number;
  musicBaseRate: number;
  theme: 'sunset' | 'cyber_dusk' | 'neon_storm' | 'overdrive';
  sectorNames: [string, string, string];
  hasChicaneBlockers: boolean;
  doubleOpenCliffs: boolean;
  mootDodgeSpeed: number;
}

export interface MootProfile {
  handle: string;
  displayName: string;
  accentColor: string;
  avatarUrl?: string; // Future: populated from twitterapi.io
  glbUrl?: string; // Future: populated from Meshy AI pipeline
}

export interface ControlInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. 1 (right)
  drift: boolean;
  horn: boolean;
}

export interface IsekaiEvent {
  moot: MootProfile;
  animeTitle: string;
  points: number;
  combo: number;
  speedKmh: number;
  stageNumber: number;
  wasDrifting: boolean;
  wasGutterHook: boolean;
  wasCliffEdge: boolean;
  wasWilhelmScream: boolean;
  wasDevSplat?: boolean;
  timestamp: number;
}

export interface TelemetrySnapshot {
  speedKmh: number;
  rpmNorm: number; // 0..1
  gear: number; // 1..5
  slipAngleDeg: number;
  isDrifting: boolean;
  isGutterHook: boolean;
  isCliffDanger: boolean;
  isFalling: boolean;
  score: number;
  combo: number;
  comboTimerNorm: number; // 0..1
  isekaiCount: number;
  timeRemaining: number;
  progressNorm: number; // 0..1 down the stage
  stageNumber: number;
  stageLabel: string;
  stageTitle: string;
  sectorName: SectorName;
  mode: GameMode;
  truckTrackIndex: number;
  truckHeading: number;
  truckX: number;
  truckZ: number;
}

export interface ScoreBreakdown {
  mootPoints: number;
  driftPoints: number;
  speedBonus: number;
  timeBonus: number;
  clearBonus: number;
  totalScore: number;
}

export interface RunSummary {
  mode: GameMode;
  outcome: RunOutcome;
  stageNumber: number;
  stageLabel: string;
  sectorReached: SectorName;
  progressPct: number;
  score: number;
  breakdown: ScoreBreakdown;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D';
  isekaiCount: number;
  maxCombo: number;
  topSpeedKmh: number;
  driftSeconds: number;
  maxSlipAngleDeg: number;
  timeElapsedSec: number;
  timeRemainingSec: number;
  events: IsekaiEvent[];
  inputLog?: RunInputLog;
  runToken?: string;
  fallSpot?: Omit<CliffFallMarker, 'handle'>;
  dateIso: string;
}
