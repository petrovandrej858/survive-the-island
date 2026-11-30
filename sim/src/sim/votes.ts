import type { Simulation } from './simulation.ts';
import { POOL, pickOptions, type Effect, type VoteOption } from './pool.ts';

export type { Effect, VoteOption };

// Two modes:
// - mock (default): tallies are SIMULATED locally; only "your vote" is real (stored in localStorage).
// - live: set VITE_VOTE_API to the deployed /worker URL. Rounds follow real time and every visitor shares them.
export const API: string | undefined = import.meta.env?.VITE_VOTE_API;
const QUESTION = 'What happens next on the island?';
export interface VoteRound { question: string; options: VoteOption[] }

const toOption = (id: Effect): VoteOption => { const { label, desc } = POOL.find(p => p.id === id)!; return { id, label, desc }; };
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
  serverApplies = false;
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
      this.round = { question: QUESTION, options: r.options.filter(id => POOL.some(p => p.id === id)).map(toOption) };
    } catch { /* offline: keep showing the last known round */ }
  }

  private apply(id: Effect, note: string) {
    const item = POOL.find(p => p.id === id);
    if (!item) return;
    this.results.unshift({ round: this.live ? 'Live vote' : `Day ${this.sim.day}`, winner: item.label });
    if (this.serverApplies) return; // shared island: the server already applied it
    this.sim.say(`Vote closed (${note}): "${item.label}" wins.`, 'vote');
    if (item.ok(this.sim)) this.sim.trigger(id);
    else this.sim.say('That has already happened on this island.', 'info');
  }

  /** Three options: at least one that moves the island forward, the rest anything that applies. */
  private newRound() {
    const r = this.sim.rand;
    const options = pickOptions(this.sim, r).map(toOption);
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
