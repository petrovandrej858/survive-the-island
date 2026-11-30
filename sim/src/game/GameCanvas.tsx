import { useEffect, useRef } from 'react';
import Phaser from 'phaser';
import { IslandScene } from './IslandScene.ts';

export let game: Phaser.Game | null = null;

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
  return <div ref={ref} className="fixed inset-0" />;
}
