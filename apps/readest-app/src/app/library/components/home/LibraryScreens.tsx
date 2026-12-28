import React, { useEffect, useMemo, useRef, useState } from 'react';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import NotesView from '@/components/notes/NotesView';
import { setVocabularyDialogVisible } from '@/components/vocabulary/VocabularyDialog';
import { useEnv } from '@/context/EnvContext';
import { saveSysSettings } from '@/helpers/settings';
import { useDailyNote } from '@/hooks/useDailyNote';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { useReadingRecord } from '@/hooks/useReadingRecord';
import { useTranslation } from '@/hooks/useTranslation';
import { stopGuide, updateGuide } from '@/services/analysis/guideJobs';
import { dueReviews, type DueReview } from '@/services/analysis/guides';
import { DEFAULT_GOALS, goalOn, goalStreaks, goalWeek } from '@/services/goals/goals';
import { listMarks } from '@/services/goals/marks';
import { takeMoments, type Moment } from '@/services/goals/moments';
import { toDateKey } from '@/services/statistics/readingStats';
import { useLibraryTabStore, type LibraryTab } from '@/store/libraryTabStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';
import { whenBookLanded } from '@/utils/bookFlight';
import { takeOffToday, type Pocket } from '../../utils/shelves';
import AddedBook from '../AddedBook';
import CardScreen from './CardScreen';
import HomeBar from './HomeBar';
import Moments from './Moments';
import ReaderCard from './ReaderCard';
import ReviewScreen from './ReviewScreen';
import TodayScreen from './TodayScreen';
import TopBar, { type TopBarProps } from './TopBar';

// The other screens are made once the first one has settled.
const PREPARE_MS = 1200;
const TABS: LibraryTab[] = ['library', 'today', 'notes', 'card'];

type Screens = Record<LibraryTab, React.ReactNode>;

/** The open screen. A search or a group is always on the shelf. */
const useOpenScreen = (isShelfOnly: boolean): LibraryTab => {
  const tab = useLibraryTabStore((s) => s.tab);
  return isShelfOnly ? 'library' : tab;
};

/**
 * The screens, one on top of the other. A closed one stays as it is under the
 * open one: building it again, or only hiding it (its whole content is styled
 * anew), is what made changing screens stutter. This alone follows the open
 * screen, so a change renders no screen again.
 */
const ScreenStack: React.FC<{ screens: Screens; isShelfOnly: boolean; isReady: boolean }> = ({
  screens,
  isShelfOnly,
  isReady,
}) => {
  const { appService } = useEnv();
  const open = useOpenScreen(isShelfOnly);
  const [isPrepared, setIsPrepared] = useState(false);
  const firstOpen = useRef(open);
  const hasMoved = useRef(false);
  if (open !== firstOpen.current) hasMoved.current = true;

  useEffect(() => {
    if (!isReady) return;
    const timer = setTimeout(() => React.startTransition(() => setIsPrepared(true)), PREPARE_MS);
    return () => clearTimeout(timer);
  }, [isReady]);

  return (
    <div className='relative isolate min-h-0 grow'>
      {TABS.map(
        (id) =>
          // The shelf also takes imports and deletions, so it is always there.
          (id === 'library' || (isReady && (open === id || isPrepared))) && (
            <div
              key={id}
              data-closed={open === id ? undefined : ''}
              aria-hidden={open !== id}
              // Costs a restyle of the screen, for a keyboard phones don't have.
              inert={!appService?.isMobile && open !== id}
              // Attributes, not classes: a class change restyles all that is inside.
              data-moved={hasMoved.current ? '' : undefined}
              className='library-screen absolute inset-0 flex flex-col'
            >
              {screens[id]}
            </div>
          ),
      )}
    </div>
  );
};

const ScreensBar: React.FC<{ isShelfOnly: boolean; onTab: (tab: LibraryTab) => void }> = ({
  isShelfOnly,
  onTab,
}) => <HomeBar tab={useOpenScreen(isShelfOnly)} onChange={onTab} />;

/** The phone's back key goes up a group, then to Today, and only then leaves. */
const BackKey: React.FC<{ isShelfOnly: boolean; hasBooks: boolean; onBack: () => void }> = ({
  isShelfOnly,
  hasBooks,
  onBack,
}) => {
  const { appService } = useEnv();
  const open = useOpenScreen(isShelfOnly);
  useKeyDownActions({
    onCancel: onBack,
    enabled: !!appService?.isAndroidApp && hasBooks && open !== 'today',
  });
  return null;
};

interface LibraryScreensProps extends TopBarProps {
  /** Only the shelf can be open now. */
  isShelfOnly: boolean;
  onTab: (tab: LibraryTab) => void;
  onBack: () => void;
  /** The bar gives way to other bars at the bottom. */
  hideBar: boolean;
  books: Book[];
  libraryLoaded: boolean;
  onOpenBook: (book: Book, cfi?: string) => void;
  onShowDetails: (book: Book) => void;
  onOpenPocket: (pocket: Pocket) => void;
  /** The shelf itself, the library screen. */
  children: React.ReactNode;
}

/** The screens beside the shelf, the bar between them, and what was just earned. */
const LibraryScreens: React.FC<LibraryScreensProps> = ({
  isShelfOnly,
  onTab,
  onBack,
  hideBar,
  books,
  libraryLoaded,
  onOpenBook,
  onShowDetails,
  onOpenPocket,
  children,
  ...topBar
}) => {
  const _ = useTranslation();
  const { appService, envConfig } = useEnv();
  const goals = useSettingsStore((s) => s.settings.readingGoals) ?? DEFAULT_GOALS;
  const offToday = useSettingsStore((s) => s.settings.offToday);
  const guides = useSettingsStore((s) => s.settings.guides);
  const [reviewed, setReviewed] = useState<{ book: Book; review: DueReview } | null>(null);
  const { record, isFresh } = useReadingRecord();
  const { note, highlights } = useDailyNote(libraryLoaded);
  const [moments, setMoments] = useState<Moment[]>([]);
  const { daily } = record;

  const now = new Date();
  const today = toDateKey(now);
  const due = useMemo(() => {
    for (const review of dueReviews(guides ?? {}, Date.now())) {
      const book = books.find(({ hash, deletedAt }) => hash === review.hash && !deletedAt);
      if (book) return { book, review };
    }
    return undefined;
    // Another day brings others.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guides, books, today]);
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
    if (!earned.length) return;
    // Not over the book still on its way back to the shelf.
    void whenBookLanded().then(() => setMoments((shown) => [...shown, ...earned]));
  }, [isFresh, libraryLoaded, highlights, daily, goals, marks, finished, today]);

  useEffect(() => {
    if (libraryLoaded) whenBookLanded.libraryShown();
  }, [libraryLoaded]);

  const changeTab = (next: LibraryTab) => {
    if (appService?.hasHaptics) void impactFeedback('light');
    onTab(next);
  };

  return (
    <>
      <BackKey
        isShelfOnly={isShelfOnly}
        hasBooks={books.some((book) => !book.deletedAt)}
        onBack={onBack}
      />
      <ScreenStack
        isShelfOnly={isShelfOnly}
        isReady={libraryLoaded}
        screens={{
          library: children,
          today: (
            <TodayScreen
              {...topBar}
              books={books}
              daily={daily}
              goals={goals}
              streaks={streaks}
              note={note}
              offToday={offToday}
              guides={guides}
              review={due && { ...due.review, title: due.book.title }}
              onOpenBook={onOpenBook}
              onShowDetails={onShowDetails}
              onTakeOff={(book) =>
                void saveSysSettings(envConfig, 'offToday', takeOffToday(offToday ?? {}, book))
              }
              onWay={(book, way) => {
                if (way === 'read') stopGuide(book.hash);
                void updateGuide(envConfig, book.hash, (guide) => ({ ...guide, way }));
                if (way === 'skim') onOpenBook(book);
              }}
              onReview={() => due && setReviewed(due)}
              onOpenPocket={onOpenPocket}
              onOpenCard={() => changeTab('card')}
            />
          ),
          notes: (
            <div className='min-h-0 grow overflow-y-auto'>
              <TopBar {...topBar} title={_('Notes')} label={_('From all your books')} />
              <div className='mx-auto max-w-3xl px-5 pb-8'>
                <div className='mb-5 flex items-end justify-between gap-3 pt-2'>
                  <h1 className='text-display text-[2.5rem]'>{_('Notes')}</h1>
                  <button
                    type='button'
                    className='press text-label touch-target py-1.5 underline underline-offset-4'
                    onClick={() => setVocabularyDialogVisible(true)}
                  >
                    {_('Vocabulary')}
                  </button>
                </div>
                <NotesView onOpen={onOpenBook} />
              </div>
            </div>
          ),
          card: (
            <CardScreen
              {...topBar}
              daily={daily}
              goals={goals}
              streaks={streaks}
              marks={marks}
              finished={finishedThisYear}
              onShowDetails={onShowDetails}
            />
          ),
        }}
      />
      {!hideBar && <ScreensBar isShelfOnly={isShelfOnly} onTab={changeTab} />}
      {reviewed && <ReviewScreen {...reviewed} onClose={() => setReviewed(null)} />}
      <AddedBook onOpen={onOpenBook} />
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
