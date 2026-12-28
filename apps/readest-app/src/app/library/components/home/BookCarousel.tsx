import React, { useEffect, useRef, useState } from 'react';
import { PiDotsThree } from 'react-icons/pi';
import { useMedianPageDurationSecs } from '@/hooks/useMedianPageDurationSecs';
import { useTranslation } from '@/hooks/useTranslation';
import type { Book } from '@/types/book';
import { formatAuthors } from '@/utils/book';
import {
  formatTimeLeft,
  getDisplayedTimeRemaining,
  getProgressPercentage,
} from '../../utils/libraryUtils';
import { shelfOf } from '../../utils/shelves';
import BoundBook from './BoundBook';

const SLIDE = 180;
const GAP = 18;
const SHRINK = 0.13;

const BookLine: React.FC<{ book: Book; onOpen: () => void; onDetails: () => void }> = ({
  book,
  onOpen,
  onDetails,
}) => {
  const _ = useTranslation();
  const pace = useMedianPageDurationSecs(book.hash) ?? undefined;
  const isReading = shelfOf(book) === 'reading';
  const share = isReading ? (getProgressPercentage(book) ?? 0) : 0;
  const minutes = isReading ? getDisplayedTimeRemaining(book, pace) : undefined;
  return (
    <div className='relative -mt-10 px-5 pt-5'>
      <div key={book.hash} className='info-in'>
        <div className='flex items-start justify-between gap-3'>
          <h2 className='text-display line-clamp-2 min-w-0 text-[1.6875rem]' dir='auto'>
            {book.title}
          </h2>
          <button
            type='button'
            className='touch-target -me-1 mt-1 shrink-0 rounded-full p-1'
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
      <button
        type='button'
        className='btn btn-contrast text-label mt-4 h-13 w-full rounded-full text-[0.8125rem] font-medium'
        onClick={onOpen}
      >
        {isReading ? _('Continue') : _('Start reading')}
      </button>
    </div>
  );
};

interface BookCarouselProps {
  books: Book[];
  onOpen: (book: Book) => void;
  onDetails: (book: Book) => void;
  /** The book in front changed. */
  onFront: (book: Book) => void;
}

/** The books being read, side by side; the one in front can be read on. */
const BookCarousel: React.FC<BookCarouselProps> = ({ books, onOpen, onDetails, onFront }) => {
  const scroller = useRef<HTMLDivElement>(null);
  const slides = useRef<(HTMLButtonElement | null)[]>([]);
  const frame = useRef(0);
  const [index, setIndex] = useState(0);
  const front = Math.min(index, books.length - 1);

  const settle = () => {
    // Negative in a right-to-left UI.
    const at = Math.abs(scroller.current?.scrollLeft ?? 0) / (SLIDE + GAP);
    slides.current.forEach((slide, i) => {
      if (slide) slide.style.scale = String(1 - SHRINK * Math.min(1, Math.abs(i - at)));
    });
    const next = Math.max(0, Math.min(books.length - 1, Math.round(at)));
    if (next !== index) {
      setIndex(next);
      onFront(books[next]!);
    }
  };

  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => {
    settleRef.current();
    return () => cancelAnimationFrame(frame.current);
  }, [books]);

  return (
    <section>
      <div
        ref={scroller}
        className='no-scrollbar relative flex snap-x snap-mandatory scroll-ps-5 items-end overflow-x-auto overscroll-x-contain px-5 pb-16 pt-6'
        style={{ gap: GAP, paddingInlineEnd: `max(20px, calc(100% - ${SLIDE + 20}px))` }}
        onScroll={() => {
          cancelAnimationFrame(frame.current);
          frame.current = requestAnimationFrame(settle);
        }}
      >
        {books.map((book, i) => (
          <button
            key={book.hash}
            ref={(el) => {
              slides.current[i] = el;
            }}
            type='button'
            aria-label={book.title}
            className='shrink-0 origin-bottom-left snap-start rtl:origin-bottom-right'
            style={{ width: SLIDE }}
            onClick={() => {
              if (i === front) onOpen(book);
              else
                slides.current[i]?.scrollIntoView({
                  behavior: 'smooth',
                  block: 'nearest',
                  inline: 'start',
                });
            }}
          >
            <BoundBook book={book} className='w-full' />
          </button>
        ))}
      </div>
      {books[front] && (
        <BookLine
          book={books[front]}
          onOpen={() => onOpen(books[front]!)}
          onDetails={() => onDetails(books[front]!)}
        />
      )}
    </section>
  );
};

export default BookCarousel;
