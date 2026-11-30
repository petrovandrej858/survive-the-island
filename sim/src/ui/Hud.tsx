import { app } from '../state.ts';
import { sound, toggleSound } from '../audio.ts';
import { BUILDINGS } from '../sim/simulation.ts';

export function Hud() {
  const s = app.sim;
  const weather = s.hasEvent('storm') ? 'Storm' : s.hasEvent('drought') ? 'Drought' : s.hasEvent('festival') ? 'Festival' : s.isNight ? 'Clear night' : 'Clear';
  const building = s.buildings.find(b => b.progress > 0 && !b.built);
  const built = s.buildings.filter(b => b.built).map(b => BUILDINGS[b.kind].label);
  return (
    <div className="pointer-events-auto absolute left-4 top-4 flex max-w-[calc(100vw-2rem)] flex-col gap-2">
      <div className="panel px-4 py-3">
        <h1 className="font-pixel text-2xl leading-none tracking-wide text-bone">THE ISLAND</h1>
        <p className="mt-1 text-xs text-dim">A world built by AI, controlled by you.</p>
      </div>
      <div className="panel flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 font-mono text-xs">
        <span><span className="label">DAY </span><b className="text-bone">{s.day}</b></span>
        <span className="text-lg leading-none text-ember tabular-nums">{s.clock}</span>
        <span className="text-dim">{weather}</span>
        <span><span className="label">MAPPED </span>{Math.round(s.exploredPct * 100)}%</span>
        {s.paused && <span className="rounded bg-coral/20 px-1.5 text-coral">PAUSED</span>}
        {s.speed > 1 && <span className="text-lagoon">{s.speed}x</span>}
        <button onClick={toggleSound} aria-pressed={sound.on} className={`rounded border px-1.5 ${sound.on ? 'border-lagoon/50 text-lagoon' : 'border-line text-dim hover:text-bone'}`}>{sound.on ? 'SOUND ON' : 'SOUND OFF'}</button>
      </div>
      <div className="panel flex gap-4 px-4 py-2 font-mono text-xs">
        <Stock k="WOOD" v={s.stock.wood} c="text-ember" />
        <Stock k="FOOD" v={s.stock.food} c="text-coral" />
        <Stock k="TOOLS" v={s.stock.tools} c="text-lagoon" />
        {(s.unlocked.stone || s.stock.stone > 0) && <Stock k="STONE" v={s.stock.stone} c="text-bone" />}
        <Stock k="POP" v={s.chars.length} c="text-dusk" />
      </div>
      <div className="panel flex flex-wrap gap-x-3 px-4 py-2 font-mono text-xs">
        <span className="label">BUILT</span>
        <span className="text-bone/80">{built.length ? built.join(' · ') : 'nothing yet'}</span>
        {building && <span className="text-ember">{BUILDINGS[building.kind].label} {Math.min(99, Math.round((building.progress / BUILDINGS[building.kind].time) * 100))}%</span>}
      </div>
    </div>
  );
}

const Stock = ({ k, v, c }: { k: string; v: number | string; c: string }) =>
  <span><span className="label">{k} </span><b className={c}>{v}</b></span>;

const KIND: Record<string, string> = { event: 'text-ember', social: 'text-dusk', vote: 'text-lagoon', warn: 'text-coral', info: 'text-bone/70' };

/** Last few log lines over the map: readable in screen recordings. */
export function Ticker() {
  const items = app.sim.log.filter(l => l.kind !== 'info').slice(-3);
  return (
    <div className="absolute bottom-4 left-4 hidden max-w-md flex-col gap-1 md:flex">
      {items.map((l, i) => (
        <div key={l.t + l.text} className={`panel fade-in px-3 py-1.5 text-sm ${KIND[l.kind]}`} style={{ opacity: 0.55 + i * 0.22 }}>{l.text}</div>
      ))}
    </div>
  );
}

export { KIND };
