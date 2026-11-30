import type { ResourceNode, Tile, Vec } from './types.ts';

export const SIZE = 44;

/** mulberry32; `.state` is exposed so a saved world resumes the same random sequence. */
export function rng(seed: number) {
  const next = () => {
    let s = next.state | 0; s = (s + 0x6d2b79f5) | 0; next.state = s;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.state = seed;
  return next;
}

export interface Island {
  tiles: Tile[][];        // [y][x]
  nodes: ResourceNode[];
  camp: Vec;
  fishSpots: Vec[];
}

export const isLand = (t: Tile | undefined) => !!t && t !== 'deep' && t !== 'shallow';

export function generateIsland(seed = 7): Island {
  const r = rng(seed);
  const waves = Array.from({ length: 7 }, () => ({ a: r() * 6.28, b: r() * 6.28, f: 1 + r() * 3.2, w: 0.04 + r() * 0.06 }));
  const noise = (x: number, y: number, k: number) =>
    waves.reduce((s, w, i) => s + w.w * Math.sin(x * w.f * (1 + k * i * 0.13) + w.a) * Math.cos(y * w.f + w.b * (1 + k)), 0);

  const c = (SIZE - 1) / 2;
  const tiles: Tile[][] = [];
  for (let y = 0; y < SIZE; y++) {
    const row: Tile[] = [];
    for (let x = 0; x < SIZE; x++) {
      const nx = (x - c) / c, ny = (y - c) / c;
      const h = 1 - Math.hypot(nx * 1.05, ny) * 1.45 + noise(nx * 2, ny * 2, 0) * 2.2;
      let t: Tile = 'deep';
      if (h > 0.2) t = 'sand';
      if (h > 0.32) t = noise(nx * 3.1, ny * 3.1, 1) > 0.02 ? 'forest' : 'grass';
      if (h > 0.55 && noise(nx * 5, ny * 5, 2) > 0.1) t = 'rock';
      else if (h > 0.08 && t === 'deep') t = 'shallow';
      row.push(t);
    }
    tiles.push(row);
  }
  // Clearing for the camp in the middle.
  const camp = { x: Math.round(c), y: Math.round(c) };
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
    if (Math.abs(x) + Math.abs(y) <= 3) tiles[camp.y + y][camp.x + x] = 'grass';
  }

  const nodes: ResourceNode[] = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const t = tiles[y][x];
    const nearCamp = Math.abs(x - camp.x) + Math.abs(y - camp.y) <= 3;
    if (t === 'forest' && !nearCamp && r() < 0.62) nodes.push({ id: `t${x}_${y}`, kind: 'tree', x, y, amount: 4, max: 4, regrowAt: null });
    else if (t === 'grass' && !nearCamp && r() < 0.09) nodes.push({ id: `b${x}_${y}`, kind: 'bush', x, y, amount: 3, max: 3, regrowAt: null });
    else if (t === 'sand' && r() < 0.06) nodes.push({ id: `p${x}_${y}`, kind: 'palm', x, y, amount: 2, max: 2, regrowAt: null });
    else if (t === 'rock' && r() < 0.35) nodes.push({ id: `r${x}_${y}`, kind: 'rock', x, y, amount: 3, max: 3, regrowAt: null });
  }
  return { tiles, nodes, camp, fishSpots: findFishSpots(tiles) };
}

export function findFishSpots(tiles: Tile[][]): Vec[] {
  const out: Vec[] = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++)
    if (tiles[y][x] === 'sand' && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => tiles[y + dy]?.[x + dx] === 'shallow')) out.push({ x, y });
  return out;
}

export interface Expansion { changed: { x: number; y: number; t: Tile }[]; nodes: ResourceNode[]; center: Vec }

/** A new islet rises from the sea, joined to the coast by a sandbar. Null when there is no room left. */
export function planExpansion(tiles: Tile[][], camp: Vec, r: () => number, id: number): Expansion | null {
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].sort(() => r() - 0.5);
  const R = 3.3;
  for (const [dx, dy] of dirs) {
    const len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
    let s = 0;
    while (isLand(tiles[Math.round(camp.y + uy * s)]?.[Math.round(camp.x + ux * s)])) s++;
    const coast = { x: camp.x + ux * (s - 1), y: camp.y + uy * (s - 1) };
    const center = { x: Math.round(coast.x + ux * (R + 4)), y: Math.round(coast.y + uy * (R + 4)) };
    const fits = center.x - R >= 1 && center.y - R >= 1 && center.x + R <= SIZE - 2 && center.y + R <= SIZE - 2;
    if (!fits) continue;
    let clear = true;
    for (let y = -4; y <= 4 && clear; y++) for (let x = -4; x <= 4; x++)
      if (Math.hypot(x, y) <= R + 0.8 && isLand(tiles[center.y + y]?.[center.x + x])) { clear = false; break; }
    if (!clear) continue;

    const changed: Expansion['changed'] = [];
    const nodes: ResourceNode[] = [];
    const set = (x: number, y: number, t: Tile) => {
      if (isLand(tiles[y][x]) || changed.some(c => c.x === x && c.y === y)) return;
      changed.push({ x, y, t });
    };
    // sandbar first so the reveal animation travels outward from the coast
    for (let i = 1; i < R + 4; i++) set(Math.round(coast.x + ux * i), Math.round(coast.y + uy * i), 'sand');
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const d = Math.hypot(x, y) + (r() - 0.5) * 0.8;
      if (d > R) continue;
      const tx = center.x + x, ty = center.y + y;
      const t: Tile = d > R - 1.1 ? 'sand' : r() < 0.55 ? 'forest' : r() < 0.12 ? 'rock' : 'grass';
      set(tx, ty, t);
      const k = `${id}_${tx}_${ty}`;
      if (t === 'forest' && r() < 0.6) nodes.push({ id: `t${k}`, kind: 'tree', x: tx, y: ty, amount: 4, max: 4, regrowAt: null });
      else if (t === 'grass' && r() < 0.3) nodes.push({ id: `b${k}`, kind: 'bush', x: tx, y: ty, amount: 2, max: 2, regrowAt: null });
      else if (t === 'rock') nodes.push({ id: `r${k}`, kind: 'rock', x: tx, y: ty, amount: 3, max: 3, regrowAt: null });
      else if (t === 'sand' && r() < 0.12) nodes.push({ id: `p${k}`, kind: 'palm', x: tx, y: ty, amount: 2, max: 2, regrowAt: null });
    }
    // the sea around new land gets shallow
    for (const c of [...changed]) for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + ox, y = c.y + oy;
      if (tiles[y]?.[x] === 'deep' && !changed.some(q => q.x === x && q.y === y)) changed.push({ x, y, t: 'shallow' });
    }
    return { changed, nodes, center };
  }
  return null;
}

/** BFS over land tiles. Small grid, so this is plenty fast. */
export function findPath(tiles: Tile[][], from: Vec, to: Vec): Vec[] {
  const sx = Math.round(from.x), sy = Math.round(from.y), tx = Math.round(to.x), ty = Math.round(to.y);
  if (!isLand(tiles[ty]?.[tx])) return [];
  const key = (x: number, y: number) => y * SIZE + x;
  const prev = new Int32Array(SIZE * SIZE).fill(-1);
  const q = [key(sx, sy)];
  prev[q[0]] = q[0];
  for (let i = 0; i < q.length; i++) {
    const k = q[i], x = k % SIZE, y = (k / SIZE) | 0;
    if (x === tx && y === ty) {
      const path: Vec[] = [];
      for (let n = k; n !== prev[n]; n = prev[n]) path.push({ x: n % SIZE, y: (n / SIZE) | 0 });
      return path.reverse();
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const nx = x + dx, ny = y + dy, nk = key(nx, ny);
      if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE || prev[nk] !== -1 || !isLand(tiles[ny][nx])) continue;
      // no corner cutting across water
      if (dx && dy && (!isLand(tiles[y][nx]) || !isLand(tiles[ny][x]))) continue;
      prev[nk] = k; q.push(nk);
    }
  }
  return [];
}
