import { analysisStatus, outsideReason } from '../screens/GamesScreen';
import { DAY_MS } from '@/core/constants';
import type { Game } from '@/core/types';

describe('analysisStatus', () => {
  const data = {
    windowIds: new Set(['a', 'b', 'c']),
    summaries: new Map([['a', {} as never]]),
    failures: new Map([['c', 'Chess960 is not supported']]),
  };

  it('ranks analyzed, analyzing, failed, queued, outside', () => {
    expect(analysisStatus('a', data, 'a')).toBe('analyzed');
    expect(analysisStatus('b', data, 'b')).toBe('analyzing');
    expect(analysisStatus('c', data, undefined)).toBe('failed');
    expect(analysisStatus('b', data, undefined)).toBe('queued');
    expect(analysisStatus('z', data, undefined)).toBe('outside');
  });
});

describe('outsideReason', () => {
  const NOW = 1_800_000_000_000;
  const g = (over: Partial<Game>) =>
    ({ playedAt: NOW - DAY_MS, playerRating: 500, opponentRating: 400, ...over }) as Game;
  it('names the rule that kept a game out of the window', () => {
    expect(outsideReason(g({ opponentRating: 200 }), NOW)).toBe('Opponent below half your rating');
    expect(outsideReason(g({ opponentRating: undefined }), NOW)).toBe('Opponent has no rating');
    expect(outsideReason(g({ playedAt: NOW - 100 * DAY_MS }), NOW)).toBe('Older than 90 days');
    expect(outsideReason(g({}), NOW)).toBe('Beyond the 100 most recent games');
  });
});
