import { RuleBrain } from './brain.ts';
import { CANDIDATES, createCharacter, createCharacters } from './characters.ts';
import { SIZE, findFishSpots, findPath, generateIsland, isLand, planExpansion, rng } from './world.ts';
import type { Brain, Building, BuildingKind, Character, Decision, LogEntry, ResourceNode, Tile, Vec, WorldEvent } from './types.ts';

const SAVE_VERSION = 1;
export const GAME_MIN_PER_SEC = 3; // at 1x: one in-game day = 8 real minutes
const SPEED = 0.45;                // tiles per game minute
const CARRY = 6;
const clamp = (v: number) => Math.max(0, Math.min(100, v));
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

export const BUILDINGS: Record<BuildingKind, { label: string; wood: number; stone: number; time: number; desc: string }> = {
  shelter: { label: 'Shelter', wood: 25, stone: 0, time: 240, desc: 'Better sleep, storms hurt less.' },
  workshop: { label: 'Workshop', wood: 15, stone: 15, time: 300, desc: 'Inventions succeed more often.' },
  dock: { label: 'Dock', wood: 20, stone: 6, time: 240, desc: 'Fishing works much better.' },
  well: { label: 'Well', wood: 5, stone: 20, time: 240, desc: 'Droughts lose their bite.' },
};

export type SimHook = (kind: 'hour' | 'day') => void;
export type FxKind = 'crate' | 'storm' | 'festival' | 'build' | 'tool' | 'expand' | 'arrival';
export interface Fx { kind: FxKind; at: Vec; tiles?: Vec[]; id?: string }
export type TriggerKind = 'storm' | 'festival' | 'crate' | 'explore_push' | 'drought' | 'sickness'
  | 'stone' | 'newcomer' | 'expand' | 'shelter' | 'workshop' | 'dock' | 'well';

export class Simulation {
  tiles: Tile[][];
  nodes: ResourceNode[];
  camp: Vec;
  fishSpots: Vec[];
  buildings: Building[];
  chars: Character[];
  explored = new Uint8Array(SIZE * SIZE);
  landCount = 0;
  exploredLand = 0;
  stock = { wood: 6, food: 8, stone: 0, tools: 0 };
  unlocked = { stone: false };
  fireLit = true;
  expansions = 0;
  minutes = 6 * 60; // day 1, 06:00
  log: LogEntry[] = [];
  events: WorldEvent[] = [];
  paused = false;
  speed = 1;
  acc = 0; // fraction of the next game minute already elapsed
  rand: ReturnType<typeof rng>;
  brain: Brain = new RuleBrain();
  hooks: SimHook[] = [];
  fx: Fx[] = []; // one-shot visual cues, drained by the renderer
  private milestone = 0;

  constructor(seed = 7) {
    const isl = generateIsland(seed);
    this.rand = rng(seed * 31 + 1);
    this.tiles = isl.tiles; this.nodes = isl.nodes;
    this.camp = isl.camp; this.fishSpots = isl.fishSpots;
    const c = this.camp;
    const dock = [...this.fishSpots].sort((a, b) => dist(a, c) - dist(b, c))[0] ?? c;
    this.buildings = ([['shelter', 2, -1], ['workshop', -2, 1], ['well', 1, 2]] as const)
      .map(([kind, dx, dy]) => ({ kind, spot: { x: c.x + dx, y: c.y + dy }, progress: 0, built: false, wanted: false } as Building));
    this.buildings.push({ kind: 'dock', spot: dock, progress: 0, built: false, wanted: false });
    for (const row of this.tiles) for (const t of row) if (isLand(t)) this.landCount++;
    this.chars = createCharacters(this.camp, this.rand);
    this.milestone = 10; // no "% explored" lines for the starting clearing
    this.reveal(this.camp, 5);
    this.milestone = Math.floor(this.exploredPct * 10);
    this.say('Five strangers wake up on the beach of an unknown island.', 'event');
  }

  // ---------- save / load ----------
  /** Plain JSON of the whole world. Functions, hooks and pending visual cues are not saved. */
  snapshot() {
    const { brain: _b, hooks: _h, fx: _f, rand, paused: _p, speed: _s, acc: _a, explored, ...rest } = this;
    return { v: SAVE_VERSION, ...rest, explored: Array.from(explored), rngState: rand.state };
  }
  /** Load a saved world without generating a new island first (cheaper on the server). */
  static fromSnapshot(d: ReturnType<Simulation['snapshot']>) {
    const s = Object.create(Simulation.prototype) as Simulation;
    Object.assign(s, { brain: new RuleBrain(), hooks: [], fx: [], paused: false, speed: 1, acc: 0 });
    s.restore(d);
    return s;
  }
  restore(d: ReturnType<Simulation['snapshot']>) {
    if (d?.v !== SAVE_VERSION) throw new Error('incompatible save');
    const { v: _v, rngState, explored, ...rest } = d;
    Object.assign(this, rest);
    this.explored = Uint8Array.from(explored);
    this.rand = rng(rngState);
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
  building(k: BuildingKind) { return this.buildings.find(b => b.kind === k)!; }
  built(k: BuildingKind) { return this.building(k).built; }

  /** Whole-minute steps keep every copy of the world (server and browsers) identical; `acc` smooths rendering. */
  update(realMs: number) {
    if (this.paused) return;
    this.acc += (Math.min(realMs, 250) / 1000) * GAME_MIN_PER_SEC * this.speed;
    while (this.acc >= 1) { this.step(1); this.acc -= 1; }
  }

  step(dt: number) {
    for (const c of this.chars) c.prev = { ...c.pos };
    const before = this.minutes;
    this.minutes += dt;
    if (Math.floor(this.minutes / 60) !== Math.floor(before / 60)) {
      if (Math.floor(this.hour) === 20) this.lightFire();
      this.hooks.forEach(h => h('hour'));
    }
    if (Math.floor(this.minutes / 1440) !== Math.floor(before / 1440)) {
      this.say(`Day ${this.day} begins.`, 'info');
      this.hooks.forEach(h => h('day'));
    }
    for (const ev of this.events) if (ev.until <= this.minutes) this.say(endText[ev.kind], 'event');
    this.events = this.events.filter(e => e.until > this.minutes);
    if (!this.hasEvent('drought'))
      for (const n of this.nodes) if (n.regrowAt !== null && n.regrowAt <= this.minutes) { n.amount = n.max; n.regrowAt = null; }
    for (const c of this.chars) this.tickChar(c, dt);
  }

  /** The fire burns 3 wood a night. No wood: a cold, dark night. */
  private lightFire() {
    if (this.stock.wood >= 3) { this.stock.wood -= 3; this.fireLit = true; return; }
    this.fireLit = false;
    this.say('No wood for the fire tonight. A cold, dark night ahead.', 'warn');
    for (const c of this.chars) { c.needs.morale = clamp(c.needs.morale - 8); this.remember(c, 'Spent a night without fire.'); }
  }

  // ---------- characters ----------
  private tickChar(c: Character, dt: number) {
    const n = c.needs, p = c.plan;
    const working = !!p && p.phase === 'working' && ['gather_wood', 'gather_food', 'gather_stone', 'fish', 'build', 'tinker'].includes(p.action);
    const resting = !!p && p.phase === 'working' && p.action === 'rest';
    const thirst = this.hasEvent('drought') && !this.built('well') ? 1.3 : 1;
    n.hunger = clamp(n.hunger + dt * (working ? 0.085 : 0.06) * thirst);
    n.energy = clamp(n.energy + dt * (resting ? (this.built('shelter') ? 0.5 : 0.35) : working ? -0.1 : -0.045));
    n.morale = clamp(n.morale + dt * ((50 - n.morale) * 0.0008
      + (this.hasEvent('storm') && !(resting && this.built('shelter')) ? -0.03 : 0)
      + (thirst > 1 ? -0.01 : 0)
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
    if (d.action === 'build') {
      const b = this.building(d.targetId as BuildingKind), m = BUILDINGS[b.kind];
      if (b.progress === 0) {
        this.stock.wood -= m.wood; this.stock.stone -= m.stone; b.progress = 0.01; // mark paid
        this.say(`${c.name} starts building the ${m.label.toLowerCase()}.`, 'event');
      }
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
    const carried = () => c.inventory.wood + c.inventory.food + c.inventory.stone;
    switch (p.action) {
      case 'gather_wood':
      case 'gather_food':
      case 'gather_stone': {
        const node = this.nodes.find(x => x.id === p.targetId);
        if (!node || node.amount <= 0) return done();
        node.amount--; if (node.amount <= 0) node.regrowAt = this.minutes + regrow[node.kind];
        const got = 1 + yieldBonus();
        if (p.action === 'gather_wood') c.inventory.wood += got;
        else if (p.action === 'gather_food') c.inventory.food += got;
        else c.inventory.stone += got;
        if (carried() < CARRY && node.amount > 0 && c.needs.energy > 25) { p.workLeft = workTime[p.action]; return; }
        return done();
      }
      case 'fish': {
        const ok = this.rand() < (c.role === 'Hunter' ? 0.6 : 0.3) + (this.built('dock') ? 0.25 : 0);
        if (ok) c.inventory.food += 1 + yieldBonus();
        if (ok && this.rand() < 0.05) this.say(`${c.name} pulled a huge fish out of the surf!`, 'info');
        if (carried() < CARRY && c.needs.energy > 25 && !this.isNight) { p.workLeft = workTime.fish; return; }
        return done();
      }
      case 'eat': {
        const own = c.inventory.food > 0;
        if (own) c.inventory.food--; else if (this.stock.food > 0) this.stock.food--; else return done();
        c.needs.hunger = clamp(c.needs.hunger - 40); c.needs.morale = clamp(c.needs.morale + 3);
        return done();
      }
      case 'deposit': {
        const { wood, food, stone } = c.inventory;
        this.stock.wood += wood; this.stock.food += food; this.stock.stone += stone; c.inventory = { wood: 0, food: 0, stone: 0 };
        const parts = [wood && `${wood} wood`, food && `${food} food`, stone && `${stone} stone`].filter(Boolean);
        if (parts.length) this.say(`${c.name} stored ${parts.join(' and ')} at camp.`, 'info');
        return done();
      }
      case 'build': {
        const b = this.building(p.targetId as BuildingKind), m = BUILDINGS[b.kind];
        b.progress += workTime.build;
        if (b.progress >= m.time) {
          b.built = true;
          this.say(`${c.name} finished the ${m.label.toLowerCase()}! ${m.desc}`, 'event');
          this.fx.push({ kind: 'build', at: b.spot, id: b.kind });
          for (const o of this.chars) { o.needs.morale = clamp(o.needs.morale + 10); this.remember(o, `${c.name} finished the ${m.label.toLowerCase()}.`); }
          return done();
        }
        if (!this.isNight) { p.workLeft = workTime.build; return; }
        return done();
      }
      case 'tinker': {
        if (this.stock.wood < 3) return done();
        this.stock.wood -= 3;
        if (this.rand() < (this.built('workshop') ? 0.9 : 0.5)) {
          const tool = toolNames[this.stock.tools % toolNames.length];
          this.stock.tools++;
          this.say(`${c.name} invented ${tool}. Gathering gets easier.`, 'event');
          this.fx.push({ kind: 'tool', at: c.pos });
          this.remember(c, `Made ${tool}.`);
        } else this.say(`${c.name}'s latest invention fell apart. Back to the drawing board.`, 'info');
        return done();
      }
      case 'care': {
        const o = this.chars.find(x => x.id === p.targetId);
        if (o && dist(c.pos, o.pos) < 2.2) {
          o.needs.health = clamp(o.needs.health + 30); o.needs.morale = clamp(o.needs.morale + 6);
          c.relationships[o.id] = Math.min(100, (c.relationships[o.id] ?? 30) + 6);
          o.relationships[c.id] = Math.min(100, (o.relationships[c.id] ?? 30) + 10);
          this.say(`${c.name} tended to ${o.name}.`, 'social');
          this.remember(o, `${c.name} took care of me.`);
        }
        return done();
      }
      default: return done();
    }
  }

  private chat(a: Character, b: Character) {
    const mood = (a.needs.morale + b.needs.morale) / 2;
    const argue = mood < 35 && this.rand() < 0.35;
    const story = a.role === 'Storyteller' || b.role === 'Storyteller';
    const delta = argue ? -8 : 5 + Math.round(this.rand() * 5);
    a.relationships[b.id] = Math.max(-100, Math.min(100, (a.relationships[b.id] ?? 30) + delta));
    b.relationships[a.id] = Math.max(-100, Math.min(100, (b.relationships[a.id] ?? 30) + delta));
    for (const x of [a, b]) x.needs.morale = clamp(x.needs.morale + (argue ? -6 : story ? 18 : 10));
    const teller = a.role === 'Storyteller' ? a : b;
    const line = argue ? `${a.name} and ${b.name} argued about ${pick(this.rand, topicsBad)}.`
      : story ? `${teller.name} told ${teller === a ? b.name : a.name} a story about ${pick(this.rand, stories)}.`
      : `${a.name} and ${b.name} talked about ${pick(this.rand, topicsGood)}.`;
    this.say(line, 'social');
    this.remember(a, line); this.remember(b, line);
  }

  private setActivity(c: Character) {
    const p = c.plan;
    if (!p) { c.activity = 'Thinking'; c.bubble = null; return; }
    const moving = p.phase === 'moving';
    const o = p.targetId ? this.chars.find(x => x.id === p.targetId) : undefined;
    const bl = p.action === 'build' ? BUILDINGS[p.targetId as BuildingKind]?.label.toLowerCase() : '';
    const text: Record<string, [string, string]> = {
      gather_wood: ['Walking to the trees', 'Chopping wood'],
      gather_food: ['Heading to a berry bush', 'Picking berries'],
      gather_stone: ['Heading to the rocks', 'Breaking stone'],
      fish: ['Walking to the shore', 'Fishing'],
      explore: [`Exploring the ${p.target ? compass(this.camp, p.target) : 'island'}`, 'Looking around'],
      rest: ['Going to sleep', this.built('shelter') ? 'Sleeping in the shelter' : 'Sleeping by the fire'],
      eat: ['Going to eat', 'Eating'],
      socialize: [`Going to see ${o?.name}`, `Chatting with ${o?.name}`],
      deposit: ['Carrying supplies to camp', 'Storing supplies'],
      build: [`Going to build the ${bl}`, `Building the ${bl}`],
      tinker: ['Going to the workbench', 'Tinkering'],
      care: [`Going to check on ${o?.name}`, `Tending to ${o?.name}`],
      wander: ['Wandering', 'Taking in the view'],
      idle: ['Idle', p.reason === 'arrived' ? 'Stepping off the boat' : 'Idle'],
    };
    c.activity = text[p.action][moving ? 0 : 1];
    c.bubble = moving ? null : p.action === 'rest' ? 'sleep' : p.action === 'socialize' ? 'chat'
      : ['gather_wood', 'gather_food', 'gather_stone', 'fish', 'build', 'tinker', 'care'].includes(p.action) ? 'work' : null;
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
    if (this.built('dock')) return this.building('dock').spot;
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
    const base = this.built('shelter') ? this.building('shelter').spot : this.camp;
    const off = [[1, 1], [-1, 1], [1, -1], [-1, -1], [0, 1], [1, 0], [-1, 0], [0, -1]][i % 8];
    return { x: base.x + off[0], y: base.y + off[1] };
  }

  chatPartner(c: Character) {
    const free = this.chars.filter(o => o !== c && !['rest', 'eat', 'socialize', 'build', 'care'].includes(o.plan?.action ?? ''));
    if (!free.length) return null;
    const rel = (o: Character) => (c.relationships[o.id] ?? 30) + this.rand() * 40;
    free.sort((a, b) => rel(b) - rel(a));
    return free[0];
  }

  /** Next building the community asked for that a builder could work on now. */
  nextBuild(): Building | null {
    return this.buildings.find(b => b.wanted && !b.built &&
      (b.progress > 0 || (this.stock.wood >= BUILDINGS[b.kind].wood && this.stock.stone >= BUILDINGS[b.kind].stone))) ?? null;
  }

  hasEvent(k: WorldEvent['kind']) { return this.events.some(e => e.kind === k); }
  get canExpand() { return planExpansion(this.tiles, this.camp, rng(this.expansions + 99), this.expansions) !== null; }

  // ---------- events / controls ----------
  trigger(kind: TriggerKind) {
    switch (kind) {
      case 'storm':
        this.events.push({ kind: 'storm', until: this.minutes + 180 });
        this.say('A storm rolls in from the sea. Everyone runs for cover.', 'event');
        this.fx.push({ kind: 'storm', at: this.camp });
        for (const c of this.chars) { if (c.plan && c.plan.action !== 'rest') c.plan = null; this.remember(c, 'Survived a storm.'); }
        break;
      case 'drought':
        this.events.push({ kind: 'drought', until: this.minutes + 1440 });
        this.say(this.built('well') ? 'A drought dries the island. The well keeps everyone going.'
          : 'A drought dries the island. Berries stop growing and everyone gets hungry faster.', 'event');
        break;
      case 'sickness': {
        const pool = this.chars.filter(c => c.role !== 'Healer');
        const c = pick(this.rand, pool.length ? pool : this.chars);
        c.needs.health = clamp(c.needs.health - 35); c.needs.morale = clamp(c.needs.morale - 10); c.needs.energy = clamp(c.needs.energy - 30);
        c.plan = null;
        this.say(`${c.name} caught a fever and needs rest.`, 'warn');
        this.remember(c, 'Caught a fever.');
        break;
      }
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
      case 'stone':
        this.unlocked.stone = true;
        this.say('Atlas shows everyone how to split rock. Stone can now be gathered.', 'event');
        break;
      case 'newcomer': this.arrive(); break;
      case 'expand': this.expand(); break;
      default: {
        const b = this.building(kind);
        b.wanted = true;
        const m = BUILDINGS[kind];
        this.say(`The islanders agree to build a ${m.label.toLowerCase()} (${m.wood} wood${m.stone ? `, ${m.stone} stone` : ''}).`, 'event');
      }
    }
  }

  arrive() {
    const s = CANDIDATES.find(x => !this.chars.some(c => c.id === x.id));
    if (!s) return;
    // land on a known beach if there is one, else the closest beach (which then gets discovered)
    const known = this.fishSpots.filter(p => this.isExplored(p.x, p.y));
    const beach = (known.length ? known : this.fishSpots).sort((a, b) => dist(a, this.camp) - dist(b, this.camp));
    const at = beach.length ? beach[Math.floor(this.rand() * Math.min(5, beach.length))] : this.camp;
    this.reveal(at, 2.5);
    const c = createCharacter(s, at, this.rand, this.chars);
    c.plan = { action: 'idle', reason: 'arrived', path: [], phase: 'working', workLeft: 20 };
    this.chars.push(c);
    this.say(`A boat reaches the shore. ${c.name} the ${c.role.toLowerCase()} joins the island.`, 'event');
    this.fx.push({ kind: 'arrival', at, id: c.id });
    for (const o of this.chars) if (o !== c) this.remember(o, `${c.name} arrived by boat.`);
  }

  expand() {
    const plan = planExpansion(this.tiles, this.camp, rng(this.expansions + 99), this.expansions);
    if (!plan) { this.say('There is no more room for the island to grow.', 'warn'); return; }
    this.expansions++;
    for (const { x, y, t } of plan.changed) {
      if (isLand(t) && !isLand(this.tiles[y][x])) { this.landCount++; this.exploredLand += this.explored[y * SIZE + x]; }
      this.tiles[y][x] = t;
    }
    this.reveal(plan.center, 4.5); // everyone sees land rise out of the sea
    this.nodes.push(...plan.nodes);
    this.fishSpots = findFishSpots(this.tiles);
    this.milestone = Math.floor(this.exploredPct * 10);
    this.say(`The sea pulls back. New land rises to the ${compass(this.camp, plan.center)}!`, 'event');
    this.fx.push({ kind: 'expand', at: plan.center, tiles: plan.changed });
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
  gather_wood: 18, gather_food: 12, gather_stone: 25, fish: 30, explore: 6, rest: 1e9, eat: 8,
  socialize: 30, deposit: 4, build: 30, tinker: 90, care: 20, wander: 10, idle: 10,
};
const regrow: Record<ResourceNode['kind'], number> = { bush: 2160, tree: 4320, palm: 4320, rock: 5760 };
const endText: Record<WorldEvent['kind'], string> = {
  storm: 'The storm passes. The air smells of salt and wet leaves.',
  festival: 'The celebration winds down.',
  explore_push: 'The urge to explore fades.',
  drought: 'Rain returns. The island turns green again.',
};
const toolNames = ['a stone axe', 'a fishing spear', 'a woven basket', 'a wooden shovel', 'a rope pulley', 'a clay pot', 'a sundial', 'a sled'];
const topicsGood = ['home', 'the stars', 'how they got here', 'the best fishing spots', 'a strange sound in the forest', 'food they miss'];
const topicsBad = ['who ate the last berries', 'whose turn it is to keep watch', 'wasting wood'];
const stories = ['a sea monster', 'the island being alive', 'a lost city under the waves', 'the first fire', 'a sailor who never came home'];
const pick = <T,>(r: () => number, a: T[]) => a[Math.floor(r() * a.length)];
function compass(from: Vec, to: Vec) {
  const dx = to.x - from.x, dy = to.y - from.y;
  // screen-space direction in isometric view
  const sx = dx - dy, sy = dx + dy;
  if (Math.abs(sx) > Math.abs(sy) * 1.5) return sx > 0 ? 'east' : 'west';
  if (Math.abs(sy) > Math.abs(sx) * 1.5) return sy > 0 ? 'south' : 'north';
  return `${sy > 0 ? 'south' : 'north'}${sx > 0 ? 'east' : 'west'}`;
}
