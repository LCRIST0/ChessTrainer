# ChessTrainer

Browser app that imports your Lichess and Chess.com games, analyzes them with
Stockfish on your own device, and shows where you lose. Scope document:
https://claude.ai/artifact/D368otZs66Q7SpP9KKa2GV

## Run it (Windows)

Double-click **`ChessTrainer.bat`**. The first run installs dependencies; after
that it builds the app, starts it at http://localhost:5173 and opens your browser.
Keep the window open while you use the app; close it to stop.

Shortcut: right-click `ChessTrainer.bat` → **Send to** → **Desktop (create shortcut)**.

Same thing from a terminal on any OS: `npm install` once, then `npm run app`.

**Keep port 5173.** Your games are stored in the browser per address
(`localhost:5173`). A different port shows an empty app until you sync again.

## Develop

```bash
npm install
npm run dev          # http://localhost:5173 with hot reload (copies the engine files first)
```

- `http://localhost:5173/?demo` shows the UI with sample games, no network or engine.
- `npm run dev` and `ChessTrainer.bat` use the same port, so run one at a time.

## Checks

```bash
npm run typecheck
npm test
npm run build && npm run preview
```

## Hosting

Static site: `npm run build` → `dist/`. Config for three hosts is in the repo:

| Host | Config | Setup |
| --- | --- | --- |
| Netlify | `netlify.toml`, `public/_headers`, `public/_redirects` | Import the GitHub repo; settings are read from `netlify.toml` |
| Cloudflare Pages | `public/_headers`, `public/_redirects` | Build command `npm run build`, output `dist`, env `NODE_VERSION=22` |
| Vercel | `vercel.json` | Import the GitHub repo; framework preset Vite |

Every response must carry these headers, or the app falls back to the slower
single-threaded engine:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Check after deploying: open the site, then **Log** → the `app.start` entry shows
`crossOriginIsolated: true`, and `engine.starting` shows the threaded build.

## Layout

| Folder | Owner | Content |
| --- | --- | --- |
| `src/core` | lead | Shared types, product constants, module contracts |
| `src/import`, `src/storage` | Agent A | Lichess/Chess.com import, opening names, IndexedDB |
| `src/engine` | Agent B | Stockfish worker, two-pass analyzer, persistent queue |
| `src/ui` | Agent C | Connect, Games, Review screens |
| `src/app` | lead | Wiring of the real modules |

## License note

Stockfish is GPL-3.0. Check the licensing implications before a public release.
