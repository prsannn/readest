import { describe, expect, it } from 'vitest';
import {
  booksToContinue,
  headlineFor,
  isOnShelf,
  listPockets,
  shelfOf,
} from '@/app/library/utils/shelves';
import type { Book } from '@/types/book';

let made = 0;
const book = (extra: Partial<Book>) =>
  ({ hash: `h${made++}`, title: 'T', author: 'A', format: 'EPUB', updatedAt: 1, ...extra }) as Book;
const _ = (key: string, options?: Record<string, number | string>) =>
  key.replace(/{{(\w+)}}/g, (_match, name) => String(options?.[name]));

describe('shelfOf', () => {
  it('goes by the status first, then by the progress', () => {
    expect(shelfOf(book({ readingStatus: 'finished', progress: [1, 9] }))).toBe('finished');
    expect(shelfOf(book({ readingStatus: 'abandoned', progress: [1, 9] }))).toBe('paused');
    expect(shelfOf(book({ readingStatus: 'unread', progress: [1, 9] }))).toBe('unread');
    expect(shelfOf(book({ progress: [30, 90] }))).toBe('reading');
    expect(shelfOf(book({}))).toBe('unread');
  });

  it('counts a book only opened as unread', () => {
    expect(shelfOf(book({ progress: [1, 900] }))).toBe('unread');
    expect(shelfOf(book({ progress: [1, 900], readingStatus: 'reading' }))).toBe('reading');
  });
});

describe('isOnShelf', () => {
  it('matches a shelf, PDFs, or everything', () => {
    const pdf = book({ format: 'PDF', progress: [30, 90] });
    expect(isOnShelf('all', pdf)).toBe(true);
    expect(isOnShelf('pdf', pdf)).toBe(true);
    expect(isOnShelf('reading', pdf)).toBe(true);
    expect(isOnShelf('finished', pdf)).toBe(false);
  });
});

describe('booksToContinue', () => {
  it('gives the books being read, last read first, without removed ones', () => {
    const old = book({ progress: [30, 90], updatedAt: 1 });
    const recent = book({ progress: [30, 90], updatedAt: 5 });
    const removed = book({ progress: [30, 90], updatedAt: 9, deletedAt: 1 });
    const unread = book({ updatedAt: 7 });
    expect(booksToContinue([old, recent, removed, unread])).toEqual([recent, old]);
  });

  it('starts with the book opened last, also when it is still on its first page', () => {
    const reading = book({ progress: [30, 90], updatedAt: 1 });
    const opened = book({ progress: [1, 90], updatedAt: 9 });
    const openedBefore = book({ progress: [1, 90], updatedAt: 5 });
    const done = book({ progress: [90, 90], readingStatus: 'finished', updatedAt: 10 });
    expect(booksToContinue([reading, openedBefore, opened, done])).toEqual([opened, reading]);
  });

  it('offers the newest unread books when none is being read', () => {
    const first = book({ createdAt: 1 });
    const last = book({ createdAt: 5 });
    expect(booksToContinue([first, last, book({ readingStatus: 'finished' })])).toEqual([
      last,
      first,
    ]);
  });
});

describe('booksToContinue, with books taken off Today', () => {
  const reading = book({ progress: [30, 90], updatedAt: 1 });
  const other = book({ progress: [12, 90], updatedAt: 5 });

  it('leaves a book out until it is read on', () => {
    const off = { [other.hash]: 12 };
    expect(booksToContinue([reading, other], off)).toEqual([reading]);
    const readOn = { ...other, progress: [13, 90] as [number, number] };
    expect(booksToContinue([reading, readOn], off)).toEqual([readOn, reading]);
  });

  it('does not put an older opened book in the place of the last one', () => {
    const last = book({ progress: [1, 90], updatedAt: 9 });
    const before = book({ progress: [1, 90], updatedAt: 8 });
    expect(booksToContinue([reading, last, before], { [last.hash]: 1 })).toEqual([reading]);
  });

  it('leaves out an unread book that was never opened', () => {
    const first = book({ createdAt: 1 });
    const second = book({ createdAt: 5 });
    expect(booksToContinue([first, second], { [second.hash]: 0 })).toEqual([first]);
  });
});

describe('listPockets', () => {
  it('has a pocket for each shelf with books, and for each group', () => {
    const books = [
      book({ progress: [30, 90] }),
      book({ groupId: 'g', groupName: 'Money/Macro' }),
      book({ groupId: 'g2', groupName: 'Money' }),
      book({ format: 'PDF' }),
    ];
    const pockets = listPockets(books);
    expect(pockets.map(({ id, books }) => [id, books.length])).toEqual([
      ['reading', 1],
      ['unread', 3],
      ['pdf', 1],
      ['group:Money', 2],
    ]);
  });
});

describe('headlineFor', () => {
  const line = (minutes: number, goal: number, streak: number) =>
    headlineFor({ secondsToday: minutes * 60, goal, streak }, _);
  it('names what is left until the stamp', () => {
    expect(line(12, 20, 4)).toBe('8 minutes to today’s stamp');
    expect(line(19, 20, 4)).toBe('One minute to today’s stamp');
  });
  it('asks for the goal before any reading, and names a run worth keeping', () => {
    expect(line(0, 20, 0)).toBe('Read 20 minutes, get today’s stamp');
    expect(line(0, 20, 5)).toBe('20 minutes keeps your 5-day run');
  });
  it('says when today is done', () => {
    expect(line(20, 20, 1)).toBe('Today is stamped');
    expect(line(25, 20, 6)).toBe('Stamped. Day 6.');
  });
});
