import { describe, expect, it } from 'vitest';
import type { NoteItem } from '@/services/notes/allNotes';
import {
  answerCard,
  cardsFromNotes,
  cardsFromWords,
  dropCard,
  loadCardEdits,
  saveCardEdits,
  startSession,
  type StudyCard,
} from '@/services/study/study';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import type { AppService } from '@/types/system';

const item = (id: string, extra: object = {}): NoteItem =>
  ({
    book: { hash: 'a', title: 'Book A' },
    note: { id, type: 'annotation', cfi: '', text: `text ${id}`, note: '', ...extra },
  }) as NoteItem;
const word = (id: string, extra: Partial<VocabularyEntry> = {}): VocabularyEntry => ({
  id,
  lang: 'en',
  key: id,
  word: id,
  state: 'none',
  occurrences: [{ sentence: `A ${id} here.`, bookHash: 'a', bookTitle: 'Book A', at: 1 }],
  createdAt: 1,
  modifiedAt: 1,
  ...extra,
});

describe('cards', () => {
  it('puts the note on the back, or the highlight in full without one', () => {
    const long = 'x'.repeat(400);
    const cards = cardsFromNotes([
      item('1', { note: 'mine', page: 12 }),
      item('2', { text: long }),
      item('3', { type: 'bookmark' }),
      item('4', { text: ' ' }),
    ]);
    expect(cards.map((c) => c.id)).toEqual(['note:1', 'note:2']);
    expect(cards[0]).toMatchObject({ front: 'text 1', back: 'mine', source: 'Book A, p. 12' });
    expect(cards[1]!.front).toBe(`${'x'.repeat(300)}...`);
    expect(cards[1]!.back).toBe(long);
  });

  it('uses edits, and leaves out hidden cards', () => {
    const edits = { 'note:1': { back: 'better' }, 'note:2': { hidden: true } };
    expect(cardsFromNotes([item('1'), item('2')], edits)).toMatchObject([
      { front: 'text 1', back: 'better' },
    ]);
  });

  it('makes cards from words, of one book when asked', () => {
    const words = [
      word('totem', { hint: 'a sacred emblem' }),
      word('gone', { deletedAt: 1 }),
      word('other', { occurrences: [{ sentence: 's', bookHash: 'b', at: 1 }] }),
      word('bare', { occurrences: [] }),
    ];
    expect(cardsFromWords(words).map((c) => c.front)).toEqual(['totem', 'other']);
    expect(cardsFromWords(words, {}, 'a')[0]!.back).toBe('a sacred emblem\n\nA totem here.');
    expect(cardsFromWords(words, {}, 'a')).toHaveLength(1);
  });
});

describe('session', () => {
  const cards = ['a', 'b', 'c'].map((id) => ({ id }) as StudyCard);
  const order = (s: { queue: StudyCard[] }) => s.queue.map((c) => c.id).join('');

  it('brings back cards not known until each is known once', () => {
    let session = startSession(cards, false);
    session = answerCard(session, false);
    expect(order(session)).toBe('bca');
    for (let i = 0; i < 3; i++) session = answerCard(session, true);
    expect(session).toMatchObject({ known: 3, total: 3, queue: [] });
    expect(answerCard(session, true)).toBe(session);
  });

  it('shuffles without losing cards or changing the deck', () => {
    const session = startSession(cards, true, () => 0);
    expect([...order(session)].sort().join('')).toBe('abc');
    expect(order(session)).not.toBe('abc');
    expect(cards[0]!.id).toBe('a');
  });

  it('drops a hidden card from the count', () => {
    expect(dropCard(startSession(cards, false))).toMatchObject({ total: 2, known: 0 });
  });
});

describe('edits', () => {
  it('saves and loads, and survives a broken file', async () => {
    const files = new Map<string, string>();
    const appService = {
      exists: async (path: string) => files.has(path),
      readFile: async (path: string) => files.get(path)!,
      writeFile: async (path: string, _b: string, text: string) => void files.set(path, text),
    } as unknown as AppService;
    expect(await loadCardEdits(appService)).toEqual({});
    await saveCardEdits(appService, { x: { hidden: true } });
    expect(await loadCardEdits(appService)).toEqual({ x: { hidden: true } });
    files.set('study-cards.json', '{');
    expect(await loadCardEdits(appService)).toEqual({});
  });
});
