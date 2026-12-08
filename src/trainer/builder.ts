// Builds and edits repertoire trees. Works only through RepertoireStore,
// ExplorerClient and Engine, so storage and network live elsewhere.

import { DEEP_DEPTH, LABEL_THRESHOLDS, REPERTOIRE_COVERAGE, REPERTOIRE_MAX_MOVES } from '@/core/constants';
import type {
  BuildOptions,
  DetectedLine,
  Engine,
  ExplorerClient,
  ExplorerMove,
  ExplorerResult,
  RepertoireBuilder,
  RepertoireStore,
} from '@/core/contracts';
import type { Color, MoveOrigin, Repertoire, RepertoireEdge, RepertoireSource } from '@/core/types';
import { getLogger } from '@/log';
import { abortError, isAbortError, throwIfAborted } from '@/engine/abort';
import { winProbFor } from '@/engine/winProb';
import {
  deriveCards,
  describeLine,
  edgeFromPlayed,
  edgeId,
  edgesFromSanLine,
  edgesOnlyReachableThrough,
  epdFromFen,
  indexByFrom,
  playMove,
  playUci,
  repertoireIdOf,
  sideToMove,
  startEpd,
  walkTree,
  type TreeNode,
} from './tree';

const log = getLogger('app');

/** Explorer positions with fewer games than this are too rare to learn replies for. */
export const EXPLORER_MIN_GAMES = 20;
/** Opponent replies below this share of the position's games are never added. */
export const MIN_REPLY_SHARE = 0.01;
/** Hard cap on explorer requests per extend() call (rate limits, runaway trees). */
export const MAX_EXPLORER_CALLS = 200;

export interface RepertoireBuilderDeps {
  store: RepertoireStore;
  explorer: ExplorerClient;
  /** Used at DEEP_DEPTH to vet candidate user moves. Can share the analysis engine: calls are serialized. */
  engine: Engine;
  now?: () => number;
  /** Repertoire id factory; ids must not contain ':'. */
  newId?: () => string;
}

function defaultId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return `rep-${c.randomUUID()}`;
  return `rep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Score (0..1) of a move for the given color, from explorer results. */
function scoreFor(m: Pick<ExplorerMove, 'white' | 'draws' | 'black' | 'games'>, color: Color): number {
  if (m.games <= 0) return 0;
  const wins = color === 'white' ? m.white : m.black;
  return (wins + 0.5 * m.draws) / m.games;
}

/**
 * The explorer move a user should play here: among moves scoring at least the
 * position's average for the user, the most played one. Undefined if none.
 */
export function pickExplorerCandidate(result: ExplorerResult, color: Color): ExplorerMove | undefined {
  const moves = result.moves.filter((m) => m.games > 0);
  const games = moves.reduce((s, m) => s + m.games, 0);
  if (games === 0) return undefined;
  const points = moves.reduce((s, m) => s + scoreFor(m, color) * m.games, 0);
  const average = points / games;
  // Tiny epsilon: a single-move position must qualify despite float rounding.
  return [...moves].sort((a, b) => b.games - a.games).find((m) => scoreFor(m, color) >= average - 1e-9);
}

/**
 * Opponent replies to add, most played first, until the replies in the tree
 * (existing + added) cover `coverage` of the position's games.
 */
export function pickOpponentReplies(
  result: ExplorerResult,
  existingUcis: ReadonlySet<string>,
  coverage: number,
): { move: ExplorerMove; share: number }[] {
  const total = result.totalGames > 0 ? result.totalGames : result.moves.reduce((s, m) => s + m.games, 0);
  if (total < EXPLORER_MIN_GAMES) return [];
  const sorted = [...result.moves].sort((a, b) => b.games - a.games);
  let covered = sorted.filter((m) => existingUcis.has(m.uci)).reduce((s, m) => s + m.games / total, 0);
  const picked: { move: ExplorerMove; share: number }[] = [];
  for (const move of sorted) {
    if (covered >= coverage) break;
    const share = move.games / total;
    if (share < MIN_REPLY_SHARE) break;
    if (existingUcis.has(move.uci)) continue;
    picked.push({ move, share });
    covered += share;
  }
  return picked;
}

/**
 * The user wants to learn the opening, not their habits: each user move the
 * engine flagged becomes the engine's better move. What the old move led to no
 * longer fits the new position, so that subtree goes (transpositions reachable
 * another way stay). Shallowest first, so a deeper flag inside a dropped
 * subtree is simply gone.
 */
export function replaceFlaggedMoves(
  rep: Pick<Repertoire, 'id' | 'color'>,
  detected: RepertoireEdge[],
): { edges: RepertoireEdge[]; replaced: number } {
  let edges = [...detected];
  let replaced = 0;
  const flagged = detected.filter((e) => e.side === 'user' && e.engineWarning).sort((a, b) => a.ply - b.ply);
  for (const old of flagged) {
    if (!edges.some((e) => e.id === old.id)) continue;
    const warning = old.engineWarning!;
    const better = playMove(old.fromFen, warning.betterSan);
    if (!better || better.uci === old.uci) {
      log.warn('trainer.flagged_kept', `Kept ${old.san}: the engine's suggestion ${warning.betterSan} could not be played there.`, {
        repertoireId: rep.id,
        ply: old.ply,
      });
      continue;
    }
    const gone = new Set(edgesOnlyReachableThrough(edges, old.id));
    const edge = edgeFromPlayed(rep.id, rep.color, better, 'engine', old.ply);
    edge.replacedFrom = { san: old.san, winProbLoss: warning.winProbLoss };
    edges = [...edges.filter((e) => !gone.has(e.id)), edge];
    replaced++;
  }
  return { edges, replaced };
}

export function createRepertoireBuilder(deps: RepertoireBuilderDeps): RepertoireBuilder {
  const { store, explorer, engine } = deps;
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? defaultId;

  async function requireRepertoire(id: string): Promise<Repertoire> {
    const rep = await store.getRepertoire(id);
    if (!rep) throw new Error('This repertoire no longer exists.');
    return rep;
  }

  /** Brings cards in line with the edges and drops uncovered replies the tree now covers. */
  async function syncCards(rep: Repertoire, edges: RepertoireEdge[]): Promise<{ added: number; removed: number }> {
    const existing = await store.listCards({ repertoireId: rep.id });
    const { put, remove } = deriveCards(rep, edges, existing, now());
    if (put.length > 0) await store.putCards(put);
    if (remove.length > 0) await store.deleteCards(remove);

    const covered = new Set(edges.filter((e) => e.side === 'opponent').map((e) => `${e.fromEpd}:${e.san}`));
    const uncovered = await store.listUncovered(rep.id);
    const nowCovered = uncovered.filter((u) => covered.has(`${u.fromEpd}:${u.san}`)).map((u) => u.id);
    if (nowCovered.length > 0) await store.deleteUncovered(nowCovered);

    const existingIds = new Set(existing.map((c) => c.id));
    return { added: put.filter((c) => !existingIds.has(c.id)).length, removed: remove.length };
  }

  async function touch(rep: Repertoire): Promise<void> {
    await store.saveRepertoire({ ...rep, updatedAt: now() });
  }

  function findNode(edges: RepertoireEdge[], fromFen: string): TreeNode {
    const node = walkTree(edges).get(epdFromFen(fromFen));
    if (!node) throw new Error('That position is not part of this repertoire.');
    return node;
  }

  async function findEdge(id: string): Promise<{ rep: Repertoire; edges: RepertoireEdge[]; edge: RepertoireEdge }> {
    const rep = await requireRepertoire(repertoireIdOf(id));
    const edges = await store.listEdges(rep.id);
    const edge = edges.find((e) => e.id === id);
    if (!edge) throw new Error('That move is no longer in the repertoire.');
    return { rep, edges, edge };
  }

  async function createFromDetected(line: DetectedLine, name?: string): Promise<Repertoire> {
    const t = now();
    const rep: Repertoire = {
      id: newId(),
      name: name ?? line.name ?? `${line.family} as ${line.color}`,
      color: line.color,
      startSan: [],
      source: 'detected',
      createdAt: t,
      updatedAt: t,
    };
    const detected: RepertoireEdge[] = line.edges.map((e) => ({
      ...e,
      id: edgeId(rep.id, e.fromEpd, e.uci),
      repertoireId: rep.id,
    }));
    const { edges, replaced } = replaceFlaggedMoves(rep, detected);
    await store.saveRepertoire(rep);
    if (edges.length > 0) await store.putEdges(edges);
    const cards = await syncCards(rep, edges);
    if (replaced > 0) {
      log.info('trainer.flagged_replaced', `Replaced ${replaced} of your moves that the engine flagged with its better move.`, {
        repertoireId: rep.id,
        count: replaced,
      });
    }
    log.info('trainer.repertoire_created', `Created the repertoire "${rep.name}" from your games.`, {
      repertoireId: rep.id,
      source: rep.source,
      edges: edges.length,
      cards: cards.added,
    });
    return rep;
  }

  async function createFromOpening(input: {
    name: string;
    color: Color;
    startSan: string[];
    source: RepertoireSource;
  }): Promise<Repertoire> {
    const t = now();
    const rep: Repertoire = {
      id: newId(),
      name: input.name,
      color: input.color,
      startSan: [...input.startSan],
      source: input.source,
      createdAt: t,
      updatedAt: t,
    };
    // Throws before anything is saved if the line is illegal.
    const origin: MoveOrigin = input.source === 'custom' ? 'manual' : 'catalog';
    const edges = edgesFromSanLine(rep.id, rep.color, rep.startSan, origin);
    await store.saveRepertoire(rep);
    if (edges.length > 0) await store.putEdges(edges);
    const cards = await syncCards(rep, edges);
    log.info('trainer.repertoire_created', `Created the repertoire "${rep.name}".`, {
      repertoireId: rep.id,
      source: rep.source,
      edges: edges.length,
      cards: cards.added,
    });
    return rep;
  }

  async function extend(repertoireId: string, opts: BuildOptions): Promise<{ added: number; explorerCalls: number }> {
    const rep = await requireRepertoire(repertoireId);
    const maxPlies = (opts.maxMoves ?? REPERTOIRE_MAX_MOVES) * 2;
    const coverage = opts.coverage ?? REPERTOIRE_COVERAGE;
    const { signal } = opts;
    const done = log.time('trainer.extend_done', `Extended the repertoire "${rep.name}".`, { repertoireId });

    const edges = await store.listEdges(rep.id);
    const byFrom = indexByFrom(edges);
    const added: RepertoireEdge[] = [];
    let explorerCalls = 0;
    let engineReady = false;
    let processed = 0;

    const addEdge = (e: RepertoireEdge) => {
      added.push(e);
      const list = byFrom.get(e.fromEpd);
      if (list) list.push(e);
      else byFrom.set(e.fromEpd, [e]);
    };

    class ExplorerLimit extends Error {}

    const ask = async (node: TreeNode): Promise<ExplorerResult> => {
      if (explorerCalls >= MAX_EXPLORER_CALLS) throw new ExplorerLimit();
      explorerCalls++;
      const result = await explorer.query(
        { fen: node.fen, rating: opts.rating, ...(opts.timeClass ? { timeClass: opts.timeClass } : {}) },
        signal,
      );
      log.debug('trainer.explorer_answer', `The explorer knows ${result.totalGames} games after ${describeLine(node.lineSan)}.`, {
        repertoireId,
        ply: node.lineSan.length,
        totalGames: result.totalGames,
        moves: result.moves.length,
        fromCache: result.fromCache,
      });
      return result;
    };

    const evaluate = async (fen: string) => {
      if (!engineReady) {
        await engine.init();
        engineReady = true;
      }
      return engine.evaluate(fen, { depth: DEEP_DEPTH, ...(signal ? { signal } : {}) });
    };

    /** Explorer candidate if the engine agrees it is sound; otherwise the engine's own move. */
    const chooseUserMove = async (node: TreeNode, result: ExplorerResult): Promise<RepertoireEdge | undefined> => {
      const ply = node.lineSan.length + 1;
      const candidate = pickExplorerCandidate(result, rep.color);
      const played = candidate ? playUci(node.fen, candidate.uci) ?? playMove(node.fen, candidate.san) : undefined;
      report(`Checking ${played ? describeLine([...node.lineSan, played.san]) : 'the best move'} with the engine`);
      const before = await evaluate(node.fen);
      if (played) {
        if (before.bestMoveUci === played.uci) return edgeFromPlayed(rep.id, rep.color, played, 'explorer', ply);
        const after = await evaluate(played.toFen);
        const loss = winProbFor(before, rep.color) - winProbFor(after, rep.color);
        if (loss < LABEL_THRESHOLDS.inaccuracy) return edgeFromPlayed(rep.id, rep.color, played, 'explorer', ply);
        log.debug('trainer.candidate_rejected', `The engine rejected ${played.san}; using its own move instead.`, {
          repertoireId,
          ply,
          winProbLoss: Math.round(loss * 1000) / 1000,
        });
      }
      const best = before.bestMoveUci ? playUci(node.fen, before.bestMoveUci) : undefined;
      return best ? edgeFromPlayed(rep.id, rep.color, best, 'engine', ply) : undefined;
    };

    const queue: TreeNode[] = [];
    const visited = new Set<string>();
    const report = (step: string) => opts.onProgress?.({ done: processed, total: processed + queue.length + 1, step });

    const enqueueChildren = (node: TreeNode) => {
      for (const e of byFrom.get(node.epd) ?? []) {
        if (visited.has(e.toEpd)) continue;
        const next = playUci(node.fen, e.uci);
        if (!next) continue;
        visited.add(e.toEpd);
        queue.push({ epd: e.toEpd, fen: next.toFen, lineSan: [...node.lineSan, next.san] });
      }
    };

    const persist = async () => {
      if (added.length > 0) await store.putEdges(added);
      const all = [...edges, ...added];
      const cards = await syncCards(rep, all);
      if (added.length > 0) await touch(rep);
      return cards;
    };

    let stoppedAtLimit = false;
    try {
      // Only the start position and below grow: an "Italian Game" must not gain 1...c5.
      const start = walkTree(edges).get(startEpd(rep));
      if (!start) {
        throw new Error(`This repertoire no longer contains its start moves (${rep.startSan.join(' ')}); add them back to extend it.`);
      }
      visited.add(start.epd);
      queue.push(start);
      while (queue.length > 0) {
        throwIfAborted(signal);
        const node = queue.shift()!;
        if (node.lineSan.length < maxPlies) {
          const out = byFrom.get(node.epd) ?? [];
          if (sideToMove(node.fen) === rep.color) {
            if (!out.some((e) => e.side === 'user')) {
              report(`Asking the explorer about ${describeLine(node.lineSan)}`);
              const result = await ask(node);
              const edge = await chooseUserMove(node, result);
              if (edge) addEdge(edge);
            }
          } else {
            const opp = out.filter((e) => e.side === 'opponent');
            const knownShare = opp.reduce((s, e) => s + (e.share ?? 0), 0);
            // Edges without a share (catalog, manual) say nothing about coverage, so ask.
            if (opp.length === 0 || opp.some((e) => e.share === undefined) || knownShare < coverage) {
              report(`Asking the explorer about ${describeLine(node.lineSan)}`);
              const result = await ask(node);
              const picks = pickOpponentReplies(result, new Set(opp.map((e) => e.uci)), coverage);
              for (const { move, share } of picks) {
                const played = playUci(node.fen, move.uci) ?? playMove(node.fen, move.san);
                if (played) addEdge(edgeFromPlayed(rep.id, rep.color, played, 'explorer', node.lineSan.length + 1, share));
              }
            }
          }
          enqueueChildren(node);
        }
        processed++;
      }
    } catch (err) {
      if (err instanceof ExplorerLimit) {
        stoppedAtLimit = true;
        log.warn('trainer.explorer_limit', `Stopped after ${MAX_EXPLORER_CALLS} explorer requests; run Extend again to continue.`, {
          repertoireId,
          explorerCalls,
          added: added.length,
        });
      } else {
        // Keep what was built so far; extend() never overwrites, so a rerun continues from here.
        await persist().catch(() => undefined);
        if (isAbortError(err) || signal?.aborted) {
          log.info('trainer.extend_aborted', 'Stopped extending the repertoire.', { repertoireId, added: added.length, explorerCalls });
          throw isAbortError(err) ? err : abortError();
        }
        log.error('trainer.extend_failed', `Could not extend the repertoire "${rep.name}".`, { repertoireId, added: added.length, explorerCalls }, err);
        throw err;
      }
    }

    const cards = await persist();
    opts.onProgress?.({ done: processed, total: processed, step: `Added ${added.length} moves` });
    done({ added: added.length, explorerCalls, cards: cards.added, stoppedAtLimit });
    return { added: added.length, explorerCalls };
  }

  async function setUserMove(repertoireId: string, fromFen: string, san: string): Promise<void> {
    const rep = await requireRepertoire(repertoireId);
    if (sideToMove(fromFen) !== rep.color) throw new Error('It is the opponent’s turn in this position.');
    const edges = await store.listEdges(rep.id);
    const node = findNode(edges, fromFen);
    const played = playMove(node.fen, san);
    if (!played) throw new Error(`${san} is not a legal move in this position.`);

    const old = edges.filter((e) => e.fromEpd === node.epd && e.side === 'user');
    if (old.length === 1 && old[0]!.uci === played.uci) return;

    let remaining = edges;
    const removeIds = new Set<string>();
    for (const o of old) {
      for (const id of edgesOnlyReachableThrough(remaining, o.id)) removeIds.add(id);
      remaining = remaining.filter((e) => !removeIds.has(e.id));
    }
    const edge = edgeFromPlayed(rep.id, rep.color, played, 'manual', node.lineSan.length + 1);
    if (removeIds.size > 0) await store.deleteEdges([...removeIds]);
    await store.putEdges([edge]);
    await syncCards(rep, [...remaining, edge]);
    await touch(rep);
    log.info('trainer.user_move_set', `Your move after ${describeLine(node.lineSan)} is now ${played.san}.`, {
      repertoireId,
      ply: edge.ply,
      removedEdges: removeIds.size,
    });
  }

  async function addOpponentMove(repertoireId: string, fromFen: string, san: string): Promise<void> {
    const rep = await requireRepertoire(repertoireId);
    if (sideToMove(fromFen) === rep.color) throw new Error('It is your turn in this position; set your move instead.');
    const edges = await store.listEdges(rep.id);
    const node = findNode(edges, fromFen);
    const played = playMove(node.fen, san);
    if (!played) throw new Error(`${san} is not a legal move in this position.`);
    const edge = edgeFromPlayed(rep.id, rep.color, played, 'manual', node.lineSan.length + 1);
    if (edges.some((e) => e.id === edge.id)) return;
    await store.putEdges([edge]);
    await syncCards(rep, [...edges, edge]);
    await touch(rep);
    log.info('trainer.opponent_move_added', `Added the reply ${played.san} after ${describeLine(node.lineSan)}.`, {
      repertoireId,
      ply: edge.ply,
    });
  }

  async function removeMove(id: string): Promise<void> {
    const { rep, edges, edge } = await findEdge(id);
    const removeIds = edgesOnlyReachableThrough(edges, edge.id);
    await store.deleteEdges(removeIds);
    const gone = new Set(removeIds);
    const cards = await syncCards(rep, edges.filter((e) => !gone.has(e.id)));
    await touch(rep);
    log.info('trainer.move_removed', `Removed ${edge.san} and ${removeIds.length - 1} moves after it.`, {
      repertoireId: rep.id,
      ply: edge.ply,
      removedEdges: removeIds.length,
      removedCards: cards.removed,
    });
  }

  async function setNote(id: string, note: string | null): Promise<void> {
    const { rep, edge } = await findEdge(id);
    const next: RepertoireEdge = { ...edge };
    const text = note?.trim();
    if (text) next.note = text;
    else delete next.note;
    await store.putEdges([next]);
    await touch(rep);
  }

  return { createFromDetected, createFromOpening, extend, setUserMove, addOpponentMove, removeMove, setNote };
}
