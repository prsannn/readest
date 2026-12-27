import React, { useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { loadAllNotes } from '@/services/notes/allNotes';
import { DEFAULT_FOLDER } from '@/services/notesdoc/notesDoc';
import { setNotesDocsEnabled, syncNotesDoc } from '@/services/notesdoc/syncNotesDoc';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book, BookNote } from '@/types/book';
import { BoxedList, SettingsRow, SettingsSwitchRow } from '../primitives';

/** Saves the notes of each book as a Google Doc. Needs Google Drive connected. */
const NotesDocSection: React.FC = () => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const notesDocs = useSettingsStore((s) => s.settings.notesDocs);
  const [busy, setBusy] = useState(false);
  const enabled = !!notesDocs?.enabled;

  const syncAll = async () => {
    if (!appService || busy) return;
    setBusy(true);
    try {
      const { library } = useLibraryStore.getState();
      const books = library.length ? library : await appService.loadLibraryBooks();
      const items = await loadAllNotes(appService, books, useSettingsStore.getState().settings);
      const byBook = new Map<string, { book: Book; notes: BookNote[] }>();
      for (const { book, note } of items) {
        const entry = byBook.get(book.hash) ?? { book, notes: [] };
        entry.notes.push(note);
        byBook.set(book.hash, entry);
      }
      const { docs = {} } = useSettingsStore.getState().settings.notesDocs ?? {};
      for (const { book, notes } of byBook.values()) {
        // A doc written with chapters is newer than one this could write.
        if (docs[book.hash]?.signature.startsWith('c:')) continue;
        // The first failure would repeat for every book.
        if (!(await syncNotesDoc(envConfig, book, notes))) break;
      }
    } finally {
      setBusy(false);
    }
  };

  const toggle = async () => {
    await setNotesDocsEnabled(envConfig, !enabled);
    if (!enabled) await syncAll();
  };

  const status = busy
    ? _('Saving…')
    : notesDocs?.lastError
      ? _('Last save failed: {{message}}', { message: notesDocs.lastError })
      : notesDocs?.lastSyncedAt
        ? _('Last saved {{date}}', { date: new Date(notesDocs.lastSyncedAt).toLocaleString() })
        : _('Not saved yet');

  return (
    <BoxedList
      title={_('Notes in Google Docs')}
      description={_(
        'Each book with notes gets a document in the folder "{{folder}}" of your Drive. Changes you make there are overwritten.',
        { folder: DEFAULT_FOLDER },
      )}
    >
      <SettingsSwitchRow
        label={_('Save notes as Google Docs')}
        checked={enabled}
        disabled={busy}
        onChange={() => void toggle()}
      />
      {enabled && (
        <SettingsRow label={status}>
          <button
            type='button'
            className='btn btn-sm btn-ghost eink-bordered'
            disabled={busy}
            onClick={() => void syncAll()}
          >
            {_('Save now')}
          </button>
        </SettingsRow>
      )}
    </BoxedList>
  );
};

export default NotesDocSection;
