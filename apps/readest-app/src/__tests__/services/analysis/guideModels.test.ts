import { describe, expect, it } from 'vitest';
import { nextGeminiReset } from '@/services/analysis/guideModels';

describe('nextGeminiReset', () => {
  it('is the next midnight in California', () => {
    expect(nextGeminiReset(new Date('2026-12-29T02:38:20Z')).toISOString()).toBe(
      '2026-12-29T08:00:00.000Z',
    );
    expect(nextGeminiReset(new Date('2026-07-01T07:00:00Z')).toISOString()).toBe(
      '2026-07-02T07:00:00.000Z',
    );
  });
});
