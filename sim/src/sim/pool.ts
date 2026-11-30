import { BUILDINGS, type Simulation, type TriggerKind } from './simulation.ts';
import { CANDIDATES } from './characters.ts';

// Everything the community can vote for. Pure: shared by the browser and the vote server.
export type Effect = TriggerKind;
export interface VoteOption { id: Effect; label: string; desc: string }

export type PoolItem = VoteOption & { progress: boolean; ok: (s: Simulation) => boolean };

const build = (k: 'shelter' | 'workshop' | 'dock' | 'well'): PoolItem => ({
  id: k, progress: true, label: `Build a ${BUILDINGS[k].label.toLowerCase()}`,
  desc: `${BUILDINGS[k].desc} Costs ${BUILDINGS[k].wood} wood${BUILDINGS[k].stone ? ` and ${BUILDINGS[k].stone} stone` : ''}.`,
  ok: s => !s.building(k).wanted && (k === 'shelter' || s.unlocked.stone),
});

export const POOL: PoolItem[] = [
  build('shelter'), build('workshop'), build('dock'), build('well'),
  { id: 'stone', progress: true, label: 'Unlock stone', desc: 'The islanders learn to break rock. Opens new buildings.', ok: s => !s.unlocked.stone },
  { id: 'newcomer', progress: true, label: 'A stranger on the horizon', desc: 'A boat brings a new islander.', ok: s => CANDIDATES.some(c => !s.chars.some(x => x.id === c.id)) },
  { id: 'expand', progress: true, label: 'Expand the island', desc: 'The sea pulls back and new land rises.', ok: s => s.canExpand },
  { id: 'explore_push', progress: true, label: 'Explore the unknown', desc: 'Everyone is pulled toward unmapped land for a day.', ok: s => s.exploredPct < 0.9 },
  { id: 'crate', progress: false, label: 'A supply crate', desc: '+10 food and +6 wood wash up on the beach.', ok: () => true },
  { id: 'festival', progress: false, label: 'Throw a festival', desc: 'A celebration around the fire. Morale rises.', ok: () => true },
  { id: 'storm', progress: false, label: 'Summon a storm', desc: 'Three hours of wind and rain. Morale drops.', ok: () => true },
  { id: 'drought', progress: false, label: 'Send a drought', desc: 'A dry day. Berries stop growing, hunger rises.', ok: () => true },
  { id: 'sickness', progress: false, label: 'A fever spreads', desc: 'One islander falls ill.', ok: () => true },
];

/** Three options for a round: one that moves the island forward, then two others that apply right now. */
export function pickOptions(sim: Simulation, r: () => number): Effect[] {
  const ok = POOL.filter(p => p.ok(sim)).sort(() => r() - 0.5);
  const first = ok.find(p => p.progress) ?? ok[0];
  return [first, ...ok.filter(p => p !== first).slice(0, 2)].map(p => p.id);
}
