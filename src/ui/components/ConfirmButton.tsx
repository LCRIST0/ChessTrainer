import { useEffect, useRef, useState } from 'react';

interface ConfirmButtonProps {
  /** Visible text of the first button, e.g. "Delete". */
  label: string;
  /** Accessible name of the first button when the visible label is too short, e.g. "Delete Caro-Kann". */
  ariaLabel?: string;
  /** The question shown in place of the button. */
  prompt: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
}

/** Two-step inline confirm: destructive actions never happen on a single click. */
export function ConfirmButton({ label, ariaLabel, prompt, confirmLabel, onConfirm, disabled }: ConfirmButtonProps) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);

  useEffect(() => {
    if (asking) confirmRef.current?.focus();
    else if (wasAsking.current) triggerRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  if (!asking) {
    return (
      <button type="button" ref={triggerRef} className="danger-quiet" aria-label={ariaLabel} disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="inline-confirm" role="group" aria-label={prompt}>
      <span>{prompt}</span>
      <button
        type="button"
        ref={confirmRef}
        className="danger"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </span>
  );
}
