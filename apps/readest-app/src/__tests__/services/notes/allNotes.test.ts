import { describe, expect, it } from 'vitest';
import {
  filterNotes,
  kindOf,
  listNotes,
  loadAllNotes,
  notesToText,
  type NoteItem,
} from '@/services/notes/allNotes';
import type { Book, BookNote } from '@/types/book';
import type { SystemSettings } from '@/types/settings';
import type { AppService } from '@/types/system';

const note = (extra: Partial<BookNote>): BookNote => ({
  id: 'n',
  type: 'annotation',
  cfi: 'epubcfi(/6/4!/4/2)',
  text: 'quote',
  note: '',
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});
const book = (hash: string, extra: Partial<Book> = {}) =>
  ({ hash, title: `Book ${hash}`, author: 'Someone', ...extra }) as Book;

describe('listNotes', () => {
  it('leaves out deleted notes and notebooks, and follows the book', () => {
    const list = listNotes([
      note({ id: 'late', cfi: 'epubcfi(/6/10!/4/2)' }),
      note({ id: 'gone', deletedAt: 5 }),
      note({ id: 'pad', type: 'notebook' }),
      note({ id: 'early', type: 'bookmark' }),
    ]);
    expect(list.map((n) => n.id)).toEqual(['early', 'late']);
  });
});

describe('loadAllNotes', () => {
  it('reads every kept book, and passes over one that fails', async () => {
    const appService = {
      loadBookConfig: async ({ hash }: Book) => {
        if (hash === 'bad') throw new Error('unreadable');
        return { updatedAt: 0, booknotes: [note({ id: hash })] };
      },
    } as unknown as AppService;
    const books = [book('a'), book('bad'), book('b'), book('del', { deletedAt: 1 })];
    const items = await loadAllNotes(appService, books, {} as SystemSettings);
    expect(items.map((i) => i.note.id)).toEqual(['a', 'b']);
  });
});

describe('filterNotes', () => {
  const items: NoteItem[] = [
    { book: book('a'), note: note({ id: '1', text: 'Burial goods', updatedAt: 1 }) },
    { book: book('a'), note: note({ id: '2', note: 'my thought', updatedAt: 3 }) },
    { book: book('b'), note: note({ id: '3', type: 'bookmark', updatedAt: 2 }) },
  ];
  const ids = (query: string, kind: 'all' | 'highlight' | 'note' | 'bookmark', newest = false) =>
    filterNotes(items, { query, kind, newestFirst: newest }).map((i) => i.note.id);

  it('filters by kind, text, note and title', () => {
    expect(items.map((i) => kindOf(i.note))).toEqual(['highlight', 'note', 'bookmark']);
    expect(ids('', 'note')).toEqual(['2']);
    expect(ids('BURIAL', 'all')).toEqual(['1']);
    expect(ids('thought', 'all')).toEqual(['2']);
    expect(ids('book b', 'all')).toEqual(['3']);
  });

  it('puts the newest first without changing the list given', () => {
    expect(ids('', 'all', true)).toEqual(['2', '3', '1']);
    expect(items[0]!.note.id).toBe('1');
  });

  it('writes notes out under each book', () => {
    const text = notesToText(items);
    expect(text.match(/Book a/g)).toHaveLength(1);
    expect(text).toContain('my thought');
  });
});
