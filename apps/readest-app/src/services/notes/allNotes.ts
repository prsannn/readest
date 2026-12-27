/** The notes, highlights and bookmarks of every book, in one list. */
import * as CFI from 'foliate-js/epubcfi.js';
import type { Book, BookNote } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';

export interface NoteItem {
  book: Book;
  note: BookNote;
}
export type NoteKind = 'highlight' | 'note' | 'bookmark';

const LOAD_AT_ONCE = 8;

/** A highlight someone wrote on is a note. */
export const kindOf = ({ type, note }: BookNote): NoteKind =>
  type === 'bookmark' ? 'bookmark' : note.trim() ? 'note' : 'highlight';

const compareCfi = (a: BookNote, b: BookNote) => {
  try {
    return CFI.compare(a.cfi, b.cfi);
  } catch {
    return a.createdAt - b.createdAt;
  }
};

/** A book's notes in the order of the book. */
export const listNotes = (booknotes: BookNote[] = []): BookNote[] =>
  booknotes
    .filter(
      ({ type, deletedAt }) =>
        !deletedAt && (type === 'annotation' || type === 'excerpt' || type === 'bookmark'),
    )
    .sort(compareCfi);

export const loadAllNotes = async (
  appService: AppService,
  books: Book[],
  settings: SystemSettings,
): Promise<NoteItem[]> => {
  const kept = books.filter((book) => !book.deletedAt);
  const lists: NoteItem[][] = [];
  for (let i = 0; i < kept.length; i += LOAD_AT_ONCE) {
    lists.push(
      ...(await Promise.all(
        kept.slice(i, i + LOAD_AT_ONCE).map(async (book) => {
          const config = await appService.loadBookConfig(book, settings).catch(() => null);
          return listNotes(config?.booknotes).map((note) => ({ book, note }));
        }),
      )),
    );
  }
  return lists.flat();
};

export interface NoteFilter {
  query: string;
  kind: NoteKind | 'all';
  newestFirst: boolean;
}

export const filterNotes = (
  items: NoteItem[],
  { query, kind, newestFirst }: NoteFilter,
): NoteItem[] => {
  const wanted = query.trim().toLowerCase();
  const found = items.filter(
    ({ book, note }) =>
      (kind === 'all' || kindOf(note) === kind) &&
      (!wanted ||
        [note.text, note.note, book.title].some((text) => text?.toLowerCase().includes(wanted))),
  );
  return newestFirst ? found.sort((a, b) => b.note.updatedAt - a.note.updatedAt) : found;
};

/** Notes as plain text, under the title of each book. */
export const notesToText = (items: NoteItem[]): string => {
  const lines: string[] = [];
  let hash = '';
  for (const { book, note } of items) {
    if (book.hash !== hash) {
      hash = book.hash;
      lines.push(`${book.title}${book.author ? `, ${book.author}` : ''}`);
    }
    const date = new Date(note.createdAt).toLocaleDateString();
    lines.push(
      [note.text?.trim(), note.note.trim(), note.page ? `p. ${note.page}, ${date}` : date]
        .filter(Boolean)
        .join('\n'),
    );
  }
  return lines.join('\n\n');
};
