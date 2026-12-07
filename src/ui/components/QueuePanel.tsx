import { useEffect, useState } from 'react';
import type { Game } from '@/core/types';
import { useServices } from '../services';
import { useQueueProgress } from '../hooks/useQueueProgress';
import { getLogger } from '@/log';

const log = getLogger('ui');

export function QueuePanel() {
  const { repo, queue } = useServices();
  const progress = useQueueProgress();
  const [currentGame, setCurrentGame] = useState<Game | undefined>();
  const currentId = progress.currentGameId;

  useEffect(() => {
    if (!currentId) {
      setCurrentGame(undefined);
      return;
    }
    let cancelled = false;
    void repo.getGame(currentId).then((g) => {
      if (!cancelled) setCurrentGame(g);
    });
    return () => {
      cancelled = true;
    };
  }, [repo, currentId]);

  const total = progress.done + progress.pending + progress.errors;
  const finished = progress.done + progress.errors;

  return (
    <section className="panel" aria-labelledby="queue-heading">
      <h2 id="queue-heading">Analysis queue</h2>
      <progress
        className="queue-progress"
        aria-label="Analysis progress"
        value={finished}
        max={Math.max(total, 1)}
      />
      <dl className="stat-row">
        <div>
          <dt>Pending</dt>
          <dd>{progress.pending}</dd>
        </div>
        <div>
          <dt>Done</dt>
          <dd>{progress.done}</dd>
        </div>
        <div>
          <dt>Errors</dt>
          <dd>{progress.errors}</dd>
        </div>
      </dl>
      <p aria-live="polite" className="queue-status">
        {currentId
          ? `Analyzing ${currentGame ? `vs ${currentGame.opponentName}` : currentId}` +
            (progress.currentPly !== undefined && progress.currentTotalPlies
              ? ` — ply ${progress.currentPly} of ${progress.currentTotalPlies}`
              : '')
          : progress.running
            ? 'Starting…'
            : progress.pending > 0
              ? 'Paused.'
              : 'Idle. Nothing waiting.'}
      </p>
      {progress.running ? (
        <button
          type="button"
          onClick={() => {
            log.info('ui.queue_paused', 'Analysis paused', { pending: progress.pending });
            queue.pause();
          }}
        >
          Pause
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            log.info('ui.queue_resumed', 'Analysis resumed', { pending: progress.pending });
            queue.start();
          }}
          disabled={progress.pending === 0}
        >
          Resume
        </button>
      )}
      <p className="note">Analysis runs on this device.</p>
    </section>
  );
}
