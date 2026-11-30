// Headless smoke test: run in-game days and check the world stays sane.
import assert from 'node:assert/strict';
import { Simulation } from './simulation.ts';
import { VoteBoard } from './votes.ts';
import { isLand } from './world.ts';

const run = (sim: Simulation, days: number, each?: (day: number) => void) => {
  for (let i = 0; i < days * 1440; i++) { sim.step(1); if (i % 1440 === 0) each?.(i / 1440); }
};
const sane = (sim: Simulation) => {
  for (const c of sim.chars) {
    for (const [k, v] of Object.entries(c.needs)) assert.ok(Number.isFinite(v) && v >= 0 && v <= 100, `${c.name}.${k}=${v}`);
    assert.ok(Number.isFinite(c.pos.x) && Number.isFinite(c.pos.y), `${c.name} position`);
    assert.ok(isLand(sim.tiles[Math.round(c.pos.y)][Math.round(c.pos.x)]), `${c.name} is on land`);
  }
  for (const [k, v] of Object.entries(sim.stock)) assert.ok(v >= 0, `stock.${k}=${v}`);
};

// 1. Phase 1 loop: shelter + storm, 5 days.
{
  const sim = new Simulation(7);
  const start = sim.exploredPct;
  sim.trigger('shelter');
  run(sim, 5, d => d === 1 && sim.trigger('storm'));
  sane(sim);
  for (const c of sim.chars) assert.ok(c.needs.health > 20, `${c.name} health ${c.needs.health.toFixed(0)}`);
  assert.ok(sim.exploredPct > start + 0.2, `explored ${sim.exploredPct}`);
  assert.ok(sim.log.some(l => l.kind === 'social'), 'someone socialized');
  assert.ok(sim.built('shelter'), 'shelter built');
  assert.ok(sim.stock.food < 150 && sim.stock.wood < 150, `economy not runaway: ${JSON.stringify(sim.stock)}`);
  console.log('phase1 ok', sim.stock);
}

// 2. Phase 2: stone, every building, newcomers, expansion, drought, sickness.
{
  const sim = new Simulation(7);
  sim.trigger('stone');
  for (const k of ['shelter', 'workshop', 'dock', 'well'] as const) sim.trigger(k);
  const land = sim.landCount;
  sim.trigger('expand');
  assert.ok(sim.landCount > land, 'island grew');
  assert.ok(sim.fx.some(f => f.kind === 'expand' && f.tiles!.length > 10), 'expand fx');
  sim.trigger('newcomer'); sim.trigger('newcomer');
  assert.equal(sim.chars.length, 7);
  run(sim, 8, d => { if (d === 2) sim.trigger('drought'); if (d === 3) sim.trigger('sickness'); if (d === 4) sim.trigger('expand'); });
  sane(sim);
  for (const k of ['shelter', 'workshop', 'dock', 'well'] as const) assert.ok(sim.built(k), `${k} built (stock ${JSON.stringify(sim.stock)})`);
  assert.ok(sim.log.some(l => /tended to/.test(l.text)), 'healer cared for someone');
  assert.ok(sim.log.some(l => /told .* a story/.test(l.text)), 'storyteller told a story');
  assert.ok(sim.nodes.some(n => n.kind === 'rock' && n.amount < n.max) || sim.stock.stone > 0, 'stone gathered');
  console.log('phase2 ok', sim.stock, 'expansions', sim.expansions, 'explored', sim.exploredPct.toFixed(2));
}

// 3. Votes: rounds resolve daily and always offer valid options.
{
  const sim = new Simulation(3);
  const votes = new VoteBoard(sim);
  const seen = new Set<string>();
  run(sim, 12, () => { assert.ok(votes.round.options.length >= 2, 'round has options'); votes.round.options.forEach(o => seen.add(o.id)); });
  sane(sim);
  assert.ok(votes.results.length >= 11, `rounds resolved: ${votes.results.length}`);
  console.log('votes ok', votes.results.map(r => r.winner).join(' | '));
  console.log(sim.chars.length, 'islanders', sim.stock);
}

// 4. Save / load: a restored world continues exactly like the original.
{
  const a = new Simulation(5);
  a.trigger('stone'); a.trigger('expand'); a.trigger('newcomer'); a.trigger('shelter');
  run(a, 2);
  const b = new Simulation(99);
  b.restore(JSON.parse(JSON.stringify(a.snapshot())));
  run(a, 2); run(b, 2);
  assert.deepEqual(b.snapshot(), a.snapshot(), 'restored world diverged');
  assert.ok(b.chars.length === 6 && b.expansions === 1, 'restored newcomer + expansion');
  assert.throws(() => b.restore({ v: 0 } as never), /incompatible/);
  console.log('save ok', JSON.stringify(a.snapshot()).length, 'bytes');
}

// 5. Shared island: the server's copy (fromSnapshot) and a browser's copy (restore + predict) stay identical.
{
  const server = new Simulation(7);
  server.trigger('newcomer'); run(server, 1);
  const wire = JSON.stringify(server.snapshot());
  const browser = new Simulation(7);
  browser.restore(JSON.parse(wire));
  const server2 = Simulation.fromSnapshot(JSON.parse(wire));
  for (let i = 0; i < 180; i++) { browser.step(1); server2.step(1); }
  assert.deepEqual(browser.snapshot(), server2.snapshot(), 'browser prediction diverged from server');
  // fractional frames in update() only ever step whole minutes
  const smooth = Simulation.fromSnapshot(JSON.parse(wire)), whole = Simulation.fromSnapshot(JSON.parse(wire));
  for (let i = 0; i < 600; i++) smooth.update(16.7);
  for (let i = 0; i < Math.floor(600 * 16.7 / 1000 * 3); i++) whole.step(1);
  assert.deepEqual(smooth.snapshot(), whole.snapshot(), 'frame-based update diverged from whole-minute steps');
  console.log('shared ok');
}
