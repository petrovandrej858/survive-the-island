import { BUILDINGS, type Simulation, type TriggerKind } from './simulation.ts';
import { CANDIDATES } from './characters.ts';

// Prototype voting: tallies are SIMULATED locally; only "your vote" is real (stored in localStorage).
// Swap the tallies for the Worker + D1 source in /worker later.
export type Effect = TriggerKind;
export interface VoteOption { id: Effect; label: string; desc: string }
export interface VoteRound { question: string; options: VoteOption[] }

type PoolItem = VoteOption & { progress: boolean; ok: (s: Simulation) => boolean };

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

const KEY = 'the-island:votes:v2';
const read = (): Record<string, Effect> => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };

export class VoteBoard {
  roundIndex = 0;
  round!: VoteRound;
  tallies: Record<string, number> = {};
  mine: Record<string, Effect> = read();
  results: { round: string; winner: string }[] = [];
  private sim: Simulation;

  constructor(sim: Simulation) {
    this.sim = sim;
    this.newRound();
    sim.hooks.push(kind => kind === 'hour' ? this.drift() : this.resolve());
  }

  get roundKey() { return `${this.roundIndex}:${this.round.options.map(o => o.id).join(',')}`; }
  count(id: Effect) { return (this.tallies[id] ?? 0) + (this.mine[this.roundKey] === id ? 1 : 0); }
  get total() { return this.round.options.reduce((s, o) => s + this.count(o.id), 0); }

  vote(id: Effect) {
    this.mine[this.roundKey] = id;
    try { localStorage.setItem(KEY, JSON.stringify(this.mine)); } catch { /* private mode: vote still counts this session */ }
  }

  /** Three options: at least one that moves the island forward, the rest anything that applies. */
  private newRound() {
    const r = this.sim.rand;
    const ok = POOL.filter(p => p.ok(this.sim)).sort(() => r() - 0.5);
    const first = ok.find(p => p.progress) ?? ok[0];
    const options = [first, ...ok.filter(p => p !== first).slice(0, 2)].map(({ id, label, desc }) => ({ id, label, desc }));
    this.round = { question: 'What happens next on the island?', options };
    this.tallies = {};
    for (const o of options) this.tallies[o.id] = 5 + Math.floor(r() * 20);
  }
  private drift() {
    for (const o of this.round.options) this.tallies[o.id] += Math.floor(this.sim.rand() * 6);
  }
  /** Close the round at the start of each in-game day. */
  resolve() {
    const winner = [...this.round.options].sort((a, b) => this.count(b.id) - this.count(a.id))[0];
    this.results.unshift({ round: `Day ${this.sim.day}`, winner: winner.label });
    this.sim.say(`Vote closed (simulated tallies): "${winner.label}" wins.`, 'vote');
    this.sim.trigger(winner.id);
    this.roundIndex++;
    this.newRound();
  }
}
