import { useCallback, useState } from 'react';
import type { Usernames } from '@/core/contracts';

export const USERNAMES_STORAGE_KEY = 'chesstrainer.usernames';

// Storage can throw (private mode, quota, disabled cookies); the form must
// still work, it just will not remember the names.
export function loadUsernames(): Usernames {
  try {
    const raw = localStorage.getItem(USERNAMES_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const { lichess, chesscom } = parsed as Record<string, unknown>;
    return {
      lichess: typeof lichess === 'string' ? lichess : undefined,
      chesscom: typeof chesscom === 'string' ? chesscom : undefined,
    };
  } catch {
    return {};
  }
}

export function saveUsernames(usernames: Usernames): void {
  try {
    localStorage.setItem(USERNAMES_STORAGE_KEY, JSON.stringify(usernames));
  } catch {
    // Ignored on purpose: see loadUsernames.
  }
}

export function usePersistentUsernames(): [Usernames, (u: Usernames) => void] {
  const [usernames, setUsernames] = useState<Usernames>(loadUsernames);
  const persist = useCallback((u: Usernames) => {
    setUsernames(u);
    saveUsernames(u);
  }, []);
  return [usernames, persist];
}
