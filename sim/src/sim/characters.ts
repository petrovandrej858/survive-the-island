import type { Character, Role, Traits } from './types.ts';

interface Seed {
  id: string; name: string; role: Role; personality: string; traits: Traits;
  look: Character['look']; goals: string[];
}

export const SEEDS: Seed[] = [
  { id: 'noah', name: 'Noah', role: 'Builder', personality: 'Steady and practical. Quietly proud of anything he makes with his hands.',
    traits: { diligence: 0.9, curiosity: 0.3, sociability: 0.55, bravery: 0.6 },
    look: { skin: '#e0ac7e', hair: '#3b2a1d', shirt: '#d9813b', pants: '#4a3b2c' }, goals: ['Build the first shelter', 'Keep a wood reserve'] },
  { id: 'luna', name: 'Luna', role: 'Explorer', personality: 'Restless and curious. Always looking past the next ridge.',
    traits: { diligence: 0.45, curiosity: 1, sociability: 0.5, bravery: 0.85 },
    look: { skin: '#f2c9a5', hair: '#efe0b4', shirt: '#3fb6c9', pants: '#2c3e57' }, goals: ['Map the whole island', 'Find something nobody expects'] },
  { id: 'atlas', name: 'Atlas', role: 'Hunter', personality: 'Quiet and protective. Happiest at the shoreline with a line in the water.',
    traits: { diligence: 0.7, curiosity: 0.45, sociability: 0.3, bravery: 1 },
    look: { skin: '#9c6b45', hair: '#1b1b1b', shirt: '#7d8f3c', pants: '#3a3226' }, goals: ['Keep everyone fed', 'Learn the tides'] },
  { id: 'maya', name: 'Maya', role: 'Farmer', personality: 'Warm and patient. The one who keeps the group together.',
    traits: { diligence: 0.8, curiosity: 0.3, sociability: 0.9, bravery: 0.4 },
    look: { skin: '#c68a5c', hair: '#6b3a24', shirt: '#cf5470', pants: '#4b3a52' }, goals: ['Find reliable food', 'Make sure nobody is left out'] },
  { id: 'eli', name: 'Eli', role: 'Inventor', personality: 'Talks fast, builds strange things, rarely sleeps on time.',
    traits: { diligence: 0.55, curiosity: 0.9, sociability: 0.6, bravery: 0.5 },
    look: { skin: '#f0c8a0', hair: '#d46a2e', shirt: '#8c6bd6', pants: '#2f2f45' }, goals: ['Make the first tool', 'Figure out how the island works'] },
];

/** Newcomers the community can vote onto the island, in arrival order. */
export const CANDIDATES: Seed[] = [
  { id: 'iris', name: 'Iris', role: 'Healer', personality: 'Calm and observant. Notices who is hurting before they say it.',
    traits: { diligence: 0.7, curiosity: 0.4, sociability: 0.8, bravery: 0.5 },
    look: { skin: '#b07850', hair: '#2b1b12', shirt: '#e4ece6', pants: '#3f5a55' }, goals: ['Keep everyone healthy', 'Find medicinal plants'] },
  { id: 'sol', name: 'Sol', role: 'Storyteller', personality: 'Loud, funny, and remembers every story told around the fire.',
    traits: { diligence: 0.35, curiosity: 0.6, sociability: 1, bravery: 0.6 },
    look: { skin: '#e8b48a', hair: '#3a2a50', shirt: '#e2b33c', pants: '#5a3a2a' }, goals: ['Keep spirits high', "Write down the island's history"] },
  { id: 'kai', name: 'Kai', role: 'Hunter', personality: 'A former sailor. Fearless at sea, and rarely talks about the past.',
    traits: { diligence: 0.75, curiosity: 0.55, sociability: 0.35, bravery: 0.95 },
    look: { skin: '#d9a57a', hair: '#c9a36b', shirt: '#2f5f8a', pants: '#2b2b2b' }, goals: ['Build a boat one day', 'Read the weather'] },
];
export const ALL_SEEDS = [...SEEDS, ...CANDIDATES];

export function createCharacter(s: Seed, pos: { x: number; y: number }, rand: () => number, others: Character[]): Character {
  const rel: Record<string, number> = {};
  for (const o of others) { rel[o.id] = Math.round(20 + rand() * 15); o.relationships[s.id] = Math.round(20 + rand() * 15); }
  return {
    ...s,
    needs: { health: 90, hunger: 45, energy: 60, morale: 60 },
    inventory: { wood: 0, food: 0, stone: 0 },
    pos: { ...pos }, facing: 1, plan: null, activity: 'Stepping off the boat', relationships: rel,
    memories: ['Arrived on the island by boat.'], bubble: null,
  };
}

export function createCharacters(camp: { x: number; y: number }, rand: () => number): Character[] {
  return SEEDS.map((s, i) => {
    const rel: Record<string, number> = {};
    for (const o of SEEDS) if (o.id !== s.id) rel[o.id] = Math.round(35 + rand() * 25);
    const a = (i / SEEDS.length) * Math.PI * 2;
    return {
      ...s,
      needs: { health: 100, hunger: 20 + rand() * 20, energy: 70 + rand() * 25, morale: 55 + rand() * 20 },
      inventory: { wood: 0, food: 0, stone: 0 },
      pos: { x: camp.x + Math.round(Math.cos(a) * 1.6), y: camp.y + Math.round(Math.sin(a) * 1.6) },
      facing: 1, plan: null, activity: 'Waking up on the beach', relationships: rel,
      memories: ['Woke up on an unknown island with four strangers.'], bubble: null,
    };
  });
}
