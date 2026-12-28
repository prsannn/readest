import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { Pocket } from '../../utils/shelves';
import BoundBook from './BoundBook';

// Where up to three covers stand in the pocket, the last one in front.
const PLACES = [
  { insetInlineStart: '8%', top: 16, rotate: '-8deg' },
  { insetInlineStart: '45%', top: 20, rotate: '7deg' },
  { insetInlineStart: '26%', top: 4, rotate: '-1deg' },
];

/** The shelves as pockets with their books sticking out. */
const ShelfPockets: React.FC<{ pockets: Pocket[]; onOpen: (pocket: Pocket) => void }> = ({
  pockets,
  onOpen,
}) => {
  const _ = useTranslation();
  return (
    <ul className='grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-4'>
      {pockets.map((pocket) => {
        const shown = pocket.books.slice(0, 3).reverse();
        const places = shown.length === 1 ? PLACES.slice(2) : PLACES;
        return (
          <li key={pocket.id}>
            <button
              type='button'
              className='block w-full text-start'
              onClick={() => onOpen(pocket)}
            >
              <span aria-hidden='true' className='relative block h-41 overflow-hidden'>
                {shown.map((book, i) => (
                  <BoundBook
                    key={book.hash}
                    book={book}
                    className='absolute! w-[48%]'
                    style={places[i]}
                  />
                ))}
                <span className='pocket-front absolute inset-x-0 bottom-0 top-[50%]' />
              </span>
              <span className='text-label mt-2.5 block text-xs'>
                <span className='block truncate' dir='auto'>
                  {pocket.id.startsWith('group:') ? pocket.name : _(pocket.name)}
                </span>
                <span className='text-base-content/60 block'>
                  {pocket.books.length === 1
                    ? _('1 book')
                    : _('{{number}} books', { number: pocket.books.length })}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

export default ShelfPockets;
