import { useEffect, useState } from 'react';
import { GameCanvas } from './game/GameCanvas.tsx';
import { app } from './state.ts';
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
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <GameCanvas />
      {app.hideUI ? (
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
