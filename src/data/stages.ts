import { StageConfig } from '../types';

export const MAX_STAGES = 4;

export function getStageConfig(stageNumber: number): StageConfig {
  const clamped = Math.max(1, Math.min(MAX_STAGES, stageNumber));

  if (clamped === 1) {
    return {
      stageNumber: 1,
      stageLabel: 'FIRST STAGE',
      stageTitle: 'MT. TIMELINE',
      roadHalfWidth: 6.4,
      timeBonusSec: 46,
      scoreMultiplier: 1.0,
      speedBonusMs: 0,
      centrifugalMult: 1.0,
      musicBaseRate: 1.0,
      theme: 'sunset',
      sectorNames: ['FOR YOU PEAK', 'RATIO HAIRPINS', 'SHIBUYA TIMELINE'],
      hasChicaneBlockers: false,
      doubleOpenCliffs: false,
      mootDodgeSpeed: 1.4,
    };
  }

  if (clamped === 2) {
    return {
      stageNumber: 2,
      stageLabel: 'SECOND STAGE',
      stageTitle: 'RATIO SKYWAY',
      roadHalfWidth: 5.55,
      timeBonusSec: 42,
      scoreMultiplier: 1.5,
      speedBonusMs: 4.5,
      centrifugalMult: 1.25,
      musicBaseRate: 1.035,
      theme: 'cyber_dusk',
      sectorNames: ['MAIN CHARACTER RIDGE', 'NO-GUARDRAIL VIADUCT', 'DRAMA CROSSING'],
      hasChicaneBlockers: true,
      doubleOpenCliffs: true,
      mootDodgeSpeed: 2.1,
    };
  }

  if (clamped === 3) {
    return {
      stageNumber: 3,
      stageLabel: 'THIRD STAGE',
      stageTitle: 'SHADOWBAN PASS',
      roadHalfWidth: 4.95,
      timeBonusSec: 39,
      scoreMultiplier: 2.0,
      speedBonusMs: 8.5,
      centrifugalMult: 1.48,
      musicBaseRate: 1.065,
      theme: 'neon_storm',
      sectorNames: ['BAIT SUMMIT', 'CORKSCREW ABYSS', 'ALGO SCRAMBLE'],
      hasChicaneBlockers: true,
      doubleOpenCliffs: true,
      mootDodgeSpeed: 2.8,
    };
  }

  return {
    stageNumber: 4,
    stageLabel: 'FINAL STAGE',
    stageTitle: 'ALGORITHM ABYSS',
    roadHalfWidth: 4.6,
    timeBonusSec: 37,
    scoreMultiplier: 3.0,
    speedBonusMs: 11.5,
    centrifugalMult: 1.65,
    musicBaseRate: 1.095,
    theme: 'overdrive',
    sectorNames: ['ENGAGEMENT CLIFF', 'RAGE BAIT HAIRPINS', 'FINAL ISEKAI PORTAL'],
    hasChicaneBlockers: true,
    doubleOpenCliffs: true,
    mootDodgeSpeed: 3.3,
  };
}
