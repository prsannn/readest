import clsx from 'clsx';
import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { goalOn, type GoalStreaks, type ReadingGoals } from '@/services/goals/goals';
import { toDateKey } from '@/services/statistics/readingStats';
import { getLocale } from '@/utils/misc';

/** Each day's stamp leans its own way, always the same. */
const tiltOf = (date: Date) => ((date.getDate() * 37 + date.getMonth() * 11) % 13) - 6;

interface DayCellProps {
  date: Date;
  daily: Map<string, number>;
  goals: ReadingGoals;
  rests: Set<string>;
  today: Date;
  /** Letter of the weekday above the stamp, on a card that shows one week. */
  weekday?: string;
}

const DayCell: React.FC<DayCellProps> = ({ date, daily, goals, rests, today, weekday }) => {
  const _ = useTranslation();
  const key = toDateKey(date);
  const todayKey = toDateKey(today);
  const seconds = daily.get(key) ?? 0;
  const goal = goalOn(goals, key);
  const stamped = seconds >= goal * 60;
  const isToday = key === todayKey;
  const left = goal - Math.floor(seconds / 60);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(getLocale(), options).format(date);
  const state = stamped
    ? _('Goal met')
    : rests.has(key)
      ? _('Rest day')
      : key > todayKey
        ? ''
        : _('Goal not met');

  return (
    <li
      className={clsx(
        'relative flex flex-col items-center justify-center overflow-hidden border-e border-b border-(--card-rule)',
        weekday ? 'h-15 pt-3' : 'aspect-square',
        key > todayKey && 'opacity-40',
      )}
      aria-label={[format({ dateStyle: 'full' }), state].filter(Boolean).join(': ')}
    >
      {weekday && (
        <span aria-hidden='true' className='absolute start-1 top-0.5 text-[0.5625rem] opacity-65'>
          {weekday}
        </span>
      )}
      {isToday && !stamped && (
        <span
          aria-hidden='true'
          className='absolute inset-x-0 bottom-0 bg-(--card-ink) opacity-15'
          style={{ height: `${Math.min(100, (seconds / (goal * 60)) * 100)}%` }}
        />
      )}
      {stamped ? (
        <span
          aria-hidden='true'
          className={clsx(
            'text-center font-semibold leading-none text-(--card-ink)',
            weekday
              ? 'text-xs'
              : 'grid size-7 place-items-center rounded-full border-2 border-(--card-ink) text-xs',
          )}
          style={{ transform: `rotate(${tiltOf(date)}deg)` }}
        >
          {date.getDate()}
          {weekday && <span className='block'>{format({ month: 'short' })}</span>}
        </span>
      ) : isToday ? (
        <span aria-hidden='true' className='px-0.5 text-center text-[0.625rem] leading-tight'>
          {weekday ? _('{{minutes}} min left', { minutes: left }) : date.getDate()}
        </span>
      ) : rests.has(key) ? (
        <span aria-hidden='true' className='-rotate-12 text-[0.5625rem] opacity-55'>
          {_('Rest')}
        </span>
      ) : (
        !weekday && (
          <span aria-hidden='true' className='opacity-45'>
            {date.getDate()}
          </span>
        )
      )}
    </li>
  );
};

/** The date stamp as it comes down, with the wavy lines that cancel a letter. */
const Postmark: React.FC<{ date: Date; seconds: number }> = ({ date, seconds }) => {
  const _ = useTranslation();
  const month = new Intl.DateTimeFormat(getLocale(), { month: 'short' }).format(date);
  const text = { textAnchor: 'middle', fill: 'currentColor', stroke: 'none' } as const;
  return (
    <svg
      viewBox='0 0 300 170'
      aria-hidden='true'
      className='stamp-down my-3 block w-full text-(--card-ink) [--tilt:-6deg]'
      style={{ transform: 'rotate(-6deg)' }}
      fill='none'
      stroke='currentColor'
      strokeWidth='4'
    >
      <circle cx='110' cy='85' r='78' />
      <circle cx='110' cy='85' r='68' strokeWidth='1.5' />
      {[45, 65, 85, 105, 125].map((y) => (
        <path key={y} d={`M${y === 45 || y === 125 ? 180 : 191} ${y}q12-10 24 0t24 0t24 0t24 0`} />
      ))}
      <text x='110' y='102' fontSize='58' fontWeight='600' letterSpacing='-3' {...text}>
        {date.getDate()}
      </text>
      <text x='110' y='50' fontSize='17' fontWeight='500' {...text}>
        {month}
      </text>
      <text x='110' y='128' fontSize='15' fontWeight='500' {...text}>
        {_('{{minutes}} min', { minutes: Math.floor(seconds / 60) })}
      </text>
    </svg>
  );
};

interface ReaderCardProps {
  daily: Map<string, number>;
  goals: ReadingGoals;
  streaks: GoalStreaks;
  /** Seven days, or a month with its leading blanks as null. */
  days: (Date | null)[];
  title: React.ReactNode;
  aside: React.ReactNode;
  isMonth?: boolean;
  /** Where a newly shown month slides in from. */
  monthFrom?: string;
  /** Today is being stamped: the stamp comes down in full size. */
  isStamping?: boolean;
  today?: Date;
  children?: React.ReactNode;
}

/** A library card: each day whose goal was met is stamped on it. */
const ReaderCard: React.FC<ReaderCardProps> = ({
  daily,
  goals,
  streaks,
  days,
  title,
  aside,
  isMonth,
  monthFrom,
  isStamping,
  today = new Date(),
  children,
}) => {
  const weekday = new Intl.DateTimeFormat(getLocale(), { weekday: 'narrow' });
  return (
    <div
      className={clsx(
        'text-label eink-bordered rounded-md bg-(--card-paper) p-4 text-start text-(--card-text)',
        'not-eink:shadow-[0_14px_30px_-20px_rgb(0_0_0/0.55)]',
        isStamping && 'stamp-jolt',
      )}
    >
      <div className='mb-3 flex items-end justify-between gap-3'>
        <div className='min-w-0'>{title}</div>
        <div className='shrink-0 text-end'>{aside}</div>
      </div>
      {isStamping && <Postmark date={today} seconds={daily.get(toDateKey(today)) ?? 0} />}
      {isMonth && (
        <div aria-hidden='true' className='mb-1 grid grid-cols-7 text-center opacity-65'>
          {days.slice(0, 7).map((_day, index) => (
            // Any week that starts on a Monday names the columns.
            <span key={index}>{weekday.format(new Date(2024, 0, 1 + index))}</span>
          ))}
        </div>
      )}
      <ol
        key={monthFrom && days.find(Boolean)?.getMonth()}
        className={clsx(
          'grid grid-cols-7 border-s border-t border-(--card-rule)',
          monthFrom && 'month-in',
        )}
        style={monthFrom ? ({ '--from': monthFrom } as React.CSSProperties) : undefined}
      >
        {days.map((date, index) =>
          date ? (
            <DayCell
              key={toDateKey(date)}
              date={date}
              daily={daily}
              goals={goals}
              rests={streaks.rests}
              today={today}
              weekday={isMonth ? undefined : weekday.format(date)}
            />
          ) : (
            <li
              key={`blank-${index}`}
              aria-hidden='true'
              className='border-e border-b border-(--card-rule)'
            />
          ),
        )}
      </ol>
      {children}
    </div>
  );
};

export default ReaderCard;
