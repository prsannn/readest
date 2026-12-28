import clsx from 'clsx';
import React from 'react';
import BookCover from '@/components/BookCover';
import type { Book } from '@/types/book';

/** A cover drawn as a bound book. Its width comes from the class. */
const BoundBook: React.FC<{ book: Book; className?: string; style?: React.CSSProperties }> = ({
  book,
  className,
  style,
}) => (
  <div
    data-cover={book.hash}
    className={clsx('bound-book relative aspect-2/3', className)}
    style={style}
  >
    <BookCover book={book} coverFit='crop' />
  </div>
);

export default BoundBook;
