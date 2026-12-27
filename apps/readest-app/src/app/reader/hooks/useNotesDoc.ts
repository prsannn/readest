import { useEffect, useMemo } from 'react';
import { useEnv } from '@/context/EnvContext';
import { notesSignature } from '@/services/notesdoc/notesDoc';
import { syncNotesDoc } from '@/services/notesdoc/syncNotesDoc';
import { useBookConfig, useBookDataStore } from '@/store/bookDataStore';
import { useSettingsStore } from '@/store/settingsStore';
import { debounce } from '@/utils/debounce';

const DEBOUNCE_MS = 15_000;

/** Keeps the Google Doc of an open book's notes up to date, when turned on. */
export const useNotesDoc = (bookKey: string) => {
  const { envConfig } = useEnv();
  const booknotes = useBookConfig(bookKey)?.booknotes;

  const write = useMemo(
    () =>
      debounce(
        () => {
          const { getBookData, getConfig } = useBookDataStore.getState();
          const { book, bookDoc } = getBookData(bookKey) ?? {};
          if (!book) return;
          // A failure is kept in the settings, and tried again on the next
          // change or the next time the book is opened.
          void syncNotesDoc(envConfig, book, getConfig(bookKey)?.booknotes, bookDoc?.toc);
        },
        DEBOUNCE_MS,
        { emitLast: true, maxWait: 60_000 },
      ),
    [bookKey, envConfig],
  );

  useEffect(() => {
    const { notesDocs } = useSettingsStore.getState().settings;
    if (!notesDocs?.enabled || !booknotes) return;
    const hash = bookKey.split('-')[0]!;
    if (notesDocs.docs[hash]?.signature === notesSignature(booknotes, true)) return;
    write();
  }, [booknotes, bookKey, write]);

  useEffect(() => () => write.flush(), [write]);
};
