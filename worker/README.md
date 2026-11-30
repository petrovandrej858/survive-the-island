# THE ISLAND: server

Runs the one shared island and the global votes, and serves the game itself at https://the-island-votes.the-island-game.workers.dev (the built `../world` is bundled into the Worker by `scripts/site.mjs` on every `npm run deploy`).

A Cloudflare Worker + D1 database for real global votes. Rounds follow real time (30 minutes), so every visitor sees the same three options. Until this is deployed, the game uses simulated votes and says so.

## Endpoints
- `GET /api/world` returns the shared island's state plus the clock anchor browsers predict from. A cron trigger advances the island every minute (at most 360 game minutes per run), applies the closed vote round and prepares the next round's options from the island's state.
- `GET /api/round` returns the current round, its options, live tallies and the end time.
- `GET /api/result?round=N` returns the winner of a finished round. Ties go to the first option.
- `POST /api/vote` takes `{ round, option, voter }`. Sending it again with another option changes the vote.

## Abuse limits
- One vote per device per round. The device id is a random UUID in localStorage, so it is easy to reset.
- At most 20 votes per network (salted IP hash) per round. Raise `MAX_PER_IP` in `src/index.ts` if schools or events need more.
- No login. Votes can be gamed by someone determined. That is acceptable for a game, not for anything that matters.

## Deploy (needs your Cloudflare account)
```bash
cd worker
npm install
npx wrangler login
npx wrangler d1 create the-island-votes      # copy the database_id into wrangler.toml
npm run db:remote                             # create the table
npx wrangler secret put IP_SALT               # any random string
npm run deploy                                # prints https://the-island-votes.<you>.workers.dev
```
Then build the game against it and commit `world/`. Live server: https://the-island-votes.the-island-game.workers.dev
```bash
cd ../sim
VITE_VOTE_API=https://the-island-votes.<you>.workers.dev npm run build
```

## Local test
```bash
npm run db:local && npm run dev   # http://localhost:8787
```
