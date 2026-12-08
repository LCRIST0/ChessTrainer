import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useServices } from '../services';
import { EditTab, type RepertoireData } from '../components/RepertoireEditor';
import { LearnTab } from '../components/LearnTab';
import { PracticeTab } from '../components/PracticeTab';
import { TrainingSession } from '../components/TrainingSession';
import { COLOR_NAMES } from '../lib/format';
import { getLogger } from '@/log';

const log = getLogger('ui');

export const REPERTOIRE_TABS = ['learn', 'practice', 'review', 'edit'] as const;
export type RepertoireTab = (typeof REPERTOIRE_TABS)[number];

const TAB_NAMES: Record<RepertoireTab, string> = { learn: 'Learn', practice: 'Practice', review: 'Review', edit: 'Edit' };
const TAB_HINTS: Record<RepertoireTab, string> = {
  learn: 'Understand the opening: its goals, plans and the idea of every move.',
  practice: 'Play the whole line against the app, which answers with your repertoire’s replies.',
  review: 'Spaced-repetition cards for this repertoire.',
  edit: 'Change the move tree, write notes and build more lines.',
};

type State = { status: 'loading' } | { status: 'missing' } | { status: 'error'; message: string } | { status: 'ready'; data: RepertoireData };

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

function isTab(value: string | null): value is RepertoireTab {
  return value !== null && (REPERTOIRE_TABS as readonly string[]).includes(value);
}

export function RepertoireScreen() {
  const { id = '' } = useParams();
  const { repertoires, training } = useServices();
  const [params, setParams] = useSearchParams();
  const tab: RepertoireTab = isTab(params.get('tab')) ? (params.get('tab') as RepertoireTab) : 'learn';
  const [state, setState] = useState<State>({ status: 'loading' });
  const tabRefs = useRef<Partial<Record<RepertoireTab, HTMLButtonElement | null>>>({});

  const load = useCallback(async () => {
    try {
      const rep = await repertoires.getRepertoire(id);
      if (!rep) {
        setState({ status: 'missing' });
        return;
      }
      const [edges, uncovered, cards, summary] = await Promise.all([
        repertoires.listEdges(id),
        repertoires.listUncovered(id),
        repertoires.listCards({ repertoireId: id }),
        training.summary({ repertoireId: id }),
      ]);
      setState({ status: 'ready', data: { rep, edges, uncovered, cards: cards.length, due: summary.dueNow } });
    } catch (err) {
      log.error('ui.repertoire_load_failed', 'Could not load the repertoire', { repertoireId: id }, err);
      setState({ status: 'error', message: errorText(err) });
    }
  }, [repertoires, training, id]);

  useEffect(() => {
    setState({ status: 'loading' });
    void load();
  }, [load]);

  const select = (next: RepertoireTab, focus = false) => {
    if (next === tab) return;
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        if (next === 'learn') out.delete('tab');
        else out.set('tab', next);
        return out;
      },
      { replace: true },
    );
    log.debug('ui.repertoire_tab', `Repertoire tab: ${TAB_NAMES[next]}`, { repertoireId: id, tab: next });
    if (focus) tabRefs.current[next]?.focus();
    // Counts and cards may have changed in another tab.
    void load();
  };

  // Arrow keys move between tabs (WAI-ARIA tabs pattern, automatic activation).
  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const i = REPERTOIRE_TABS.indexOf(tab);
    const n = REPERTOIRE_TABS.length;
    const target =
      event.key === 'ArrowRight' ? REPERTOIRE_TABS[(i + 1) % n] : event.key === 'ArrowLeft' ? REPERTOIRE_TABS[(i - 1 + n) % n] : event.key === 'Home' ? REPERTOIRE_TABS[0] : event.key === 'End' ? REPERTOIRE_TABS[n - 1] : undefined;
    if (!target) return;
    event.preventDefault();
    select(target, true);
  };

  if (state.status === 'loading') return <p className="muted">Loading repertoire…</p>;
  if (state.status === 'error')
    return (
      <p role="alert" className="error">
        Could not load the repertoire: {state.message}
      </p>
    );
  if (state.status === 'missing')
    return (
      <section className="panel empty">
        <h1>Repertoire not found</h1>
        <p>
          <Link to="/openings">Back to Openings</Link>
        </p>
      </section>
    );

  const { data } = state;
  const { rep } = data;

  return (
    <div className="repertoire">
      <header className="repertoire-header">
        <p className="crumbs">
          <Link to="/openings">Openings</Link> /
        </p>
        <h1>{rep.name}</h1>
        <p className="muted">
          <span className={`color-dot ${rep.color}`} aria-hidden="true" /> You play {COLOR_NAMES[rep.color]} · {data.cards}{' '}
          {data.cards === 1 ? 'card' : 'cards'} · {data.due} due ·{' '}
          <Link to={`/train?repertoire=${encodeURIComponent(rep.id)}`}>Train with all due cards</Link>
        </p>
      </header>

      <div className="rep-tabs" role="tablist" aria-label="Repertoire">
        {REPERTOIRE_TABS.map((t) => (
          <button
            key={t}
            ref={(el) => {
              tabRefs.current[t] = el;
            }}
            type="button"
            role="tab"
            id={`rep-tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`rep-panel-${t}`}
            tabIndex={tab === t ? 0 : -1}
            className="rep-tab"
            onClick={() => select(t)}
            onKeyDown={onTabKey}
          >
            {TAB_NAMES[t]}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`rep-panel-${tab}`} aria-labelledby={`rep-tab-${tab}`} className="rep-tabpanel">
        <p className="muted tab-hint">{TAB_HINTS[tab]}</p>
        {tab === 'learn' && <LearnTab rep={rep} edges={data.edges} />}
        {tab === 'practice' && <PracticeTab rep={rep} edges={data.edges} />}
        {tab === 'review' && <TrainingSession repertoireId={rep.id} />}
        {tab === 'edit' && <EditTab data={data} load={load} />}
      </div>
    </div>
  );
}
