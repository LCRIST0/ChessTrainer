import type { RepertoireStore } from '@/core/contracts';
import type { Repertoire, RepertoireEdge, ReviewLog, TrainingCard, UncoveredReply } from '@/core/types';
import type { ChessTrainerDB } from './db';
import { guarded, log } from './logging';

export class DexieRepertoireStore implements RepertoireStore {
  constructor(private readonly db: ChessTrainerDB) {}

  /** Most recently changed first. */
  async listRepertoires(): Promise<Repertoire[]> {
    const all = await this.db.repertoires.toArray();
    return all.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  }

  getRepertoire(id: string): Promise<Repertoire | undefined> {
    return this.db.repertoires.get(id);
  }

  async saveRepertoire(r: Repertoire): Promise<void> {
    await guarded('storage.repertoire_save_failed', 'Could not save the repertoire.', { repertoireId: r.id }, () =>
      this.db.repertoires.put(r),
    );
  }

  async deleteRepertoire(id: string): Promise<void> {
    const { db } = this;
    const removed = await guarded('storage.repertoire_delete_failed', 'Could not delete the repertoire.', { repertoireId: id }, () =>
      db.transaction('rw', [db.repertoires, db.edges, db.cards, db.reviewLogs, db.uncovered], async () => {
        await db.repertoires.delete(id);
        const edges = await db.edges.where('repertoireId').equals(id).delete();
        const cards = await db.cards.where('repertoireId').equals(id).delete();
        // Card ids start with the repertoire id, so logs of cards deleted earlier go too.
        const logs = await db.reviewLogs.where('cardId').startsWith(`${id}:`).delete();
        const uncovered = await db.uncovered.where('repertoireId').equals(id).delete();
        return { edges, cards, logs, uncovered };
      }),
    );
    log.info('storage.repertoire_deleted', 'Repertoire deleted with its moves and training cards.', { repertoireId: id, ...removed });
  }

  /** Ordered by ply, so a parent move comes before its replies. */
  async listEdges(repertoireId: string): Promise<RepertoireEdge[]> {
    const edges = await this.db.edges.where('repertoireId').equals(repertoireId).toArray();
    return edges.sort((a, b) => a.ply - b.ply || a.id.localeCompare(b.id));
  }

  async putEdges(edges: RepertoireEdge[]): Promise<void> {
    if (edges.length === 0) return;
    await guarded('storage.edges_put_failed', 'Could not save repertoire moves.', { count: edges.length }, () =>
      this.db.edges.bulkPut(edges),
    );
  }

  async deleteEdges(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await guarded('storage.edges_delete_failed', 'Could not delete repertoire moves.', { count: ids.length }, () =>
      this.db.edges.bulkDelete(ids),
    );
  }

  /** Earliest due first. dueBefore includes cards due exactly at that time (new cards are due "now"). */
  async listCards(filter: { repertoireId?: string; dueBefore?: number } = {}): Promise<TrainingCard[]> {
    const { repertoireId, dueBefore } = filter;
    let cards: TrainingCard[];
    if (dueBefore !== undefined) {
      cards = await this.db.cards.where('fsrs.due').belowOrEqual(dueBefore).toArray();
      if (repertoireId !== undefined) cards = cards.filter((c) => c.repertoireId === repertoireId);
    } else if (repertoireId !== undefined) {
      cards = await this.db.cards.where('repertoireId').equals(repertoireId).toArray();
    } else {
      cards = await this.db.cards.toArray();
    }
    return cards.sort((a, b) => a.fsrs.due - b.fsrs.due || a.id.localeCompare(b.id));
  }

  async putCards(cards: TrainingCard[]): Promise<void> {
    if (cards.length === 0) return;
    await guarded('storage.cards_put_failed', 'Could not save training cards.', { count: cards.length }, () =>
      this.db.cards.bulkPut(cards),
    );
  }

  async deleteCards(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await guarded('storage.cards_delete_failed', 'Could not delete training cards.', { count: ids.length }, () =>
      this.db.cards.bulkDelete(ids),
    );
  }

  async addReviewLog(entry: ReviewLog): Promise<void> {
    // The id is assigned by IndexedDB; a caller-supplied one would overwrite a log.
    const { id: _id, ...rest } = entry;
    await guarded('storage.review_log_failed', 'Could not save a review.', { cardId: entry.cardId }, () =>
      this.db.reviewLogs.add(rest as ReviewLog),
    );
  }

  /** Oldest first. */
  async listReviewLogs(filter: { cardId?: string; since?: number } = {}): Promise<ReviewLog[]> {
    const { cardId, since } = filter;
    let logs: ReviewLog[];
    if (cardId !== undefined) {
      logs = await this.db.reviewLogs.where('cardId').equals(cardId).toArray();
      if (since !== undefined) logs = logs.filter((l) => l.at >= since);
    } else if (since !== undefined) {
      logs = await this.db.reviewLogs.where('at').aboveOrEqual(since).toArray();
    } else {
      logs = await this.db.reviewLogs.toArray();
    }
    return logs.sort((a, b) => a.at - b.at || (a.id ?? 0) - (b.id ?? 0));
  }

  async putUncovered(replies: UncoveredReply[]): Promise<void> {
    if (replies.length === 0) return;
    await guarded('storage.uncovered_put_failed', 'Could not save uncovered replies.', { count: replies.length }, () =>
      this.db.uncovered.bulkPut(replies),
    );
  }

  /** Most frequent first, then most recent. */
  async listUncovered(repertoireId?: string): Promise<UncoveredReply[]> {
    const rows =
      repertoireId === undefined
        ? await this.db.uncovered.toArray()
        : await this.db.uncovered.where('repertoireId').equals(repertoireId).toArray();
    return rows.sort((a, b) => b.count - a.count || b.seenAt - a.seenAt);
  }

  async deleteUncovered(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await guarded('storage.uncovered_delete_failed', 'Could not delete uncovered replies.', { count: ids.length }, () =>
      this.db.uncovered.bulkDelete(ids),
    );
  }
}
