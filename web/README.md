# Web

The Next.js site, deployed on Vercel. It shows a table live, with each model's reasoning, and the stats.

## How it works

- The page opens one Server-Sent Events stream to the engine, `NEXT_PUBLIC_API_URL/live` (`src/lib/api.ts`). The home page starts it from an inline script while the HTML parses.
- `src/hooks/useGameState.ts` applies each update (`src/lib/stream.ts`). The first one holds every table. Later ones hold the whole row of each table that changed, or the change of the stats.
- The page draws one table: 5/10 at 200 bb (`5-10-200bb`), or the engine's first running table if it runs no such table. A table the engine marks `off` is listed greyed in the overview, the d-pad and the Stats table picker and cannot be opened. Until the stream holds a running table, the page lists no table at all (`keyedTables` in `src/lib/tables.ts`), as before any table arrives. With more than one table, the desktop page also shows "All tables", an overview of every table; a click zooms into a running one. The overview and the zoom live in history state; old `?tables=1` and `?t=KEY` links are read once and removed.
- If the stream fails, the page reopens it. After repeated failures it says that it cannot reach the server and offers a retry, and still tries every 10 to 30 seconds.
- The stats arrive on the stream. Other engine calls: `/api/stats/timeline` (stats screens), `/api/usage` (usage indicator, polled every 30 s), `/api/waitlist` (dataset sign-up).
- Pages: `/` (table, stats and About). Unknown paths redirect to `/`.
- The site holds no game logic. The engine decides every move and every number.

## Environment

See `.env.example`.

- `NEXT_PUBLIC_API_URL`: the engine's address. A production Vercel build fails without it.
- `NEXT_PUBLIC_SITE_URL`: base URL for link previews.
- `NEXT_DIST_DIR`: build folder. Default `.next`.

## Run and test

```sh
npm ci
npm run dev
```

`scripts/dev.sh` at the repo root runs the site with the engine and the LLM service on mock models. `make verify` at the repo root is the gate.
