import React, { useEffect, useMemo, useState } from 'react';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import NotesView from '@/components/notes/NotesView';
import { setVocabularyDialogVisible } from '@/components/vocabulary/VocabularyDialog';
import { useEnv } from '@/context/EnvContext';
import { useDailyNote } from '@/hooks/useDailyNote';
import { useReadingRecord } from '@/hooks/useReadingRecord';
import { useTranslation } from '@/hooks/useTranslation';
import { DEFAULT_GOALS, goalOn, goalStreaks, goalWeek } from '@/services/goals/goals';
import { listMarks } from '@/services/goals/marks';
import { takeMoments, type Moment } from '@/services/goals/moments';
import { toDateKey } from '@/services/statistics/readingStats';
import type { LibraryTab } from '@/store/libraryTabStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';
import type { Pocket } from '../../utils/shelves';
import CardScreen from './CardScreen';
import HomeBar from './HomeBar';
import Moments from './Moments';
import ReaderCard from './ReaderCard';
import TodayScreen from './TodayScreen';
import TopBar, { type TopBarProps } from './TopBar';

interface LibraryScreensProps extends TopBarProps {
  tab: LibraryTab;
  onTab: (tab: LibraryTab) => void;
  /** The bar gives way to other bars at the bottom. */
  hideBar: boolean;
  books: Book[];
  libraryLoaded: boolean;
  onOpenBook: (book: Book, cfi?: string) => void;
  onShowDetails: (book: Book) => void;
  onOpenPocket: (pocket: Pocket) => void;
}

/** The screens beside the shelf, the bar between them, and what was just earned. */
const LibraryScreens: React.FC<LibraryScreensProps> = ({
  tab,
  onTab,
  hideBar,
  books,
  libraryLoaded,
  onOpenBook,
  onShowDetails,
  onOpenPocket,
  ...topBar
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const goals = useSettingsStore((s) => s.settings.readingGoals) ?? DEFAULT_GOALS;
  const { record, isFresh } = useReadingRecord();
  const { note, highlights } = useDailyNote(libraryLoaded);
  const [moments, setMoments] = useState<Moment[]>([]);
  const { daily } = record;

  const now = new Date();
  const today = toDateKey(now);
  const streaks = useMemo(() => goalStreaks(daily, goals), [daily, goals, today]);
  const finished = useMemo(
    () =>
      books
        .filter(({ readingStatus }) => readingStatus === 'finished')
        .sort((a, b) => (a.readingStatusUpdatedAt ?? 0) - (b.readingStatusUpdatedAt ?? 0)),
    [books],
  );
  const finishedThisYear = finished.filter(
    ({ readingStatusUpdatedAt }) =>
      !!readingStatusUpdatedAt &&
      new Date(readingStatusUpdatedAt).getFullYear() === now.getFullYear(),
  );
  const marks = useMemo(
    () =>
      listMarks({
        ...record,
        goals,
        finished: finished.length,
        highlights: highlights ?? 0,
      }),
    [record, goals, finished, highlights, today],
  );

  useEffect(() => {
    if (!isFresh || !libraryLoaded || highlights === null) return;
    const earned = takeMoments({
      today,
      stamped: (daily.get(today) ?? 0) >= goalOn(goals, today) * 60,
      marks: marks.filter((mark) => mark.earned).map(({ id }) => id),
      finished: finished.filter(({ deletedAt }) => !deletedAt),
    });
    if (earned.length) setMoments((shown) => [...shown, ...earned]);
  }, [isFresh, libraryLoaded, highlights, daily, goals, marks, finished, today]);

  const changeTab = (next: LibraryTab) => {
    if (appService?.hasHaptics) void impactFeedback('light');
    onTab(next);
  };

  return (
    <>
      {tab === 'today' && (
        <TodayScreen
          {...topBar}
          books={books}
          daily={daily}
          goals={goals}
          streaks={streaks}
          note={note}
          onOpenBook={onOpenBook}
          onShowDetails={onShowDetails}
          onOpenPocket={onOpenPocket}
          onOpenCard={() => changeTab('card')}
        />
      )}
      {tab === 'notes' && (
        <div className='min-h-0 grow overflow-y-auto'>
          <TopBar {...topBar} label={_('From all your books')} />
          <div className='mx-auto max-w-3xl px-5 pb-8'>
            <div className='mb-5 flex items-end justify-between gap-3 pt-2'>
              <h1 className='text-display text-[2.5rem]'>{_('Notes')}</h1>
              <button
                type='button'
                className='text-label touch-target py-1.5 underline underline-offset-4'
                onClick={() => setVocabularyDialogVisible(true)}
              >
                {_('Vocabulary')}
              </button>
            </div>
            <NotesView onOpen={onOpenBook} />
          </div>
        </div>
      )}
      {tab === 'card' && (
        <CardScreen
          {...topBar}
          daily={daily}
          goals={goals}
          streaks={streaks}
          marks={marks}
          finished={finishedThisYear}
          onShowDetails={onShowDetails}
        />
      )}
      {!hideBar && <HomeBar tab={tab} onChange={changeTab} />}
      {moments.length > 0 && (
        <Moments
          moments={moments}
          marks={marks}
          streak={streaks.current}
          finishedThisYear={finishedThisYear.length}
          yearlyGoal={goals.yearlyBooks}
          card={
            <ReaderCard
              isStamping
              daily={daily}
              goals={goals}
              streaks={streaks}
              days={goalWeek(daily, goals, now).map(({ date }) => date)}
              title={_('Reader’s card')}
              aside={_('Best {{number}} days', { number: streaks.longest })}
            />
          }
          onDone={() => setMoments([])}
        />
      )}
    </>
  );
};

export default LibraryScreens;
