import React, { useEffect, useState } from 'react';
import VerdictSheet from '@/components/guide/VerdictSheet';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { checkBook, guideOf, makeGuide, updateGuide } from '@/services/analysis/guideJobs';
import type { Verdict } from '@/services/analysis/verdict';
import { useBookDataStore } from '@/store/bookDataStore';
import { useGuideStore } from '@/store/guideStore';
import { useReaderStore } from '@/store/readerStore';
import type { Book } from '@/types/book';
import { eventDispatcher } from '@/utils/event';

/** Further into a book than this, the reader has made up their mind. */
const MAX_SHARE_READ = 0.2;

/** Once until the app is started again: it is the same reason for the next book. */
let hasToldOfFailure = false;

/** Looks at a book that was in the library before books were looked at, once, when it is opened. */
const GuideOffer: React.FC = () => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const bookKey = useReaderStore((s) => s.bookKeys[0]);
  const isInited = useReaderStore((s) => !!bookKey && !!s.viewStates[bookKey]?.inited);
  const [offer, setOffer] = useState<{ book: Book; verdict: Verdict } | null>(null);

  useEffect(() => {
    if (!bookKey || !isInited) return;
    const { book, bookDoc } = useBookDataStore.getState().getBookData(bookKey) ?? {};
    if (!book || !bookDoc || guideOf(book.hash)) return;
    const [page, pages] = book.progress ?? [0, 1];
    if (page / pages > MAX_SHARE_READ || book.readingStatus === 'finished') return;
    let isGone = false;
    const tell = (message: string) =>
      void eventDispatcher.dispatch('toast', { type: 'info', message, timeout: 9000 });
    checkBook({ envConfig, book, bookDoc }).then(
      (verdict) => {
        if (isGone || !verdict || guideOf(book.hash)?.way) return;
        if (verdict.way === 'read') {
          tell(_('Best read in full. {{reason}}', { reason: verdict.reason }));
        } else {
          setOffer({ book, verdict });
        }
      },
      (err) => {
        if (isGone || hasToldOfFailure) return;
        hasToldOfFailure = true;
        const reason = _(err instanceof Error ? err.message : String(err));
        tell(_('I couldn’t check if you can skim this book. {{reason}}', { reason }));
      },
    );
    return () => {
      isGone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, isInited]);

  const choose = (way: 'skim' | 'read') => {
    if (!offer) return;
    const { book } = offer;
    void updateGuide(envConfig, book.hash, (guide) => ({ ...guide, way }));
    setOffer(null);
    if (way === 'read') return;
    const bookDoc = useBookDataStore.getState().getBookData(bookKey!)?.bookDoc ?? undefined;
    void makeGuide({ envConfig, book, bookDoc });
    useGuideStore.getState().setOpen({ hash: book.hash, from: 'reader', view: 'home' });
  };

  return (
    <VerdictSheet
      book={offer?.book ?? null}
      verdict={offer?.verdict}
      title={_('Before you start')}
      onSkim={() => choose('skim')}
      onRead={() => choose('read')}
      onClose={() => choose('read')}
    />
  );
};

export default GuideOffer;
