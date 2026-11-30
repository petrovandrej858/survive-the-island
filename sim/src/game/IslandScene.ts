import Phaser from 'phaser';
import { app } from '../state.ts';
import { SIZE, isLand } from '../sim/world.ts';
import type { Character, ResourceNode } from '../sim/types.ts';
import { SIDE, TH, TW, makeTextures } from './textures.ts';

const iso = (x: number, y: number) => ({ x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) });
const OBJ = 100000; // objects sort above all tiles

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

export class IslandScene extends Phaser.Scene {
  private water: { img: Phaser.GameObjects.Image; x: number; y: number; deep: boolean }[] = [];
  private foam: Phaser.GameObjects.Image[] = [];
  private landTiles: { img: Phaser.GameObjects.Image; x: number; y: number }[] = [];
  private nodeViews = new Map<string, { n: ResourceNode; img: Phaser.GameObjects.Image }>();
  private boulders: { img: Phaser.GameObjects.Image; x: number; y: number }[] = [];
  private chars: CharView[] = [];
  private fire!: Phaser.GameObjects.Image;
  private glow!: Phaser.GameObjects.Image;
  private hut!: Phaser.GameObjects.Image;
  private ring!: Phaser.GameObjects.Image;
  private night!: Phaser.GameObjects.Rectangle;
  private rain!: Phaser.GameObjects.Particles.ParticleEmitter;
  private rainZone = new Phaser.Geom.Rectangle(0, 0, 100, 100);
  private lastExplored = -1;
  private cineTimer = 0;
  private cineIndex = 0;
  private wasCinematic = false;
  private followed: string | null = null;
  private pinch = 0;

  constructor() { super('island'); }

  create() {
    makeTextures(this);
    const sim = app.sim;
    const v = (x: number, y: number) => (x * 7 + y * 13) % 3;

    for (let y = -6; y < SIZE + 6; y++) for (let x = -6; x < SIZE + 6; x++) {
      const t = sim.tiles[y]?.[x] ?? 'deep';
      const p = iso(x, y);
      if (isLand(t)) {
        const img = this.add.image(p.x, p.y, `${t}${v(x, y)}`).setOrigin(0.5, 0).setDepth(p.y);
        this.landTiles.push({ img, x, y });
      } else {
        const img = this.add.image(p.x, p.y + SIDE - 1, `${t}${v(x, y)}`).setOrigin(0.5, 0).setDepth(p.y - 1000);
        this.water.push({ img, x, y, deep: t === 'deep' });
        if (t === 'shallow' && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => isLand(sim.tiles[y + dy]?.[x + dx])))
          this.foam.push(this.add.image(p.x, p.y + SIDE - 1, 'foam').setOrigin(0.5, 0).setDepth(p.y - 999).setData('ph', x + y));
      }
    }
    for (const n of sim.nodes) {
      const p = iso(n.x, n.y);
      const img = this.add.image(p.x, p.y + TH / 2 + 2, n.kind === 'bush' ? 'bush' : n.kind).setOrigin(0.5, 1).setDepth(OBJ + p.y);
      this.nodeViews.set(n.id, { n, img });
    }
    for (const b of sim.boulders) {
      const p = iso(b.x, b.y);
      this.boulders.push({ img: this.add.image(p.x, p.y + TH / 2 + 2, 'boulder').setOrigin(0.5, 1).setDepth(OBJ + p.y), x: b.x, y: b.y });
    }
    const cp = iso(sim.camp.x, sim.camp.y);
    this.fire = this.add.image(cp.x, cp.y + TH / 2 + 2, 'fire0').setOrigin(0.5, 1).setDepth(OBJ + cp.y);
    const hp = iso(sim.shelterSpot.x, sim.shelterSpot.y);
    this.hut = this.add.image(hp.x, hp.y + TH / 2 + 3, 'hut').setOrigin(0.5, 1).setDepth(OBJ + hp.y).setVisible(false);

    this.ring = this.add.image(0, 0, 'ring').setDepth(OBJ - 1).setVisible(false);
    for (const c of sim.chars) {
      const shadow = this.add.image(0, 0, 'shadow');
      const spr = this.add.image(0, 0, `c_${c.id}_0`).setOrigin(0.5, 1).setInteractive({ useHandCursor: true });
      spr.on('pointerup', (ptr: Phaser.Input.Pointer) => { if (ptr.getDistance() < 8) { app.selected = c.id; app.follow = true; } });
      const label = this.add.text(0, 0, c.name, { fontFamily: 'JetBrains Mono, monospace', fontSize: '7px', color: '#ffffff', stroke: '#10161c', strokeThickness: 2 })
        .setOrigin(0.5, 1).setResolution(4);
      const bubble = this.add.image(0, 0, 'b_chat').setOrigin(0.5, 1).setVisible(false);
      this.chars.push({ c, spr, shadow, label, bubble, frame: 0 });
    }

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

  update(time: number, delta: number) {
    const sim = app.sim;
    sim.update(delta);
    this.drainFx();
    const cam = this.cameras.main;

    // water shimmer + foam
    const tt = time / 1000;
    for (const w of this.water) {
      const s = (Math.sin(tt * 1.3 + w.x * 0.55 + w.y * 0.35) + Math.sin(tt * 0.7 - w.x * 0.3 + w.y * 0.6)) * 0.25 + 0.5;
      w.img.setTint(w.deep ? lerpColor(0x1a7f95, 0x26a3b5, s) : lerpColor(0x3fd0c9, 0x7be6d6, s));
    }
    for (const f of this.foam) f.setAlpha(0.25 + 0.35 * (0.5 + 0.5 * Math.sin(tt * 2 + f.getData('ph'))));

    // fog of war
    if (sim.exploredLand !== this.lastExplored) {
      this.lastExplored = sim.exploredLand;
      const fog = (img: Phaser.GameObjects.Image, x: number, y: number) => img.setTint(sim.isExplored(x, y) ? 0xffffff : 0x2b3440);
      for (const l of this.landTiles) fog(l.img, l.x, l.y);
      for (const b of this.boulders) fog(b.img, b.x, b.y);
      for (const { n, img } of this.nodeViews.values()) fog(img, n.x, n.y);
    }
    for (const { n, img } of this.nodeViews.values()) {
      const key = n.kind === 'bush' ? (n.amount > 0 ? 'bush' : 'bush_empty') : n.amount > 0 ? n.kind : 'stump';
      if (img.texture.key !== key) img.setTexture(key);
    }
    this.fire.setTexture(`fire${Math.floor(time / 140) % 3}`);
    this.hut.setVisible(sim.shelter.built);

    // characters
    for (const v of this.chars) {
      const { c } = v, p = iso(c.pos.x, c.pos.y);
      const moving = c.plan?.phase === 'moving';
      const working = c.bubble === 'work';
      if (moving) v.frame = Math.floor(time / 170) % 2;
      const hop = moving ? -Math.abs(Math.sin(time / 110)) * 1.2 : working ? -Math.max(0, Math.sin(time / 120)) * 1.5 : 0;
      const fy = p.y + TH / 2 + 2;
      v.spr.setTexture(`c_${c.id}_${moving ? v.frame : 0}`).setPosition(p.x, fy + hop).setFlipX(c.facing < 0).setDepth(OBJ + p.y + 0.5);
      v.spr.setScale(1, c.bubble === 'sleep' ? 0.82 : 1);
      v.shadow.setPosition(p.x, fy).setDepth(OBJ + p.y + 0.4);
      v.label.setPosition(p.x, fy - 19 + hop).setDepth(1e7 + 3).setVisible(cam.zoom > 1.5 || app.selected === c.id);
      v.bubble.setVisible(!!c.bubble).setPosition(p.x, fy - 28 + hop + Math.sin(time / 300)).setDepth(1e7 + 3);
      if (c.bubble) v.bubble.setTexture(`b_${c.bubble}`);
      if (app.selected === c.id) this.ring.setVisible(true).setPosition(p.x, fy).setAlpha(0.6 + 0.4 * Math.sin(time / 200));
    }
    if (!app.selected) this.ring.setVisible(false);

    // day / night + weather
    const storm = sim.hasEvent('storm');
    let sky = skyAt(sim.hour);
    if (storm) sky = lerpColor(sky, 0x5a6878, 0.55);
    this.night.setFillStyle(sky);
    const dark = 1 - (((sky >> 16) & 255) + ((sky >> 8) & 255) + (sky & 255)) / 765;
    this.glow.setAlpha(Math.min(1, dark * 1.6) * (0.85 + 0.15 * Math.sin(time / 90))).setVisible(dark > 0.05);
    const view = cam.worldView;
    this.rainZone.setTo(view.x - 60, view.y - 40, view.width + 120, 20);
    if (storm && !this.rain.emitting) this.rain.start(); else if (!storm && this.rain.emitting) this.rain.stop();

    this.updateCamera(delta);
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
      } else if (f.kind === 'shelter') {
        this.burst(p.x, p.y, 0xffe08a, 30);
        this.hut.setVisible(true).setScale(0.2);
        this.tweens.add({ targets: this.hut, scale: 1, duration: 700, ease: 'Back.easeOut' });
      } else if (f.kind === 'tool' || f.kind === 'festival') {
        this.burst(p.x, p.y, f.kind === 'tool' ? 0x9ad7ff : 0xff8ab0, 24);
      }
    }
  }

  private burst(x: number, y: number, tint: number, n: number) {
    const e = this.add.particles(x, y, 'spark', { speed: { min: 30, max: 90 }, lifespan: 900, gravityY: 120, tint, scale: { start: 1, end: 0 }, emitting: false }).setDepth(1e7 + 4);
    e.explode(n);
    this.time.delayedCall(1200, () => e.destroy());
  }
}
