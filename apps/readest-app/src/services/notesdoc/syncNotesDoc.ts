import type { TOCItem } from '@/libs/document';
import type { EnvConfigType } from '@/services/environment';
import { listNotes } from '@/services/notes/allNotes';
import { buildGoogleDriveAuth } from '@/services/sync/providers/gdrive/buildGoogleDriveProvider';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book, BookNote } from '@/types/book';
import {
  buildNotesHtml,
  NO_NOTES_DOCS,
  notesSignature,
  writeNotesDoc,
  type NotesDocSettings,
} from './notesDoc';

const save = async (envConfig: EnvConfigType, change: Partial<NotesDocSettings>) => {
  const { settings, setSettings, saveSettings } = useSettingsStore.getState();
  const next = { ...settings, notesDocs: { ...NO_NOTES_DOCS, ...settings.notesDocs, ...change } };
  setSettings(next);
  await saveSettings(envConfig, next);
};

export const setNotesDocsEnabled = (envConfig: EnvConfigType, enabled: boolean) =>
  save(envConfig, { enabled, lastError: undefined });

// One at a time, so two books don't each make the folder.
let queue: Promise<unknown> = Promise.resolve();

const write = async (
  envConfig: EnvConfigType,
  book: Book,
  booknotes: BookNote[] | undefined,
  toc: TOCItem[] | undefined,
): Promise<boolean> => {
  const current = { ...NO_NOTES_DOCS, ...useSettingsStore.getState().settings.notesDocs };
  const known = current.docs[book.hash];
  const signature = notesSignature(booknotes, !!toc);
  if (!current.enabled || known?.signature === signature) return true;
  // A doc is made for the first note, and kept up when the last one goes.
  if (!known && !listNotes(booknotes).length) return true;
  try {
    const access = await buildGoogleDriveAuth();
    if (!access) throw new Error('Google Drive is not available');
    const { folderId, docId } = await writeNotesDoc(
      { getAccessToken: () => access.auth.getAccessToken(), fetchFn: access.fetchFn },
      { folderId: current.folderId, docId: known?.id },
      book.title,
      buildNotesHtml(book, booknotes, toc),
    );
    const { docs } = { ...NO_NOTES_DOCS, ...useSettingsStore.getState().settings.notesDocs };
    await save(envConfig, {
      folderId,
      docs: { ...docs, [book.hash]: { id: docId, signature } },
      lastSyncedAt: Date.now(),
      lastError: undefined,
    });
    return true;
  } catch (err) {
    console.warn('[notes docs] write failed', err);
    await save(envConfig, { lastError: err instanceof Error ? err.message : String(err) });
    return false;
  }
};

/** Writes a book's notes to its Google Doc if they changed. False when that failed. */
export const syncNotesDoc = (
  envConfig: EnvConfigType,
  book: Book,
  booknotes: BookNote[] | undefined,
  toc?: TOCItem[],
): Promise<boolean> => {
  const run = queue.then(() => write(envConfig, book, booknotes, toc));
  queue = run.catch(() => {});
  return run;
};
