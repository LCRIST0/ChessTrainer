import { analysisStatus } from '../screens/GamesScreen';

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
