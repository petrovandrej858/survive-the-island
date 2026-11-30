# THE ISLAND — Phase 1 prototype

Five autonomous islanders on a procedurally generated isometric island. Served at the site root: `netlify.toml` publishes `world/`.

```
npm install
npm run dev      # local dev server
npm test         # headless sim check: runs 5 in-game days
npm run build    # type-check + build into ../world (commit that folder; Netlify publishes it as-is)
```

## Layout
- `src/sim/` — pure TypeScript simulation, no rendering. Runs in Node for tests.
  - `world.ts` island generation + BFS pathfinding
  - `characters.ts` the five islanders (traits, looks, goals)
  - `brain.ts` rule-based utility brain behind the `Brain` interface (swap in an LLM brain later; `memories` already recorded)
  - `simulation.ts` needs, actions, fog of war, events, log
  - `votes.ts` mock vote rounds (simulated tallies + your vote in localStorage); replace with a Worker + D1 source later
- `src/game/` — Phaser 3: procedurally drawn pixel textures, isometric renderer, day/night, weather, camera
- `src/ui/` — React + Tailwind: HUD, islanders/vote/log sidebar, dev panel
- `src/state.ts` — shared state read by Phaser every frame and by React 4x a second

## Controls
- Drag / wheel / pinch: move and zoom. Click an islander to inspect and follow.
- `?dev` in the URL or the `` ` `` key: dev panel (pause, 1/2/5/10x, events, resources, inspection).
- `C` cinematic camera, `H` hide interface (tap top-right corner on mobile to bring it back).

The dev panel is hidden, not protected: anyone can open it with `?dev`.
