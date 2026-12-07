import { DAY_MS } from './constants';
import { exclusionReason, isEligible } from './rules';
import type { Game } from './types';

const NOW = 1_800_000_000_000;
const game = (over: Partial<Game>): Game => ({
  id: 'g', site: 'lichess', siteGameId: 'g', url: '', username: 'u', playedAt: NOW - DAY_MS,
  timeClass: 'blitz', timeControl: '180+0', rated: true, playerColor: 'white', result: 'win',
  playerRating: 500, opponentName: 'o', opponentRating: 300, pgn: '', sanMoves: ['e4'], ...over,
});

describe('exclusionReason', () => {
  it('keeps opponents at or above half the player rating', () => {
    expect(isEligible(game({ opponentRating: 250 }), NOW)).toBe(true);
    expect(exclusionReason(game({ opponentRating: 249 }), NOW)).toBe('weak_opponent');
  });
  it('excludes games without ratings and games older than the window', () => {
    expect(exclusionReason(game({ opponentRating: undefined }), NOW)).toBe('unrated');
    expect(exclusionReason(game({ playerRating: undefined }), NOW)).toBe('unrated');
    expect(exclusionReason(game({ playedAt: NOW - 91 * DAY_MS }), NOW)).toBe('too_old');
  });
});
