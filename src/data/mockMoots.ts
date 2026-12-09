import { MootProfile } from '../types';

const PALETTE = [
  '#ff3e8a',
  '#00e5ff',
  '#ffae00',
  '#9b5dff',
  '#2dff88',
  '#ff5733',
  '#38b6ff',
  '#ffd93d',
];

const ISEKAI_WORLDS = [
  'a Level 1 Vending Machine',
  'an Overpowered Ramen Chef',
  'a Sentient Kei Truck',
  'the Demon Lord\'s Tax Accountant',
  'a Slime With Unpaid Student Loans',
  'a Guild Receptionist Who Only Posts Memes',
  'a Legendary Sword Stuck in a Waffle House',
  'the Villainess\'s Tired IT Support',
  'a Cursed Wi-Fi Router in a Fantasy Kingdom',
  'an S-Rank Dungeon Janitor',
  'a Talking Shonen Protagonist\'s Spare Tire',
  'the Empress\'s Chaotic Court Jester',
  'a Magic Coffee Barista With 999 Mana',
  'a Pocket Dimension Landlord',
  'a Retired Mecha Pilot Running a Bakery',
];

const ISEKAI_PREFIXES = [
  'That Time {handle} Got Reincarnated as',
  'Reborn in Another World: {handle} Is Now',
  'I Got Drifted Into by Truck-kun and Became',
  'My Mutual {handle} Can\'t Possibly Be',
  'No Longer on the Timeline: {handle}\'s New Life as',
  'Sent Flying at {speed} km/h! {handle} Awakens as',
];

export function hashColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return PALETTE[Math.abs(h) % PALETTE.length];
}

export function parseHandlesToMoots(rawText: string): MootProfile[] {
  const handles = rawText
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.startsWith('@') ? s : `@${s}`));

  const unique = Array.from(new Set(handles));
  const fallback = [
    '@kingstanky',
    '@truckerchan',
    '@runa',
    '@maxskates',
    '@stepperkun',
    '@tofu_drifter',
  ];

  const finalHandles = unique.length > 0 ? unique : fallback;

  return finalHandles.map((handle) => ({
    handle,
    displayName: handle.slice(1),
    accentColor: hashColor(handle),
  }));
}

export function generateIsekaiTitle(handle: string, speedKmh: number): string {
  const prefix = ISEKAI_PREFIXES[Math.floor(Math.random() * ISEKAI_PREFIXES.length)];
  const world = ISEKAI_WORLDS[Math.floor(Math.random() * ISEKAI_WORLDS.length)];
  return `${prefix
    .replace('{handle}', handle)
    .replace('{speed}', String(Math.max(40, Math.round(speedKmh))))} ${world}`;
}
