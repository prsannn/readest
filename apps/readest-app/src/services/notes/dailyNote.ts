/** One passage the reader once highlighted, a different one each day. */
import { kindOf, type NoteItem } from './allNotes';

const DAILY_NOTE_KEY = 'dailyNote';
// Shorter is a looked-up word; longer doesn't fit on the home screen.
const MIN_LENGTH = 40;
const MAX_LENGTH = 320;

export interface DailyNote {
  day: string;
  hash: string;
  cfi: string;
  title: string;
  text: string;
}

const hashOf = (text: string) => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
};

export const pickDailyNote = (items: NoteItem[], day: string): DailyNote | null => {
  const fitting = items.filter(({ note }) => {
    const length = note.text?.trim().length ?? 0;
    return kindOf(note) !== 'bookmark' && length >= MIN_LENGTH && length <= MAX_LENGTH;
  });
  if (!fitting.length) return null;
  const { book, note } = fitting[hashOf(day) % fitting.length]!;
  return { day, hash: book.hash, cfi: note.cfi, title: book.title, text: note.text!.trim() };
};

/** Today's note. Reading every book's notes takes a while, so that happens once a day. */
export const readDailyNote = async (
  day: string,
  loadNotes: () => Promise<NoteItem[]>,
): Promise<DailyNote | null> => {
  try {
    const saved = JSON.parse(localStorage.getItem(DAILY_NOTE_KEY) ?? 'null') as DailyNote | null;
    if (saved?.day === day) return saved;
  } catch {
    // Read them again.
  }
  const picked = pickDailyNote(await loadNotes(), day);
  if (picked) {
    try {
      localStorage.setItem(DAILY_NOTE_KEY, JSON.stringify(picked));
    } catch {
      // Picked again next time.
    }
  }
  return picked;
};
