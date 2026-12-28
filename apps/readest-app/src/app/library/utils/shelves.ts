/** The library as its home screen shows it: what to read on, and the shelves. */
import type { TranslationFunc } from '@/hooks/useTranslation';
import type { Book } from '@/types/book';
import { stubTranslation as stub } from '@/utils/misc';

export type Shelf = 'reading' | 'unread' | 'finished' | 'paused';
export type ShelfFilter = 'all' | Shelf | 'pdf';

/** Shelf names, as translation keys. */
export const SHELF_NAMES: Record<ShelfFilter, string> = {
  all: stub('All'),
  reading: stub('Reading'),
  unread: stub('Unread'),
  finished: stub('Finished'),
  paused: stub('On hold'),
  pdf: stub('PDFs'),
};
const FILTERS = Object.keys(SHELF_NAMES) as ShelfFilter[];
const MAX_TO_CONTINUE = 6;

export const shelfOf = ({ readingStatus, progress }: Book): Shelf => {
  if (readingStatus === 'finished') return 'finished';
  if (readingStatus === 'abandoned') return 'paused';
  if (readingStatus === 'unread') return 'unread';
  if (readingStatus === 'reading') return 'reading';
  // A book that was only opened stands on its first page.
  return progress && (progress[0] > 1 || progress[1] === 1) ? 'reading' : 'unread';
};

/** Opened before, if only to its first page. */
export const isStarted = (book: Book): boolean =>
  shelfOf(book) === 'reading' ||
  (shelfOf(book) === 'unread' && book.readingStatus !== 'unread' && !!book.progress);

export const isOnShelf = (filter: ShelfFilter, book: Book): boolean =>
  filter === 'all' || (filter === 'pdf' ? book.format === 'PDF' : shelfOf(book) === filter);

const kept = (books: Book[]) => books.filter((book) => !book.deletedAt);

/** The filters that would show something. */
export const filtersFor = (books: Book[]): ShelfFilter[] =>
  FILTERS.filter((filter) => kept(books).some((book) => isOnShelf(filter, book)));

/** Books taken off Today, by hash, each with the page it stood on then. */
export type OffToday = Record<string, number>;

export const takeOffToday = (off: OffToday, book: Book): OffToday => ({
  ...off,
  [book.hash]: book.progress?.[0] ?? 0,
});

/**
 * The books being read, last read first; without any, the newest unread ones.
 * One taken off is left out until it is read on.
 */
export const booksToContinue = (books: Book[], off: OffToday = {}): Book[] => {
  const isOff = ({ hash, progress }: Book) => off[hash] === (progress?.[0] ?? 0);
  const [last] = kept(books)
    .filter(isStarted)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  // The book opened last leads, also when it was closed on its first page.
  const reading = kept(books).filter(
    (book) => (book === last || shelfOf(book) === 'reading') && !isOff(book),
  );
  if (reading.length) {
    return reading.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TO_CONTINUE);
  }
  return kept(books)
    .filter((book) => shelfOf(book) === 'unread' && !isOff(book))
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, MAX_TO_CONTINUE);
};

export interface Pocket {
  id: ShelfFilter | `group:${string}`;
  /** A group's own name, or a translation key. */
  name: string;
  books: Book[];
}

/** The shelves and the reader's own groups that hold books. */
export const listPockets = (books: Book[]): Pocket[] => {
  const byDate = kept(books).sort((a, b) => b.updatedAt - a.updatedAt);
  const pockets: Pocket[] = filtersFor(books)
    .filter((filter) => filter !== 'all')
    .map((filter) => ({
      id: filter,
      name: SHELF_NAMES[filter],
      books: byDate.filter((book) => isOnShelf(filter, book)),
    }));
  const groups = new Map<string, Book[]>();
  for (const book of byDate) {
    const name = book.groupName?.split('/')[0];
    if (name) groups.set(name, [...(groups.get(name) ?? []), book]);
  }
  for (const [name, inGroup] of groups) pockets.push({ id: `group:${name}`, name, books: inGroup });
  return pockets;
};

/** The first line of the home screen: what today still asks for. */
export const headlineFor = (
  { secondsToday, goal, streak }: { secondsToday: number; goal: number; streak: number },
  _: TranslationFunc,
): string => {
  const minutes = Math.floor(secondsToday / 60);
  if (minutes >= goal) {
    return streak > 1 ? _('Stamped. Day {{number}}.', { number: streak }) : _('Today is stamped');
  }
  if (goal - minutes === 1) return _('One minute to today’s stamp');
  if (minutes > 0) return _('{{minutes}} minutes to today’s stamp', { minutes: goal - minutes });
  return streak > 1
    ? _('{{minutes}} minutes keeps your {{number}}-day run', { minutes: goal, number: streak })
    : _('Read {{minutes}} minutes, get today’s stamp', { minutes: goal });
};
