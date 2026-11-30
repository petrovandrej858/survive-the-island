import { GAME_MIN_PER_SEC, Simulation } from './sim/simulation.ts';
import { API, VoteBoard } from './sim/votes.ts';
import { isLand } from './sim/world.ts';

const params = new URLSearchParams(location.search);
/** One island for everyone, run by the vote server. `?local` gives a private sandbox instead. */
export const SHARED = !!API && !params.has('local');

const SAVE_KEY = 'the-island:world:v1';
const sim = new Simulation(7);
const votes = new VoteBoard(sim);
votes.serverApplies = SHARED;

// ---------- private island: lives in this browser ----------
if (!SHARED) {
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
  sim.hooks.push(kind => kind === 'hour' && saveWorld());
  addEventListener('pagehide', saveWorld);
}

export function saveWorld() {
  if (SHARED) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ sim: sim.snapshot(), votes: votes.snapshot() })); } catch { /* full or blocked */ }
}
export function resetWorld() {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* storage blocked */ }
  removeEventListener('pagehide', saveWorld);
  location.reload();
}

// ---------- shared island: the server is the truth, this browser predicts between syncs ----------
let anchor = { real: 0, minute: 0, offset: 0 };
let pulling = false;
const target = () => anchor.minute + ((Date.now() + anchor.offset - anchor.real) / 1000) * GAME_MIN_PER_SEC;

function catchUp() {
  const t = target();
  while (sim.minutes + 1 <= t) sim.step(1);
  sim.acc = Math.max(0, Math.min(1, t - sim.minutes));
}

async function pull() {
  if (pulling) return;
  pulling = true;
  try {
    const res = await fetch(`${API}/api/world`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`world ${res.status}`);
    const d = await res.json();
    const before = app.ready ? capture() : null;
    anchor = { real: d.anchorReal, minute: d.anchorMinute, offset: d.now - Date.now() };
    sim.restore(d.snapshot);
    catchUp();
    sim.fx.length = 0; // cues from replayed minutes already played here; real changes come from announce()
    if (before) announce(before);
    app.ready = true; app.error = '';
  } catch {
    app.error = 'Cannot reach the island right now. Retrying…';
  } finally { pulling = false; }
}

/** What the viewer has already seen, to animate only what the server changed. */
function capture() {
  return {
    ids: new Set(sim.chars.map(c => c.id)),
    built: new Set(sim.buildings.filter(b => b.built).map(b => b.kind)),
    tiles: sim.tiles.map(r => [...r]),
    storm: sim.hasEvent('storm'),
  };
}
function announce(b: ReturnType<typeof capture>) {
  for (const c of sim.chars) if (!b.ids.has(c.id)) sim.fx.push({ kind: 'arrival', at: { ...c.pos }, id: c.id });
  for (const k of sim.buildings) if (k.built && !b.built.has(k.kind)) sim.fx.push({ kind: 'build', at: k.spot, id: k.kind });
  const changed: { x: number; y: number; t: (typeof sim.tiles)[0][0] }[] = [];
  sim.tiles.forEach((row, y) => row.forEach((t, x) => { if (t !== b.tiles[y][x]) changed.push({ x, y, t }); }));
  const land = changed.filter(c => isLand(c.t));
  if (land.length) {
    const at = { x: land.reduce((s, c) => s + c.x, 0) / land.length, y: land.reduce((s, c) => s + c.y, 0) / land.length };
    sim.fx.push({ kind: 'expand', at, tiles: changed });
  }
  if (sim.hasEvent('storm') && !b.storm) sim.fx.push({ kind: 'storm', at: sim.camp });
}

if (SHARED) {
  void pull();
  setInterval(() => void pull(), 60_000);
  setInterval(() => { if (!app.ready) void pull(); }, 5_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void pull(); });
}

if (params.has('dev')) (globalThis as { island?: unknown }).island = { app: () => app, pull }; // console access for testing

/** Shared state between the Phaser scene (reads every frame) and React (re-renders on a timer). */
export const app = {
  sim,
  votes,
  shared: SHARED,
  ready: !SHARED,
  error: '',
  selected: null as string | null,
  follow: false,
  cinematic: false,
  hideUI: false,
  reel: false,
  labels: true, // names over islanders; off for clean recordings
  dev: params.has('dev'),
  /** Called every frame by the renderer. */
  advance(realMs: number) {
    if (!SHARED) return sim.update(realMs);
    if (target() - sim.minutes > 600) { void pull(); return; } // tab slept: resync instead of replaying hours
    catchUp();
  },
};
