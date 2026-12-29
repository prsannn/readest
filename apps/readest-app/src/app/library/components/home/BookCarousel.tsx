import clsx from 'clsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PiDotsThree } from 'react-icons/pi';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import Menu from '@/components/Menu';
import MenuItem from '@/components/MenuItem';
import { useEnv } from '@/context/EnvContext';
import { useMedianPageDurationSecs } from '@/hooks/useMedianPageDurationSecs';
import { useTranslation } from '@/hooks/useTranslation';
import {
  isGuideDone,
  minutesLeft,
  nextIdea,
  wayOf,
  type BookGuide,
  type BookGuides,
} from '@/services/analysis/guides';
import type { Book } from '@/types/book';
import { formatAuthors } from '@/utils/book';
import { canMove } from '@/utils/menuMotion';
import { getDirFromUILanguage } from '@/utils/rtl';
import { formatMinutes } from '@/utils/time';
import {
  formatTimeLeft,
  getDisplayedTimeRemaining,
  getProgressPercentage,
} from '../../utils/libraryUtils';
import { isStarted } from '../../utils/shelves';
import PopupMenu from '../PopupMenu';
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
  guide: BookGuide | undefined;
  index: number;
  isFront: boolean;
  onMenu: (button: HTMLElement) => void;
}> = ({ book, guide, index, isFront, onMenu }) => {
  const _ = useTranslation();
  const pace = useMedianPageDurationSecs(book.hash) ?? undefined;
  const isReading = isStarted(book);
  const share = isReading ? (getProgressPercentage(book) ?? 0) : 0;
  const minutes = isReading ? getDisplayedTimeRemaining(book, pace) : undefined;
  // A book that is skimmed goes by its ideas, not by its pages.
  const ideas = wayOf(guide) === 'skim' ? guide?.minutes : undefined;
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
          aria-label={_('Book options')}
          aria-haspopup='menu'
          onClick={(event) => onMenu(event.currentTarget)}
        >
          <PiDotsThree className='size-6' aria-hidden='true' />
        </button>
      </div>
      <p className='text-label text-base-content/70 mt-1.5 truncate' dir='auto'>
        {formatAuthors(book.author, book.primaryLanguage)}
      </p>
      {ideas ? (
        <>
          <div className='mt-4 flex gap-1.25' aria-hidden='true'>
            {ideas.map((_minutes, i) => (
              <span
                key={i}
                className={clsx(
                  'h-2.75 flex-1',
                  guide!.answers?.[i]
                    ? 'bg-base-content'
                    : 'not-eink:bg-base-content/20 eink:border eink:border-base-content',
                )}
              />
            ))}
          </div>
          <p className='text-label mt-2 flex justify-between'>
            <span>
              {isGuideDone(guide!)
                ? _('Guide finished')
                : _('Idea {{number}} of {{total}}', {
                    number: nextIdea(guide!) + 1,
                    total: ideas.length,
                  })}
            </span>
            {!isGuideDone(guide!) && (
              <span>{_('{{time}} left', { time: formatMinutes(minutesLeft(guide!), _) })}</span>
            )}
          </p>
        </>
      ) : (
        <>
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
        </>
      )}
    </div>
  );
};

interface BookCarouselProps {
  books: Book[];
  guides?: BookGuides;
  onOpen: (book: Book) => void;
  onDetails: (book: Book) => void;
  onTakeOff: (book: Book) => void;
  onWay: (book: Book, way: 'skim' | 'read') => void;
}

/** The books being read, side by side; the one in front can be read on. */
const BookCarousel: React.FC<BookCarouselProps> = ({
  books,
  guides = {},
  onOpen,
  onDetails,
  onTakeOff,
  onWay,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const scroller = useRef<HTMLDivElement>(null);
  const passed = useRef(0);
  const [index, setIndex] = useState(0);
  const [menu, setMenu] = useState<{ book: Book; button: HTMLElement } | null>(null);
  const glow = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);
  const gapAt = useRef<number | null>(null);
  const front = Math.min(index, books.length - 1);
  const menuWay = menu && wayOf(guides[menu.book.hash]);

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

  const takeOff = async (book: Book) => {
    const at = books.indexOf(book);
    const cover = scroller.current?.children[at]?.firstElementChild as HTMLElement | null;
    if (cover && canMove(cover)) {
      const leaving = { duration: 200, easing: 'ease-in', fill: 'forwards' } as const;
      for (const el of [glow.current, lines.current]) el?.animate({ opacity: 0 }, leaving);
      await cover.animate({ opacity: 0, scale: 0.8 }, leaving).finished.catch(() => {});
      gapAt.current = at;
    }
    onTakeOff(book);
  };

  // The others close the gap: from the end side, or from the start after the last book.
  useLayoutEffect(() => {
    const at = gapAt.current;
    const el = scroller.current;
    if (at === null || !el) return;
    gapAt.current = null;
    for (const faded of [glow.current, lines.current]) {
      for (const animation of faded?.getAnimations() ?? []) animation.cancel();
      faded?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
    }
    const wasLast = at >= books.length;
    const from = (wasLast ? -PITCH : PITCH) * (getDirFromUILanguage() === 'rtl' ? -1 : 1);
    for (const slide of [...el.children].slice(wasLast ? 0 : at)) {
      slide.animate([{ translate: `${from}px` }, { translate: '0px' }], {
        duration: 420,
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
      });
    }
  }, [books]);

  return (
    <section className='relative'>
      <div
        ref={glow}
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
        <div ref={lines} className='grid grid-cols-1'>
          {books.map((book, i) => (
            <BookLine
              key={book.hash}
              book={book}
              guide={guides[book.hash]}
              index={i}
              isFront={i === front}
              onMenu={(button) => setMenu({ book, button })}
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
      {menu &&
        // Above the page, whose moving parts would hold it in.
        createPortal(
          <PopupMenu anchor={menu.button} onClose={() => setMenu(null)}>
            <Menu
              className='dropdown-content no-triangle bg-base-100 rounded-box relative! z-[1] mt-0! min-w-56 p-2 shadow-sm'
              onCancel={() => setMenu(null)}
            >
              <MenuItem
                noIcon
                label={_('Book Details')}
                onClick={() => {
                  setMenu(null);
                  onDetails(menu.book);
                }}
              />
              {guides[menu.book.hash]?.verdict?.type !== 'fiction' && (
                <MenuItem
                  noIcon
                  label={menuWay === 'skim' ? _('Read it in full') : _('Skim it with a guide')}
                  onClick={() => {
                    setMenu(null);
                    onWay(menu.book, menuWay === 'skim' ? 'read' : 'skim');
                  }}
                />
              )}
              <MenuItem
                noIcon
                label={_('Remove from Today')}
                description={_('Stays in your library')}
                onClick={() => {
                  setMenu(null);
                  void takeOff(menu.book);
                }}
              />
            </Menu>
          </PopupMenu>,
          document.body,
        )}
    </section>
  );
};

export default BookCarousel;
