import * as CFI from 'foliate-js/epubcfi.js';
import clsx from 'clsx';
import React, { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { loadAnalysis, type MapItem } from '@/services/analysis/analysis';
import { useBookProgress } from '@/store/readerProgressStore';
import { useGuideStore } from '@/store/guideStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { useThemeStore } from '@/store/themeStore';

/** Whether the page on screen reaches the end of the pages. */
const isPast = (location: string | undefined, endCfi: string) => {
  if (!location) return false;
  try {
    return CFI.compare(CFI.collapse(location, true), endCfi) >= 0;
  } catch {
    return false;
  }
};

/** While an idea's pages are read: the way back to it, which stands out at their end. */
const GuidePill: React.FC = () => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const { reading, setOpen, setReading } = useGuideStore();
  const hash = reading?.hash ?? '';
  const bookKey = useReaderStore((s) => s.bookKeys.find((key) => !!hash && key.startsWith(hash)));
  const hoveredBookKey = useReaderStore((s) => s.hoveredBookKey);
  const location = useBookProgress(bookKey ?? '')?.location;
  const insets = useThemeStore((s) => s.safeAreaInsets);
  const [idea, setIdea] = useState<MapItem | null>(null);

  useEffect(() => {
    setIdea(null);
    const book = useLibraryStore.getState().getBookByHash(hash);
    if (!appService || !book || !reading) return;
    void loadAnalysis(appService, book).then((saved) =>
      setIdea(saved?.result.map[reading.idea] ?? null),
    );
  }, [appService, hash, reading]);

  // The reader's bars take its place.
  if (!reading || !idea?.read || hoveredBookKey) return null;
  const isRead = isPast(location, idea.read.endCfi);
  return (
    <div
      className='guide-in pointer-events-none fixed inset-x-0 bottom-0 z-[15] flex justify-center px-4'
      style={{ paddingBottom: (insets?.bottom ?? 0) / 2 + 10 }}
    >
      <div
        className={clsx(
          'eink-bordered pointer-events-auto flex h-11 items-center rounded-full shadow-lg',
          isRead ? 'bg-base-content text-base-100' : 'bg-base-300 text-base-content',
        )}
      >
        <button
          type='button'
          className='press text-label h-full ps-5 pe-3 font-medium'
          onClick={() =>
            setOpen({
              hash,
              from: reading.from,
              view: { idea: reading.idea, isAsking: isRead },
            })
          }
        >
          {isRead
            ? _('To the question')
            : _('Back to idea {{number}}', { number: reading.idea + 1 })}
        </button>
        <button
          type='button'
          aria-label={_('Hide')}
          className='press flex h-full w-10 items-center justify-center border-s border-current/20 pe-1 text-base'
          onClick={() => setReading(null)}
        >
          ×
        </button>
      </div>
    </div>
  );
};

export default GuidePill;
