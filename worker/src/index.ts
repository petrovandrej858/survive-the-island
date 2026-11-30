// THE ISLAND server: one shared island plus global voting.
//   GET  /api/world            the island's current state and the clock anchor browsers predict from
//   GET  /api/round            current vote round, its options, live tallies, when it ends
//   GET  /api/result?round=N   winner of a finished round
//   POST /api/vote             { round, option, voter }
//   cron, every minute         advance the island, apply finished votes, prepare the next round
// Only the default handler may be exported from a Worker entry module.

import { GAME_MIN_PER_SEC, Simulation } from '../../sim/src/sim/simulation.ts';
import { POOL, pickOptions, type Effect } from '../../sim/src/sim/pool.ts';
import { rng } from '../../sim/src/sim/world.ts';
import site from './site.gen.ts';

export interface Env { DB: D1Database; ALLOWED_ORIGIN: string; IP_SALT?: string }

const ROUND_MS = 30 * 60 * 1000;
const MAX_PER_IP = 20;     // per round: a household or classroom can vote, a script cannot flood
const MAX_STEPS = 360;     // game minutes per cron run; more would risk the free plan's CPU limit
const SEED = 7;

const currentRound = (now = Date.now()) => Math.floor(now / ROUND_MS);

// ---------- vote rounds ----------
async function optionsFor(db: D1Database, round: number): Promise<Effect[]> {
  const row = await db.prepare('SELECT options FROM rounds WHERE round = ?').bind(round).first<{ options: string }>();
  if (row) return JSON.parse(row.options);
  // the cron prepares rounds ahead; this only runs before the first cron after a deploy
  const options = pickOptions(new Simulation(SEED), rng(round));
  await db.prepare('INSERT OR IGNORE INTO rounds (round, options) VALUES (?, ?)').bind(round, JSON.stringify(options)).run();
  return optionsFor(db, round);
}

async function tallies(db: D1Database, round: number) {
  const { results } = await db.prepare('SELECT option, COUNT(*) AS n FROM votes WHERE round = ? GROUP BY option').bind(round).all<{ option: string; n: number }>();
  const out: Record<string, number> = {};
  for (const o of await optionsFor(db, round)) out[o] = 0;
  for (const row of results) if (row.option in out) out[row.option] = row.n;
  return out;
}

/** Ties go to the option listed first, which is always one that moves the island forward. */
async function winner(db: D1Database, round: number) {
  const t = await tallies(db, round);
  const ids = Object.keys(t) as Effect[];
  return { winner: ids.reduce((best, o) => (t[o] > t[best] ? o : best)), tallies: t };
}

// ---------- the shared island ----------
interface WorldRow { data: string; anchor_real: number; anchor_minute: number; round: number }

async function tick(env: Env, now = Date.now()) {
  const row = await env.DB.prepare('SELECT data, anchor_real, anchor_minute, round FROM world WHERE id = 1').first<WorldRow>();
  let sim: Simulation, anchorReal: number, anchorMinute: number, applied: number;
  try {
    if (!row) throw new Error('no world yet');
    sim = Simulation.fromSnapshot(JSON.parse(row.data));
    ({ anchor_real: anchorReal, anchor_minute: anchorMinute, round: applied } = row);
  } catch {
    sim = new Simulation(SEED);
    if (row) sim.say('A new island rises from the sea.', 'event'); // old save no longer loads after a big update
    anchorReal = now; anchorMinute = sim.minutes; applied = currentRound(now);
  }

  const round = currentRound(now);
  if (round > applied) {
    const { winner: id, tallies: t } = await winner(env.DB, applied);
    const total = Object.values(t).reduce((a, b) => a + b, 0);
    const item = POOL.find(p => p.id === id)!;
    sim.say(total ? `Vote closed (${total} ${total === 1 ? 'vote' : 'votes'}): "${item.label}" wins.`
      : `Nobody voted this round, so the islanders chose: "${item.label}".`, 'vote');
    if (item.ok(sim)) sim.trigger(id); else sim.say('That has already happened on this island.', 'info');
    applied = round;
  }

  let target = Math.floor(anchorMinute + ((now - anchorReal) / 1000) * GAME_MIN_PER_SEC);
  if (target - sim.minutes > MAX_STEPS) {
    // fell behind (first run, outage): catch up a little, then restart the clock from here
    target = sim.minutes + MAX_STEPS;
    anchorMinute = target; anchorReal = now;
  }
  while (sim.minutes < target) sim.step(1);

  // prepare this round and the next from the island as it is now
  for (const r of [round, round + 1])
    await env.DB.prepare('INSERT OR IGNORE INTO rounds (round, options) VALUES (?, ?)').bind(r, JSON.stringify(pickOptions(sim, rng(r)))).run();

  const data = JSON.stringify(sim.snapshot());
  await env.DB.prepare('INSERT INTO world (id, data, anchor_real, anchor_minute, round) VALUES (1, ?, ?, ?, ?) ' +
    'ON CONFLICT (id) DO UPDATE SET data = excluded.data, anchor_real = excluded.anchor_real, anchor_minute = excluded.anchor_minute, round = excluded.round')
    .bind(data, anchorReal, anchorMinute, applied).run();
  return { data, anchorReal, anchorMinute };
}

// ---------- http ----------
async function sha256(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function cors(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = env.ALLOWED_ORIGIN.split(',').map(s => s.trim());
  return allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' }
    : {};
}

export default {
  async scheduled(_c: ScheduledController, env: Env) { await tick(env); },

  async fetch(req: Request, env: Env): Promise<Response> {
    const headers = { 'Content-Type': 'application/json', ...cors(req, env) };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const url = new URL(req.url);

    if (req.method === 'GET' && url.pathname === '/api/world') {
      let row = await env.DB.prepare('SELECT data, anchor_real, anchor_minute FROM world WHERE id = 1').first<WorldRow>();
      if (!row) { const w = await tick(env); row = { data: w.data, anchor_real: w.anchorReal, anchor_minute: w.anchorMinute, round: 0 }; }
      // the snapshot is stored as JSON already: splice it in instead of parsing it
      return new Response(`{"now":${Date.now()},"anchorReal":${row.anchor_real},"anchorMinute":${row.anchor_minute},"snapshot":${row.data}}`, { headers });
    }

    if (req.method === 'GET' && url.pathname === '/api/round') {
      const round = currentRound();
      return json({ round, options: await optionsFor(env.DB, round), tallies: await tallies(env.DB, round), endsAt: (round + 1) * ROUND_MS });
    }

    if (req.method === 'GET' && url.pathname === '/api/result') {
      const round = Number(url.searchParams.get('round'));
      if (!Number.isInteger(round) || round >= currentRound()) return json({ error: 'round not finished' }, 400);
      return json({ round, ...(await winner(env.DB, round)) });
    }

    if (req.method === 'POST' && url.pathname === '/api/vote') {
      let body: { round?: unknown; option?: unknown; voter?: unknown };
      try { body = await req.json(); } catch { return json({ error: 'invalid json' }, 400); }
      const round = currentRound();
      const { option, voter } = body;
      if (body.round !== round) return json({ error: 'round closed' }, 409);
      if (typeof option !== 'string' || !(await optionsFor(env.DB, round)).includes(option as Effect)) return json({ error: 'invalid option' }, 400);
      if (typeof voter !== 'string' || !/^[0-9a-f-]{36}$/.test(voter)) return json({ error: 'invalid voter' }, 400);
      const ip = await sha256(`${env.IP_SALT ?? 'the-island'}:${req.headers.get('CF-Connecting-IP') ?? 'local'}`);
      const existing = await env.DB.prepare('SELECT 1 FROM votes WHERE round = ? AND voter = ?').bind(round, voter).first();
      if (!existing) {
        const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE round = ? AND ip_hash = ?').bind(round, ip).first<{ n: number }>();
        if ((row?.n ?? 0) >= MAX_PER_IP) return json({ error: 'too many votes from this network' }, 429);
      }
      await env.DB.prepare('INSERT INTO votes (round, voter, option, ip_hash, created_at) VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT (round, voter) DO UPDATE SET option = excluded.option, created_at = excluded.created_at')
        .bind(round, voter, option, ip, Date.now()).run();
      return json({ round, tallies: await tallies(env.DB, round) });
    }

    // the game itself: hashed asset names never change, so browsers may cache them for good
    const file = req.method === 'GET' && site[url.pathname === '/' ? '/index.html' : url.pathname];
    if (file) return new Response(file[1], { headers: { 'Content-Type': file[0],
      'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' } });

    return json({ error: 'not found' }, 404);
  },
};
