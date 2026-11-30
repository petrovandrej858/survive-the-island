import { BUILDINGS, type Simulation, type TriggerKind } from './simulation.ts';
import { CANDIDATES } from './characters.ts';

// Two modes:
// - mock (default): tallies are SIMULATED locally; only "your vote" is real (stored in localStorage).
// - live: set VITE_VOTE_API to the deployed /worker URL. Rounds follow real time and every visitor shares them.
const API: string | undefined = import.meta.env?.VITE_VOTE_API;
const QUESTION = 'What happens next on the island?';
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
function voterId() {
  try {
    let id = localStorage.getItem('the-island:voter');
    if (!id) { id = crypto.randomUUID(); localStorage.setItem('the-island:voter', id); }
    return id;
  } catch { return crypto.randomUUID(); }
}
const read = (): Record<string, Effect> => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };

export class VoteBoard {
  roundIndex = 0;
  round!: VoteRound;
  tallies: Record<string, number> = {};
  mine: Record<string, Effect> = read();
  results: { round: string; winner: string }[] = [];
  readonly live = !!API;
  endsAt = 0;           // live mode: real-time end of the round (ms)
  private liveRound = -1;
  private sim: Simulation;

  constructor(sim: Simulation) {
    this.sim = sim;
    if (this.live) {
      this.round = { question: QUESTION, options: [] };
      void this.sync();
      setInterval(() => void this.sync(), 15000);
    } else {
      this.newRound();
      sim.hooks.push(kind => kind === 'hour' ? this.drift() : this.resolve());
    }
  }

  snapshot() { return { roundIndex: this.roundIndex, round: this.round, tallies: this.tallies, results: this.results }; }
  restore(d: ReturnType<VoteBoard['snapshot']>) {
    this.results = d.results;
    if (!this.live) Object.assign(this, { roundIndex: d.roundIndex, round: d.round, tallies: d.tallies });
  }

  get roundKey() { return this.live ? `live:${this.liveRound}` : `${this.roundIndex}:${this.round.options.map(o => o.id).join(',')}`; }
  // live tallies already include this visitor's vote
  count(id: Effect) { return (this.tallies[id] ?? 0) + (!this.live && this.mine[this.roundKey] === id ? 1 : 0); }
  get total() { return this.round.options.reduce((s, o) => s + this.count(o.id), 0); }

  vote(id: Effect) {
    this.mine[this.roundKey] = id;
    try { localStorage.setItem(KEY, JSON.stringify(this.mine)); } catch { /* private mode: vote still counts this session */ }
    if (this.live) void this.sendVote(id);
  }

  private async sendVote(id: Effect) {
    try {
      const res = await fetch(`${API}/api/vote`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ round: this.liveRound, option: id, voter: voterId() }) });
      const data = await res.json();
      if (res.ok) this.tallies = data.tallies;
      else { delete this.mine[this.roundKey]; this.sim.say(`Your vote did not count: ${data.error}.`, 'warn'); }
    } catch { delete this.mine[this.roundKey]; this.sim.say('Could not reach the voting server. Try again.', 'warn'); }
  }

  /** Live mode: refresh the shared round; when it rolls over, apply the winner of the one that closed. */
  private async sync() {
    try {
      const r = await (await fetch(`${API}/api/round`)).json() as { round: number; options: Effect[]; tallies: Record<string, number>; endsAt: number };
      if (this.liveRound !== -1 && r.round !== this.liveRound) {
        const res = await (await fetch(`${API}/api/result?round=${this.liveRound}`)).json() as { winner?: Effect; tallies?: Record<string, number> };
        if (res.winner) this.apply(res.winner, `${Object.values(res.tallies ?? {}).reduce((a, b) => a + b, 0)} votes`);
      }
      this.liveRound = r.round; this.endsAt = r.endsAt; this.tallies = r.tallies;
      this.round = { question: QUESTION, options: r.options.map(id => POOL.find(p => p.id === id)).filter(p => !!p).map(({ id, label, desc }) => ({ id, label, desc })) };
    } catch { /* offline: keep showing the last known round */ }
  }

  private apply(id: Effect, note: string) {
    const item = POOL.find(p => p.id === id);
    if (!item) return;
    this.results.unshift({ round: this.live ? 'Live vote' : `Day ${this.sim.day}`, winner: item.label });
    this.sim.say(`Vote closed (${note}): "${item.label}" wins.`, 'vote');
    if (item.ok(this.sim)) this.sim.trigger(id);
    else this.sim.say('That has already happened on this island.', 'info');
  }

  /** Three options: at least one that moves the island forward, the rest anything that applies. */
  private newRound() {
    const r = this.sim.rand;
    const ok = POOL.filter(p => p.ok(this.sim)).sort(() => r() - 0.5);
    const first = ok.find(p => p.progress) ?? ok[0];
    const options = [first, ...ok.filter(p => p !== first).slice(0, 2)].map(({ id, label, desc }) => ({ id, label, desc }));
    this.round = { question: QUESTION, options };
    this.tallies = {};
    for (const o of options) this.tallies[o.id] = 5 + Math.floor(r() * 20);
  }
  private drift() {
    for (const o of this.round.options) this.tallies[o.id] += Math.floor(this.sim.rand() * 6);
  }
  /** Close the round at the start of each in-game day. */
  resolve() {
    if (this.live) return; // live rounds close on the server clock
    const winner = [...this.round.options].sort((a, b) => this.count(b.id) - this.count(a.id))[0];
    this.apply(winner.id, 'simulated tallies');
    this.roundIndex++;
    this.newRound();
  }
}
