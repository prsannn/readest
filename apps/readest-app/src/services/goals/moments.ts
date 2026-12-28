/** What the library celebrates when the reader comes back to it, each thing once. */
import type { Book } from '@/types/book';
import type { MarkId } from './marks';

const SEEN_KEY = 'readingMomentsSeen';

export type Moment =
  | { kind: 'finished'; book: Book }
  | { kind: 'stamp' }
  | { kind: 'mark'; id: MarkId };

export interface MomentInput {
  /** YYYY-MM-DD */
  today: string;
  /** Today's goal is met. */
  stamped: boolean;
  /** Marks earned so far. */
  marks: MarkId[];
  /** Books finished so far. */
  finished: Book[];
}

interface Seen {
  stampOn: string;
  marks: string[];
  finished: string[];
}

export const takeMoments = ({ today, stamped, marks, finished }: MomentInput): Moment[] => {
  let seen: Seen | null;
  try {
    seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null') as Seen | null;
    const next: Seen = {
      stampOn: stamped ? today : (seen?.stampOn ?? ''),
      // Kept once shown: a book marked unread again isn't news the next time.
      marks: [...new Set([...(seen?.marks ?? []), ...marks])],
      finished: [...new Set([...(seen?.finished ?? []), ...finished.map(({ hash }) => hash)])],
    };
    localStorage.setItem(SEEN_KEY, JSON.stringify(next));
  } catch {
    // Unable to remember, it would celebrate on every visit.
    return [];
  }
  const moments: Moment[] = [];
  // The first run knows nothing of what came before: only today's stamp is news.
  if (seen) {
    for (const book of finished) {
      if (!seen.finished.includes(book.hash)) moments.push({ kind: 'finished', book });
    }
  }
  if (stamped && seen?.stampOn !== today) moments.push({ kind: 'stamp' });
  if (seen) {
    for (const id of marks) if (!seen.marks.includes(id)) moments.push({ kind: 'mark', id });
  }
  return moments;
};
