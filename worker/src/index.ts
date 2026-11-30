// THE ISLAND: global voting API. Rounds follow real time, so every visitor sees the same question.
//   GET  /api/round            current round, its options, live tallies, when it ends
//   GET  /api/result?round=N   winner of a finished round
//   POST /api/vote             { round, option, voter }

export interface Env { DB: D1Database; ALLOWED_ORIGIN: string; IP_SALT?: string }

const ROUND_MS = 30 * 60 * 1000;
// Only the default handler may be exported from a Worker entry module.
// Must match the ids in sim/src/sim/votes.ts POOL.
const OPTIONS = ['shelter', 'workshop', 'dock', 'well', 'stone', 'newcomer', 'expand', 'explore_push',
  'crate', 'festival', 'storm', 'drought', 'sickness'] as const;
const PROGRESS = new Set(['shelter', 'workshop', 'dock', 'well', 'stone', 'newcomer', 'expand', 'explore_push']);
const MAX_PER_IP = 20; // per round: a household or classroom can vote, a script cannot flood

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Same three options for everyone in a round: one that moves the island forward plus two others. */
function optionsFor(round: number): string[] {
  const r = rng(round);
  const shuffled = [...OPTIONS].sort(() => r() - 0.5);
  const first = shuffled.find(o => PROGRESS.has(o))!;
  return [first, ...shuffled.filter(o => o !== first).slice(0, 2)];
}

const currentRound = (now = Date.now()) => Math.floor(now / ROUND_MS);

async function tallies(db: D1Database, round: number) {
  const { results } = await db.prepare('SELECT option, COUNT(*) AS n FROM votes WHERE round = ? GROUP BY option').bind(round).all<{ option: string; n: number }>();
  const out: Record<string, number> = {};
  for (const o of optionsFor(round)) out[o] = 0;
  for (const row of results) if (row.option in out) out[row.option] = row.n;
  return out;
}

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
  async fetch(req: Request, env: Env): Promise<Response> {
    const headers = { 'Content-Type': 'application/json', ...cors(req, env) };
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    const url = new URL(req.url);

    if (req.method === 'GET' && url.pathname === '/api/round') {
      const round = currentRound();
      return json({ round, options: optionsFor(round), tallies: await tallies(env.DB, round), endsAt: (round + 1) * ROUND_MS });
    }

    if (req.method === 'GET' && url.pathname === '/api/result') {
      const round = Number(url.searchParams.get('round'));
      if (!Number.isInteger(round) || round >= currentRound()) return json({ error: 'round not finished' }, 400);
      const t = await tallies(env.DB, round);
      // ties go to the option listed first, which is always a progress option
      const winner = optionsFor(round).reduce((best, o) => (t[o] > t[best] ? o : best));
      return json({ round, winner, tallies: t });
    }

    if (req.method === 'POST' && url.pathname === '/api/vote') {
      let body: { round?: unknown; option?: unknown; voter?: unknown };
      try { body = await req.json(); } catch { return json({ error: 'invalid json' }, 400); }
      const round = currentRound();
      const { option, voter } = body;
      if (body.round !== round) return json({ error: 'round closed' }, 409);
      if (typeof option !== 'string' || !optionsFor(round).includes(option)) return json({ error: 'invalid option' }, 400);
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

    return json({ error: 'not found' }, 404);
  },
};
