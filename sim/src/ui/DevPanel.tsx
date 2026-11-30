import { app, resetWorld } from '../state.ts';
import { toggleReel } from '../App.tsx';

const Btn = ({ on, children, onClick }: { on?: boolean; children: React.ReactNode; onClick: () => void }) => (
  <button onClick={onClick} className={`rounded-lg border px-2.5 py-1.5 font-mono text-[11px] transition-colors ${on ? 'border-lagoon/60 bg-lagoon/15 text-lagoon' : 'border-line text-bone/80 hover:border-white/25'}`}>{children}</button>
);

/** Private dev panel: open with ?dev in the URL or the ` key. Client-side only, not a security boundary. */
export function DevPanel() {
  const s = app.sim;
  const sel = s.chars.find(c => c.id === app.selected);
  return (
    <div className="panel pointer-events-auto absolute left-4 top-[228px] flex w-[300px] max-w-[calc(100vw-2rem)] flex-col gap-3 p-3 md:top-auto md:bottom-32">
      <div className="flex items-center justify-between"><span className="label">DEV · PRIVATE</span><button onClick={() => (app.dev = false)} className="text-dim" aria-label="Close dev panel">×</button></div>
      {app.shared ? (
        <p className="text-[11px] leading-snug text-dim">Shared island: only community votes change it, so speed and event controls are off. Open <a className="text-lagoon underline" href="?local&dev">?local&amp;dev</a> for a private sandbox.</p>
      ) : (<>
      <Row label="SIM">
        <Btn on={s.paused} onClick={() => (s.paused = !s.paused)}>{s.paused ? 'Resume' : 'Pause'}</Btn>
        {[1, 2, 5, 10].map(x => <Btn key={x} on={s.speed === x} onClick={() => (s.speed = x)}>{x}x</Btn>)}
      </Row>
      <Row label="EVENTS">
        <Btn onClick={() => s.trigger('storm')}>Storm</Btn>
        <Btn onClick={() => s.trigger('crate')}>Crate</Btn>
        <Btn onClick={() => s.trigger('festival')}>Festival</Btn>
        <Btn onClick={() => s.trigger('explore_push')}>Explore</Btn>
        <Btn onClick={() => s.trigger('drought')}>Drought</Btn>
        <Btn onClick={() => s.trigger('sickness')}>Fever</Btn>
        <Btn onClick={() => s.trigger('newcomer')}>Newcomer</Btn>
        <Btn onClick={() => s.trigger('expand')}>Expand</Btn>
        <Btn onClick={() => s.trigger('stone')}>Unlock stone</Btn>
        <Btn onClick={() => s.buildings.forEach(b => b.wanted || s.trigger(b.kind))}>Plan all buildings</Btn>
        <Btn onClick={() => app.votes.resolve()}>Close vote</Btn>
        <Btn onClick={() => confirm('Delete this island and start over?') && resetWorld()}>New island</Btn>
        <Btn onClick={() => (s.minutes += 360)}>+6h</Btn>
      </Row>
      <Row label="RESOURCES">
        <Btn onClick={() => (s.stock.wood += 10)}>+10 wood</Btn>
        <Btn onClick={() => (s.stock.food += 10)}>+10 food</Btn>
        <Btn onClick={() => (s.stock.stone += 10)}>+10 stone</Btn>
        <Btn onClick={() => { s.stock.food = 0; s.stock.wood = 0; s.stock.stone = 0; }}>Empty camp</Btn>
        <Btn onClick={() => s.chars.forEach(c => Object.assign(c.needs, { health: 100, hunger: 0, energy: 100, morale: 80 }))}>Refill needs</Btn>
      </Row>
      </>)}
      {sel && (
        <div className="rounded-lg bg-white/[.03] p-2 font-mono text-[10px] leading-relaxed text-dim">
          {sel.name} @ {sel.pos.x.toFixed(1)},{sel.pos.y.toFixed(1)} · plan {sel.plan?.action ?? 'none'}/{sel.plan?.phase} · path {sel.plan?.path.length ?? 0} · work {sel.plan?.workLeft.toFixed(0)}
        </div>
      )}
      <Row label="RECORDING">
        <Btn on={app.cinematic} onClick={() => (app.cinematic = !app.cinematic)}>Cinematic (C)</Btn>
        <Btn onClick={() => (app.hideUI = true)}>Hide UI (H)</Btn>
        <Btn on={app.reel} onClick={toggleReel}>Reel 9:16 (R)</Btn>
      </Row>
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-1.5"><span className="label">{label}</span><div className="flex flex-wrap gap-1.5">{children}</div></div>
);
