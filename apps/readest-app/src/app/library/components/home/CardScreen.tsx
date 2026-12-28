import React, { useState } from 'react';
import { PiCaretLeft, PiCaretRight } from 'react-icons/pi';
import { setReadingStatsDialogVisible } from '@/components/stats/ReadingStatsDialog';
import { useTranslation } from '@/hooks/useTranslation';
import type { GoalStreaks, ReadingGoals } from '@/services/goals/goals';
import { RANKS, rankOf, type Mark } from '@/services/goals/marks';
import type { Book } from '@/types/book';
import { formatDuration } from '@/utils/duration';
import { getLocale } from '@/utils/misc';
import BoundBook from './BoundBook';
import MarkStamp from './MarkStamp';
import ReaderCard from './ReaderCard';
import TopBar, { type TopBarProps } from './TopBar';

// More empty places than this say nothing.
const MAX_PLACES = 24;

/** The days of a month from Monday on, with blanks around them to fill the weeks. */
export const monthDays = (year: number, month: number): (Date | null)[] => {
  const blanks = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: Math.ceil((blanks + count) / 7) * 7 }, (_, i) =>
    i < blanks || i >= blanks + count ? null : new Date(year, month, i - blanks + 1, 12),
  );
};

interface CardScreenProps extends TopBarProps {
  daily: Map<string, number>;
  goals: ReadingGoals;
  streaks: GoalStreaks;
  marks: Mark[];
  /** Books finished this year, first one first. */
  finished: Book[];
  onShowDetails: (book: Book) => void;
}

/** The reader's card in full: the month, the rank, the marks and this year's books. */
const CardScreen: React.FC<CardScreenProps> = ({
  daily,
  goals,
  streaks,
  marks,
  finished,
  onShowDetails,
  ...topBar
}) => {
  const _ = useTranslation();
  const now = new Date();
  const [back, setBack] = useState(0);
  // The way the months move: earlier ones come from the start side.
  const [from, setFrom] = useState<string | undefined>();
  const turnTo = (next: number) => {
    setFrom(next > back ? '-28px' : '28px');
    setBack(next);
  };
  const month = new Date(now.getFullYear(), now.getMonth() - back, 1);
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const inMonth = [...daily].reduce(
    (sum, [key, seconds]) => sum + (key.startsWith(monthKey) ? seconds : 0),
    0,
  );
  const total = [...daily.values()].reduce((sum, seconds) => sum + seconds, 0);
  const { rank, next, secondsToNext, share } = rankOf(total);
  const places = Math.min(MAX_PLACES, Math.max(goals.yearlyBooks, finished.length));
  const days = (number: number) => _('{{count}} days', { count: number });
  const rows: [string, string][] = [
    [_('This run'), days(streaks.current)],
    [_('Best run'), days(streaks.longest)],
    [_('This month'), formatDuration(Math.floor(inMonth / 60), _)],
    [_('In all'), formatDuration(Math.floor(total / 60), _)],
  ];
  const turn = 'press touch-target -my-1 p-1 disabled:opacity-25';

  return (
    <div className='relative min-h-0 grow overflow-y-auto'>
      <TopBar
        {...topBar}
        title={_('Card')}
        label={_('Rank {{number}} of {{total}}', { number: rank + 1, total: RANKS.length })}
      />
      <div className='mx-auto max-w-3xl px-5 pb-12'>
        <h1 className='text-display pt-2 text-[2.5rem]'>{_(RANKS[rank]!.name)}</h1>
        <div className='relative mt-4' aria-hidden='true'>
          <div className='tick-bar bg-base-content/20 eink:invisible' />
          <div
            className='tick-bar bg-base-content absolute start-0 top-0'
            style={{ width: `${share * 100}%` }}
          />
        </div>
        <p className='text-label mt-2 mb-7'>
          {next === null
            ? _('The highest rank')
            : _('{{time}} to {{rank}}', {
                time: formatDuration(Math.ceil(secondsToNext / 60), _),
                rank: _(RANKS[next]!.name),
              })}
        </p>
        <ReaderCard
          isMonth
          monthFrom={from}
          daily={daily}
          goals={goals}
          streaks={streaks}
          days={monthDays(month.getFullYear(), month.getMonth())}
          title={
            <span className='text-display block text-[1.5625rem] normal-case'>
              {new Intl.DateTimeFormat(getLocale(), { month: 'long', year: 'numeric' }).format(
                month,
              )}
            </span>
          }
          aside={
            <span className='flex gap-3'>
              <button
                type='button'
                className={turn}
                aria-label={_('Previous month')}
                onClick={() => turnTo(back + 1)}
              >
                <PiCaretLeft className='size-5 rtl:-scale-x-100' aria-hidden='true' />
              </button>
              <button
                type='button'
                className={turn}
                aria-label={_('Next month')}
                disabled={!back}
                onClick={() => turnTo(back - 1)}
              >
                <PiCaretRight className='size-5 rtl:-scale-x-100' aria-hidden='true' />
              </button>
            </span>
          }
        >
          <dl className='mt-4 grid grid-cols-2 gap-x-6 gap-y-1.5'>
            {rows.map(([name, value]) => (
              <div
                key={name}
                className='flex justify-between gap-2 border-b border-dotted border-(--card-rule) pb-1'
              >
                <dt className='opacity-70'>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className='mt-3 opacity-70'>{_('One missed day a week is a rest day.')}</p>
        </ReaderCard>

        <section className='pt-12'>
          <h2 className='text-display text-[1.6875rem]'>{_('Marks')}</h2>
          <p className='text-label text-base-content/70 mt-1'>
            {_('{{number}} of {{total}} collected', {
              number: marks.filter(({ earned }) => earned).length,
              total: marks.length,
            })}
          </p>
          <ul className='mt-5 grid grid-cols-3 gap-x-5 gap-y-6 sm:grid-cols-6'>
            {marks.map((mark) => (
              <li key={mark.id}>
                <MarkStamp id={mark.id} earned={mark.earned} />
                <span className='text-label mt-3 block'>{_(mark.name)}</span>
                <span className='text-base-content/70 mt-0.5 block text-xs leading-snug'>
                  {_(mark.how)}
                </span>
                {!mark.earned && mark.have > 0 && (
                  <span className='text-label text-base-content/70 mt-1 block'>
                    {_('{{number}} of {{total}}', { number: mark.have, total: mark.need })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className='pt-12'>
          <h2 className='text-display text-[1.6875rem]'>
            {_('{{year}} in books', { year: now.getFullYear() })}
          </h2>
          <p className='text-label text-base-content/70 mt-1'>
            {_('{{finished}} of {{goal}}', {
              finished: finished.length,
              goal: goals.yearlyBooks,
            })}
          </p>
          <ul className='mt-5 grid grid-cols-6 gap-2.5 sm:grid-cols-12'>
            {Array.from({ length: places }, (_place, i) => {
              const book = finished[i];
              return (
                <li key={book?.hash ?? i}>
                  {book ? (
                    <button
                      type='button'
                      className='press block w-full'
                      aria-label={book.title}
                      disabled={!!book.deletedAt}
                      onClick={() => onShowDetails(book)}
                    >
                      <BoundBook book={book} className='w-full' />
                    </button>
                  ) : (
                    <span className='border-base-content/30 block aspect-2/3 rounded-xs border border-dashed' />
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <button
          type='button'
          className='press text-label border-base-content/35 eink-bordered mt-12 flex h-13 w-full items-center justify-center rounded-full border text-[0.8125rem]'
          onClick={() => setReadingStatsDialogVisible(true)}
        >
          {_('Goals, reminder and statistics')}
        </button>
      </div>
    </div>
  );
};

export default CardScreen;
