import clsx from 'clsx';
import React from 'react';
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
  const count = books.filter((book) => !book.deletedAt && isOnShelf(filter, book)).length;
  return (
    <div className='shrink-0 pb-1'>
      <div className='flex items-baseline justify-between gap-3 px-4 pt-3 sm:px-6'>
        <h1 className='text-display text-[2.5rem]'>{_('Library')}</h1>
        <span className='text-label text-base-content/70'>
          {count === 1 ? _('1 book') : _('{{number}} books', { number: count })}
        </span>
      </div>
      <div className='no-scrollbar flex gap-1 overflow-x-auto px-3 pt-2 sm:px-5'>
        {filtersFor(books).map((id) => (
          <button
            key={id}
            type='button'
            aria-pressed={id === filter}
            className={clsx(
              'text-label h-9 shrink-0 rounded-full px-3.5',
              id === filter ? 'bg-base-content text-base-200' : 'text-base-content/75',
            )}
            onClick={() => onFilter(id)}
          >
            {_(SHELF_NAMES[id])}
          </button>
        ))}
      </div>
    </div>
  );
};

export default LibraryHeading;
