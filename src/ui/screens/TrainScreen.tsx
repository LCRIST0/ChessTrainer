import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useServices } from '../services';
import { TrainingSession } from '../components/TrainingSession';

export function TrainScreen() {
  const { repertoires } = useServices();
  const [params] = useSearchParams();
  const repertoireId = params.get('repertoire') ?? undefined;
  const [repName, setRepName] = useState<string | undefined>();

  useEffect(() => {
    if (!repertoireId) return;
    let cancelled = false;
    void repertoires.getRepertoire(repertoireId).then((r) => {
      if (!cancelled) setRepName(r?.name);
    });
    return () => {
      cancelled = true;
    };
  }, [repertoires, repertoireId]);

  return (
    <div className="stack train">
      <header>
        <h1>Train</h1>
        {repertoireId ? (
          <p className="muted">
            Training {repName ? `“${repName}”` : 'one repertoire'} only. <Link to="/train">Train all repertoires</Link>
          </p>
        ) : (
          <p className="muted">
            Play your repertoire move in each position. A different move the engine likes counts as playable, not as a mistake.
            Cards come back on a spaced-repetition schedule.
          </p>
        )}
      </header>
      <TrainingSession repertoireId={repertoireId} />
    </div>
  );
}
