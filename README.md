# ChessTrainer

Browser app that imports your Lichess and Chess.com games, analyzes them with
Stockfish on your own device, and shows where you lose. Scope document:
https://claude.ai/artifact/D368otZs66Q7SpP9KKa2GV

## Run locally

Requires Node 20+.

```bash
npm install
npm run dev          # http://localhost:5173 (copies the engine files first)
```

- `http://localhost:5173/?demo` shows the UI with sample games, no network or engine.
- Without `?demo`, enter your usernames on the Connect screen and press **Sync games**.
  Analysis starts automatically and continues after a reload.

## Checks

```bash
npm run typecheck
npm test
npm run build && npm run preview
```

## Hosting

The multi-threaded engine needs these response headers on every page:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Without them the app falls back to the single-threaded engine (slower, still works).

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
