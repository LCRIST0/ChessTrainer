import { useSyncExternalStore, useCallback, useRef } from 'react';
import type { QueueProgress } from '@/core/contracts';
import { useServices } from '../services';

/** Live queue progress. Keeps the last snapshot stable between emissions. */
export function useQueueProgress(): QueueProgress {
  const { queue } = useServices();
  const snapshot = useRef<QueueProgress>(queue.progress());
  const subscribe = useCallback(
    (onChange: () => void) =>
      queue.subscribe((p) => {
        snapshot.current = p;
        onChange();
      }),
    [queue],
  );
  return useSyncExternalStore(subscribe, () => snapshot.current);
}
