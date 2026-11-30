import { Simulation } from './sim/simulation.ts';
import { VoteBoard } from './sim/votes.ts';

const sim = new Simulation(7);

/** Shared state between the Phaser scene (reads every frame) and React (re-renders on a timer). */
export const app = {
  sim,
  votes: new VoteBoard(sim),
  selected: null as string | null,
  follow: false,
  cinematic: false,
  hideUI: false,
  dev: new URLSearchParams(location.search).has('dev'),
};
