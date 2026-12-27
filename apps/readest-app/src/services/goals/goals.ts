/**
 * Reading goals: minutes a day and books a year. The reading time is the one
 * Reading Statistics shows, so the two always agree.
 */
import type { Book } from '@/types/book';
import { toDateKey } from '@/services/statistics/readingStats';

export interface ReadingGoals {
  /** The goals set over time, oldest first: past days keep the goal they had. */
  daily: { from: string; minutes: number }[];
  yearlyBooks: number;
}

export const DEFAULT_GOALS: ReadingGoals = {
  daily: [{ from: '', minutes: 10 }],
  yearlyBooks: 12,
};
export const DAILY_GOAL_CHOICES = [5, 10, 15, 20, 30, 45, 60, 90, 120];
const MILESTONES = [3, 7, 30, 100];

const clamp = (value: number, max: number) => Math.min(max, Math.max(1, Math.round(value) || 1));
const dayBefore = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1, 12);

/** The goal, in minutes, of a day given as YYYY-MM-DD. */
export const goalOn = (goals: ReadingGoals, dateKey: string): number =>
  goals.daily.findLast(({ from }) => from <= dateKey)?.minutes ?? DEFAULT_GOALS.daily[0]!.minutes;

/** Sets the goal from `today` on. */
export const setDailyGoal = (
  goals: ReadingGoals,
  minutes: number,
  today = new Date(),
): ReadingGoals => {
  const from = toDateKey(today);
  return {
    ...goals,
    daily: [
      ...goals.daily.filter((goal) => goal.from < from),
      { from, minutes: clamp(minutes, 600) },
    ],
  };
};

export const setYearlyGoal = (goals: ReadingGoals, books: number): ReadingGoals => ({
  ...goals,
  yearlyBooks: clamp(books, 365),
});

const isMet = (daily: Map<string, number>, goals: ReadingGoals, date: Date) => {
  const key = toDateKey(date);
  return (daily.get(key) ?? 0) >= goalOn(goals, key) * 60;
};

/** Days in a row that met their goal; the current one may end yesterday until today's is met. */
export const goalStreaks = (
  daily: Map<string, number>,
  goals: ReadingGoals,
  today = new Date(),
): { current: number; longest: number } => {
  let current = 0;
  let date = isMet(daily, goals, today) ? today : dayBefore(today);
  while (isMet(daily, goals, date)) {
    current++;
    date = dayBefore(date);
  }
  let longest = 0;
  let run = 0;
  let previous = '';
  for (const key of [...daily.keys()].sort()) {
    const [year, month, day] = key.split('-').map(Number);
    const at = new Date(year!, month! - 1, day!, 12);
    if (!isMet(daily, goals, at)) continue;
    run = previous === toDateKey(dayBefore(at)) ? run + 1 : 1;
    previous = key;
    longest = Math.max(longest, run);
  }
  return { current, longest };
};

/** The last seven days, oldest first. */
export const goalWeek = (daily: Map<string, number>, goals: ReadingGoals, today = new Date()) => {
  const days: { date: Date; seconds: number; met: boolean }[] = [];
  let date = today;
  for (let i = 0; i < 7; i++) {
    days.unshift({
      date,
      seconds: daily.get(toDateKey(date)) ?? 0,
      met: isMet(daily, goals, date),
    });
    date = dayBefore(date);
  }
  return days;
};

/** Books marked finished in a year, also those no longer in the library. */
export const booksFinishedIn = (books: Book[], year: number): number =>
  books.filter(
    ({ readingStatus, readingStatusUpdatedAt }) =>
      readingStatus === 'finished' &&
      !!readingStatusUpdatedAt &&
      new Date(readingStatusUpdatedAt).getFullYear() === year,
  ).length;

export const milestoneAt = (streak: number) => MILESTONES.includes(streak);
