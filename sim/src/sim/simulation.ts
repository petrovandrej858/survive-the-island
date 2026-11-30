import { RuleBrain } from './brain.ts';
import { createCharacters } from './characters.ts';
import { SIZE, findPath, generateIsland, isLand, rng } from './world.ts';
import type { Brain, Character, Decision, LogEntry, ResourceNode, Tile, Vec, WorldEvent } from './types.ts';

export const GAME_MIN_PER_SEC = 3; // at 1x: one in-game day = 8 real minutes
const SPEED = 0.45;                // tiles per game minute
const CARRY = 6;
const clamp = (v: number) => Math.max(0, Math.min(100, v));
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

export type SimHook = (kind: 'hour' | 'day') => void;
export type FxKind = 'crate' | 'storm' | 'festival' | 'shelter' | 'tool';

export class Simulation {
  tiles: Tile[][];
  nodes: ResourceNode[];
  boulders: Vec[];
  camp: Vec;
  shelterSpot: Vec;
  fishSpots: Vec[];
  chars: Character[];
  explored = new Uint8Array(SIZE * SIZE);
  landCount = 0;
  exploredLand = 0;
  stock = { wood: 6, food: 8, tools: 0 };
  shelter = { wanted: false, built: false, progress: 0 };
  minutes = 6 * 60; // day 1, 06:00
  log: LogEntry[] = [];
  events: WorldEvent[] = [];
  paused = false;
  speed = 1;
  rand: () => number;
  brain: Brain = new RuleBrain();
  hooks: SimHook[] = [];
  fx: { kind: FxKind; at: Vec }[] = []; // one-shot visual cues, drained by the renderer
  private milestone = 0;

  constructor(seed = 7) {
    const isl = generateIsland(seed);
    this.rand = rng(seed * 31 + 1);
    this.tiles = isl.tiles; this.nodes = isl.nodes; this.boulders = isl.boulders;
    this.camp = isl.camp; this.fishSpots = isl.fishSpots;
    this.shelterSpot = { x: this.camp.x + 2, y: this.camp.y - 1 };
    for (const row of this.tiles) for (const t of row) if (isLand(t)) this.landCount++;
    this.chars = createCharacters(this.camp, this.rand);
    this.reveal(this.camp, 5);
    this.milestone = Math.floor(this.exploredPct * 10);
    this.say('Five strangers wake up on the beach of an unknown island.', 'event');
  }

  // ---------- time ----------
  get day() { return Math.floor(this.minutes / 1440) + 1; }
  get hour() { return (this.minutes / 60) % 24; }
  get isNight() { const h = this.hour; return h >= 20.5 || h < 5.5; }
  get clock() {
    const h = Math.floor(this.hour), m = Math.floor(this.minutes % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  get exploredPct() { return this.exploredLand / this.landCount; }

  update(realMs: number) {
    if (this.paused) return;
    let left = (Math.min(realMs, 250) / 1000) * GAME_MIN_PER_SEC * this.speed;
    while (left > 0) { const dt = Math.min(1, left); this.step(dt); left -= dt; }
  }

  step(dt: number) {
    const before = this.minutes;
    this.minutes += dt;
    if (Math.floor(this.minutes / 60) !== Math.floor(before / 60)) this.hooks.forEach(h => h('hour'));
    if (Math.floor(this.minutes / 1440) !== Math.floor(before / 1440)) {
      this.say(`Day ${this.day} begins.`, 'info');
      this.hooks.forEach(h => h('day'));
    }
    for (const ev of this.events) if (ev.until <= this.minutes) this.say(endText[ev.kind], 'event');
    this.events = this.events.filter(e => e.until > this.minutes);
    for (const n of this.nodes) if (n.regrowAt !== null && n.regrowAt <= this.minutes) { n.amount = n.max; n.regrowAt = null; }
    for (const c of this.chars) this.tickChar(c, dt);
  }

  // ---------- characters ----------
  private tickChar(c: Character, dt: number) {
    const n = c.needs, p = c.plan;
    const working = !!p && p.phase === 'working' && ['gather_wood', 'gather_food', 'fish', 'build', 'tinker'].includes(p.action);
    const resting = !!p && p.phase === 'working' && p.action === 'rest';
    n.hunger = clamp(n.hunger + dt * (working ? 0.085 : 0.06));
    n.energy = clamp(n.energy + dt * (resting ? (this.shelter.built ? 0.5 : 0.35) : working ? -0.1 : -0.045));
    n.morale = clamp(n.morale + dt * ((50 - n.morale) * 0.0008
      + (this.hasEvent('storm') && !(resting && this.shelter.built) ? -0.03 : 0)
      + (this.hasEvent('festival') ? 0.04 : 0) - (n.hunger > 80 ? 0.02 : 0)));
    n.health = clamp(n.health + dt * (n.hunger > 85 ? -0.05 : n.energy < 5 ? -0.03 : 0.02));

    if (!c.plan) this.assign(c, this.brain.decide(c, this));
    const plan = c.plan;
    if (!plan) return;

    if (plan.phase === 'moving') {
      let budget = SPEED * dt * (this.hasEvent('storm') ? 0.7 : 1);
      while (budget > 0 && plan.path.length) {
        const next = plan.path[0], d = dist(c.pos, next);
        if (next.x - c.pos.x !== 0) c.facing = next.x - c.pos.x - (next.y - c.pos.y) >= 0 ? 1 : -1;
        if (d <= budget) { c.pos = { ...next }; plan.path.shift(); budget -= d; }
        else { c.pos = { x: c.pos.x + ((next.x - c.pos.x) / d) * budget, y: c.pos.y + ((next.y - c.pos.y) / d) * budget }; budget = 0; }
      }
      this.reveal(c.pos, c.role === 'Explorer' ? 4 : 2.5);
      if (!plan.path.length) { plan.phase = 'working'; this.setActivity(c); }
      return;
    }
    this.work(c, plan, dt);
  }

  private assign(c: Character, d: Decision) {
    let target = d.target;
    if (d.action === 'socialize') {
      const o = this.chars.find(x => x.id === d.targetId);
      if (!o) return;
      target = this.nearbyTile({ x: (c.pos.x + o.pos.x) / 2, y: (c.pos.y + o.pos.y) / 2 }, 1);
      o.plan = { action: 'socialize', targetId: c.id, reason: 'invited', path: this.path(o.pos, target), phase: 'moving', workLeft: 30 };
      if (!o.plan.path.length) o.plan.phase = 'working';
      this.setActivity(o);
    }
    const path = target ? this.path(c.pos, target) : [];
    if (target && !path.length && dist(c.pos, target) > 0.6) { c.plan = { ...d, action: 'idle', path: [], phase: 'working', workLeft: 10 }; this.setActivity(c); return; }
    c.plan = { ...d, target, path, phase: path.length ? 'moving' : 'working', workLeft: workTime[d.action] };
    if (d.action === 'explore') this.say(`${c.name} heads out to explore the ${compass(this.camp, d.target!)}.`, 'info');
    if (d.action === 'build' && this.shelter.progress === 0) {
      this.stock.wood -= 25; this.say(`${c.name} starts building a shelter with 25 wood.`, 'event');
    }
    this.setActivity(c);
  }

  private work(c: Character, p: NonNullable<Character['plan']>, dt: number) {
    const done = () => { c.plan = null; c.bubble = null; };
    switch (p.action) {
      case 'rest': {
        if (c.needs.energy >= 98 && !this.isNight && !this.hasEvent('storm')) { this.remember(c, 'Woke up rested.'); return done(); }
        if (c.needs.hunger > 75) return done();
        return;
      }
      case 'socialize': {
        const o = this.chars.find(x => x.id === p.targetId);
        if (!o || o.plan?.action !== 'socialize' || o.plan.targetId !== c.id) return done();
        if (dist(c.pos, o.pos) > 1.8) { p.workLeft -= dt * 0.2; if (p.workLeft <= 0) done(); return; }
        p.workLeft -= dt;
        if (p.workLeft <= 0) {
          if (c.id < o.id) this.chat(c, o); // resolve once per pair
          return done();
        }
        return;
      }
    }
    p.workLeft -= dt;
    if (p.workLeft > 0) return;
    const yieldBonus = () => (this.rand() < this.stock.tools * 0.1 ? 1 : 0);
    switch (p.action) {
      case 'gather_wood':
      case 'gather_food': {
        const node = this.nodes.find(x => x.id === p.targetId);
        if (!node || node.amount <= 0) return done();
        node.amount--; if (node.amount <= 0) node.regrowAt = this.minutes + (node.kind === 'bush' ? 1440 : 2880);
        const got = 1 + yieldBonus();
        if (p.action === 'gather_wood') c.inventory.wood += got; else c.inventory.food += got;
        if (c.inventory.wood + c.inventory.food < CARRY && node.amount > 0 && c.needs.energy > 25) { p.workLeft = workTime[p.action]; return; }
        return done();
      }
      case 'fish': {
        const ok = this.rand() < (c.role === 'Hunter' ? 0.85 : 0.45);
        if (ok) c.inventory.food += 1 + yieldBonus();
        if (ok && this.rand() < 0.05) this.say(`${c.name} pulled a huge fish out of the surf!`, 'info');
        if (c.inventory.food + c.inventory.wood < CARRY && c.needs.energy > 25 && !this.isNight) { p.workLeft = workTime.fish; return; }
        return done();
      }
      case 'eat': {
        const own = c.inventory.food > 0;
        if (own) c.inventory.food--; else if (this.stock.food > 0) this.stock.food--; else return done();
        c.needs.hunger = clamp(c.needs.hunger - 40); c.needs.morale = clamp(c.needs.morale + 3);
        return done();
      }
      case 'deposit': {
        const { wood, food } = c.inventory;
        this.stock.wood += wood; this.stock.food += food; c.inventory = { wood: 0, food: 0 };
        if (wood + food) this.say(`${c.name} stored ${[wood && `${wood} wood`, food && `${food} food`].filter(Boolean).join(' and ')} at camp.`, 'info');
        return done();
      }
      case 'build': {
        this.shelter.progress += workTime.build;
        if (this.shelter.progress >= 240) {
          this.shelter.built = true;
          this.say(`${c.name} finished the first shelter! Rest is better and storms hurt less.`, 'event');
          this.fx.push({ kind: 'shelter', at: this.shelterSpot });
          for (const o of this.chars) { o.needs.morale = clamp(o.needs.morale + 12); this.remember(o, 'Noah finished our first shelter.'); }
          return done();
        }
        if (!this.isNight) { p.workLeft = workTime.build; return; }
        return done();
      }
      case 'tinker': {
        if (this.stock.wood < 3) return done();
        this.stock.wood -= 3;
        if (this.rand() < 0.6) {
          this.stock.tools++;
          this.say(`${c.name} invented ${toolNames[(this.stock.tools - 1) % toolNames.length]}. Gathering gets easier.`, 'event');
          this.fx.push({ kind: 'tool', at: c.pos });
          this.remember(c, `Made ${toolNames[(this.stock.tools - 1) % toolNames.length]}.`);
        } else this.say(`${c.name}'s latest invention fell apart. Back to the drawing board.`, 'info');
        return done();
      }
      default: return done();
    }
  }

  private chat(a: Character, b: Character) {
    const mood = (a.needs.morale + b.needs.morale) / 2;
    const argue = mood < 35 && this.rand() < 0.35;
    const delta = argue ? -8 : 5 + Math.round(this.rand() * 5);
    a.relationships[b.id] = Math.max(-100, Math.min(100, a.relationships[b.id] + delta));
    b.relationships[a.id] = Math.max(-100, Math.min(100, b.relationships[a.id] + delta));
    for (const x of [a, b]) x.needs.morale = clamp(x.needs.morale + (argue ? -6 : 10));
    const line = argue ? `${a.name} and ${b.name} argued about ${pick(this.rand, topicsBad)}.`
      : `${a.name} and ${b.name} talked about ${pick(this.rand, topicsGood)}.`;
    this.say(line, 'social');
    this.remember(a, line); this.remember(b, line);
  }

  private setActivity(c: Character) {
    const p = c.plan;
    if (!p) { c.activity = 'Thinking'; c.bubble = null; return; }
    const moving = p.phase === 'moving';
    const o = p.targetId ? this.chars.find(x => x.id === p.targetId) : undefined;
    const text: Record<string, [string, string]> = {
      gather_wood: ['Walking to the trees', 'Chopping wood'],
      gather_food: ['Heading to a berry bush', 'Picking berries'],
      fish: ['Walking to the shore', 'Fishing'],
      explore: [`Exploring the ${p.target ? compass(this.camp, p.target) : 'island'}`, 'Looking around'],
      rest: ['Going to sleep', this.shelter.built ? 'Sleeping in the shelter' : 'Sleeping by the fire'],
      eat: ['Going to eat', 'Eating'],
      socialize: [`Going to see ${o?.name}`, `Chatting with ${o?.name}`],
      deposit: ['Carrying supplies to camp', 'Storing supplies'],
      build: ['Going to the build site', 'Building the shelter'],
      tinker: ['Going to the workbench', 'Tinkering'],
      wander: ['Wandering', 'Taking in the view'],
      idle: ['Idle', 'Idle'],
    };
    c.activity = text[p.action][moving ? 0 : 1];
    c.bubble = moving ? null : p.action === 'rest' ? 'sleep' : p.action === 'socialize' ? 'chat'
      : ['gather_wood', 'gather_food', 'fish', 'build', 'tinker'].includes(p.action) ? 'work' : null;
  }

  // ---------- world queries used by brains ----------
  isExplored(x: number, y: number) { return this.explored[Math.round(y) * SIZE + Math.round(x)] === 1; }

  private reveal(at: Vec, r: number) {
    const cx = Math.round(at.x), cy = Math.round(at.y), ri = Math.ceil(r);
    for (let y = cy - ri; y <= cy + ri; y++) for (let x = cx - ri; x <= cx + ri; x++) {
      if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || Math.hypot(x - cx, y - cy) > r) continue;
      const k = y * SIZE + x;
      if (this.explored[k]) continue;
      this.explored[k] = 1;
      if (isLand(this.tiles[y][x])) this.exploredLand++;
    }
    const m = Math.floor(this.exploredPct * 10);
    if (m > this.milestone) { this.milestone = m; this.say(`${m * 10}% of the island has been explored.`, 'event'); }
  }

  private path(from: Vec, to: Vec) { return findPath(this.tiles, from, to); }

  nearestNode(from: Vec, kinds: ResourceNode['kind'][]) {
    let best: ResourceNode | null = null, bd = Infinity;
    for (const n of this.nodes) {
      if (n.amount <= 0 || !kinds.includes(n.kind) || !this.isExplored(n.x, n.y)) continue;
      const claimed = this.chars.some(c => c.plan?.targetId === n.id);
      const d = dist(from, n) + (claimed ? 6 : 0) + this.rand() * 3;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  fishSpot(from: Vec) {
    const known = this.fishSpots.filter(s => this.isExplored(s.x, s.y));
    known.sort((a, b) => dist(from, a) - dist(from, b));
    return known.length ? known[Math.floor(this.rand() * Math.min(4, known.length))] : null;
  }

  frontierTile(from: Vec): Vec | null {
    let best: Vec | null = null, bd = Infinity;
    for (let i = 0; i < 80; i++) {
      const x = Math.floor(this.rand() * SIZE), y = Math.floor(this.rand() * SIZE);
      if (!isLand(this.tiles[y][x]) || this.isExplored(x, y)) continue;
      const d = dist(from, { x, y }) * (0.7 + this.rand() * 0.6);
      if (d < bd) { bd = d; best = { x, y }; }
    }
    return best;
  }

  nearbyTile(at: Vec, r: number): Vec {
    for (let i = 0; i < 30; i++) {
      const x = Math.round(at.x + (this.rand() * 2 - 1) * r), y = Math.round(at.y + (this.rand() * 2 - 1) * r);
      if (isLand(this.tiles[y]?.[x])) return { x, y };
    }
    return { x: Math.round(at.x), y: Math.round(at.y) };
  }

  restSpot(c: Character): Vec {
    const i = this.chars.indexOf(c);
    const base = this.shelter.built ? this.shelterSpot : this.camp;
    const off = [[1, 1], [-1, 1], [1, -1], [-1, -1], [0, 1]][i % 5];
    return { x: base.x + off[0], y: base.y + off[1] };
  }

  chatPartner(c: Character) {
    const free = this.chars.filter(o => o !== c && !['rest', 'eat', 'socialize', 'build'].includes(o.plan?.action ?? ''));
    if (!free.length) return null;
    free.sort((a, b) => (c.relationships[b.id] + this.rand() * 40) - (c.relationships[a.id] + this.rand() * 40));
    return free[0];
  }

  hasEvent(k: WorldEvent['kind']) { return this.events.some(e => e.kind === k); }

  // ---------- events / controls ----------
  trigger(kind: 'storm' | 'festival' | 'crate' | 'explore_push' | 'shelter') {
    switch (kind) {
      case 'storm':
        this.events.push({ kind: 'storm', until: this.minutes + 180 });
        this.say('A storm rolls in from the sea. Everyone runs for cover.', 'event');
        this.fx.push({ kind: 'storm', at: this.camp });
        for (const c of this.chars) { if (c.plan && c.plan.action !== 'rest') c.plan = null; this.remember(c, 'Survived a storm.'); }
        break;
      case 'festival':
        this.events.push({ kind: 'festival', until: this.minutes + 120 });
        this.say('The islanders gather around the fire for a celebration.', 'event');
        this.fx.push({ kind: 'festival', at: this.camp });
        break;
      case 'crate': {
        const spots = this.fishSpots.filter(s => this.isExplored(s.x, s.y));
        const at = spots.length ? pick(this.rand, spots) : this.camp;
        this.stock.food += 10; this.stock.wood += 6;
        this.say('A supply crate washed ashore: +10 food, +6 wood.', 'event');
        this.fx.push({ kind: 'crate', at });
        break;
      }
      case 'explore_push':
        this.events.push({ kind: 'explore_push', until: this.minutes + 1440 });
        this.say('The islanders feel the pull of the unknown. Exploration is a priority today.', 'event');
        break;
      case 'shelter':
        this.shelter.wanted = true;
        this.say('The islanders agree: it is time to build a shelter.', 'event');
        break;
    }
  }

  say(text: string, kind: LogEntry['kind']) {
    this.log.push({ t: this.minutes, text, kind });
    if (this.log.length > 150) this.log.shift();
  }

  private remember(c: Character, m: string) {
    c.memories.push(`Day ${this.day} ${this.clock}: ${m}`);
    if (c.memories.length > 20) c.memories.shift();
  }
}

const workTime: Record<string, number> = {
  gather_wood: 18, gather_food: 12, fish: 30, explore: 6, rest: 1e9, eat: 8,
  socialize: 30, deposit: 4, build: 30, tinker: 90, wander: 10, idle: 10,
};
const endText: Record<WorldEvent['kind'], string> = {
  storm: 'The storm passes. The air smells of salt and wet leaves.',
  festival: 'The celebration winds down.',
  explore_push: 'The urge to explore fades.',
};
const toolNames = ['a stone axe', 'a fishing spear', 'a woven basket', 'a wooden shovel', 'a rope pulley'];
const topicsGood = ['home', 'the stars', 'how they got here', 'the best fishing spots', 'a strange sound in the forest', 'food they miss'];
const topicsBad = ['who ate the last berries', 'whose turn it is to keep watch', 'wasting wood'];
const pick = <T,>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];
function compass(from: Vec, to: Vec) {
  const dx = to.x - from.x, dy = to.y - from.y;
  // screen-space direction in isometric view
  const sx = dx - dy, sy = dx + dy;
  if (Math.abs(sx) > Math.abs(sy) * 1.5) return sx > 0 ? 'east' : 'west';
  if (Math.abs(sy) > Math.abs(sx) * 1.5) return sy > 0 ? 'south' : 'north';
  return `${sy > 0 ? 'south' : 'north'}${sx > 0 ? 'east' : 'west'}`;
}
