# ChessTrainer — rules for every agent

Browser app: imports a player's Lichess and Chess.com games, analyzes them with
Stockfish **on the user's device**, finds weak points, trains openings, and plays
a bot that steers toward those weak points. Spec: see `docs/SPEC.md`.

## Stack
React 19 + TypeScript (strict) + Vite. chess.js for rules/PGN. Dexie (IndexedDB)
for storage. Stockfish.js (npm `stockfish`) in a Web Worker. react-chessboard (MIT)
for the board — do NOT add chessground (GPL). Vitest + Testing Library + fake-indexeddb.

## Hard rules
- `src/core/*` (types, constants, contracts) is owned by the lead. Do not edit it.
  If you need a change, stop and describe it in your final report.
- Stay inside your module folder. Ownership:
  - `src/import/`, `src/storage/` → Agent A
  - `src/engine/` → Agent B
  - `src/ui/` → Agent C
  - `src/app/` (wiring) → lead
- Code against the interfaces in `src/core/contracts.ts`, never against another
  module's internals.
- Never use evaluations computed by Lichess. All evaluation runs locally.
- No network calls in tests. Use fixtures in `<module>/__fixtures__/`.
- No new runtime dependency without stating why in your report.
- Every module ships tests. `npm run typecheck` and `npm test` must pass.

## Style
- Named exports, no default exports (except where a library requires one).
- Small pure functions; side effects at the edges.
- Comments explain *why*, not *what*.
- Time in epoch ms (`number`). Evaluations are from White's point of view.

## Commands
- `npm run dev` — dev server (sends COOP/COEP headers)
- `npm run typecheck` / `npm test` / `npm run build`
