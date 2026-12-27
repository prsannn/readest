/** Study cards from highlights, notes and looked-up words, and a session with them. */
import type { NoteItem } from '@/services/notes/allNotes';
import type { VocabularyEntry } from '@/services/vocabulary/types';
import type { AppService } from '@/types/system';

const FRONT_CHARS = 300;
const EDITS_FILE = 'study-cards.json';

export interface StudyCard {
  id: string;
  front: string;
  back: string;
  source: string;
}

/** What the reader changed about a card. The highlight itself stays as it was. */
export interface CardEdit {
  front?: string;
  back?: string;
  hidden?: boolean;
}
export type CardEdits = Record<string, CardEdit>;

const cut = (text: string) =>
  text.length > FRONT_CHARS ? `${text.slice(0, FRONT_CHARS).trimEnd()}...` : text;

const withEdits = (cards: StudyCard[], edits: CardEdits): StudyCard[] =>
  cards
    .filter(({ id }) => !edits[id]?.hidden)
    .map((card) => ({
      ...card,
      front: edits[card.id]?.front ?? card.front,
      back: edits[card.id]?.back ?? card.back,
    }));

/** One card for each highlight with text. A bookmark's text is only where the page starts. */
export const cardsFromNotes = (items: NoteItem[], edits: CardEdits = {}): StudyCard[] =>
  withEdits(
    items.flatMap(({ book, note }) => {
      const text = note.text?.trim();
      if (!text || note.type === 'bookmark') return [];
      const page = note.page ? `${book.title}, p. ${note.page}` : book.title;
      return [
        {
          id: `note:${note.id}`,
          front: cut(text),
          back: note.note.trim() || text,
          source: page,
        },
      ];
    }),
    edits,
  );

/** One card for each looked-up word, of one book when given. */
export const cardsFromWords = (
  entries: VocabularyEntry[],
  edits: CardEdits = {},
  bookHash?: string,
): StudyCard[] =>
  withEdits(
    entries.flatMap((entry) => {
      const place = bookHash
        ? entry.occurrences.find((o) => o.bookHash === bookHash)
        : entry.occurrences[0];
      if (entry.deletedAt || (bookHash && !place)) return [];
      const back = [entry.hint?.trim(), place?.sentence.trim()].filter(Boolean).join('\n\n');
      if (!back) return [];
      return [{ id: `word:${entry.id}`, front: entry.word, back, source: place?.bookTitle ?? '' }];
    }),
    edits,
  );

/** A session: it ends once each card has been known one time. */
export interface StudySession {
  total: number;
  /** Cards still to be known; the first is on show. */
  queue: StudyCard[];
  known: number;
}

export const startSession = (
  cards: StudyCard[],
  shuffle: boolean,
  random: () => number = Math.random,
): StudySession => {
  const queue = [...cards];
  if (shuffle) {
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [queue[i], queue[j]] = [queue[j]!, queue[i]!];
    }
  }
  return { total: queue.length, queue, known: 0 };
};

/** A card not known goes to the end of the queue. */
export const answerCard = (session: StudySession, knows: boolean): StudySession => {
  const [card, ...rest] = session.queue;
  if (!card) return session;
  return knows
    ? { ...session, queue: rest, known: session.known + 1 }
    : { ...session, queue: [...rest, card] };
};

/** Takes the card on show out of the session. */
export const dropCard = (session: StudySession): StudySession => ({
  ...session,
  total: Math.max(0, session.total - 1),
  queue: session.queue.slice(1),
});

export const loadCardEdits = async (appService: AppService): Promise<CardEdits> => {
  try {
    if (!(await appService.exists(EDITS_FILE, 'Data'))) return {};
    return JSON.parse((await appService.readFile(EDITS_FILE, 'Data', 'text')) as string);
  } catch (err) {
    console.warn('Unreadable study card edits', err);
    return {};
  }
};

export const saveCardEdits = (appService: AppService, edits: CardEdits) =>
  appService.writeFile(EDITS_FILE, 'Data', JSON.stringify(edits));
