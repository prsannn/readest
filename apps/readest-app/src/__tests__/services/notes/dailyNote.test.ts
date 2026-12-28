import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pickDailyNote, readDailyNote } from '@/services/notes/dailyNote';
import type { NoteItem } from '@/services/notes/allNotes';
import type { Book, BookNote } from '@/types/book';

const item = (text: string, extra: Partial<BookNote> = {}): NoteItem => ({
  book: { hash: 'b', title: 'Walden' } as Book,
  note: {
    id: text.slice(0, 5),
    type: 'annotation',
    cfi: 'c',
    note: '',
    text,
    ...extra,
  } as BookNote,
});
const long = (letter: string) => letter.repeat(60);

beforeEach(() => localStorage.clear());

describe('pickDailyNote', () => {
  const items = ['a', 'b', 'c', 'd', 'e'].map((letter) => item(long(letter)));

  it('gives the same note all day, and others on other days', () => {
    const on = (day: string) => pickDailyNote(items, day)?.text;
    expect(on('2026-12-10')).toBe(on('2026-12-10'));
    const month = new Set(Array.from({ length: 28 }, (_, i) => on(`2026-12-${i + 1}`)));
    expect(month.size).toBeGreaterThan(2);
  });

  it('passes over single words, whole pages and bookmarks', () => {
    expect(
      pickDailyNote(
        [item('word'), item('x'.repeat(900)), item(long('m'), { type: 'bookmark' })],
        '2026-12-10',
      ),
    ).toBeNull();
  });
});

describe('readDailyNote', () => {
  it('reads every note once a day', async () => {
    const load = vi.fn(async () => [item(long('a'))]);
    const first = await readDailyNote('2026-12-10', load);
    expect(first).toMatchObject({ text: long('a'), title: 'Walden', hash: 'b', cfi: 'c' });
    expect(await readDailyNote('2026-12-10', load)).toEqual(first);
    expect(load).toHaveBeenCalledTimes(1);
    await readDailyNote('2026-12-11', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('looks again the same day while there is nothing to show', async () => {
    const load = vi.fn(async (): Promise<NoteItem[]> => []);
    expect(await readDailyNote('2026-12-10', load)).toBeNull();
    await readDailyNote('2026-12-10', load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
