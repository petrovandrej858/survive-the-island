import { useEffect, useState } from 'react';
import { GameCanvas, REEL_BOX } from './game/GameCanvas.tsx';
import { app } from './state.ts';
import { toggleSound } from './audio.ts';
import { Hud, Ticker } from './ui/Hud.tsx';
import { Sidebar } from './ui/Sidebar.tsx';
import { DevPanel } from './ui/DevPanel.tsx';

/** Re-render React from the shared sim state a few times a second. */
export function useTick(ms = 250) {
  const [, set] = useState(0);
  useEffect(() => { const id = setInterval(() => set(n => n + 1), ms); return () => clearInterval(id); }, [ms]);
}

export function App() {
  useTick();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'h' || e.key === 'H') app.hideUI = !app.hideUI;
      if (e.key === '`') app.dev = !app.dev;
      if (e.key === ' ' && app.dev) { app.sim.paused = !app.sim.paused; e.preventDefault(); }
      if (e.key === 'c' || e.key === 'C') app.cinematic = !app.cinematic;
      if (e.key === 'r' || e.key === 'R') toggleReel();
      if (e.key === 'Escape' && app.reel) toggleReel();
      if (e.key === 'm' || e.key === 'M') toggleSound();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  if (!app.ready) return (
    <div className="fixed inset-0 grid place-items-center bg-ink text-center">
      <div>
        <h1 className="font-pixel text-3xl text-bone">THE ISLAND</h1>
        <p className="mt-2 font-mono text-xs text-dim">{app.error || 'Sailing to the island…'}</p>
      </div>
    </div>
  );

  return (
    <>
      <GameCanvas />
      {app.reel ? <ReelOverlay /> : app.hideUI ? (
        <button aria-label="Show interface" onClick={() => (app.hideUI = false)}
          className="fixed right-0 top-0 z-10 h-12 w-12 opacity-0 focus:opacity-100" />
      ) : (
        <div className="pointer-events-none fixed inset-0 z-10 fade-in">
          <Hud />
          <Ticker />
          <Sidebar />
          {app.dev && <DevPanel />}
        </div>
      )}
    </>
  );
}

export function toggleReel() {
  app.reel = !app.reel;
  app.cinematic = app.reel; // recording a reel: let the camera do the work
}

/** In-frame title and caption for vertical video; text stays clear of the platform UI at top and bottom. */
function ReelOverlay() {
  const s = app.sim;
  const last = s.log.filter(l => l.kind !== 'info').at(-1);
  const shadow = { textShadow: '0 0.4cqw 0 rgb(0 0 0 / .45), 0 0 2cqw rgb(0 0 0 / .5)' };
  return (
    <div className="pointer-events-none z-10" style={REEL_BOX}>
      <div className="absolute inset-x-0 top-[9%] text-center" style={shadow}>
        <div className="font-pixel text-[9cqw] leading-none text-bone">THE ISLAND</div>
        <div className="mt-[1.5cqw] font-mono text-[3.6cqw] text-ember">DAY {s.day} · {s.clock} · {s.chars.length} ISLANDERS</div>
      </div>
      {last && (
        <div key={last.t + last.text} className="fade-in absolute inset-x-[7%] top-[66%] text-center font-sans text-[5.2cqw] font-semibold leading-tight text-white" style={shadow}>
          {last.text}
        </div>
      )}
      <button aria-label="Exit reel mode" onClick={toggleReel} className="pointer-events-auto absolute right-0 top-0 h-12 w-12 opacity-0 focus:opacity-100" />
    </div>
  );
}
