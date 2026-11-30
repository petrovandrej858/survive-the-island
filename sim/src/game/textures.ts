import Phaser from 'phaser';
import { ALL_SEEDS } from '../sim/characters.ts';

// All art is drawn here, pixel by pixel, so the prototype ships with zero asset files.
export const TW = 32, TH = 16, SIDE = 6;

type Ctx = CanvasRenderingContext2D;
const px = (c: Ctx, x: number, y: number, w: number, h: number, col: string) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
export function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
const disc = (c: Ctx, cx: number, cy: number, r: number, col: string) => {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + r * 0.6) px(c, cx + x, cy + y, 1, 1, col);
};
const halfW = (row: number) => (row < TH / 2 ? row + 1 : TH - row) * 2;

function canvas(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: Ctx) => void) {
  const t = scene.textures.createCanvas(key, w, h)!;
  draw(t.getContext());
  t.refresh();
}

function diamond(c: Ctx, top: string, speck: string[], seed: number, sideL?: string, sideR?: string) {
  let s = seed;
  const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let row = 0; row < TH; row++) {
    const w = halfW(row);
    px(c, TW / 2 - w, row, w * 2, 1, top);
  }
  for (let i = 0; i < 22; i++) {
    const row = 1 + Math.floor(r() * (TH - 2)), w = halfW(row) - 2;
    if (w <= 0) continue;
    px(c, TW / 2 - w + Math.floor(r() * w * 2), row, 1 + (r() < 0.3 ? 1 : 0), 1, speck[i % speck.length]);
  }
  if (sideL && sideR) for (let x = 0; x < TW; x++) {
    const edge = x < TW / 2 ? TH / 2 + Math.floor(x / 2) : TH / 2 + Math.floor((TW - 1 - x) / 2);
    px(c, x, edge, 1, SIDE, x < TW / 2 ? sideL : sideR);
    px(c, x, edge + SIDE - 1, 1, 1, 'rgba(0,0,0,0.3)');
  }
}

const LAND: Record<string, { top: string; speck: string[]; side: string }> = {
  sand: { top: '#e9d39a', speck: ['#f4e2b0', '#d8bd7f', '#fff1c8'], side: '#c19a5f' },
  grass: { top: '#6fae4c', speck: ['#83c25a', '#5c9a3f', '#a3d06b'], side: '#7a5638' },
  forest: { top: '#4b8a3a', speck: ['#3d7630', '#5e9c45', '#2f6227'], side: '#6b4a31' },
  rock: { top: '#8d9399', speck: ['#a5abb0', '#767c82', '#5f656b'], side: '#5d5a58' },
};

export function makeTextures(scene: Phaser.Scene) {
  for (const [k, v] of Object.entries(LAND)) for (let i = 0; i < 3; i++)
    canvas(scene, `${k}${i}`, TW, TH + SIDE, c => diamond(c, v.top, v.speck, 17 + i * 101 + k.length, shade(v.side, 1), shade(v.side, 0.75)));
  // water is drawn light and tinted per frame for the shimmer
  for (const k of ['shallow', 'deep']) for (let i = 0; i < 3; i++)
    canvas(scene, `${k}${i}`, TW, TH, c => diamond(c, '#ffffff', k === 'shallow' ? ['#e6f8f6', '#ffffff', '#d2efee'] : ['#e9f0f7', '#dfe8f2', '#f4f8fb'], 5 + i * 37));
  canvas(scene, 'foam', TW, TH, c => {
    for (let row = 2; row < TH - 2; row++) { const w = halfW(row); px(c, TW / 2 - w + 1, row, 2, 1, '#ffffff'); px(c, TW / 2 + w - 3, row, 2, 1, '#ffffff'); }
  });

  canvas(scene, 'tree', 20, 30, c => {
    px(c, 9, 20, 3, 9, '#6b4423'); px(c, 9, 20, 1, 9, '#8a5a30');
    disc(c, 10, 14, 7, '#2f6b2a'); disc(c, 8, 11, 5, '#3f8a33'); disc(c, 12, 9, 5, '#4a9a3a'); disc(c, 10, 6, 4, '#5fb247');
    px(c, 8, 5, 2, 1, '#8fd36a'); px(c, 12, 8, 2, 1, '#8fd36a');
  });
  canvas(scene, 'stump', 20, 30, c => { px(c, 7, 24, 6, 4, '#6b4423'); px(c, 7, 24, 6, 1, '#c89a62'); });
  canvas(scene, 'palm', 22, 32, c => {
    for (let y = 10; y < 31; y++) px(c, 10 + Math.round(Math.sin(y / 6) * 2), y, 2, 1, y % 3 ? '#9a6b3a' : '#7a512a');
    const fr = [[-8, 2], [-6, 5], [6, 5], [8, 2], [-3, 6], [3, 6]];
    for (const [dx, dy] of fr) for (let i = 0; i <= 8; i++) px(c, 11 + Math.round((dx * i) / 8), 9 + Math.round((dy * i) / 8 - Math.sin((i / 8) * 3.14) * 2), 2, 1, i > 5 ? '#3f8a33' : '#5fb247');
    disc(c, 11, 10, 1, '#6b4423');
  });
  for (const [k, berries] of [['bush', true], ['bush_empty', false]] as const) canvas(scene, k, 16, 14, c => {
    disc(c, 8, 8, 5, '#2f6b2a'); disc(c, 6, 7, 3, '#3f8a33'); disc(c, 10, 6, 3, '#4a9a3a');
    if (berries) for (const [x, y] of [[5, 6], [9, 5], [11, 9], [6, 10], [8, 8]]) px(c, x, y, 2, 2, '#e0344f');
  });
  canvas(scene, 'boulder', 16, 12, c => { disc(c, 8, 7, 5, '#6f757b'); disc(c, 7, 6, 3, '#9aa0a6'); px(c, 6, 4, 2, 1, '#c3c8cc'); });
  for (let f = 0; f < 3; f++) canvas(scene, `fire${f}`, 16, 18, c => {
    px(c, 2, 14, 12, 2, '#5a3a20'); px(c, 4, 12, 8, 2, '#7a4f2a');
    const h = [8, 10, 7][f];
    for (let i = 0; i < h; i++) { const w = Math.max(1, Math.round((h - i) / 2)); px(c, 8 - w + ((i + f) % 2), 12 - i, w * 2, 1, i < 3 ? '#ffd24a' : i < 6 ? '#ff8a2a' : '#e5482a'); }
  });
  canvas(scene, 'hut', 34, 30, c => {
    px(c, 6, 14, 22, 14, '#9a6b3a'); for (let x = 6; x < 28; x += 3) px(c, x, 14, 1, 14, '#7a512a');
    px(c, 14, 19, 6, 9, '#3a2614');
    for (let i = 0; i < 12; i++) px(c, 17 - i - 2, 3 + i, (i + 2) * 2 + 4, 1, i % 2 ? '#d9b25f' : '#c99c47');
  });
  canvas(scene, 'pebbles', 16, 12, c => { disc(c, 5, 9, 2, '#767c82'); disc(c, 10, 8, 2, '#8d9399'); px(c, 7, 10, 2, 1, '#5f656b'); });
  canvas(scene, 'fire_out', 16, 18, c => { px(c, 2, 14, 12, 2, '#3a2a1e'); px(c, 4, 12, 8, 2, '#4a3526'); px(c, 7, 11, 2, 1, '#6b6b6b'); });
  canvas(scene, 'workshop', 34, 30, c => {
    px(c, 4, 14, 26, 14, '#8a6a4a'); for (let x = 4; x < 30; x += 4) px(c, x, 14, 1, 14, '#6b4f36');
    px(c, 2, 10, 30, 4, '#6f757b'); px(c, 2, 10, 30, 1, '#a5abb0');
    px(c, 7, 19, 8, 3, '#a0703a'); px(c, 8, 22, 1, 6, '#6b4423'); px(c, 13, 22, 1, 6, '#6b4423');
    px(c, 20, 18, 6, 10, '#3a2614'); px(c, 24, 4, 3, 6, '#6f757b'); px(c, 24, 2, 3, 2, '#c3c8cc');
  });
  canvas(scene, 'well', 20, 26, c => {
    px(c, 3, 16, 14, 9, '#8d9399'); for (let x = 3; x < 17; x += 3) px(c, x, 16, 1, 9, '#6f757b'); px(c, 3, 16, 14, 1, '#c3c8cc');
    px(c, 5, 16, 10, 2, '#2c5d7a'); px(c, 4, 4, 1, 12, '#6b4423'); px(c, 15, 4, 1, 12, '#6b4423');
    for (let i = 0; i < 6; i++) px(c, 3 + i, 4 - Math.floor(i / 2), 14 - i * 2, 1, '#b5523a');
    px(c, 9, 8, 2, 4, '#a0703a'); px(c, 9, 7, 1, 1, '#c3c8cc');
  });
  canvas(scene, 'dock', 36, 22, c => {
    for (let i = 0; i < 6; i++) px(c, 6 + i * 4, 6 + i * 2, 8, 3, i % 2 ? '#a0703a' : '#b8854a');
    for (const [x, y] of [[7, 9], [15, 13], [23, 17], [31, 19]]) px(c, x, y, 2, 4, '#6b4423');
  });
  canvas(scene, 'boat', 26, 24, c => {
    for (let i = 0; i < 6; i++) px(c, 2 + i, 16 + i, 22 - i * 2, 1, i < 2 ? '#c89a62' : '#8a5a30');
    px(c, 12, 2, 1, 14, '#6b4423');
    for (let i = 0; i < 11; i++) px(c, 13, 3 + i, Math.max(1, 9 - Math.floor(i * 0.7)), 1, '#f1ede0');
  });
  canvas(scene, 'crate', 12, 12, c => { px(c, 1, 2, 10, 9, '#a0703a'); px(c, 1, 2, 10, 1, '#c89a62'); px(c, 1, 6, 10, 1, '#6b4423'); px(c, 5, 2, 1, 9, '#6b4423'); });
  canvas(scene, 'shadow', 12, 5, c => { for (let y = 0; y < 5; y++) { const w = [4, 5, 6, 5, 4][y]; px(c, 6 - w, y, w * 2, 1, 'rgba(0,0,0,0.28)'); } });
  canvas(scene, 'ring', 18, 9, c => { for (let a = 0; a < 64; a++) px(c, 9 + Math.round(Math.cos(a / 10.2) * 8), 4 + Math.round(Math.sin(a / 10.2) * 4), 1, 1, '#ffe08a'); });
  canvas(scene, 'drop', 1, 5, c => px(c, 0, 0, 1, 5, 'rgba(190,220,255,0.8)'));
  canvas(scene, 'spark', 2, 2, c => px(c, 0, 0, 2, 2, '#ffffff'));
  const bubble = (key: string, draw: (c: Ctx) => void) => canvas(scene, key, 11, 9, c => {
    px(c, 1, 0, 9, 7, '#ffffff'); px(c, 0, 1, 11, 5, '#ffffff'); px(c, 3, 7, 2, 1, '#ffffff'); px(c, 3, 8, 1, 1, '#ffffff'); draw(c);
  });
  bubble('b_chat', c => { px(c, 2, 3, 1, 1, '#333'); px(c, 5, 3, 1, 1, '#333'); px(c, 8, 3, 1, 1, '#333'); });
  bubble('b_sleep', c => { px(c, 3, 1, 5, 1, '#4a6fa5'); px(c, 6, 2, 1, 1, '#4a6fa5'); px(c, 5, 3, 1, 1, '#4a6fa5'); px(c, 4, 4, 1, 1, '#4a6fa5'); px(c, 3, 5, 5, 1, '#4a6fa5'); });
  bubble('b_work', c => { px(c, 5, 1, 1, 3, '#d9813b'); px(c, 3, 1, 5, 1, '#d9813b'); px(c, 5, 5, 1, 1, '#d9813b'); });
  const glow = scene.textures.createCanvas('glow', 160, 160)!;
  const g = glow.getContext().createRadialGradient(80, 80, 0, 80, 80, 80);
  g.addColorStop(0, 'rgba(255,190,110,0.9)'); g.addColorStop(0.4, 'rgba(255,140,60,0.35)'); g.addColorStop(1, 'rgba(255,120,40,0)');
  glow.getContext().fillStyle = g; glow.getContext().fillRect(0, 0, 160, 160); glow.refresh();

  // characters: 12x18, two walk frames, role accessory
  for (const s of ALL_SEEDS) for (let f = 0; f < 2; f++) canvas(scene, `c_${s.id}_${f}`, 12, 18, c => {
    const { skin, hair, shirt, pants } = s.look;
    const legL = f ? 1 : 0, legR = f ? 0 : 1;
    px(c, 4, 13, 2, 4 - legL, pants); px(c, 6, 13, 2, 4 - legR, pants);
    px(c, 4, 17 - legL, 2, 1, '#2a1d14'); px(c, 6, 17 - legR, 2, 1, '#2a1d14');
    px(c, 3, 8, 6, 5, shirt); px(c, 3, 8, 6, 1, shade(shirt, 1.2)); px(c, 8, 9, 1, 4, shade(shirt, 0.75));
    px(c, 2, 9 + f, 1, 3, skin); px(c, 9, 9 + (1 - f), 1, 3, skin);
    px(c, 3, 2, 6, 6, skin); px(c, 4, 5, 1, 1, '#1e1e1e'); px(c, 7, 5, 1, 1, '#1e1e1e');
    px(c, 3, 1, 6, 2, hair); px(c, 2, 2, 1, 3, hair);
    if (s.id === 'luna') { px(c, 9, 2, 1, 5, hair); px(c, 2, 2, 1, 6, hair); }
    if (s.id === 'maya') { px(c, 2, 1, 8, 1, '#e3c46b'); px(c, 1, 2, 10, 1, '#d4b257'); }
    if (s.id === 'noah') { px(c, 10, 8, 1, 5, '#7a512a'); px(c, 9, 7, 3, 2, '#9aa1a6'); }
    if (s.id === 'atlas') { px(c, 10, 3, 1, 12, '#8a5a30'); px(c, 10, 2, 1, 1, '#d0d0d0'); }
    if (s.id === 'eli') { px(c, 3, 3, 2, 2, '#9ad7ff'); px(c, 7, 3, 2, 2, '#9ad7ff'); px(c, 5, 3, 2, 1, '#333'); }
    if (s.id === 'iris') { px(c, 5, 9, 2, 3, '#d64545'); px(c, 4, 10, 4, 1, '#d64545'); px(c, 2, 2, 1, 7, hair); px(c, 9, 2, 1, 7, hair); }
    if (s.id === 'sol') { px(c, 2, 0, 8, 1, '#7a3fb0'); px(c, 3, 0, 6, 2, '#7a3fb0'); px(c, 9, 0, 2, 1, '#e2b33c'); }
    if (s.id === 'kai') { px(c, 2, 1, 8, 1, '#1e2f45'); px(c, 3, 0, 6, 1, '#1e2f45'); px(c, 3, 12, 6, 1, '#c9a36b'); }
  });
}
