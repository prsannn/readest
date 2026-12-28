import React, { useMemo } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { goalOn, goalWeek, type GoalStreaks, type ReadingGoals } from '@/services/goals/goals';
import type { DailyNote } from '@/services/notes/dailyNote';
import { toDateKey } from '@/services/statistics/readingStats';
import type { Book } from '@/types/book';
import { getLocale } from '@/utils/misc';
import {
  booksToContinue,
  headlineFor,
  listPockets,
  type OffToday,
  type Pocket,
} from '../../utils/shelves';
import BookCarousel from './BookCarousel';
import ReaderCard from './ReaderCard';
import ShelfPockets from './ShelfPockets';
import TopBar, { type TopBarProps } from './TopBar';

interface TodayScreenProps extends TopBarProps {
  books: Book[];
  daily: Map<string, number>;
  goals: ReadingGoals;
  streaks: GoalStreaks;
  note: DailyNote | null;
  offToday?: OffToday;
  onOpenBook: (book: Book, cfi?: string) => void;
  onShowDetails: (book: Book) => void;
  onTakeOff: (book: Book) => void;
  onOpenPocket: (pocket: Pocket) => void;
  onOpenCard: () => void;
}

/** Where the app opens: read on, today's stamp, the shelves, an old highlight. */
const TodayScreen: React.FC<TodayScreenProps> = ({
  books,
  daily,
  goals,
  streaks,
  note,
  offToday,
  onOpenBook,
  onShowDetails,
  onTakeOff,
  onOpenPocket,
  onOpenCard,
  ...topBar
}) => {
  const _ = useTranslation();
  const now = new Date();
  const today = toDateKey(now);
  const toContinue = useMemo(() => booksToContinue(books, offToday), [books, offToday]);
  const pockets = useMemo(() => listPockets(books), [books]);
  const goal = goalOn(goals, today);
  const secondsToday = daily.get(today) ?? 0;
  const noteBook = note && books.find(({ hash, deletedAt }) => hash === note.hash && !deletedAt);

  return (
    <div className='book-stage relative min-h-0 grow overflow-x-hidden overflow-y-auto'>
      <TopBar
        {...topBar}
        title={_('Today')}
        label={new Intl.DateTimeFormat(getLocale(), {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        }).format(now)}
      />
      <div className='relative mx-auto max-w-3xl pb-12'>
        <h1 className='text-display relative z-1 px-5 pe-12 pt-2 text-[2.5rem]'>
          {headlineFor({ secondsToday, goal, streak: streaks.current }, _)}
        </h1>
        {toContinue.length > 0 && (
          <BookCarousel
            books={toContinue}
            onOpen={(book) => onOpenBook(book)}
            onDetails={onShowDetails}
            onTakeOff={onTakeOff}
          />
        )}
        <section className='px-5 pt-8'>
          <button type='button' className='press block w-full' onClick={onOpenCard}>
            <ReaderCard
              daily={daily}
              goals={goals}
              streaks={streaks}
              days={goalWeek(daily, goals, now).map(({ date }) => date)}
              title={
                <>
                  <span className='opacity-70'>{_('Reader’s card')}</span>
                  <span className='text-display mt-1 block text-[1.5625rem] normal-case'>
                    {_('Day {{number}}', { number: streaks.current })}
                  </span>
                </>
              }
              aside={
                <>
                  {_('{{minutes}} of {{goal}} min', {
                    minutes: Math.floor(secondsToday / 60),
                    goal,
                  })}
                  <span className='block opacity-65'>
                    {_('Best {{number}} days', { number: streaks.longest })}
                  </span>
                </>
              }
            />
          </button>
        </section>
        {note && noteBook && (
          <section className='px-5 pt-12'>
            <button
              type='button'
              className='press block w-full text-start'
              onClick={() => onOpenBook(noteBook, note.cfi)}
            >
              <span className='text-label text-base-content/60'>{_('You once underlined')}</span>
              <span
                className='text-display mt-3 line-clamp-7 text-[1.625rem] leading-[1.2]! text-pretty'
                dir='auto'
              >
                {note.text}
              </span>
              <span className='text-label text-base-content/75 mt-3 block truncate' dir='auto'>
                {note.title}
              </span>
            </button>
          </section>
        )}
        <section className='px-5 pt-12' aria-label={_('Shelves')}>
          <ShelfPockets pockets={pockets} onOpen={onOpenPocket} />
        </section>
      </div>
    </div>
  );
};

export default TodayScreen;
