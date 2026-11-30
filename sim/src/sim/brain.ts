import type { Brain, Character, Decision } from './types.ts';
import { BUILDINGS, type Simulation } from './simulation.ts';

/**
 * Utility-scoring brain: every option gets a score from needs, personality,
 * role, time of day and world state; the best one wins. An LLM brain can
 * implement the same `Brain` interface and read `c.memories` for context.
 */
export class RuleBrain implements Brain {
  decide(c: Character, sim: Simulation): Decision {
    const n = c.needs, t = c.traits, carry = c.inventory.wood + c.inventory.food + c.inventory.stone;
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

    // what the next planned building still lacks
    const plan = sim.buildings.find(b => b.wanted && !b.built && b.progress === 0);
    const lack = (k: 'wood' | 'stone') => plan ? Math.max(0, BUILDINGS[plan.kind][k] - sim.stock[k]) : 0;
    const woodNeed = lack('wood') > 0 ? 1.3 : sim.stock.wood < 40 ? 1 : sim.stock.wood < 80 ? 0.3 : 0.05;
    opts.push([work * woodNeed * (c.role === 'Builder' ? 1.5 : 1) + jitter(), () => {
      const node = sim.nearestNode(c.pos, ['tree', 'palm']);
      return node && { action: 'gather_wood', target: { x: node.x, y: node.y }, targetId: node.id, reason: 'need wood' };
    }]);

    if (sim.unlocked.stone) {
      const stoneNeed = lack('stone') > 0 ? 1.3 : sim.stock.stone < 20 ? 0.6 : 0.05;
      opts.push([work * stoneNeed * (c.role === 'Builder' ? 1.3 : 1) + jitter(), () => {
        const node = sim.nearestNode(c.pos, ['rock']);
        return node && { action: 'gather_stone', target: { x: node.x, y: node.y }, targetId: node.id, reason: 'need stone' };
      }]);
    }

    const foodNeed = sim.stock.food < 12 ? 1.6 : sim.stock.food < 30 ? 1 : sim.stock.food < 60 ? 0.4 : 0.05;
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

    const social = (100 - n.morale) * 0.6 * (0.4 + t.sociability) + (sim.hasEvent('festival') ? 50 : 0) + (c.role === 'Storyteller' ? 25 : 0);
    opts.push([social + jitter(), () => {
      const p = sim.chatPartner(c);
      return p && { action: 'socialize', targetId: p.id, reason: 'lonely' };
    }]);

    const build = c.role === 'Builder' && !night ? sim.nextBuild() : null;
    if (build) opts.push([95, () => ({ action: 'build', target: build.spot, targetId: build.kind, reason: 'the community voted for it' })]);

    if (c.role === 'Healer') {
      const hurt = sim.chars.filter(o => o !== c && o.needs.health < 75).sort((a, b) => a.needs.health - b.needs.health)[0];
      if (hurt) opts.push([(100 - hurt.needs.health) * 1.6 + jitter(), () => ({ action: 'care', target: sim.nearbyTile(hurt.pos, 1), targetId: hurt.id, reason: `${hurt.name} is unwell` })]);
    }

    if (c.role === 'Inventor' && sim.stock.wood >= 8 && sim.stock.tools < 8 && !night)
      opts.push([40 + t.curiosity * 20 + jitter(), () => ({ action: 'tinker', target: sim.camp, reason: 'has an idea' })]);

    opts.push([16 + jitter(), () => ({ action: 'wander', target: sim.nearbyTile(c.pos, 4), reason: 'stretching legs' })]);

    opts.sort((a, b) => b[0] - a[0]);
    for (const [, make] of opts) { const d = make(); if (d) return d; }
    return { action: 'idle', reason: 'nothing to do' };
  }
}
