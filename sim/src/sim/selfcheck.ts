// Headless smoke test: run 5 in-game days and check the world stays sane.
import assert from 'node:assert/strict';
import { Simulation } from './simulation.ts';

const sim = new Simulation(7);
const startExplored = sim.exploredPct;
sim.trigger('shelter');
for (let i = 0; i < 5 * 1440; i++) {
  sim.step(1);
  if (i === 2000) sim.trigger('storm');
}
for (const c of sim.chars) {
  for (const [k, v] of Object.entries(c.needs)) assert.ok(Number.isFinite(v) && v >= 0 && v <= 100, `${c.name}.${k}=${v}`);
  assert.ok(Number.isFinite(c.pos.x) && Number.isFinite(c.pos.y), `${c.name} position`);
  assert.ok(c.needs.health > 20, `${c.name} health ${c.needs.health.toFixed(0)}`);
}
assert.ok(sim.exploredPct > startExplored + 0.2, `explored ${sim.exploredPct}`);
assert.ok(sim.log.some(l => l.kind === 'social'), 'someone socialized');
assert.ok(sim.shelter.built, 'shelter built');
console.log('ok', { day: sim.day, explored: sim.exploredPct.toFixed(2), stock: sim.stock, shelter: sim.shelter.built,
  needs: sim.chars.map(c => `${c.name}:${Object.values(c.needs).map(v => v.toFixed(0)).join('/')}`) });
console.log(sim.log.slice(-15).map(l => l.text).join('\n'));
