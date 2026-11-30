import { Simulation } from './sim/simulation.ts';
import { VoteBoard } from './sim/votes.ts';

const SAVE_KEY = 'the-island:world:v1';
const sim = new Simulation(7);
const votes = new VoteBoard(sim);

// Each visitor's island lives in their browser until a shared server world exists.
try {
  const saved = localStorage.getItem(SAVE_KEY);
  if (saved) {
    const d = JSON.parse(saved);
    sim.restore(d.sim);
    votes.restore(d.votes);
    sim.say('Welcome back. The island waited for you.', 'info');
  }
} catch {
  // corrupt or outdated save: start a fresh island rather than crash
  try { localStorage.removeItem(SAVE_KEY); } catch { /* storage blocked */ }
}

export function saveWorld() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ sim: sim.snapshot(), votes: votes.snapshot() })); } catch { /* full or blocked */ }
}
export function resetWorld() {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* storage blocked */ }
  removeEventListener('pagehide', saveWorld);
  location.reload();
}
sim.hooks.push(kind => kind === 'hour' && saveWorld());
addEventListener('pagehide', saveWorld);

/** Shared state between the Phaser scene (reads every frame) and React (re-renders on a timer). */
export const app = {
  sim,
  votes,
  selected: null as string | null,
  follow: false,
  cinematic: false,
  hideUI: false,
  reel: false,
  dev: new URLSearchParams(location.search).has('dev'),
};
