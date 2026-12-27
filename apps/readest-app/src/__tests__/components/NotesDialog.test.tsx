// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { loadMock, editsMock, saveMock, words } = vi.hoisted(() => ({
  loadMock: vi.fn(),
  editsMock: vi.fn(),
  saveMock: vi.fn(),
  words: {} as Record<string, unknown>,
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation:
    () =>
    (key: string, options: Record<string, string | number> = {}) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name] ?? '')),
}));
vi.mock('@/context/EnvContext', () => {
  const appService = {};
  return { useEnv: () => ({ appService }) };
});
vi.mock('@/components/Dialog', () => ({
  default: (p: { id: string; isOpen: boolean; title: string; children: React.ReactNode }) => (
    <div id={p.id}>
      <h1>{p.title}</h1>
      {p.isOpen ? p.children : null}
    </div>
  ),
}));
vi.mock('@/services/notes/allNotes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/notes/allNotes')>()),
  loadAllNotes: loadMock,
}));
vi.mock('@/services/study/study', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/study/study')>();
  return {
    ...actual,
    startSession: (cards: never) => actual.startSession(cards, false),
    loadCardEdits: editsMock,
    saveCardEdits: saveMock,
  };
});
vi.mock('@/store/vocabularyStore', () => ({
  useVocabularyStore: Object.assign((pick: (s: object) => unknown) => pick({ entries: words }), {
    getState: () => ({ load: vi.fn() }),
  }),
}));
const openNote = { id: 'mine', type: 'annotation', cfi: 'c', text: 'open book text', note: '' };
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: {
    getState: () => ({
      getBookData: () => ({ book: { hash: 'a', title: 'Book A' } }),
      getConfig: () => ({ booknotes: [{ ...openNote, createdAt: 1, updatedAt: 1 }] }),
    }),
  },
}));
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ library: [] }) },
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings: {} }) },
}));
vi.mock('@/app/reader/utils/annotatorUtil', () => ({ getHighlightColorHex: () => '#ff0' }));

import { NotesDialog, setNotesDialogVisible } from '@/components/notes/NotesDialog';

const item = (id: string, hash: string, extra: object = {}) => ({
  book: { hash, title: `Book ${hash.toUpperCase()}` },
  note: {
    id,
    type: 'annotation',
    cfi: `cfi-${id}`,
    text: `text ${id}`,
    note: '',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  },
});
const onOpen = vi.fn();
const open = async (bookKey?: string) => {
  render(<NotesDialog onOpen={onOpen} />);
  await act(async () => setNotesDialogVisible(true, bookKey));
};
const click = (name: string | RegExp) =>
  act(async () => screen.getByRole('button', { name }).click());

describe('NotesDialog', () => {
  beforeEach(() => {
    loadMock.mockResolvedValue([
      item('1', 'a'),
      item('2', 'a', { note: 'my thought' }),
      item('3', 'b', { type: 'bookmark' }),
    ]);
    editsMock.mockResolvedValue({});
    saveMock.mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('lists the notes of every book under its title, and opens one', async () => {
    await open();
    await waitFor(() => screen.getByText('text 1'));
    expect(screen.getAllByText('Book A')).toHaveLength(1);
    expect(screen.getByText('Book B')).toBeTruthy();
    await act(async () => screen.getByText('text 2').click());
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ hash: 'a' }), 'cfi-2');
    expect(screen.queryByText('text 1')).toBeNull();
  });

  it('filters by kind and by words', async () => {
    await open();
    await waitFor(() => screen.getByText('text 1'));
    await click('Notes');
    expect(screen.queryByText('text 1')).toBeNull();
    expect(screen.getByText('my thought')).toBeTruthy();
    await click('All');
    fireEvent.change(screen.getByLabelText('Search notes'), { target: { value: 'nothing' } });
    expect(screen.getByText('No notes match.')).toBeTruthy();
  });

  it('shows only the open book from the reader', async () => {
    await open('a-key');
    await waitFor(() => screen.getByText('open book text'));
    expect(screen.getByText('Notes in this book')).toBeTruthy();
    expect(loadMock).not.toHaveBeenCalled();
  });

  it('studies the cards until each is known', async () => {
    await open();
    await waitFor(() => screen.getByText('Study highlights (2)'));
    await click('Study highlights (2)');
    expect(screen.getByText('text 1')).toBeTruthy();
    await click("Don't know");
    await act(async () => screen.getByText('text 2').click());
    expect(screen.getByText('my thought')).toBeTruthy();
    await click('Know it');
    expect(screen.getByText('1 of 2 known')).toBeTruthy();
    expect(screen.getByText('text 1')).toBeTruthy();
    await click('Know it');
    expect(screen.getByText('Done. You knew all 2 cards.')).toBeTruthy();
  });

  it('edits a card and leaves one out, without touching the note', async () => {
    await open();
    await waitFor(() => screen.getByText('Study highlights (2)'));
    await click('Study highlights (2)');
    await click('Edit card');
    fireEvent.change(screen.getByLabelText('Front'), { target: { value: 'better front' } });
    await click('Save');
    expect(screen.getByText('better front')).toBeTruthy();
    expect(saveMock.mock.calls.at(-1)![1]).toEqual({
      'note:1': { front: 'better front', back: 'text 1' },
    });
    await click('Leave out this card');
    expect(screen.getByText('0 of 1 known')).toBeTruthy();
    await click('Know it');
    await click('Back to notes');
    expect(screen.getByText('Study highlights (1)')).toBeTruthy();
  });

  it('says what to do when there are none', async () => {
    loadMock.mockResolvedValue([]);
    await open();
    await waitFor(() => screen.getByText(/No notes yet/));
  });
});
