import clsx from 'clsx';
import React, { useEffect, useRef, useState } from 'react';
import { PiDotsThree } from 'react-icons/pi';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import { useEnv } from '@/context/EnvContext';
import { useMedianPageDurationSecs } from '@/hooks/useMedianPageDurationSecs';
import { useTranslation } from '@/hooks/useTranslation';
import type { Book } from '@/types/book';
import { formatAuthors } from '@/utils/book';
import {
  formatTimeLeft,
  getDisplayedTimeRemaining,
  getProgressPercentage,
} from '../../utils/libraryUtils';
import { isStarted } from '../../utils/shelves';
import BoundBook from './BoundBook';
import CoverGlow from './CoverGlow';

const SLIDE = 180;
const GAP = 18;
const PITCH = SLIDE + GAP;

/** Ties an element of the book to the scroll position: see `book-stage` in globals.css. */
const inStep = (index: number) =>
  ({ '--i': index, '--pitch': `${PITCH}px` }) as React.CSSProperties;

const BookLine: React.FC<{
  book: Book;
  index: number;
  isFront: boolean;
  onDetails: () => void;
}> = ({ book, index, isFront, onDetails }) => {
  const _ = useTranslation();
  const pace = useMedianPageDurationSecs(book.hash) ?? undefined;
  const isReading = isStarted(book);
  const share = isReading ? (getProgressPercentage(book) ?? 0) : 0;
  const minutes = isReading ? getDisplayedTimeRemaining(book, pace) : undefined;
  return (
    <div
      inert={!isFront}
      aria-hidden={!isFront}
      className={clsx(
        'book-line col-start-1 row-start-1 flex flex-col justify-end',
        // Without scroll timelines only the front one shows.
        !isFront && 'eink:invisible not-supports-[timeline-scope:--books]:invisible',
      )}
      style={inStep(index)}
    >
      <div className='flex items-start justify-between gap-3'>
        <h2 className='text-display line-clamp-2 min-w-0 text-[1.6875rem]' dir='auto'>
          {book.title}
        </h2>
        <button
          type='button'
          className='press touch-target -me-1 mt-1 shrink-0 rounded-full p-1'
          aria-label={_('Show Book Details')}
          onClick={onDetails}
        >
          <PiDotsThree className='size-6' aria-hidden='true' />
        </button>
      </div>
      <p className='text-label text-base-content/70 mt-1.5 truncate' dir='auto'>
        {formatAuthors(book.author, book.primaryLanguage)}
      </p>
      <div className='relative mt-4' aria-hidden='true'>
        <div className='tick-bar bg-base-content/20 eink:invisible' />
        <div
          className='tick-bar bg-base-content absolute start-0 top-0'
          style={{ width: `${share}%` }}
        />
      </div>
      <p className='text-label mt-2 flex justify-between'>
        <span>{isReading ? _('{{percent}}% read', { percent: share }) : _('Not started')}</span>
        {!!minutes && <span>{formatTimeLeft(minutes, _)}</span>}
      </p>
    </div>
  );
};

interface BookCarouselProps {
  books: Book[];
  onOpen: (book: Book) => void;
  onDetails: (book: Book) => void;
}

/** The books being read, side by side; the one in front can be read on. */
const BookCarousel: React.FC<BookCarouselProps> = ({ books, onOpen, onDetails }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const scroller = useRef<HTMLDivElement>(null);
  const passed = useRef(0);
  const [index, setIndex] = useState(0);
  const front = Math.min(index, books.length - 1);

  // Negative in a right-to-left UI.
  const nearest = () =>
    Math.max(
      0,
      Math.min(books.length - 1, Math.round(Math.abs(scroller.current?.scrollLeft ?? 0) / PITCH)),
    );
  const nearestRef = useRef(nearest);
  nearestRef.current = nearest;

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    // Rendering waits until the books stand still; only the tick is immediate.
    const settle = () => setIndex(nearestRef.current());
    const onScroll = () => {
      const at = nearestRef.current();
      if (at === passed.current) return;
      passed.current = at;
      if (appService?.hasHaptics) void impactFeedback('light');
      if (!('onscrollend' in window)) settle();
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('scrollend', settle);
    return () => {
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('scrollend', settle);
    };
  }, [appService]);

  return (
    <section className='relative'>
      <div
        aria-hidden='true'
        className='eink:hidden pointer-events-none absolute inset-x-0 -top-60 h-160 overflow-hidden'
      >
        {books.map((book, i) => (
          <CoverGlow
            key={book.hash}
            book={book}
            className={clsx(
              'book-glow absolute inset-0 h-full w-full',
              i === front ? 'opacity-40' : 'opacity-0',
            )}
            style={inStep(i)}
          />
        ))}
        <div className='from-base-200 absolute inset-x-0 bottom-0 h-[68%] bg-linear-to-t to-transparent' />
      </div>
      <div
        ref={scroller}
        className='book-scroller no-scrollbar relative flex snap-x snap-mandatory scroll-ps-5 items-end overflow-x-auto overscroll-x-contain px-5 pb-16 pt-6'
        style={{ gap: GAP, paddingInlineEnd: `max(20px, calc(100% - ${SLIDE + 20}px))` }}
      >
        {books.map((book, i) => (
          <div
            key={book.hash}
            className='book-slide shrink-0 origin-bottom-left snap-start rtl:origin-bottom-right'
            style={{ width: SLIDE, ...inStep(i) }}
          >
            <button
              type='button'
              aria-label={book.title}
              className='press block w-full'
              onClick={() => {
                if (i === nearest()) onOpen(book);
                else
                  scroller.current?.scrollTo({
                    left: Math.sign(scroller.current.scrollLeft || 1) * i * PITCH,
                    behavior: 'smooth',
                  });
              }}
            >
              <BoundBook book={book} className='w-full' />
            </button>
          </div>
        ))}
      </div>
      <div className='relative -mt-10 px-5 pt-5'>
        <div className='grid'>
          {books.map((book, i) => (
            <BookLine
              key={book.hash}
              book={book}
              index={i}
              isFront={i === front}
              onDetails={() => onDetails(book)}
            />
          ))}
        </div>
        <button
          type='button'
          className='press btn btn-contrast text-label mt-4 h-13 w-full rounded-full text-[0.8125rem] font-medium'
          onClick={() => onOpen(books[nearest()]!)}
        >
          {books[front] && isStarted(books[front]) ? _('Continue') : _('Start reading')}
        </button>
      </div>
    </section>
  );
};

export default BookCarousel;
