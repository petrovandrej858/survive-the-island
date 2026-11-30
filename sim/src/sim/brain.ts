import type { Brain, Character, Decision } from './types.ts';
import type { Simulation } from './simulation.ts';

/**
 * Utility-scoring brain: every option gets a score from needs, personality,
 * role, time of day and world state; the best one wins. An LLM brain can
 * implement the same `Brain` interface and read `c.memories` for context.
 */
export class RuleBrain implements Brain {
  decide(c: Character, sim: Simulation): Decision {
    const n = c.needs, t = c.traits, carry = c.inventory.wood + c.inventory.food;
    const food = c.inventory.food + sim.stock.food;
    const night = sim.isNight, storm = sim.hasEvent('storm');
    const jitter = () => sim.rand() * 12;
    const opts: [number, () => Decision | null][] = [];

    if (n.hunger > 50 && food > 0) opts.push([n.hunger * 1.3 + jitter(), () => ({
      action: 'eat', target: c.inventory.food > 0 ? undefined : sim.camp, reason: 'hungry' })]);

    let rest = n.energy < 40 ? (100 - n.energy) * 1.1 : 0;
    if (night) rest += 55 - t.bravery * 15;
    if (storm) rest += 45 - t.bravery * 20;
    if (rest > 0) opts.push([rest + jitter(), () => ({ action: 'rest', target: sim.restSpot(c), reason: night ? 'night' : 'tired' })]);

    if (carry >= 6 || (carry > 0 && (night || storm))) opts.push([75, () => ({ action: 'deposit', target: sim.camp, reason: 'hands full' })]);

    const work = 22 + t.diligence * 25 - (storm ? 25 : 0) - (night ? 30 : 0);

    const woodNeed = sim.stock.wood < 40 ? 1 : 0.4;
    opts.push([work * woodNeed * (c.role === 'Builder' ? 1.5 : 1) + jitter(), () => {
      const node = sim.nearestNode(c.pos, ['tree', 'palm']);
      return node && { action: 'gather_wood', target: { x: node.x, y: node.y }, targetId: node.id, reason: 'need wood' };
    }]);

    const foodNeed = sim.stock.food < 12 ? 1.6 : sim.stock.food < 30 ? 1 : 0.4;
    opts.push([work * foodNeed * (c.role === 'Farmer' ? 1.5 : 1) + jitter(), () => {
      const node = sim.nearestNode(c.pos, ['bush']);
      return node && { action: 'gather_food', target: { x: node.x, y: node.y }, targetId: node.id, reason: 'need food' };
    }]);

    opts.push([work * foodNeed * (c.role === 'Hunter' ? 1.7 : 0.5) + jitter(), () => {
      const spot = sim.fishSpot(c.pos);
      return spot && { action: 'fish', target: spot, reason: 'fish for dinner' };
    }]);

    const unexplored = 1 - sim.exploredPct;
    const push = sim.hasEvent('explore_push') ? 30 : 0;
    if (unexplored > 0.01) opts.push([(15 + t.curiosity * 40 + push) * Math.min(1, unexplored * 3) * (night || storm ? 0.2 : 1) + jitter(), () => {
      const target = sim.frontierTile(c.pos);
      return target && { action: 'explore', target, reason: 'curious' };
    }]);

    const social = (100 - n.morale) * 0.6 * (0.4 + t.sociability) + (sim.hasEvent('festival') ? 50 : 0);
    opts.push([social + jitter(), () => {
      const p = sim.chatPartner(c);
      return p && { action: 'socialize', targetId: p.id, reason: 'lonely' };
    }]);

    if (c.role === 'Builder' && sim.shelter.wanted && !sim.shelter.built && (sim.shelter.progress > 0 || sim.stock.wood >= 25) && !night)
      opts.push([95, () => ({ action: 'build', target: sim.shelterSpot, reason: 'the community asked for a shelter' })]);

    if (c.role === 'Inventor' && sim.stock.wood >= 8 && sim.stock.tools < 5 && !night)
      opts.push([40 + t.curiosity * 20 + jitter(), () => ({ action: 'tinker', target: sim.camp, reason: 'has an idea' })]);

    opts.push([8 + jitter(), () => ({ action: 'wander', target: sim.nearbyTile(c.pos, 4), reason: 'stretching legs' })]);

    opts.sort((a, b) => b[0] - a[0]);
    for (const [, make] of opts) { const d = make(); if (d) return d; }
    return { action: 'idle', reason: 'nothing to do' };
  }
}
