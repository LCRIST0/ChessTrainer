import { DAY_MS } from './constants';
import { currentRatingsFrom, exclusionReason, isEligible, poolKey } from './rules';
import type { Game } from './types';

const NOW = 1_800_000_000_000;
const game = (over: Partial<Game>): Game => ({
  id: 'g', site: 'chesscom', siteGameId: 'g', url: '', username: 'u', playedAt: NOW - DAY_MS,
  timeClass: 'rapid', timeControl: '600+0', rated: true, playerColor: 'white', result: 'win',
  playerRating: 500, opponentName: 'o', opponentRating: 480, pgn: '', sanMoves: ['e4'], ...over,
});

describe('poolKey and currentRatingsFrom', () => {
  it('takes the newest rating per site and time control', () => {
    const current = currentRatingsFrom([
      game({ playerRating: 520 }),
      game({ playerRating: 300 }),
      game({ timeClass: 'blitz', playerRating: 900 }),
      game({ site: 'lichess', playerRating: undefined }),
      game({ site: 'lichess', playerRating: 1100 }),
    ]);
    expect(current.get(poolKey({ site: 'chesscom', timeClass: 'rapid' }))).toBe(520);
    expect(current.get('chesscom:blitz')).toBe(900);
    expect(current.get('lichess:rapid')).toBe(1100);
  });
});

describe('exclusionReason', () => {
  const current = new Map([['chesscom:rapid', 500]]);

  it('skips games played below half the current rating of the same pool', () => {
    expect(isEligible(game({ playerRating: 250, opponentRating: 260 }), NOW, current)).toBe(true);
    expect(exclusionReason(game({ playerRating: 249, opponentRating: 260 }), NOW, current)).toBe('below_own_level');
    // Another pool has its own current rating; without one, the self rule does not apply.
    expect(isEligible(game({ timeClass: 'blitz', playerRating: 200, opponentRating: 210 }), NOW, current)).toBe(true);
  });

  it('skips a rating gap of 600 or more in either direction', () => {
    expect(isEligible(game({ playerRating: 500, opponentRating: 1099 }), NOW, current)).toBe(true);
    expect(exclusionReason(game({ playerRating: 500, opponentRating: 1100 }), NOW, current)).toBe('rating_gap');
    expect(exclusionReason(game({ playerRating: 900, opponentRating: 300 }), NOW)).toBe('rating_gap');
  });

  it('skips unrated games and games older than the window', () => {
    expect(exclusionReason(game({ opponentRating: undefined }), NOW)).toBe('unrated');
    expect(exclusionReason(game({ playerRating: undefined }), NOW)).toBe('unrated');
    expect(exclusionReason(game({ playedAt: NOW - 91 * DAY_MS }), NOW)).toBe('too_old');
  });
});
