import { useEffect, useRef, useState } from 'react';
import { app } from '../state.ts';
import { game } from '../game/GameCanvas.tsx';
import { ALL_SEEDS } from '../sim/characters.ts';
import type { Character } from '../sim/types.ts';
import { KIND } from './Hud.tsx';

type Tab = 'islanders' | 'vote' | 'log';

export function Sidebar() {
  const [tab, setTab] = useState<Tab>('islanders');
  const [open, setOpen] = useState(innerWidth >= 768);
  const prev = useRef(app.selected);
  useEffect(() => {
    if (app.selected !== prev.current && app.selected) { setTab('islanders'); setOpen(true); }
    prev.current = app.selected;
  });
  return (
    <aside className="pointer-events-auto absolute inset-x-2 bottom-2 flex max-h-[52vh] flex-col md:inset-x-auto md:bottom-4 md:right-4 md:top-4 md:max-h-none md:w-[340px]">
      <div className="panel flex min-h-0 flex-1 flex-col overflow-hidden">
        <nav className="flex border-b border-line">
          {(['islanders', 'vote', 'log'] as Tab[]).map(t => (
            <button key={t} onClick={() => { setTab(t); setOpen(true); }}
              className={`flex-1 px-3 py-3 font-mono text-[11px] uppercase tracking-wider transition-colors ${tab === t && open ? 'text-bone shadow-[inset_0_-2px_0_var(--color-lagoon)]' : 'text-dim hover:text-bone'}`}>
              {t}
            </button>
          ))}
          <button onClick={() => setOpen(o => !o)} aria-label={open ? 'Collapse panel' : 'Expand panel'} className="px-3 text-dim md:hidden">{open ? '▾' : '▴'}</button>
        </nav>
        {open && (
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-3">
            {tab === 'islanders' && <Islanders />}
            {tab === 'vote' && <Vote />}
            {tab === 'log' && <Log />}
          </div>
        )}
      </div>
    </aside>
  );
}

// ---------- islanders ----------
const portraitCache: Record<string, string> = {};
function Portrait({ id, size = 36 }: { id: string; size?: number }) {
  if (!portraitCache[id] && game?.textures.exists(`c_${id}_0`)) {
    portraitCache[id] = (game.textures.get(`c_${id}_0`).getSourceImage() as HTMLCanvasElement).toDataURL();
  }
  const shirt = ALL_SEEDS.find(s => s.id === id)!.look.shirt;
  return (
    <div className="grid shrink-0 place-items-center rounded-lg" style={{ width: size, height: size, background: `${shirt}26`, boxShadow: `inset 0 0 0 1px ${shirt}55` }}>
      {portraitCache[id] && <img src={portraitCache[id]} alt="" style={{ width: size * 0.6, imageRendering: 'pixelated' }} />}
    </div>
  );
}

function Bar({ label, v, color, invert }: { label: string; v: number; color: string; invert?: boolean }) {
  const bad = invert ? v > 70 : v < 30;
  return (
    <div className="grid grid-cols-[52px_1fr_26px] items-center gap-2">
      <span className="label">{label}</span>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/8">
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${v}%`, background: color }} />
      </div>
      <span className={`text-right font-mono text-[10px] tabular-nums ${bad ? 'text-coral' : 'text-dim'}`}>{Math.round(v)}</span>
    </div>
  );
}

function Islanders() {
  const sel = app.sim.chars.find(c => c.id === app.selected);
  if (sel) return <Detail c={sel} />;
  return (
    <ul className="flex flex-col gap-1.5">
      {app.sim.chars.map(c => (
        <li key={c.id}>
          <button onClick={() => { app.selected = c.id; app.follow = true; }}
            className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-white/5">
            <Portrait id={c.id} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-pixel text-base">{c.name}</span>
                <span className="label">{c.role.toUpperCase()}</span>
              </div>
              <div className="truncate text-xs text-dim">{c.activity}</div>
              <div className="mt-1 flex gap-1">
                {([['health', '#ef6f6c'], ['energy', '#5fe0cf'], ['morale', '#a99cf0']] as const).map(([k, col]) => (
                  <div key={k} className="h-1 flex-1 rounded-full bg-white/8"><div className="h-full rounded-full" style={{ width: `${c.needs[k]}%`, background: col }} /></div>
                ))}
                <div className="h-1 flex-1 rounded-full bg-white/8"><div className="h-full rounded-full" style={{ width: `${100 - c.needs.hunger}%`, background: '#f2b56b' }} /></div>
              </div>
            </div>
          </button>
        </li>
      ))}
      <p className="mt-2 px-2 text-[11px] text-dim">Tap an islander on the map or here to follow them.</p>
    </ul>
  );
}

function Detail({ c }: { c: Character }) {
  const name = (id: string) => app.sim.chars.find(x => x.id === id)?.name;
  return (
    <div className="fade-in flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <Portrait id={c.id} size={52} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2"><span className="font-pixel text-xl">{c.name}</span><span className="label">{c.role.toUpperCase()}</span></div>
          <p className="text-xs leading-snug text-dim">{c.personality}</p>
        </div>
        <button onClick={() => { app.selected = null; app.follow = false; }} aria-label="Close" className="-mr-1 -mt-1 h-8 w-8 rounded-lg text-dim hover:bg-white/5 hover:text-bone">×</button>
      </div>
      <div className="rounded-xl bg-white/[.03] px-3 py-2">
        <div className="label">NOW</div>
        <div className="text-sm">{c.activity}</div>
        {c.plan && <div className="text-[11px] text-dim">because: {c.plan.reason}</div>}
      </div>
      <div className="flex flex-col gap-1.5">
        <Bar label="HEALTH" v={c.needs.health} color="#ef6f6c" />
        <Bar label="HUNGER" v={c.needs.hunger} color="#f2b56b" invert />
        <Bar label="ENERGY" v={c.needs.energy} color="#5fe0cf" />
        <Bar label="MORALE" v={c.needs.morale} color="#a99cf0" />
      </div>
      <div className="flex gap-4 font-mono text-xs">
        <span><span className="label">CARRYING </span>{c.inventory.wood} wood · {c.inventory.food} food</span>
      </div>
      <Section title="TRAITS">
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(c.traits).map(([k, v]) => (
            <span key={k} className="rounded-full border border-line px-2 py-0.5 text-[11px] text-dim">{k} <b className="text-bone">{Math.round(v * 10)}</b></span>
          ))}
        </div>
      </Section>
      <Section title="RELATIONSHIPS">
        {Object.entries(c.relationships).sort((a, b) => b[1] - a[1]).map(([id, v]) => (
          <div key={id} className="grid grid-cols-[52px_1fr_26px] items-center gap-2 text-xs">
            <span>{name(id)}</span>
            <div className="relative h-1.5 rounded-full bg-white/8"><div className="absolute inset-y-0 left-1/2 rounded-full" style={{ width: `${Math.abs(v) / 2}%`, transform: v < 0 ? 'translateX(-100%)' : undefined, background: v < 0 ? '#ef6f6c' : '#5fe0cf' }} /></div>
            <span className="text-right font-mono text-[10px] text-dim">{v}</span>
          </div>
        ))}
      </Section>
      <Section title="GOALS">
        <ul className="list-inside list-disc text-xs text-bone/80">{c.goals.map(g => <li key={g}>{g}</li>)}</ul>
      </Section>
      <Section title="MEMORIES">
        <ul className="flex flex-col gap-1 text-[11px] text-dim">{c.memories.slice(-5).reverse().map((m, i) => <li key={i}>{m}</li>)}</ul>
      </Section>
      <button onClick={() => (app.follow = !app.follow)} className="rounded-xl border border-line py-2 text-xs text-dim hover:text-bone">
        {app.follow ? 'Stop following' : 'Follow with camera'}
      </button>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) =>
  <div className="flex flex-col gap-1.5"><div className="label">{title}</div>{children}</div>;

// ---------- vote ----------
function Vote() {
  const v = app.votes, r = v.round, mine = v.mine[v.roundKey];
  const left = v.live ? Math.max(0, (v.endsAt - Date.now()) / 60000) : 1440 - (app.sim.minutes % 1440);
  if (v.live && !r.options.length) return <p className="text-xs text-dim">Connecting to the vote…</p>;
  return (
    <div className="flex flex-col gap-3">
      {v.live ? (
        <div className="rounded-lg border border-lagoon/30 bg-lagoon/10 px-3 py-2 text-[11px] leading-snug text-lagoon">
          Live: everyone visiting the island votes on the same question. One vote per device; you can change it until the round closes.
        </div>
      ) : (
        <div className="rounded-lg border border-ember/30 bg-ember/10 px-3 py-2 text-[11px] leading-snug text-ember">
          Prototype: other votes are simulated, not real visitors. Your vote is saved on this device only.
        </div>
      )}
      <div>
        <div className="label">CLOSES IN {Math.floor(left / 60)}H {Math.floor(left % 60)}M {v.live ? '(REAL TIME)' : '(IN-GAME)'}</div>
        <h2 className="mt-1 font-pixel text-lg leading-tight">{r.question}</h2>
      </div>
      {r.options.map(o => {
        const pct = v.total ? (v.count(o.id) / v.total) * 100 : 0;
        const picked = mine === o.id;
        return (
          <button key={o.id} onClick={() => v.vote(o.id)} aria-pressed={picked}
            className={`relative overflow-hidden rounded-xl border p-3 text-left transition-colors ${picked ? 'border-lagoon/70' : 'border-line hover:border-white/20'}`}>
            <div className="absolute inset-y-0 left-0 bg-lagoon/10 transition-[width] duration-500" style={{ width: `${pct}%` }} />
            <div className="relative flex items-baseline justify-between gap-2">
              <span className="font-medium">{o.label}{picked && <span className="ml-2 font-mono text-[10px] text-lagoon">YOUR VOTE</span>}</span>
              <span className="font-mono text-xs tabular-nums text-dim">{Math.round(pct)}%</span>
            </div>
            <p className="relative mt-0.5 text-xs text-dim">{o.desc}</p>
          </button>
        );
      })}
      <div className="label">{v.total} {v.live ? 'VOTES' : 'SIMULATED VOTES'}</div>
      {v.results.length > 0 && (
        <div className="flex flex-col gap-1">
          <div className="label">PAST RESULTS</div>
          {v.results.slice(0, 4).map((x, i) => <div key={i} className="text-xs text-dim">{x.round} <span className="text-bone">{x.winner}</span></div>)}
        </div>
      )}
    </div>
  );
}

// ---------- log ----------
function Log() {
  return (
    <ol className="flex flex-col-reverse gap-2">
      {app.sim.log.map((l, i) => (
        <li key={i} className="grid grid-cols-[64px_1fr] gap-2 text-xs">
          <span className="font-mono text-[10px] text-dim tabular-nums">D{Math.floor(l.t / 1440) + 1} {String(Math.floor((l.t / 60) % 24)).padStart(2, '0')}:{String(Math.floor(l.t % 60)).padStart(2, '0')}</span>
          <span className={KIND[l.kind]}>{l.text}</span>
        </li>
      ))}
    </ol>
  );
}
