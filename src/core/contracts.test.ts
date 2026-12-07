import { WINDOW_CAP, WINDOW_DAYS, LABEL_THRESHOLDS } from './constants';

describe('product constants', () => {
  it('match the spec', () => {
    expect(WINDOW_DAYS).toBe(90);
    expect(WINDOW_CAP).toBe(200);
    expect(LABEL_THRESHOLDS.inaccuracy).toBeLessThan(LABEL_THRESHOLDS.mistake);
    expect(LABEL_THRESHOLDS.mistake).toBeLessThan(LABEL_THRESHOLDS.blunder);
  });
});
