import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authMock, writeMock, state } = vi.hoisted(() => ({
  authMock: vi.fn(),
  writeMock: vi.fn(),
  state: { settings: {} as Record<string, unknown> },
}));
vi.mock('@/services/sync/providers/gdrive/buildGoogleDriveProvider', () => ({
  buildGoogleDriveAuth: authMock,
}));
vi.mock('@/services/notesdoc/notesDoc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/notesdoc/notesDoc')>()),
  writeNotesDoc: writeMock,
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: {
    getState: () => ({
      settings: state.settings,
      setSettings: (next: Record<string, unknown>) => (state.settings = next),
      saveSettings: async () => {},
    }),
  },
}));

import type { NotesDocSettings } from '@/services/notesdoc/notesDoc';
import { syncNotesDoc } from '@/services/notesdoc/syncNotesDoc';
import type { EnvConfigType } from '@/services/environment';
import type { Book, BookNote } from '@/types/book';

const env = {} as EnvConfigType;
const book = (hash: string) => ({ hash, title: hash }) as Book;
const notes = [
  { id: '1', type: 'annotation', cfi: '', text: 't', note: '', createdAt: 1, updatedAt: 1 },
] as BookNote[];
const saved = () => state.settings['notesDocs'] as NotesDocSettings;

describe('syncNotesDoc', () => {
  beforeEach(() => {
    state.settings = { notesDocs: { enabled: true, docs: {} } };
    authMock.mockResolvedValue({ auth: { getAccessToken: async () => 'T' }, fetchFn: vi.fn() });
    writeMock.mockReset();
    writeMock.mockResolvedValue({ folderId: 'f', docId: 'd' });
  });

  it('writes once, and again only after a change', async () => {
    expect(await syncNotesDoc(env, book('a'), notes)).toBe(true);
    expect(await syncNotesDoc(env, book('a'), notes)).toBe(true);
    expect(writeMock).toHaveBeenCalledTimes(1);
    expect(saved()).toMatchObject({ folderId: 'f', docs: { a: { id: 'd' } } });
    await syncNotesDoc(env, book('a'), [{ ...notes[0]!, updatedAt: 2 }]);
    expect(writeMock.mock.calls[1]![1]).toEqual({ folderId: 'f', docId: 'd' });
  });

  it('does nothing when off, or for a book that never had notes', async () => {
    await syncNotesDoc(env, book('a'), []);
    state.settings = { notesDocs: { enabled: false, docs: {} } };
    await syncNotesDoc(env, book('a'), notes);
    expect(writeMock).not.toHaveBeenCalled();
  });

  it('keeps the reason of a failure and tries again next time', async () => {
    writeMock.mockRejectedValueOnce(new Error('Google Drive: 403'));
    expect(await syncNotesDoc(env, book('a'), notes)).toBe(false);
    expect(saved().lastError).toBe('Google Drive: 403');
    expect(await syncNotesDoc(env, book('a'), notes)).toBe(true);
    expect(saved().lastError).toBeUndefined();
  });

  it('writes books one after another, so they share one folder', async () => {
    await Promise.all([syncNotesDoc(env, book('a'), notes), syncNotesDoc(env, book('b'), notes)]);
    expect(writeMock.mock.calls[1]![1]).toEqual({ folderId: 'f', docId: undefined });
    expect(Object.keys(saved().docs)).toEqual(['a', 'b']);
  });
});
