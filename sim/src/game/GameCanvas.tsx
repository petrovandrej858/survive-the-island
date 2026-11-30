import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import { IslandScene } from './IslandScene.ts';
import { app } from '../state.ts';

export let game: Phaser.Game | null = null;

/** 9:16 frame for vertical video, as large as the window allows. */
export const REEL_BOX: React.CSSProperties = {
  position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
  width: 'min(100vw, 100vh * 9 / 16)', height: 'min(100vh, 100vw * 16 / 9)', containerType: 'size',
};

export function GameCanvas() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    game = new Phaser.Game({
      type: Phaser.WEBGL, parent: ref.current!, pixelArt: true, roundPixels: false,
      scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' },
      backgroundColor: '#0b3a4a', scene: [IslandScene],
    });
    return () => { game?.destroy(true); game = null; };
  }, []);
  // Phaser re-measures its parent on window resize; the frame changed size without one
  useEffect(() => { requestAnimationFrame(() => dispatchEvent(new Event('resize'))); }, [app.reel]);
  return (
    <div className="fixed inset-0" style={{ background: app.reel ? '#000' : undefined }}>
      <div ref={ref} className={app.reel ? '' : 'fixed inset-0'} style={app.reel ? REEL_BOX : undefined} />
    </div>
  );
}
