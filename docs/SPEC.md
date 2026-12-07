# ChessTrainer spec (summary)

Full scope document: https://claude.ai/artifact/D368otZs66Q7SpP9KKa2GV

## Product loop
1. Import — Lichess (`GET /api/games/user/{username}`, NDJSON, incremental with `since`)
   and Chess.com (`/pub/player/{username}/games/archives`, then monthly PGN). Every game
   goes to the archive.
2. Analyze — Stockfish on the device. Analyzed window: last 90 days, max 100 eligible games
   total, newest first. Eligible = both players rated; the player's rating in that game is at
   least 50% of their current rating in the same site + time control (current = rating in the
   newest game of that pool); and the two players were less than 600 points apart. Two passes: shallow (depth 10) on every position, deep (depth 14) only
   on the player's own swings outside known theory. Lichess evals ignored.
3. Diagnose — score by opening/color, where theory ends, first serious mistake (move +
   phase), clock pressure. < 30 games = low confidence; a pattern needs ≥ 3 occurrences.
4. Train — repertoire trees, move-by-move drills, spaced repetition.
5. Play — Challenge Mode: Maia at the user's rating from move 1, steering toward weak
   spots; finished games re-enter the loop.

## Window rules
- Fewer than 100 eligible games in 90 days → use what exists.
- Moves up to the matched opening's ply are theory: never labeled a mistake.
- Queued games that leave the window are removed from the queue (on sync and at startup).
- A game leaving the window drops per-move evals and keeps its summary.
- Every game carries a time-class tag; filtering happens at view time.

## Sprint 1 (Phases 0–1)
Import + storage (Agent A), engine + queue (Agent B), app shell + game review (Agent C),
integration (lead).
