import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { MdCheck } from 'react-icons/md';
import {
  BoxedList,
  SettingsRow,
  SettingsSelect,
  SettingsSwitchRow,
} from '@/components/settings/primitives';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { saveSysSettings } from '@/helpers/settings';
import {
  booksFinishedIn,
  DAILY_GOAL_CHOICES,
  DEFAULT_GOALS,
  goalOn,
  goalStreaks,
  goalWeek,
  setDailyGoal,
  setYearlyGoal,
  type ReadingGoals as Goals,
} from '@/services/goals/goals';
import {
  applyReminder,
  DEFAULT_REMINDER,
  parseTime,
  timeOf,
  type ReadingReminder,
} from '@/services/goals/reminder';
import { toDateKey } from '@/services/statistics/readingStats';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { getLocale } from '@/utils/misc';

const YEARLY_CHOICES = [1, 3, 6, 12, 18, 24, 36, 52, 75, 100];
const RADIUS = 42;
const LENGTH = 2 * Math.PI * RADIUS;

/** The choices, with the value in use among them. */
const withCurrent = (choices: number[], current: number) =>
  [...new Set([...choices, current])].sort((a, b) => a - b);

/** Today's reading against the daily goal, the streak, and books finished this year. */
const ReadingGoals: React.FC<{ daily: Map<string, number> }> = ({ daily }) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const [goals, setGoals] = useState<Goals>(
    () => useSettingsStore.getState().settings.readingGoals ?? DEFAULT_GOALS,
  );
  const [finished, setFinished] = useState(0);
  const [reminder, setReminder] = useState<ReadingReminder>(
    () => useSettingsStore.getState().settings.readingReminder ?? DEFAULT_REMINDER,
  );
  const [blocked, setBlocked] = useState(false);
  const hasReminder = !!appService?.isAndroidApp;

  useEffect(() => {
    let cancelled = false;
    const count = async () => {
      // The reader doesn't load the library, so a book opened on its own reads it here.
      const { library } = useLibraryStore.getState();
      const books = library.length ? library : ((await appService?.loadLibraryBooks()) ?? []);
      if (!cancelled) setFinished(booksFinishedIn(books, new Date().getFullYear()));
    };
    count().catch((err) => console.warn('Failed to count finished books:', err));
    return () => {
      cancelled = true;
    };
  }, [appService]);

  const today = toDateKey(new Date());
  const secondsToday = daily.get(today) ?? 0;

  const setPhoneReminder = async (next: ReadingReminder, forGoals: Goals, ask: boolean) => {
    const goalToday = goalOn(forGoals, today);
    try {
      const allowed = await applyReminder(next, {
        goal: goalToday,
        metOn: secondsToday >= goalToday * 60 ? today : '',
        ask,
        _,
      });
      setBlocked(next.enabled && !allowed);
    } catch (err) {
      console.warn('Failed to set the reading reminder:', err);
      setBlocked(next.enabled);
    }
  };

  const save = (next: Goals) => {
    setGoals(next);
    void saveSysSettings(envConfig, 'readingGoals', next);
    // The reminder names the goal, and stays silent once it is met.
    if (hasReminder && reminder.enabled) void setPhoneReminder(reminder, next, false);
  };

  const saveReminder = (next: ReadingReminder) => {
    setReminder(next);
    void saveSysSettings(envConfig, 'readingReminder', next);
    void setPhoneReminder(next, goals, next.enabled && !reminder.enabled);
  };

  const goal = goalOn(goals, today);
  const minutes = Math.floor(secondsToday / 60);
  const share = Math.min(1, minutes / goal);
  const met = minutes >= goal;
  const streaks = goalStreaks(daily, goals);
  const days = (count: number) => _('{{count}} days', { count });
  const weekday = new Intl.DateTimeFormat(getLocale(), { weekday: 'narrow' });
  const fullDay = new Intl.DateTimeFormat(getLocale(), { weekday: 'long' });

  return (
    <BoxedList title={_('Goals')}>
      <div className='flex items-center gap-5 py-4 pe-4'>
        <div className='relative h-24 w-24 shrink-0'>
          <svg viewBox='0 0 100 100' className='h-full w-full -rotate-90' aria-hidden='true'>
            <circle
              cx='50'
              cy='50'
              r={RADIUS}
              fill='none'
              strokeWidth='8'
              className='stroke-base-300'
            />
            <circle
              cx='50'
              cy='50'
              r={RADIUS}
              fill='none'
              strokeWidth='8'
              strokeLinecap='round'
              strokeDasharray={LENGTH}
              strokeDashoffset={LENGTH * (1 - share)}
              className='stroke-base-content'
              visibility={share > 0 ? 'visible' : 'hidden'}
            />
          </svg>
          <div className='absolute inset-0 flex flex-col items-center justify-center leading-tight'>
            <span className='text-xl font-semibold tabular-nums'>{minutes}</span>
            <span className='text-base-content/70 text-xs'>{_('of {{goal}} min', { goal })}</span>
          </div>
        </div>
        <div className='flex min-w-0 flex-1 flex-col gap-3'>
          <p className='text-sm'>
            {met
              ? _("Today's goal is met.")
              : _('{{minutes}} min to go today.', { minutes: goal - minutes })}
          </p>
          <ol className='flex justify-between gap-1'>
            {goalWeek(daily, goals).map((day) => (
              <li
                key={toDateKey(day.date)}
                className='flex flex-col items-center gap-1'
                aria-label={`${fullDay.format(day.date)}: ${day.met ? _('Goal met') : _('Goal not met')}`}
              >
                <span
                  className={clsx(
                    'flex h-6 w-6 items-center justify-center rounded-full border',
                    day.met
                      ? 'bg-base-content text-base-100 border-base-content'
                      : 'border-base-content/30',
                  )}
                >
                  {day.met && <MdCheck className='h-4 w-4' aria-hidden='true' />}
                </span>
                <span className='text-base-content/70 text-xs' aria-hidden='true'>
                  {weekday.format(day.date)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <SettingsRow label={_('Goal Streak')}>
        <span className='tabular-nums'>
          {_('{{current}}, best {{longest}}', {
            current: days(streaks.current),
            longest: days(streaks.longest),
          })}
        </span>
      </SettingsRow>
      <SettingsRow label={_('Books Finished This Year')}>
        <span className='tabular-nums'>
          {_('{{finished}} of {{goal}}', { finished, goal: goals.yearlyBooks })}
        </span>
      </SettingsRow>
      <SettingsRow label={_('Daily Goal')}>
        <SettingsSelect
          value={String(goal)}
          onChange={(e) => save(setDailyGoal(goals, Number(e.target.value)))}
          options={withCurrent(DAILY_GOAL_CHOICES, goal).map((value) => ({
            value: String(value),
            label: _('{{minutes}} min', { minutes: value }),
          }))}
          ariaLabel={_('Daily Goal')}
        />
      </SettingsRow>
      <SettingsRow label={_('Yearly Goal')}>
        <SettingsSelect
          value={String(goals.yearlyBooks)}
          onChange={(e) => save(setYearlyGoal(goals, Number(e.target.value)))}
          options={withCurrent(YEARLY_CHOICES, goals.yearlyBooks).map((value) => ({
            value: String(value),
            label: _('{{number}} books', { number: value }),
          }))}
          ariaLabel={_('Yearly Goal')}
        />
      </SettingsRow>
      {hasReminder && (
        <SettingsSwitchRow
          label={_('Daily Reminder')}
          description={_('Only if the goal is not met.')}
          checked={reminder.enabled}
          onChange={() => saveReminder({ ...reminder, enabled: !reminder.enabled })}
        />
      )}
      {hasReminder && reminder.enabled && (
        <SettingsRow label={_('Reminder Time')}>
          <input
            type='time'
            className='input input-sm input-bordered eink-bordered'
            aria-label={_('Reminder Time')}
            value={timeOf(reminder)}
            onChange={(e) => {
              const time = parseTime(e.target.value);
              if (time) saveReminder({ ...reminder, ...time });
            }}
          />
        </SettingsRow>
      )}
      {hasReminder && reminder.enabled && (
        <p className={clsx('py-3 pe-4 text-sm', blocked ? 'text-error' : 'text-base-content/70')}>
          {blocked
            ? _('Notifications are off for this app. Allow them in the settings of your phone.')
            : _(
                'If it does not come, allow this app to run in the background in the battery settings of your phone.',
              )}
        </p>
      )}
    </BoxedList>
  );
};

export default ReadingGoals;
