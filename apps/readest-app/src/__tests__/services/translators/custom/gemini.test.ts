import { describe, expect, it } from 'vitest';
import { modelName, nextGeminiReset } from '@/services/translators/custom/gemini';

describe('modelName', () => {
  it('is short, and what it is for a model of another kind', () => {
    expect(modelName('gemini-3.5-flash-lite')).toBe('3.5 Flash-Lite');
    expect(modelName('gemini-3-flash-preview')).toBe('3 Flash');
    expect(modelName('llama-4')).toBe('llama-4');
  });
});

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
