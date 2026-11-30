import Phaser from 'phaser';
import { app } from '../state.ts';
import { SIZE, isLand } from '../sim/world.ts';
import type { BuildingKind, Character, ResourceNode, Tile } from '../sim/types.ts';
import { SIDE, TH, TW, makeTextures } from './textures.ts';

const iso = (x: number, y: number) => ({ x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) });
const OBJ = 100000; // objects sort above all tiles
const variant = (x: number, y: number) => (((x * 7 + y * 13) % 3) + 3) % 3;

// sky tint keyframes (hour -> multiply colour)
const SKY: [number, number][] = [[0, 0x252c5c], [4.5, 0x2c3466], [6, 0xd99a8a], [7.5, 0xfff4e6], [12, 0xffffff],
  [17, 0xfff2dc], [19, 0xf0a878], [20.5, 0x6d5a95], [22, 0x2a3163], [24, 0x252c5c]];
const lerpColor = (a: number, b: number, t: number) => {
  const ch = (s: number) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};
function skyAt(h: number) {
  for (let i = 0; i < SKY.length - 1; i++) if (h >= SKY[i][0] && h <= SKY[i + 1][0])
    return lerpColor(SKY[i][1], SKY[i + 1][1], (h - SKY[i][0]) / (SKY[i + 1][0] - SKY[i][0]));
  return 0xffffff;
}

interface CharView { c: Character; spr: Phaser.GameObjects.Image; shadow: Phaser.GameObjects.Image; label: Phaser.GameObjects.Text; bubble: Phaser.GameObjects.Image; frame: number }
interface WaterView { img: Phaser.GameObjects.Image; x: number; y: number; deep: boolean }

export class IslandScene extends Phaser.Scene {
  private water = new Map<string, WaterView>();
  private foam: Phaser.GameObjects.Image[] = [];
  private landTiles: { img: Phaser.GameObjects.Image; x: number; y: number }[] = [];
  private nodeViews = new Map<string, { n: ResourceNode; img: Phaser.GameObjects.Image }>();
  private buildingViews = new Map<BuildingKind, Phaser.GameObjects.Image>();
  private chars: CharView[] = [];
  private fire!: Phaser.GameObjects.Image;
  private glow!: Phaser.GameObjects.Image;
  private ring!: Phaser.GameObjects.Image;
  private night!: Phaser.GameObjects.Rectangle;
  private rain!: Phaser.GameObjects.Particles.ParticleEmitter;
  private rainZone = new Phaser.Geom.Rectangle(0, 0, 100, 100);
  private lastExplored = -1;
  private lastDrought = false;
  private cineTimer = 0;
  private cineIndex = 0;
  private wasCinematic = false;
  private followed: string | null = null;
  private pinch = 0;

  constructor() { super('island'); }

  create() {
    makeTextures(this);
    if (app.dev) (globalThis as { islandScene?: unknown }).islandScene = this; // scripted camera for recordings
    const sim = app.sim;

    for (let y = -6; y < SIZE + 6; y++) for (let x = -6; x < SIZE + 6; x++) {
      const t = sim.tiles[y]?.[x] ?? 'deep';
      if (isLand(t)) this.addLand(x, y, t);
      else {
        const p = iso(x, y);
        const img = this.add.image(p.x, p.y + SIDE - 1, `${t}${variant(x, y)}`).setOrigin(0.5, 0).setDepth(p.y - 1000);
        this.water.set(`${x},${y}`, { img, x, y, deep: t === 'deep' });
      }
    }
    this.buildFoam();
    for (const n of sim.nodes) this.addNode(n);
    const cp = iso(sim.camp.x, sim.camp.y);
    this.fire = this.add.image(cp.x, cp.y + TH / 2 + 2, 'fire0').setOrigin(0.5, 1).setDepth(OBJ + cp.y);
    for (const b of sim.buildings) {
      const p = iso(b.spot.x, b.spot.y);
      const img = this.add.image(p.x, p.y + TH / 2 + (b.kind === 'dock' ? 8 : 3), b.kind === 'shelter' ? 'hut' : b.kind)
        .setOrigin(0.5, 1).setDepth(OBJ + p.y).setVisible(false);
      this.buildingViews.set(b.kind, img);
    }

    this.ring = this.add.image(0, 0, 'ring').setDepth(OBJ - 1).setVisible(false);
    for (const c of sim.chars) this.addChar(c);

    // night: one huge multiply rect in world space so camera zoom never uncovers an edge
    this.night = this.add.rectangle(0, SIZE * TH / 2, 20000, 20000, 0xffffff).setBlendMode(Phaser.BlendModes.MULTIPLY).setDepth(1e7);
    this.glow = this.add.image(cp.x, cp.y + 4, 'glow').setBlendMode(Phaser.BlendModes.ADD).setDepth(1e7 + 1).setScale(1.3);
    this.rain = this.add.particles(0, 0, 'drop', {
      emitZone: { type: 'random', source: this.rainZone as unknown as Phaser.Types.GameObjects.Particles.RandomZoneSource },
      speedY: { min: 260, max: 340 }, speedX: { min: -70, max: -50 }, lifespan: 700, quantity: 4, frequency: 16, alpha: { start: 0.8, end: 0.2 }, emitting: false,
    }).setDepth(1e7 + 2);

    const cam = this.cameras.main;
    cam.setBackgroundColor('#0b3a4a');
    cam.setZoom(this.scale.width < 700 ? 1.6 : 2.4);
    cam.centerOn(cp.x, cp.y);
    this.time.delayedCall(60, () => cam.centerOn(cp.x, cp.y)); // after the RESIZE scale manager settles
    this.input.addPointer(1);
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const [a, b] = [this.input.pointer1, this.input.pointer2];
      if (a.isDown && b.isDown) {
        const d = Phaser.Math.Distance.Between(a.x, a.y, b.x, b.y);
        if (this.pinch) cam.setZoom(Phaser.Math.Clamp(cam.zoom * (d / this.pinch), 1, 6));
        this.pinch = d; return;
      }
      this.pinch = 0;
      if (!p.isDown || app.cinematic) return;
      app.follow = false;
      cam.scrollX -= (p.x - p.prevPosition.x) / cam.zoom;
      cam.scrollY -= (p.y - p.prevPosition.y) / cam.zoom;
    });
    this.input.on('pointerup', () => { this.pinch = 0; });
    this.input.on('wheel', (_p: unknown, _o: unknown, _dx: number, dy: number) => {
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.9 : 1.1), 1, 6));
    });
  }

  private addLand(x: number, y: number, t: Tile) {
    const p = iso(x, y);
    const img = this.add.image(p.x, p.y, `${t}${variant(x, y)}`).setOrigin(0.5, 0).setDepth(p.y);
    this.landTiles.push({ img, x, y });
    return img;
  }

  private addNode(n: ResourceNode) {
    const p = iso(n.x, n.y);
    const img = this.add.image(p.x, p.y + TH / 2 + 2, nodeKey(n)).setOrigin(0.5, 1).setDepth(OBJ + p.y);
    this.nodeViews.set(n.id, { n, img });
    return img;
  }

  private addChar(c: Character) {
    const shadow = this.add.image(0, 0, 'shadow');
    const spr = this.add.image(0, 0, `c_${c.id}_0`).setOrigin(0.5, 1).setInteractive({ useHandCursor: true });
    spr.on('pointerup', (ptr: Phaser.Input.Pointer) => { if (ptr.getDistance() < 8) { app.selected = c.id; app.follow = true; } });
    const label = this.add.text(0, 0, c.name, { fontFamily: 'JetBrains Mono, monospace', fontSize: '7px', color: '#ffffff', stroke: '#10161c', strokeThickness: 2 })
      .setOrigin(0.5, 1).setResolution(4);
    const bubble = this.add.image(0, 0, 'b_chat').setOrigin(0.5, 1).setVisible(false);
    const v = { c, spr, shadow, label, bubble, frame: 0 };
    this.chars.push(v);
    return v;
  }

  private buildFoam() {
    this.foam.forEach(f => f.destroy());
    this.foam = [];
    const tiles = app.sim.tiles;
    for (const w of this.water.values()) {
      if (tiles[w.y]?.[w.x] !== 'shallow' || ![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => isLand(tiles[w.y + dy]?.[w.x + dx]))) continue;
      const p = iso(w.x, w.y);
      this.foam.push(this.add.image(p.x, p.y + SIDE - 1, 'foam').setOrigin(0.5, 0).setDepth(p.y - 999).setData('ph', w.x + w.y));
    }
  }

  update(time: number, delta: number) {
    const sim = app.sim;
    app.advance(delta);
    // views are matched by id: a sync from the server swaps in new objects for the same islanders
    for (const c of sim.chars) { const v = this.chars.find(x => x.c.id === c.id); if (v) v.c = c; else this.addChar(c); }
    for (const n of sim.nodes) {
      const v = this.nodeViews.get(n.id);
      if (v) { v.n = n; continue; }
      const img = this.addNode(n).setAlpha(0);
      this.tweens.add({ targets: img, alpha: 1, delay: 900, duration: 500 });
    }
    this.drainFx();
    const cam = this.cameras.main;

    // water shimmer + foam
    const tt = time / 1000;
    for (const w of this.water.values()) {
      const s = (Math.sin(tt * 1.3 + w.x * 0.55 + w.y * 0.35) + Math.sin(tt * 0.7 - w.x * 0.3 + w.y * 0.6)) * 0.25 + 0.5;
      w.img.setTint(w.deep ? lerpColor(0x1a7f95, 0x26a3b5, s) : lerpColor(0x3fd0c9, 0x7be6d6, s));
    }
    for (const f of this.foam) f.setAlpha(0.25 + 0.35 * (0.5 + 0.5 * Math.sin(tt * 2 + f.getData('ph'))));

    // fog of war, drought colours
    const drought = sim.hasEvent('drought');
    if (sim.exploredLand !== this.lastExplored || drought !== this.lastDrought) {
      this.lastExplored = sim.exploredLand; this.lastDrought = drought;
      const fog = (img: Phaser.GameObjects.Image, x: number, y: number, dry = false) => img.setTint(!sim.isExplored(x, y) ? 0x2b3440 : dry ? 0xe8d48a : 0xffffff);
      for (const l of this.landTiles) fog(l.img, l.x, l.y, drought && ['grass', 'forest'].includes(sim.tiles[l.y][l.x]));
      for (const { n, img } of this.nodeViews.values()) fog(img, n.x, n.y);
    }
    for (const { n, img } of this.nodeViews.values()) {
      const key = nodeKey(n);
      if (img.texture.key !== key) img.setTexture(key);
    }
    const dark = this.updateSky(time);
    this.fire.setTexture(sim.fireLit ? `fire${Math.floor(time / 140) % 3}` : 'fire_out');
    this.glow.setAlpha(Math.min(1, dark * 1.6) * (0.85 + 0.15 * Math.sin(time / 90))).setVisible(sim.fireLit && dark > 0.05);
    for (const b of sim.buildings) {
      const img = this.buildingViews.get(b.kind)!;
      img.setVisible(b.built || b.progress > 0);
      if (!b.built) img.setAlpha(0.35);
    }

    // characters
    for (const v of this.chars) {
      const { c } = v, a = sim.acc, from = c.prev ?? c.pos;
      const p = iso(from.x + (c.pos.x - from.x) * a, from.y + (c.pos.y - from.y) * a);
      const moving = c.plan?.phase === 'moving';
      const working = c.bubble === 'work';
      if (moving) v.frame = Math.floor(time / 170) % 2;
      const hop = moving ? -Math.abs(Math.sin(time / 110)) * 1.2 : working ? -Math.max(0, Math.sin(time / 120)) * 1.5 : 0;
      const fy = p.y + TH / 2 + 2;
      v.spr.setTexture(`c_${c.id}_${moving ? v.frame : 0}`).setPosition(p.x, fy + hop).setFlipX(c.facing < 0).setDepth(OBJ + p.y + 0.5);
      v.spr.setScale(1, c.bubble === 'sleep' ? 0.82 : 1);
      v.shadow.setPosition(p.x, fy).setDepth(OBJ + p.y + 0.4);
      v.label.setPosition(p.x, fy - 19 + hop).setDepth(1e7 + 3).setVisible(app.labels && (cam.zoom > 1.5 || app.selected === c.id));
      v.bubble.setVisible(!!c.bubble && v.spr.alpha > 0.5).setPosition(p.x, fy - 28 + hop + Math.sin(time / 300)).setDepth(1e7 + 3);
      if (c.bubble) v.bubble.setTexture(`b_${c.bubble}`);
      if (app.selected === c.id) this.ring.setVisible(true).setPosition(p.x, fy).setAlpha(0.6 + 0.4 * Math.sin(time / 200));
    }
    if (!app.selected) this.ring.setVisible(false);

    const view = cam.worldView;
    this.rainZone.setTo(view.x - 60, view.y - 40, view.width + 120, 20);
    const storm = sim.hasEvent('storm');
    if (storm && !this.rain.emitting) this.rain.start(); else if (!storm && this.rain.emitting) this.rain.stop();

    this.updateCamera(delta);
  }

  /** Day/night multiply tint; returns darkness 0..1 for light sources. */
  private updateSky(_time: number) {
    const sim = app.sim;
    let sky = skyAt(sim.hour);
    if (sim.hasEvent('storm')) sky = lerpColor(sky, 0x5a6878, 0.55);
    else if (sim.hasEvent('drought') && !sim.isNight) sky = lerpColor(sky, 0xffd9a0, 0.35);
    this.night.setFillStyle(sky);
    return 1 - (((sky >> 16) & 255) + ((sky >> 8) & 255) + (sky & 255)) / 765;
  }

  private updateCamera(delta: number) {
    const cam = this.cameras.main;
    const view = (id: string) => this.chars.find(v => v.c.id === id)?.spr;
    if (app.cinematic) {
      this.cineTimer -= delta;
      if (!this.wasCinematic || this.cineTimer <= 0) {
        this.cineTimer = 9000;
        const v = this.chars[this.cineIndex++ % this.chars.length];
        cam.startFollow(v.spr, true, 0.025, 0.025);
        this.tweens.add({ targets: cam, zoom: Phaser.Math.FloatBetween(2.6, 3.6), duration: 8500, ease: 'Sine.easeInOut' });
        this.followed = null;
      }
      this.wasCinematic = true;
      return;
    }
    if (this.wasCinematic) { this.wasCinematic = false; cam.stopFollow(); this.tweens.killTweensOf(cam); }
    const want = app.follow ? app.selected : null;
    if (want !== this.followed) {
      this.followed = want;
      const s = want && view(want);
      if (s) cam.startFollow(s, true, 0.08, 0.08); else cam.stopFollow();
    }
  }

  /** Point the camera at a world event unless the viewer is following someone or recording a cinematic. */
  private lookAt(x: number, y: number) {
    if (app.cinematic || app.follow) return;
    this.cameras.main.pan(x, y, 1400, 'Sine.easeInOut', true);
  }

  private drainFx() {
    const sim = app.sim;
    for (const f of sim.fx.splice(0)) {
      const p = iso(f.at.x, f.at.y);
      if (f.kind === 'crate') {
        const crate = this.add.image(p.x, p.y - 40, 'crate').setOrigin(0.5, 1).setDepth(OBJ + p.y);
        this.tweens.add({ targets: crate, y: p.y + TH / 2 + 2, duration: 900, ease: 'Bounce.easeOut' });
        this.time.delayedCall(20000, () => this.tweens.add({ targets: crate, alpha: 0, duration: 1500, onComplete: () => crate.destroy() }));
        this.burst(p.x, p.y, 0xffffff, 14);
      } else if (f.kind === 'storm') {
        this.cameras.main.shake(400, 0.004);
        this.cameras.main.flash(250, 220, 230, 255);
      } else if (f.kind === 'build') {
        const img = this.buildingViews.get(f.id as BuildingKind)!;
        this.burst(p.x, p.y, 0xffe08a, 30);
        img.setVisible(true).setAlpha(1).setScale(0.2);
        this.tweens.add({ targets: img, scale: 1, duration: 700, ease: 'Back.easeOut' });
        this.lookAt(p.x, p.y);
      } else if (f.kind === 'tool' || f.kind === 'festival') {
        this.burst(p.x, p.y, f.kind === 'tool' ? 0x9ad7ff : 0xff8ab0, 24);
      } else if (f.kind === 'expand') {
        this.raise(f.tiles as { x: number; y: number; t: Tile }[]);
        this.lookAt(p.x, p.y);
      } else if (f.kind === 'arrival') {
        this.boat(f.id!, f.at);
      }
    }
  }

  /** New land rises out of the sea tile by tile, starting at the sandbar. */
  private raise(tiles: { x: number; y: number; t: Tile }[]) {
    const sim = app.sim;
    tiles.forEach((c, i) => {
      const key = `${c.x},${c.y}`, w = this.water.get(key);
      if (isLand(c.t)) {
        w?.img.destroy(); this.water.delete(key);
        const img = this.addLand(c.x, c.y, c.t);
        const y = img.y;
        img.setY(y + 14).setAlpha(0).setTint(sim.isExplored(c.x, c.y) ? 0xffffff : 0x2b3440);
        this.tweens.add({ targets: img, y, alpha: 1, delay: i * 30, duration: 650, ease: 'Back.easeOut' });
      } else if (w) {
        w.deep = c.t === 'deep';
        w.img.setTexture(`${c.t}${variant(c.x, c.y)}`);
      }
    });
    this.buildFoam();
    this.lastExplored = -1;
    this.cameras.main.shake(900, 0.002);
  }

  /** A boat sails in from the open sea and drops off the newcomer. */
  private boat(id: string, at: { x: number; y: number }) {
    const v = this.chars.find(x => x.c.id === id);
    if (!v) return;
    const camp = app.sim.camp;
    const d = Math.hypot(at.x - camp.x, at.y - camp.y) || 1;
    const from = iso(at.x + ((at.x - camp.x) / d) * 8, at.y + ((at.y - camp.y) / d) * 8);
    const to = iso(at.x, at.y);
    const parts = [v.spr, v.label, v.shadow];
    parts.forEach(o => o.setAlpha(0));
    const boat = this.add.image(from.x, from.y + 8, 'boat').setOrigin(0.5, 1).setDepth(OBJ + to.y - 1).setFlipX(to.x < from.x);
    this.tweens.add({
      targets: boat, x: to.x, y: to.y + 10, duration: 2600, ease: 'Sine.easeOut',
      onComplete: () => {
        this.tweens.add({ targets: parts, alpha: 1, duration: 400 });
        this.burst(to.x, to.y, 0xffffff, 10);
        this.tweens.add({ targets: boat, x: from.x, y: from.y + 8, alpha: 0, delay: 2500, duration: 3000, onComplete: () => boat.destroy() });
      },
    });
    this.tweens.add({ targets: boat, angle: { from: -3, to: 3 }, duration: 500, yoyo: true, repeat: 7 });
    this.lookAt(to.x, to.y);
  }

  private burst(x: number, y: number, tint: number, n: number) {
    const e = this.add.particles(x, y, 'spark', { speed: { min: 30, max: 90 }, lifespan: 900, gravityY: 120, tint, scale: { start: 1, end: 0 }, emitting: false }).setDepth(1e7 + 4);
    e.explode(n);
    this.time.delayedCall(1200, () => e.destroy());
  }
}

function nodeKey(n: ResourceNode) {
  if (n.kind === 'bush') return n.amount > 0 ? 'bush' : 'bush_empty';
  if (n.kind === 'rock') return n.amount > 0 ? 'boulder' : 'pebbles';
  return n.amount > 0 ? n.kind : 'stump';
}
