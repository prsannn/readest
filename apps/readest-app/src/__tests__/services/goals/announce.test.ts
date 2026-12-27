// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetGoalAnnouncerForTests, goalJustMet } from '@/services/goals/announce';
import { DEFAULT_GOALS } from '@/services/goals/goals';

const at = (day: number, hour = 12, minute = 0) => new Date(2026, 11, day, hour, minute);
const db = (minutes: Record<number, number>) => ({
  getQuarterHourDurations: vi.fn(async () =>
    Object.entries(minutes).map(([day, m]) => ({
      quarter: Math.floor(at(Number(day), 9).getTime() / 900_000),
      seconds: m * 60,
    })),
  ),
});

describe('goalJustMet', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetGoalAnnouncerForTests();
  });

  it('speaks once a day, when the goal is first met', async () => {
    expect(await goalJustMet(db({ 10: 9 }), DEFAULT_GOALS, at(10))).toBeNull();
    const met = db({ 10: 10 });
    expect(await goalJustMet(met, DEFAULT_GOALS, at(10, 12, 1))).toEqual({
      streak: 1,
      milestone: false,
    });
    expect(await goalJustMet(met, DEFAULT_GOALS, at(10, 13))).toBeNull();
    expect(await goalJustMet(db({ 10: 10, 11: 10 }), DEFAULT_GOALS, at(11))).toMatchObject({
      streak: 2,
    });
  });

  it('marks a milestone', async () => {
    const result = await goalJustMet(db({ 8: 10, 9: 10, 10: 10 }), DEFAULT_GOALS, at(10));
    expect(result).toEqual({ streak: 3, milestone: true });
  });

  it('does not read the whole history on every page', async () => {
    const stats = db({ 10: 1 });
    await goalJustMet(stats, DEFAULT_GOALS, at(10));
    await goalJustMet(stats, DEFAULT_GOALS, new Date(at(10).getTime() + 5_000));
    expect(stats.getQuarterHourDurations).toHaveBeenCalledTimes(1);
  });
});
