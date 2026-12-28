/**
 * The daily reading reminder of the Android app. Android rings it by itself, so
 * it is told in advance what to say, and when the goal of the day is met.
 */
import type { TranslationFunc } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { setReadingReminder } from '@/utils/bridge';
import { DEFAULT_GOALS, goalOn } from './goals';
import { toDateKey } from '@/services/statistics/readingStats';

export interface ReadingReminder {
  enabled: boolean;
  hour: number;
  minute: number;
}

export const DEFAULT_REMINDER: ReadingReminder = { enabled: false, hour: 20, minute: 0 };

const two = (value: number) => String(value).padStart(2, '0');

export const timeOf = ({ hour, minute }: ReadingReminder) => `${two(hour)}:${two(minute)}`;

/** Reads the value of a time field, HH:MM; null while it is not complete. */
export const parseTime = (value: string): { hour: number; minute: number } | null => {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [hour, minute] = [Number(match[1]), Number(match[2])];
  return hour < 24 && minute < 60 ? { hour, minute } : null;
};

interface ReminderOptions {
  /** Today's goal, in minutes. */
  goal: number;
  /** The last day the goal was met; left out, what the phone holds stays. */
  metOn?: string;
  /** Whether to ask for the notification permission. */
  ask?: boolean;
  _: TranslationFunc;
}

/** Hands the reminder to Android. False when its notifications are not allowed. */
export const applyReminder = async (
  { enabled, hour, minute }: ReadingReminder,
  { goal, metOn, ask = false, _ }: ReminderOptions,
): Promise<boolean> => {
  const { allowed } = await setReadingReminder({
    enabled,
    hour,
    minute,
    title: _('Time to read'),
    body: _('Your goal today is {{minutes}} minutes.', { minutes: goal }),
    channelName: _('Reading reminder'),
    metOn,
    ask,
  });
  return allowed;
};

/**
 * Sets the reminder again if it is on. Android drops an app's alarms when the
 * app is force stopped, as some phones do to save battery.
 */
export const refreshReminder = (_: TranslationFunc, metOn?: string) => {
  const { readingReminder, readingGoals } = useSettingsStore.getState().settings;
  if (!readingReminder?.enabled) return;
  const goal = goalOn(readingGoals ?? DEFAULT_GOALS, toDateKey(new Date()));
  applyReminder(readingReminder, { goal, metOn, _ }).catch((err) =>
    console.warn('Failed to set the reading reminder:', err),
  );
};
