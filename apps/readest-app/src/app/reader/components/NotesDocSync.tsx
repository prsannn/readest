import { useNotesDoc } from '../hooks/useNotesDoc';

/** Saves an open book's notes to Google Docs, apart from what draws the book. */
export default function NotesDocSync({ bookKey }: { bookKey: string }) {
  useNotesDoc(bookKey);
  return null;
}
