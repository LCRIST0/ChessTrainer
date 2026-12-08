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
  - `src/import/`, `src/storage/`, `src/stats/`, `src/discovery/`, `src/guides/` (code) → Agent A
  - `src/engine/`, `src/trainer/` → Agent B
  - `src/ui/` → Agent C
  - `src/app/` (wiring), `src/log/` (logging), `src/guides/data/` (guide content) → lead
- Code against the interfaces in `src/core/contracts.ts`, never against another
  module's internals.
- Never use evaluations computed by Lichess. All evaluation runs locally.
- No network calls in tests. Use fixtures in `<module>/__fixtures__/`.
- No new runtime dependency without stating why in your report.
- Dexie schema changes: add a new `version(n)` with only the changed stores; never
  edit an existing version (users have data in it).
- Every module ships tests. `npm run typecheck` and `npm test` must pass.

## Logging (required)
Every module logs through `getLogger(scope)` from `@/log` (any module may import it,
the UI included). Never call `console.*` directly. Scopes: see `LogScope` in
`src/core/types.ts`.

- **event**: stable, dot-separated, snake_case: `http.response`, `queue.game_done`.
- **message**: one readable sentence a user could understand.
- **data**: small JSON-safe facts: ids, counts, `ms` durations, URLs, HTTP status,
  attempt numbers. Never whole games, PGNs or eval arrays.
- **Levels**:
  - `debug`: per-step detail (each request, each ply batch)
  - `info`: milestones (sync started/finished, game analyzed, engine ready)
  - `warn`: recovered problems (retry, skipped game, fallback)
  - `error`: a failure the user sees or a lost result. Pass the caught error as the
    4th argument so name, message, stack, status and cause are kept.
- Use `log.time(event, message, data)` for anything with a duration.
- In tests: call `resetLogging()` BEFORE `configureLogging({ sinks: [memory] })`
  (entries logged before configuration are buffered and would leak into your sink),
  and again in `afterEach`. Assert on important log events.

## Style
- Named exports, no default exports (except where a library requires one).
- Small pure functions; side effects at the edges.
- Comments explain *why*, not *what*.
- Time in epoch ms (`number`). Evaluations are from White's point of view.

## Commands
- `npm run dev` — dev server (sends COOP/COEP headers)
- `npm run typecheck` / `npm test` / `npm run build`
