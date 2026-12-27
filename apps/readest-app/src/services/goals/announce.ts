import { getDailySeconds, toDateKey } from '@/services/statistics/readingStats';
import type { StatisticsDb } from '@/services/statistics/statisticsDb';
import { DEFAULT_GOALS, goalOn, goalStreaks, milestoneAt, type ReadingGoals } from './goals';

const ANNOUNCED_KEY = 'readingGoalAnnouncedOn';
// Every page turn asks; the whole history is not read that often.
const CHECK_EVERY_MS = 30_000;
let checkedAt = 0;

export const __resetGoalAnnouncerForTests = () => {
  checkedAt = 0;
};

/** The streak, the first time today's goal is found met; null at any other time. */
export const goalJustMet = async (
  db: Pick<StatisticsDb, 'getQuarterHourDurations'>,
  goals: ReadingGoals = DEFAULT_GOALS,
  now = new Date(),
): Promise<{ streak: number; milestone: boolean } | null> => {
  const today = toDateKey(now);
  try {
    if (localStorage.getItem(ANNOUNCED_KEY) === today) return null;
  } catch {
    // Without storage it would announce on every check.
    return null;
  }
  if (now.getTime() - checkedAt < CHECK_EVERY_MS) return null;
  checkedAt = now.getTime();
  const daily = getDailySeconds(await db.getQuarterHourDurations());
  if ((daily.get(today) ?? 0) < goalOn(goals, today) * 60) return null;
  localStorage.setItem(ANNOUNCED_KEY, today);
  const streak = goalStreaks(daily, goals, now).current;
  return { streak, milestone: milestoneAt(streak) };
};
