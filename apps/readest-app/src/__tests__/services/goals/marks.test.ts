import { describe, expect, it } from 'vitest';
import { listMarks, rankOf, type MarkInput } from '@/services/goals/marks';
import { DEFAULT_GOALS } from '@/services/goals/goals';

const none: MarkInput = {
  daily: new Map(),
  goals: DEFAULT_GOALS,
  finished: 0,
  highlights: 0,
  readAtNight: false,
  readEarly: false,
};
const earned = (input: Partial<MarkInput>) =>
  listMarks({ ...none, ...input }, new Date(2026, 11, 10, 12))
    .filter((mark) => mark.earned)
    .map((mark) => mark.id);
const days = (count: number, minutes: number) =>
  new Map(
    Array.from({ length: count }, (_, i) => [
      `2026-12-${String(10 - i).padStart(2, '0')}`,
      minutes * 60,
    ]),
  );

describe('listMarks', () => {
  it('has none before the first day of reading', () => {
    expect(earned({})).toEqual([]);
    expect(listMarks(none)).toHaveLength(12);
  });

  it('gives marks for stamps, a week in a row, long sittings and hours', () => {
    expect(earned({ daily: days(1, 10) })).toEqual(['first-stamp']);
    expect(earned({ daily: days(7, 10) })).toEqual(['first-stamp', 'week']);
    expect(earned({ daily: days(1, 60) })).toEqual(['first-stamp', 'long-sitting']);
    expect(earned({ daily: days(10, 60) })).toContain('ten-hours');
  });

  it('gives marks for books, highlights and the hour of reading', () => {
    expect(earned({ finished: 5 })).toEqual(['first-book', 'five-books']);
    expect(earned({ highlights: 50, readAtNight: true, readEarly: true })).toEqual([
      'fifty-highlights',
      'night',
      'early',
    ]);
  });

  it('says how far along an unearned mark is, never past its end', () => {
    const week = listMarks({ ...none, daily: days(3, 10) }, new Date(2026, 11, 10, 12)).find(
      (mark) => mark.id === 'week',
    );
    expect(week).toMatchObject({ earned: false, have: 3, need: 7 });
    expect(listMarks({ ...none, finished: 9 }).find((m) => m.id === 'five-books')?.have).toBe(5);
  });
});

describe('rankOf', () => {
  it('rises with the hours read, and names what is left', () => {
    expect(rankOf(0)).toMatchObject({ rank: 0, next: 1, secondsToNext: 2 * 3600, share: 0 });
    expect(rankOf(3 * 3600)).toMatchObject({ rank: 1, next: 2, secondsToNext: 7 * 3600 });
    expect(rankOf(3 * 3600).share).toBeCloseTo(1 / 8);
  });

  it('stops at the last rank', () => {
    expect(rankOf(9999 * 3600)).toMatchObject({ next: null, secondsToNext: 0, share: 1 });
  });
});
