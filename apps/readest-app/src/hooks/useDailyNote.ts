import { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import { kindOf, loadAllNotes, type NoteItem } from '@/services/notes/allNotes';
import { readDailyNote, type DailyNote } from '@/services/notes/dailyNote';
import { toDateKey } from '@/services/statistics/readingStats';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';

// Every book's notes are read for this: let the library appear first.
const WAIT_MS = 1500;

/** Today's old highlight, and how many highlights there are (null until counted). */
export const useDailyNote = (libraryLoaded: boolean) => {
  const { appService } = useEnv();
  const [note, setNote] = useState<DailyNote | null>(null);
  const [highlights, setHighlights] = useState<number | null>(null);

  useEffect(() => {
    if (!appService || !libraryLoaded) return;
    let cancelled = false;
    let loading: Promise<NoteItem[]> | null = null;
    const loadNotes = () => {
      loading ??= new Promise((resolve) => setTimeout(resolve, WAIT_MS)).then(() =>
        cancelled
          ? []
          : loadAllNotes(
              appService,
              useLibraryStore.getState().library,
              useSettingsStore.getState().settings,
            ),
      );
      return loading;
    };
    const load = async () => {
      const today = await readDailyNote(toDateKey(new Date()), loadNotes);
      if (!cancelled) setNote(today);
      const items = await loadNotes();
      if (!cancelled) {
        setHighlights(items.filter((item) => kindOf(item.note) !== 'bookmark').length);
      }
    };
    load().catch((err) => console.warn('Failed to read the highlights:', err));
    return () => {
      cancelled = true;
    };
  }, [appService, libraryLoaded]);

  return { note, highlights };
};
