import clsx from 'clsx';
import React, { useLayoutEffect, useRef } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { Book } from '@/types/book';
import { filtersFor, isOnShelf, SHELF_NAMES, type ShelfFilter } from '../../utils/shelves';

interface LibraryHeadingProps {
  books: Book[];
  filter: ShelfFilter;
  onFilter: (filter: ShelfFilter) => void;
}

/** The title over all books, and the shelves to narrow them to. */
const LibraryHeading: React.FC<LibraryHeadingProps> = ({ books, filter, onFilter }) => {
  const _ = useTranslation();
  const pill = useRef<HTMLSpanElement>(null);
  const chosen = useRef<HTMLButtonElement>(null);
  const place = useRef<{ left: number; width: number } | null>(null);

  // The pill slides from the old choice to the new one.
  useLayoutEffect(() => {
    const el = pill.current;
    const button = chosen.current;
    if (!el || !button) return;
    const to = { left: button.offsetLeft, width: button.offsetWidth };
    Object.assign(el.style, { left: `${to.left}px`, width: `${to.width}px` });
    const from = place.current;
    place.current = to;
    if (!from || !to.width || from.left === to.left || !el.animate) return;
    button.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (document.documentElement.getAttribute('data-eink') === 'true') return;
    el.animate(
      [
        {
          transform: `translateX(${from.left - to.left}px) scaleX(${from.width / to.width})`,
        },
        { transform: 'none' },
      ],
      { duration: 420, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
    );
  }, [filter, books]);

  const count = books.filter((book) => !book.deletedAt && isOnShelf(filter, book)).length;
  return (
    <div className='shrink-0 pb-1'>
      <div className='flex items-baseline justify-between gap-3 px-4 pt-3 sm:px-6'>
        <h1 className='text-display text-[2.5rem]'>{_('Library')}</h1>
        <span className='text-label text-base-content/70'>
          {count === 1 ? _('1 book') : _('{{number}} books', { number: count })}
        </span>
      </div>
      <div className='no-scrollbar bg-base-200 eink:bg-base-100 relative isolate flex gap-1 overflow-x-auto px-3 pt-2 sm:px-5'>
        {filtersFor(books).map((id) => (
          <button
            key={id}
            ref={id === filter ? chosen : undefined}
            type='button'
            aria-pressed={id === filter}
            className={clsx(
              'text-label h-9 shrink-0 rounded-full px-3.5',
              id !== filter && 'text-base-content/75',
            )}
            onClick={() => onFilter(id)}
          >
            {_(SHELF_NAMES[id])}
          </button>
        ))}
        {/* On top, inverting what it covers, so a label turns as the pill reaches it. */}
        <span
          ref={pill}
          aria-hidden='true'
          className='pointer-events-none absolute top-2 h-9 origin-left rounded-full bg-white mix-blend-difference'
        />
      </div>
    </div>
  );
};

export default LibraryHeading;
