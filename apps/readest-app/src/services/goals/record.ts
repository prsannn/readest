/** The reading time behind the reader's card, kept so the home screen opens with it. */
import { getDailySeconds } from '@/services/statistics/readingStats';

const RECORD_KEY = 'readingRecord';

export interface ReadingRecord {
  /** Seconds read by day, YYYY-MM-DD. */
  daily: Map<string, number>;
  readAtNight: boolean;
  readEarly: boolean;
}

export const recordFrom = (quarters: { quarter: number; seconds: number }[]): ReadingRecord => {
  const hours = new Set(
    quarters
      .filter(({ seconds }) => seconds > 0)
      .map(({ quarter }) => new Date(quarter * 900_000).getHours()),
  );
  return {
    daily: getDailySeconds(quarters),
    readAtNight: [0, 1, 2, 3].some((hour) => hours.has(hour)),
    readEarly: [4, 5, 6].some((hour) => hours.has(hour)),
  };
};

export const saveRecord = ({ daily, ...rest }: ReadingRecord) => {
  try {
    localStorage.setItem(RECORD_KEY, JSON.stringify({ ...rest, daily: [...daily] }));
  } catch {
    // Read from the statistics again next time.
  }
};

export const savedRecord = (): ReadingRecord => {
  try {
    const saved = JSON.parse(localStorage.getItem(RECORD_KEY) ?? 'null') as
      | (Omit<ReadingRecord, 'daily'> & { daily: [string, number][] })
      | null;
    if (saved) return { ...saved, daily: new Map(saved.daily) };
  } catch {
    // As if nothing was saved.
  }
  return { daily: new Map(), readAtNight: false, readEarly: false };
};
