import { describe, expect, it } from 'vitest';
import {
  booksFinishedIn,
  DEFAULT_GOALS,
  goalOn,
  goalStreaks,
  goalWeek,
  milestoneAt,
  setDailyGoal,
  type ReadingGoals,
} from '@/services/goals/goals';
import type { Book } from '@/types/book';

const day = (n: number) => new Date(2026, 11, n, 12);
const key = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;
const read = (minutes: Record<number, number>) =>
  new Map(Object.entries(minutes).map(([n, m]) => [key(Number(n)), m * 60]));

describe('goalOn and setDailyGoal', () => {
  it('starts at ten minutes', () => {
    expect(goalOn(DEFAULT_GOALS, key(1))).toBe(10);
  });

  it('applies a new goal from today, and leaves past days as they were', () => {
    const goals = setDailyGoal(DEFAULT_GOALS, 30, day(10));
    expect(goalOn(goals, key(9))).toBe(10);
    expect(goalOn(goals, key(10))).toBe(30);
    expect(goalOn(goals, key(20))).toBe(30);
  });

  it('replaces a goal changed twice in a day, and keeps it from 1 to 600 minutes', () => {
    const twice = setDailyGoal(setDailyGoal(DEFAULT_GOALS, 30, day(10)), 45, day(10));
    expect(twice.daily).toHaveLength(2);
    expect(goalOn(setDailyGoal(DEFAULT_GOALS, 0, day(1)), key(1))).toBe(1);
    expect(goalOn(setDailyGoal(DEFAULT_GOALS, 9999, day(1)), key(1))).toBe(600);
  });
});

describe('goalStreaks', () => {
  it('counts days that met the goal, and lets today be unfinished', () => {
    const daily = read({ 5: 12, 6: 10, 7: 9, 8: 10, 9: 30, 10: 3 });
    expect(goalStreaks(daily, DEFAULT_GOALS, day(10))).toMatchObject({ current: 4, longest: 4 });
    expect(goalStreaks(read({ 9: 10, 10: 10 }), DEFAULT_GOALS, day(10)).current).toBe(2);
  });

  it('breaks after two missed days in a row', () => {
    const daily = read({ 1: 10, 2: 10, 3: 10, 9: 10 });
    expect(goalStreaks(daily, DEFAULT_GOALS, day(12))).toMatchObject({ current: 0, longest: 3 });
  });

  it('forgives one missed day a week, and counts only the days read', () => {
    const daily = read({ 1: 10, 2: 10, 4: 10, 5: 10 });
    const streak = goalStreaks(daily, DEFAULT_GOALS, day(5));
    expect(streak).toMatchObject({ current: 4, longest: 4 });
    expect([...streak.rests]).toEqual([key(3)]);
  });

  it('breaks at a second missed day within the week', () => {
    const daily = read({ 1: 10, 3: 10, 5: 10, 6: 10 });
    expect(goalStreaks(daily, DEFAULT_GOALS, day(6)).current).toBe(3);
    // Seven days on, another one is forgiven.
    const later = read({ 1: 10, 3: 10, 4: 10, 5: 10, 6: 10, 7: 10, 8: 10, 10: 10 });
    expect(goalStreaks(later, DEFAULT_GOALS, day(10)).current).toBe(8);
  });

  it('keeps the streak the day after a missed day, until today is over', () => {
    const daily = read({ 7: 10, 8: 10 });
    expect(goalStreaks(daily, DEFAULT_GOALS, day(10)).current).toBe(2);
    expect(goalStreaks(daily, DEFAULT_GOALS, day(11)).current).toBe(0);
  });

  it('judges each day by the goal it had', () => {
    const goals = setDailyGoal(DEFAULT_GOALS, 30, day(10));
    expect(goalStreaks(read({ 9: 10, 10: 30 }), goals, day(10)).current).toBe(2);
    expect(goalStreaks(read({ 9: 10, 10: 20 }), goals, day(10)).current).toBe(1);
  });

  it('has no streak without reading', () => {
    expect(goalStreaks(new Map(), DEFAULT_GOALS, day(1))).toMatchObject({ current: 0, longest: 0 });
  });
});

describe('goalWeek', () => {
  it('gives the last seven days, oldest first', () => {
    const week = goalWeek(read({ 10: 10, 9: 5 }), DEFAULT_GOALS, day(10));
    expect(week).toHaveLength(7);
    expect(week.at(-1)).toMatchObject({ met: true, seconds: 600 });
    expect(week.at(-2)).toMatchObject({ met: false, seconds: 300 });
  });
});

describe('booksFinishedIn', () => {
  const book = (extra: Partial<Book>) =>
    ({ hash: 'x', readingStatus: 'finished', ...extra }) as Book;
  it('counts finished books by the year they were finished', () => {
    const books = [
      book({ readingStatusUpdatedAt: day(3).getTime() }),
      book({ readingStatusUpdatedAt: new Date(2025, 5, 1).getTime() }),
      book({ readingStatusUpdatedAt: day(3).getTime(), deletedAt: 1 }),
      book({ readingStatusUpdatedAt: day(3).getTime(), readingStatus: 'reading' }),
      book({}),
    ];
    // A finished book removed from the library was still read.
    expect(booksFinishedIn(books, 2026)).toBe(2);
  });
});

describe('milestoneAt', () => {
  it('marks 3, 7, 30 and 100 days', () => {
    expect([3, 7, 30, 100].every(milestoneAt)).toBe(true);
    expect([0, 1, 4, 31].some(milestoneAt)).toBe(false);
  });
});

it('keeps the defaults unchanged', () => {
  setDailyGoal(DEFAULT_GOALS, 60, day(1));
  const expected: ReadingGoals = { daily: [{ from: '', minutes: 10 }], yearlyBooks: 12 };
  expect(DEFAULT_GOALS).toEqual(expected);
});
