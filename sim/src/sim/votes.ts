import type { Simulation } from './simulation.ts';

// Prototype voting: tallies are SIMULATED locally; only "your vote" is real (stored in localStorage).
// Swap MockVoteSource for a Cloudflare Worker + D1 source later.
export type Effect = 'shelter' | 'explore_push' | 'storm' | 'festival' | 'crate';
export interface VoteOption { id: Effect; label: string; desc: string }
export interface VoteRound { id: string; question: string; options: VoteOption[] }

export const ROUNDS: VoteRound[] = [
  { id: 'r1', question: 'What should the islanders focus on?', options: [
    { id: 'shelter', label: 'Build a shelter', desc: 'Noah builds a hut at camp. Better sleep, storms hurt less.' },
    { id: 'explore_push', label: 'Explore the forest', desc: 'Everyone is pulled toward the unknown for a day.' }] },
  { id: 'r2', question: 'Send the island a challenge?', options: [
    { id: 'storm', label: 'Summon a storm', desc: 'Three hours of wind and rain. Morale drops.' },
    { id: 'festival', label: 'Throw a festival', desc: 'A celebration around the fire. Morale rises.' }] },
  { id: 'r3', question: 'What washes up next?', options: [
    { id: 'crate', label: 'A supply crate', desc: '+10 food and +6 wood on the beach.' },
    { id: 'storm', label: 'Driftwood and bad weather', desc: 'A storm, but the sea brings change.' }] },
];

const KEY = 'the-island:votes:v1';
const read = (): Record<string, Effect> => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };

export class VoteBoard {
  roundIndex = 0;
  tallies: Record<string, number> = {};
  mine: Record<string, Effect> = read();
  results: { round: string; winner: string }[] = [];
  private sim: Simulation;

  constructor(sim: Simulation) {
    this.sim = sim;
    this.seedTallies();
    sim.hooks.push(kind => kind === 'hour' ? this.drift() : this.resolve());
  }

  get round() { return ROUNDS[this.roundIndex % ROUNDS.length]; }
  get roundKey() { return `${this.round.id}-${Math.floor(this.roundIndex / ROUNDS.length)}`; }
  count(id: Effect) { return (this.tallies[id] ?? 0) + (this.mine[this.roundKey] === id ? 1 : 0); }
  get total() { return this.round.options.reduce((s, o) => s + this.count(o.id), 0); }

  vote(id: Effect) {
    this.mine[this.roundKey] = id;
    try { localStorage.setItem(KEY, JSON.stringify(this.mine)); } catch { /* private mode: vote still counts this session */ }
  }

  private seedTallies() {
    this.tallies = {};
    for (const o of this.round.options) this.tallies[o.id] = 5 + Math.floor(this.sim.rand() * 20);
  }
  private drift() {
    for (const o of this.round.options) this.tallies[o.id] += Math.floor(this.sim.rand() * 6);
  }
  /** Close the round at the start of each in-game day. */
  resolve() {
    const r = this.round;
    const winner = [...r.options].sort((a, b) => this.count(b.id) - this.count(a.id))[0];
    this.results.unshift({ round: r.question, winner: winner.label });
    this.sim.say(`Vote closed (simulated tallies): "${winner.label}" wins.`, 'vote');
    this.sim.trigger(winner.id);
    this.roundIndex++;
    this.seedTallies();
  }
}
