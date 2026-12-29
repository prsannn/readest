import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import { withReadingStatus } from '@/app/library/utils/libraryUtils';
import QuestionCard from '@/components/guide/QuestionCard';
import { useEnv } from '@/context/EnvContext';
import { saveSysSettings } from '@/helpers/settings';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import { useTranslation } from '@/hooks/useTranslation';
import {
  isGuide,
  loadAnalysis,
  type MapItem,
  type SavedAnalysis,
} from '@/services/analysis/analysis';
import { makeGuide, stopGuide, updateGuide } from '@/services/analysis/guideJobs';
import { answerIdea, isGuideDone, nextIdea, wayOf } from '@/services/analysis/guides';
import { useBookDataStore } from '@/store/bookDataStore';
import { useGuideStore } from '@/store/guideStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import { formatAuthors } from '@/utils/book';
import { themeNameOf, whenBookLanded } from '@/utils/bookFlight';
import { useCoverTint } from '@/utils/coverTint';
import { eventDispatcher } from '@/utils/event';
import { showTransientHighlight } from '../../utils/transientHighlight';
import GuideEnd from './GuideEnd';
import GuideHome from './GuideHome';
import GuideMaking from './GuideMaking';
import IdeaPager from './IdeaPager';

/** The guide is read as long as it is touched this often. */
const TOUCH_MS = 20_000;
const VIEW_POLL_MS = 100;
const MAX_VIEW_WAIT_MS = 15_000;

const bookKeyOf = (hash: string) =>
  useReaderStore.getState().bookKeys.find((key) => key.startsWith(hash));

/** Goes to a place once the book under the guide is there. */
const goToPlace = async (hash: string, cfi: string) => {
  for (let left = MAX_VIEW_WAIT_MS; left > 0; left -= VIEW_POLL_MS) {
    const key = bookKeyOf(hash);
    const { getView, getViewState } = useReaderStore.getState();
    const view = key && getViewState(key)?.inited ? getView(key) : null;
    if (view) {
      await view.goTo(cfi);
      await showTransientHighlight(view, cfi);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, VIEW_POLL_MS));
  }
};

/** The guide to the open book, over the reader. The book stays loaded under it. */
const GuideScreen: React.FC = () => {
  const _ = useTranslation();
  const router = useRouter();
  const { envConfig, appService } = useEnv();
  const { open, setJob, setOpen, setView, setReading } = useGuideStore();
  const hash = open?.hash ?? '';
  const book = useLibraryStore((s) => s.library.find((candidate) => candidate.hash === hash));
  const job = useGuideStore((s) => s.jobs[hash]);
  const guide = useSettingsStore((s) => s.settings.guides?.[hash]) ?? {};
  const insets = useThemeStore((s) => s.safeAreaInsets);
  const tint = useCoverTint(book);
  const [loaded, setLoaded] = useState<{ hash: string; saved: SavedAnalysis | null } | null>(null);
  const touched = useRef(0);
  const started = useRef('');

  // A guide that was being made is there once its job is gone.
  const isMaking = job?.step === 'making' && !job.error;
  // Android freezes the app, and the making with it, once the screen goes dark.
  useScreenWakeLock(isMaking, appService?.hasWindow, appService?.isIOSApp);
  useEffect(() => {
    if (!appService || !book || isMaking) return;
    let isGone = false;
    void loadAnalysis(appService, book).then((saved) => {
      if (!isGone) setLoaded({ hash: book.hash, saved });
    });
    return () => {
      isGone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService, hash, isMaking]);

  // One that was cut short, as when the app was closed, is made after all. So is one
  // that ran into a limit, which may be over by now.
  useEffect(() => {
    if (loaded?.hash !== hash || loaded.saved || !book || started.current === hash) return;
    started.current = hash;
    if (open?.from === 'library' && (!job || job.limit) && wayOf(guide) === 'skim') {
      void makeGuide({ envConfig, book });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, hash]);

  const isReady = !!open && !!book && (isMaking || loaded?.hash === hash);
  useEffect(() => {
    // The cover that flew here gives way to the guide, not to the page under it.
    if (isReady) requestAnimationFrame(() => requestAnimationFrame(whenBookLanded.drawn));
  }, [isReady]);

  // The page in the book doesn't move, so Today has to be told that it is being read.
  const hasGuide =
    !!open && !isMaking && loaded?.hash === hash && !!loaded.saved?.result.map.length;
  useEffect(() => {
    if (!hasGuide || !book) return;
    const { [hash]: page, ...offToday } = useSettingsStore.getState().settings.offToday ?? {};
    if (page !== undefined) void saveSysSettings(envConfig, 'offToday', offToday);
    if (book.readingStatus === 'reading' || book.readingStatus === 'finished') return;
    void useLibraryStore.getState().updateBooks(envConfig, [withReadingStatus(book, 'reading')]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasGuide, hash]);

  /** Time spent with the guide is time spent with the book. */
  const markRead = useCallback(() => {
    const now = Date.now();
    if (!hash || now - touched.current < TOUCH_MS) return;
    touched.current = now;
    void eventDispatcher.dispatch('guide-read', { bookHash: hash });
  }, [hash]);

  const leave = () => {
    if (open?.from === 'reader') setOpen(null);
    else void eventDispatcher.dispatch('close-reader', { onClose: () => router.back() });
  };
  const view = open?.view ?? 'home';
  const back = () => {
    if (view === 'home') leave();
    else if (typeof view === 'object' && view.isAsking) setView({ idea: view.idea });
    else setView('home');
  };
  useKeyDownActions({ onCancel: back, enabled: !!open });

  if (!open || !book) return null;

  const saved = loaded?.hash === hash ? loaded.saved : null;
  const ideas = saved && isGuide(saved.result) ? saved.result.map : null;

  const goTo = (cfi: string) => {
    setOpen(null);
    void goToPlace(hash, cfi);
  };
  const readPages = (idea: number) => {
    const { read } = ideas![idea]!;
    if (!read) return;
    setReading({ hash, from: open.from, idea });
    void goToPlace(hash, read.cfi);
  };
  const answer = (idea: number, knew: boolean) => {
    if (appService?.hasHaptics) void impactFeedback('light');
    const next = answerIdea(guide, idea, knew, Date.now());
    void updateGuide(envConfig, hash, () => next);
    setView(isGuideDone(next) ? 'end' : { idea: nextIdea(next) });
  };
  const finish = () => {
    if (book.readingStatus !== 'finished') {
      void useLibraryStore.getState().updateBooks(envConfig, [withReadingStatus(book, 'finished')]);
    }
    leave();
  };
  const make = (isLight?: boolean) => {
    const key = bookKeyOf(hash);
    const bookDoc = key ? useBookDataStore.getState().getBookData(key)?.bookDoc : undefined;
    void updateGuide(envConfig, hash, (current) => ({ ...current, way: 'skim' }));
    void makeGuide({ envConfig, book, bookDoc: bookDoc ?? undefined, isLight });
  };
  const read = () => {
    if (!isMaking) {
      void updateGuide(envConfig, hash, (current) => ({ ...current, way: 'read' }));
    }
    setOpen(null);
  };
  /** Leaves it for later: the guide there was comes back, or else the book. */
  const wait = () => {
    setJob(hash, null);
    if (!ideas) setOpen(null);
  };
  const showsMaking = !ideas || job?.step === 'making';
  const chapterOf = ({ at }: MapItem) =>
    at ? saved!.result.chapters.findLast((chapter) => chapter.at && chapter.at <= at)?.title : '';

  const content = () => {
    if (!ideas || showsMaking) {
      return (
        <GuideMaking
          book={book}
          job={job}
          refusal={saved && !saved.result.map.length ? saved.result.typeReason : undefined}
          isOld={!!saved && !ideas}
          hasGuide={!!ideas}
          onMake={() => make()}
          onMakeLight={() => make(true)}
          onWait={wait}
          onStop={() => stopGuide(hash)}
          onRead={read}
        />
      );
    }
    if (view === 'home') {
      return (
        <GuideHome
          saved={saved!}
          guide={guide}
          label={formatAuthors(book.author, book.primaryLanguage) || book.title}
          onIdea={(idea) => setView({ idea })}
          onEnd={() => setView('end')}
          onOpenBook={() => setOpen(null)}
          onGo={goTo}
          onMakeAgain={() => make()}
        />
      );
    }
    if (view === 'end') {
      return (
        <GuideEnd
          result={saved!.result}
          guide={guide}
          onHome={() => setView('home')}
          onGo={goTo}
          onDone={finish}
        />
      );
    }
    const idea = ideas[view.idea];
    if (view.isAsking && idea) {
      return (
        <QuestionCard
          key={view.idea}
          label={_('Idea {{number}}', { number: view.idea + 1 })}
          aside={_('Say it before you look')}
          question={idea.question ?? ''}
          answer={idea.answer ?? ''}
          missedHint={_('If you missed it, it comes back first in your next review.')}
          onAnswer={(knew) => answer(view.idea, knew)}
        />
      );
    }
    return (
      <IdeaPager
        ideas={ideas}
        at={Math.min(view.idea, ideas.length - 1)}
        isAnswered={(i) => !!guide.answers?.[i]}
        placeOf={chapterOf}
        onIdea={(next) => setView({ idea: next })}
        onHome={() => setView('home')}
        onReadPages={readPages}
        onAsk={(asked) => setView({ idea: asked, isAsking: true })}
        onShowQuote={(shown) => goTo(ideas[shown]!.quote!.cfi)}
      />
    );
  };
  const isPanel = typeof view === 'object' && view.isAsking && !showsMaking;

  return (
    <div
      role='dialog'
      aria-modal='true'
      aria-label={_('Guide to {{title}}', { title: book.title })}
      data-theme={themeNameOf('library')}
      className={`guide fixed inset-0 z-[46] flex flex-col select-none ${
        isPanel ? 'guide-panel guide-full' : 'bg-base-200 eink:bg-base-100 text-base-content'
      }`}
      style={{
        ...tint,
        paddingTop: insets?.top ?? 0,
        paddingBottom: (insets?.bottom ?? 0) / 2,
      }}
      onPointerDown={markRead}
    >
      {(isMaking || loaded?.hash === hash) && (
        <div
          key={typeof view === 'object' ? (view.isAsking ? 'question' : 'ideas') : view}
          className='guide-in flex min-h-0 grow flex-col'
        >
          {content()}
        </div>
      )}
    </div>
  );
};

export default GuideScreen;
