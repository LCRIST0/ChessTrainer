import type { MoveVerdict } from '@/core/contracts';
import type { MoveOrigin } from '@/core/types';
import { ORIGIN_LABELS, verdictText } from '../lib/learn';

/** Where a repertoire move came from, as a small tag. */
export function OriginTag({ origin }: { origin: MoveOrigin }) {
  return <span className={`tag origin-tag origin-${origin}`}>{ORIGIN_LABELS[origin]}</span>;
}

/** The local engine's verdict on one move, with both evaluations and the loss. */
export function VerdictLine({ verdict, ply }: { verdict: MoveVerdict; ply: number }) {
  return (
    <p className="verdict-line">
      <span className="verdict-label">Engine check:</span> {verdictText(verdict, ply)}
    </p>
  );
}

/** The reason for a move, collapsible so the feedback stays short. */
export function WhyDetails({ why, open = false, summary = 'Why this move' }: { why?: string; open?: boolean; summary?: string }) {
  if (!why) return null;
  return (
    <details className="why-details" open={open}>
      <summary>{summary}</summary>
      <p>{why}</p>
    </details>
  );
}
