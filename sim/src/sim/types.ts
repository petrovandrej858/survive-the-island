export type Tile = 'deep' | 'shallow' | 'sand' | 'grass' | 'forest' | 'rock';
export type Role = 'Builder' | 'Explorer' | 'Hunter' | 'Farmer' | 'Inventor' | 'Healer' | 'Storyteller';
export type ActionType =
  | 'idle' | 'wander' | 'gather_wood' | 'gather_food' | 'gather_stone' | 'fish' | 'explore'
  | 'rest' | 'eat' | 'socialize' | 'deposit' | 'build' | 'tinker' | 'care';

export interface Vec { x: number; y: number }

export interface Traits {
  diligence: number;   // 0..1 how much they like work
  curiosity: number;   // 0..1 drive to explore
  sociability: number; // 0..1 need for company
  bravery: number;     // 0..1 tolerance for storms / night
}

export interface Needs {
  health: number; // 0..100, 100 = healthy
  hunger: number; // 0..100, 100 = starving
  energy: number; // 0..100, 100 = rested
  morale: number; // 0..100, 100 = happy
}

export interface Inventory { wood: number; food: number; stone: number }

export interface Decision {
  action: ActionType;
  target?: Vec;
  targetId?: string;
  reason: string;
}

export interface Plan extends Decision {
  path: Vec[];
  phase: 'moving' | 'working';
  workLeft: number; // game minutes
}

export interface Character {
  id: string;
  name: string;
  role: Role;
  personality: string;
  traits: Traits;
  look: { skin: string; hair: string; shirt: string; pants: string };
  needs: Needs;
  inventory: Inventory;
  pos: Vec;           // tile coords (float)
  prev?: Vec;         // position one game minute ago, for smooth rendering
  facing: 1 | -1;
  plan: Plan | null;
  activity: string;   // human readable
  relationships: Record<string, number>; // -100..100
  goals: string[];
  memories: string[]; // short notable events, newest last (future LLM context)
  bubble: 'chat' | 'sleep' | 'work' | null;
}

export interface ResourceNode {
  id: string;
  kind: 'tree' | 'palm' | 'bush' | 'rock';
  x: number; y: number;
  amount: number; max: number;
  regrowAt: number | null; // game minute
}

export interface LogEntry { t: number; text: string; kind: 'info' | 'social' | 'event' | 'vote' | 'warn' }

export interface WorldEvent { kind: 'storm' | 'festival' | 'explore_push' | 'drought'; until: number }

export type BuildingKind = 'shelter' | 'workshop' | 'dock' | 'well';
export interface Building { kind: BuildingKind; spot: Vec; progress: number; built: boolean; wanted: boolean }

/** Anything that can pick a character's next action. Rule-based today, LLM later. */
export interface Brain {
  decide(c: Character, view: import('./simulation.ts').Simulation): Decision;
}
