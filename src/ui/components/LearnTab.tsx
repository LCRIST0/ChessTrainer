import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chessboard } from 'react-chessboard';
import type { MoveVerdict } from '@/core/contracts';
import type { OpeningGuide, Repertoire, RepertoireEdge } from '@/core/types';
import { useServices } from '../services';
import { buildSteps, moveText, replacedText, type WalkStep } from '../lib/learn';
import { START_FEN, buildTree, epdOf, formatLine, mainLineOf, pathTo, percent } from '../lib/openings';
import { OriginTag, VerdictLine } from './MoveFacts';
import { getLogger } from '@/log';

const log = getLogger('ui');

/** How deep the walkthrough follows a repertoire without a guide (plies). */
const REPERTOIRE_LINE_PLIES = 40;

// SVG arrow colors cannot read CSS variables reliably, so this one is fixed.
const NEXT_ARROW_COLOR = 'rgba(47, 93, 138, 0.6)';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; guide?: OpeningGuide; steps: WalkStep[]; guideFailed?: boolean };

type Check = { status: 'checking' } | { status: 'done'; verdict: MoveVerdict } | { status: 'error'; message: string };

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Unknown error');

/** Typing in a field must not step the walkthrough; neither must arrow keys on the tab list. */
function ignoresArrows(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.getAttribute('role') === 'tab';
}

function GuidePanel({ guide }: { guide: OpeningGuide }) {
  return (
    <section className="panel guide-panel" aria-labelledby="guide-heading">
      <h2 id="guide-heading">{guide.family}: the ideas</h2>
      <p className="guide-summary">{guide.summary}</p>
      <h3>Goals</h3>
      <ul>
        {guide.goals.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </ul>
      <h3>Pawn structure</h3>
      <p>{guide.pawnStructure}</p>
      <h3>Plans</h3>
      <ul>
        {guide.plans.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <h3>Common mistakes</h3>
      <ul>
        {guide.pitfalls.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </section>
  );
}

function StepCard({ step, check, onCheck }: { step: WalkStep; check?: Check; onCheck: () => void }) {
  const repMove = step.edge ?? step.repertoireMove;
  const replaced = repMove?.side === 'user' ? replacedText(repMove) : undefined;
  return (
    <div className="step-card">
      <h3 className="step-title">
        <span>{moveText(step.ply, step.san)}</span>
        <span className="muted step-side">{step.side === 'user' ? 'your move' : 'opponent'}</span>
        {step.side === 'user' && step.edge && <OriginTag origin={step.edge.origin} />}
      </h3>
      {step.side === 'opponent' && step.edge?.share !== undefined && (
        <p className="muted">Played in {percent(step.edge.share)} of games here.</p>
      )}
      {step.side === 'user' && !step.edge &&
        (step.repertoireMove ? (
          <p className="repertoire-differs">
            Your repertoire plays <strong>{moveText(step.ply, step.repertoireMove.san)}</strong> here instead.{' '}
            <OriginTag origin={step.repertoireMove.origin} />
          </p>
        ) : (
          <p className="muted">Not in your repertoire yet.</p>
        ))}
      {replaced && <p className="replaced-note">{replaced}</p>}
      {step.why ? <p className="why-text">{step.why}</p> : <p className="muted">No notes for this move yet.</p>}
      {check?.status === 'done' ? (
        <VerdictLine verdict={check.verdict} ply={step.ply} />
      ) : check?.status === 'checking' ? (
        <p role="status" className="thinking">
          Checking with the engine…
        </p>
      ) : (
        <button type="button" onClick={onCheck}>
          Check with engine
        </button>
      )}
      {check?.status === 'error' && (
        <p role="alert" className="error">
          Engine check failed: {check.message}
        </p>
      )}
    </div>
  );
}

export function LearnTab({ rep, edges }: { rep: Repertoire; edges: RepertoireEdge[] }) {
  const { guides, judge } = useServices();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [index, setIndex] = useState(0);
  const [checks, setChecks] = useState<Map<number, Check>>(new Map());
  const walkRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let guide: OpeningGuide | undefined;
      let guideFailed = false;
      try {
        guide = await guides.forRepertoire(rep);
      } catch (err) {
        guideFailed = true;
        log.warn('ui.guide_load_failed', 'Could not load the written guide; showing the repertoire line instead', { repertoireId: rep.id }, err);
      }
      let steps: WalkStep[];
      if (guide) {
        steps = buildSteps(guide.mainLine.map((m) => m.san), rep.color, edges, guide.mainLine.map((m) => m.why));
      } else {
        const bare = buildSteps(mainLineOf(edges, REPERTOIRE_LINE_PLIES), rep.color, edges);
        // The user's own note first; else any guide that reaches the position by transposition.
        const whys = await Promise.all(
          bare.map(async (s) => {
            if (s.edge?.note) return s.edge.note;
            try {
              return (await guides.explain(epdOf(s.fromFen), s.san))?.why;
            } catch {
              return undefined;
            }
          }),
        );
        steps = bare.map((s, i) => (whys[i] ? { ...s, why: whys[i] } : s));
      }
      if (!cancelled) setLoad({ status: 'ready', guide, steps, guideFailed });
    })();
    return () => {
      cancelled = true;
    };
  }, [guides, rep, edges]);

  const steps = load.status === 'ready' ? load.steps : [];
  const guideId = load.status === 'ready' ? (load.guide?.id ?? null) : null;

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(steps.length, next));
    if (clamped === index) return;
    setIndex(clamped);
    log.info('ui.learn_step', 'Walkthrough step shown', { repertoireId: rep.id, guideId, ply: clamped });
  };
  // The key listener lives as long as the tab; it always calls the latest `go`.
  const goRef = useRef(go);
  goRef.current = go;
  const indexRef = useRef(index);
  indexRef.current = index;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || ignoresArrows(e.target)) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goRef.current(indexRef.current + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goRef.current(indexRef.current - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const tree = useMemo(() => buildTree(edges), [edges]);
  const replacedMoves = useMemo(
    () => edges.filter((e) => e.side === 'user' && e.replacedFrom).sort((a, b) => a.ply - b.ply),
    [edges],
  );

  if (load.status === 'loading') return <p className="muted">Loading the opening guide…</p>;

  const { guide } = load;
  const step = index > 0 ? steps[index - 1] : undefined;
  const next = steps[index];
  const fen = step?.fen ?? START_FEN;

  const squareStyles: Record<string, CSSProperties> = {};
  if (step) {
    squareStyles[step.from] = { background: 'var(--last-move)' };
    squareStyles[step.to] = { background: 'var(--last-move)' };
  }

  const runCheck = async (s: WalkStep) => {
    setChecks((m) => new Map(m).set(s.ply, { status: 'checking' }));
    try {
      const verdict = await judge.judge(s.fromFen, s.san);
      log.debug('ui.learn_engine_check', 'Move checked with the engine', { repertoireId: rep.id, ply: s.ply, label: verdict.label });
      setChecks((m) => new Map(m).set(s.ply, { status: 'done', verdict }));
    } catch (err) {
      log.error('ui.learn_engine_check_failed', 'Engine check failed', { repertoireId: rep.id, ply: s.ply }, err);
      setChecks((m) => new Map(m).set(s.ply, { status: 'error', message: errorText(err) }));
    }
  };

  const position = step ? `after ${moveText(step.ply, step.san)}` : 'start position';

  return (
    <div className="learn">
      {guide && steps.length > 0 && (
        <button
          type="button"
          className="link-button skip-to-walk"
          onClick={() => walkRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        >
          Skip to the move-by-move walkthrough
        </button>
      )}
      {guide ? (
        <GuidePanel guide={guide} />
      ) : (
        <section className="panel guide-panel" aria-labelledby="guide-heading">
          <h2 id="guide-heading">About this opening</h2>
          <p>
            <strong>No written guide for this opening yet.</strong> The walkthrough follows your repertoire’s main line: your
            moves and the replies played most often, with your notes. Use “Check with engine” on any move for a verdict.
          </p>
          {load.guideFailed && <p className="muted">The guide library could not be loaded.</p>}
        </section>
      )}

      {replacedMoves.length > 0 && (
        <section className="panel changes-panel" aria-labelledby="changes-heading">
          <h2 id="changes-heading">What changed from your games</h2>
          <ul className="changes-list">
            {replacedMoves.map((e) => {
              const before = (pathTo(tree, e.id) ?? []).slice(0, -1);
              return (
                <li key={e.id} className="replaced-note">
                  {before.length > 0 && <span className="change-line">After {formatLine(before)}</span>}
                  {replacedText(e)}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="panel walkthrough" aria-labelledby="walk-heading" ref={walkRef}>
        <h2 id="walk-heading">{guide ? 'Main line, move by move' : 'Your main line, move by move'}</h2>
        {steps.length === 0 ? (
          <p className="muted">This repertoire has no moves yet. Add some in the Edit tab.</p>
        ) : (
          <div className="walk-body">
            <div className="board solo-board" role="group" aria-label={`Walkthrough board, ${position}`} data-orientation={rep.color}>
              <Chessboard
                options={{
                  id: 'learn-board',
                  position: fen,
                  boardOrientation: rep.color,
                  allowDragging: false,
                  allowDrawingArrows: false,
                  animationDurationInMs: 150,
                  squareStyles,
                  arrows: next ? [{ startSquare: next.from, endSquare: next.to, color: NEXT_ARROW_COLOR }] : [],
                }}
              />
            </div>
            <div className="walk-side">
              <div className="nav-buttons">
                <button type="button" onClick={() => go(0)} disabled={index === 0} aria-label="Back to the start">
                  ⏮
                </button>
                <button type="button" onClick={() => go(index - 1)} disabled={index === 0}>
                  ← Prev
                </button>
                <span className="ply-indicator" data-testid="learn-progress">
                  {index} / {steps.length}
                </span>
                <button type="button" className="primary" onClick={() => go(index + 1)} disabled={index >= steps.length}>
                  Next →
                </button>
              </div>
              <p className="hint">Use the buttons or the ← and → keys. This board only shows the line; edit moves in the Edit tab.</p>
              <div aria-live="polite">
                {step ? (
                  <StepCard step={step} check={checks.get(step.ply)} onCheck={() => void runCheck(step)} />
                ) : (
                  <p className="step-card">
                    Start position. Press Next to see {next ? <strong>{moveText(next.ply, next.san)}</strong> : 'the first move'} and why it
                    is played.
                  </p>
                )}
              </div>
              {next && step && <p className="muted next-move">Next: {moveText(next.ply, next.san)}</p>}
              <ol className="walk-moves" aria-label="Moves of the line">
                {steps.map((s, i) => (
                  <li key={s.ply}>
                    <button
                      type="button"
                      className={`tree-move tree-${s.side}`}
                      aria-current={index === i + 1 ? 'true' : undefined}
                      aria-label={`${moveText(s.ply, s.san)}, ${s.side === 'user' ? 'your move' : 'opponent'}`}
                      onClick={() => go(i + 1)}
                    >
                      {moveText(s.ply, s.san)}
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
