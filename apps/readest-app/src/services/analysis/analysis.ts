/**
 * Book analysis: a guide through a whole book that argues or teaches. It takes
 * the book apart into a few ideas, each with its proof, what speaks against it,
 * the author's own pages on it and a question, so the book can be had in an
 * hour or two instead of eight.
 *
 * Nothing the AI says about the text is taken on trust. The text is sent with
 * numbered marks, and it points at a mark rather than a page; one that doesn't
 * exist is dropped. A quotation is looked up and shown in the book's own words,
 * a figure is drawn only with numbers the book prints, a second request holds
 * each idea against the pages it came from, and reading times are worked out
 * from the text.
 */
import type { BookDoc } from '@/libs/document';
import {
  generateChatText,
  loadSDK,
  stripReasoning,
} from '@/services/translators/custom/openaiCompatible';
import { loadSection, readPassages } from '@/services/xray/bookText';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import type { CustomTranslator } from '@/types/translation';
import { getDir } from '@/utils/book';
import { stubTranslation as _ } from '@/utils/misc';
import { BookIndex } from './bookIndex';

const REQUEST_TIMEOUT_MS = 300_000;
// How late a timer fires after Android froze the app (see xray/extract.ts).
const FROZEN_MS = 10_000;
/** How far apart the marks are, about a page and a half. */
const MARK_CHARS = 2_500;
/** A section shorter than this, as a page of a PDF can be, shares a mark. */
const MIN_MARK_CHARS = 500;
/** About 170,000 tokens: Gemini's free plan takes 250,000 a minute. */
const PART_CHARS = 700_000;
/** Between the parts of a very long book, for the limit per minute. */
const PART_PAUSE_MS = 65_000;
/** About 230 words a minute. */
const CHARS_PER_MINUTE = 1_300;
/** Reading a guide's own screens: slower, as each word carries more. */
const GUIDE_WORDS_PER_MINUTE = 180;
/** Recalling the answer to an idea's question. */
const QUESTION_MINUTES = 1;
/** The author's own pages in a guide: at most this share of the book, and this long. */
const PASSAGES_SHARE = 0.22;
const MAX_PASSAGES_MINUTES = 110;
/** The marks of one idea's pages, about a quarter of an hour. */
const MAX_MARKS_AN_IDEA = 8;
/** What a passage's position leaves for the characters of a section. */
const SECTION_CHARS = 100_000_000;

/** A place in the book the AI can point to. */
export interface BookMark {
  cfi: string;
  /** Where it starts, in characters from the start of the book. */
  start: number;
  section: number;
}

/** Marks from one through another, counted from 1. */
interface Span {
  from: number;
  to: number;
  /** The words it starts and ends with. */
  first?: string;
  last?: string;
}

export const BOOK_TYPES = [
  'argument',
  'explanation',
  'practical',
  'narrative',
  'reflective',
  'fiction',
] as const;
const SUPPORTS = ['strong', 'mixed', 'weak'] as const;
const RATINGS = ['must', 'worth', 'skim', 'skip'] as const;
export type BookType = (typeof BOOK_TYPES)[number];
export type Support = (typeof SUPPORTS)[number];
export type Rating = (typeof RATINGS)[number];

/** A stretch of the book, in characters from its start. */
export interface Passage {
  /** Its first sentence, to show where to start. */
  cfi: string;
  endCfi: string;
  start: number;
  end: number;
}

/** The picture of an idea. */
export type Figure =
  | { kind: 'bars'; bars: { label: string; value: number; shown: string }[] }
  | { kind: 'chain'; steps: string[] }
  | { kind: 'versus'; sides: { title: string; points: string[] }[] };

/** One of the claims, ideas, rules or turning points a book is made of. */
export interface MapItem {
  title: string;
  detail: string;
  support?: Support;
  at?: number;
  /** What the diagram shows; reports made before it had one lack these. */
  label?: string;
  /** By type: the main evidence, the idea in short, when to apply it, or what it led to. */
  note?: string;
  /** When a turning point happened. */
  when?: string;
  /** What could have been done at a turning point. */
  options?: { text: string; chosen: boolean }[];
  /** From here on what a guide has, and older reports lack. */
  figure?: Figure;
  /** What the proof is. */
  proof?: string;
  /** A sentence of the book that says it, as printed there. */
  quote?: { cfi: string; text: string };
  against?: string;
  /** The author's own pages on it. */
  read?: Passage;
  question?: string;
  answer?: string;
}

/** `at`, `from` and `to` are the numbers of marks, counted from 1. */
export interface AnalysisResult {
  type: BookType;
  typeReason: string;
  core: string;
  /** The question the book sets out to answer. */
  asks?: string;
  map: MapItem[];
  /** How the ideas of an explanation connect, by their place in `map`. */
  links?: { from: number; to: number; label: string }[];
  /** `item` is the place in `map` of the item it is about. */
  weakest?: { text: string; at?: number; item?: number };
  chapters: { title: string; at?: number; point: string; rating: Rating; reason: string }[];
  mustRead: { from: number; to: number; why: string }[];
  objections: string[];
  questions: { question: string; answer: string }[];
  /** What a reader of the guide alone misses most. */
  skipped?: (Passage & { title: string; why: string })[];
}

/** An analysis as the AI gave it: its quotations and passages are not looked up yet. */
export interface DraftAnalysis extends Omit<AnalysisResult, 'map' | 'skipped'> {
  map: (Omit<MapItem, 'quote' | 'read'> & { said?: string; span?: Span })[];
  left: (Span & { title: string; why: string })[];
}

export interface SavedAnalysis {
  result: AnalysisResult;
  marks: BookMark[];
  /** The length of the book's text. */
  chars: number;
  createdAt: number;
}

/** Whether a book is one this kind of map would spoil. */
export const isUnsuited = ({ map }: AnalysisResult) => !map.length;

/** Whether a report can be gone through idea by idea; one made before guides can't. */
export const isGuide = ({ map }: AnalysisResult) => map.some((idea) => idea.question);

export const buildAnalysisPrompt = (
  targetLang: string,
  { marks, chars }: { marks: number; chars: number },
) => `You turn a book into a guide for one reader. They have an hour or two, not eight. Afterwards they must be able to explain the book's case to a friend, defend it, and say where it is weak. They find ordinary summaries too thin, and do not want to trust the author blindly.
You are given the whole book, or dense notes on all of it. Numbers in double brackets, such as [[12]], mark places in it. Point to a place by the number of the mark at or just before it. There are ${marks} marks, each about two minutes of reading.
First decide what kind of book it is: "argument" (it defends a thesis), "explanation" (it explains how something works), "practical" (it gives rules or steps to apply), "narrative" (history, biography or a true story), "reflective" (meditations on living) or "fiction". Choose the one that carries its main claim.
If it is "fiction", reply with only {"type": "fiction", "typeReason": ...}, the reason in one sentence.
Otherwise read all of it and reply with one JSON object with these fields:
- "type" and "typeReason": the reason in one sentence.
- "asks": the one question the book sets out to answer, in at most 14 words, as a curious person would ask it.
- "core": its answer, in one sentence of at most 25 words that the author would sign.
- "ideas": 4 to 8 ideas that together make up the book's case, in the order that makes each easier to follow after the one before. Take what the case would fall without, wherever in the book it is, and never two ideas that say the same. Look at the last third of the book as hard as at the first. Each idea has:
  - "title": the idea itself as a full sentence of at most 14 words, which could be true or false. Not a topic: "Trade" and "The role of trade" are wrong, "Rich countries cannot profit from conquering their customers" is right.
  - "explain": 50 to 85 words in plain words, as to a clever friend who knows nothing of the subject. Say what it means, why it is so, and the most concrete example the book gives. Explain any term. Never write "the author argues" or "this chapter": say the thing itself.
  - "label": a name of at most 5 words. "note": at most 14 words: for argument, the main evidence given; for explanation, the idea in short; for practical, the situation in which the rule applies, written to follow the word "if"; for narrative, what it led to.
  - "figure": a picture that shows the idea faster than words, or null. One of:
    {"kind": "bars", "bars": [{"label", "value", "shown"}]}: 2 to 4 amounts of the same thing that differ tellingly. Use only numbers the book prints, "value" as a plain number, all in the same unit, and "shown" the way it should be read, such as "$40bn".
    {"kind": "chain", "steps": [...]}: 3 or 4 steps, each at most 7 words, in which each brings about the next.
    {"kind": "versus", "sides": [{"title", "points"}, {"title", "points"}]}: two things the idea sets against each other, each with 2 or 3 points of at most 6 words.
    Vary them. null is better than a picture that adds nothing.
  - "support": how well the book itself proves it: "strong" for sourced data or research, "mixed", or "weak" for anecdote or assertion. "proof": what that proof is, and what is missing, in at most 22 words.
  - "quote": the sentence of the book that says it best, 8 to 30 words, copied exactly, letter by letter. It is looked up in the book, and dropped if a word differs.
  - "against": the strongest thing an informed critic would say, in at most 28 words. Use general knowledge, but give no figures, never invent a source, study or critic, and name none you are not certain of.
  - "from" and "to": the first and last mark of the passage to read in full, at most ${MAX_MARKS_AN_IDEA} marks: where the case is built step by step, or the evidence laid out, or it is told so well that a summary loses it. All passages together take at most ${maxPassageMarks(chars)} marks, so give more to the ideas that need it, and 1 or 2 marks to the others. null for both when the idea needs none.
  - "first" and "last": the first and the last 6 to 10 words of that passage, copied exactly, where reading should start and may stop: at the start of the paragraph that opens this case, not in the middle of the one before.
  - "question": one that can only be answered by someone who understood the idea, about why or what follows, not about a name or a date, in at most 20 words. "answer": a good one in at most 45 words, in words a person would say aloud.
  - for narrative only: "when", the date or period as the book gives it, and, only where the book says what else could have been done, "options", 2 or 3 of {"text", "chosen"}, each at most 8 words, with "chosen" true for what was done.
- "links": only for explanation, how the ideas connect: up to 10 of {"from", "to", "label"}, where "from" and "to" are the numbers of two ideas, counted from 1, and "label" says in at most 5 words what the first does to the second.
- "weakest": {"text", "item"}: the one idea the book most depends on that is least supported, and why, in at most 35 words. "item" is its number.
- "chapters": every chapter in order, each {"title", "at", "point", "rating", "reason"}. "point" is its main point in at most 25 words. "rating" is "must", "worth", "skim" or "skip" for a reader who has this guide, and "reason" says why in at most 12 words.
- "skipped": 1 to 3 of {"title", "why", "from", "to", "first", "last"}: the best parts of the book that this guide leaves out, such as a portrait or a story, which someone may want to read for themselves, with "first" and "last" as above. "title" says what it is in at most 7 words, "why" what is good about it in at most 16.
Be blunt about weak evidence and padding. Never invent a claim, a chapter or a place, and never add to the book's case what you only know from elsewhere.
Write the text in ${targetLang}, except each "quote", which stays in the book's language, the field names and the fixed values. Plain text in every field: no markdown, no em dashes.`;

const maxPassageMarks = (chars: number) =>
  Math.max(
    4,
    Math.round(
      Math.min(chars * PASSAGES_SHARE, MAX_PASSAGES_MINUTES * CHARS_PER_MINUTE) / MARK_CHARS,
    ),
  );

const buildCheckPrompt = (
  targetLang: string,
) => `You check a guide to a book against the book. You are given the guide's ideas one by one, each with the pages of the book it was taken from. Judge only by those pages, as a careful editor who has been wrong before: look at every number, name and "because".
Reply with one JSON object {"ideas": [...]}, one entry for each idea, each with:
- "idea": its number.
- "holds": "yes" when the pages say this; "partly" when they say something narrower, weaker or different in a way that matters; "no" when they do not say it.
- "title" and "explain": only for "partly", the idea put right, in at most 14 and 85 words, in ${targetLang}.
- "quote": the sentence of these pages that says it best, 8 to 30 words, copied exactly, letter by letter; null when no sentence does.
Pages that are merely about something else, where the idea may stand elsewhere in the book, are "yes" with a null quote.`;

const buildNotesPrompt =
  () => `You take notes on one part of a long book, for someone who will study the whole book from your notes. Numbers in double brackets, such as [[12]], mark places in it.
Go through every chapter in this part in order. For each, give its title, its main point, the claims it makes, the evidence for each and how strong that is, the key decisions or definitions, and which passages are tightly reasoned and which are padding. For each claim, copy exactly the one sentence that says it best. After every note, copy the mark of the place it comes from. Keep the numbers as printed.
Write at most 3,500 words of plain text. Do not judge the book as a whole, and add nothing that is not in the text.`;

/** What was sent of a book, and the way back from its text to a place in it. */
interface CollectedBook {
  parts: string[];
  marks: BookMark[];
  chars: number;
  /** The text without the marks. */
  text: string;
  cfiAt: (at: number, end?: number) => Promise<string>;
}

/** The text of the whole book with its marks, split where it is too long to send at once. */
export const collectBook = async (
  bookDoc: BookDoc,
  signal: AbortSignal,
): Promise<CollectedBook> => {
  const parts: string[] = [];
  const marks: BookMark[] = [];
  const texts: string[] = [];
  const places: { start: number; section: number; offset: number }[] = [];
  let pieces: string[] = [];
  let partStart = 0;
  let chars = 0;
  for await (const { position, text, cfiAt } of readPassages(bookDoc, 0)) {
    signal.throwIfAborted();
    const section = Math.floor((position - 1) / SECTION_CHARS);
    const last = marks.at(-1);
    const since = last ? chars - last.start : Infinity;
    if (since >= (section === last?.section ? MARK_CHARS : MIN_MARK_CHARS)) {
      if (chars - partStart >= PART_CHARS) {
        parts.push(pieces.join(''));
        pieces = [];
        partStart = chars;
      }
      marks.push({ cfi: cfiAt(0), start: chars, section });
      pieces.push(`\n[[${marks.length}]] `);
    }
    places.push({
      start: chars,
      section,
      offset: position - section * SECTION_CHARS - text.length,
    });
    pieces.push(text);
    texts.push(text);
    chars += text.length;
  }
  if (pieces.length) parts.push(pieces.join(''));
  const cfiAt = async (at: number, end?: number) => {
    const { start, section, offset } = places.findLast((place) => place.start <= at)!;
    const from = offset + at - start;
    return (await loadSection(bookDoc, section)).cfiAt(
      from,
      end === undefined ? undefined : from + end - at,
    );
  };
  return { parts, marks, chars, text: texts.join(''), cfiAt };
};

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim().replace(/(?<=\p{L})'(?=\p{L})/gu, '’') : '';
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'object' && item !== null) : [];
const texts = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const objectOf = (value: unknown) =>
  (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((v) => v === text(value).toLowerCase());

/** The mark a reply points to, written as 12, "[[12]]" or [12]; none when there is no such mark. */
const place = (value: unknown, count: number): number | undefined => {
  const number = Number(/\d+/.exec(String(Array.isArray(value) ? value[0] : value))?.[0]);
  return number >= 1 && number <= count ? number : undefined;
};

/** A picture that is whole, or none. */
const toFigure = (value: unknown): Figure | undefined => {
  const raw = objectOf(value);
  if (raw['kind'] === 'bars') {
    const bars = list(raw['bars'])
      .map((bar) => ({
        label: text(bar['label']),
        value: Number(bar['value']),
        shown: text(bar['shown']) || String(bar['value']),
      }))
      .filter(({ label, value }) => label && value > 0 && Number.isFinite(value));
    return bars.length > 1 ? { kind: 'bars', bars: bars.slice(0, 4) } : undefined;
  }
  if (raw['kind'] === 'chain') {
    const steps = texts(raw['steps']);
    return steps.length > 1 ? { kind: 'chain', steps: steps.slice(0, 5) } : undefined;
  }
  if (raw['kind'] === 'versus') {
    const sides = list(raw['sides'])
      .map((side) => ({ title: text(side['title']), points: texts(side['points']).slice(0, 3) }))
      .filter(({ title, points }) => title && points.length);
    return sides.length === 2 ? { kind: 'versus', sides } : undefined;
  }
  return undefined;
};

/** Reports made before there were answers hold the questions alone. */
const toQuestions = (value: unknown): AnalysisResult['questions'] =>
  (Array.isArray(value) ? value : [])
    .map((item) =>
      typeof item === 'string'
        ? { question: item.trim(), answer: '' }
        : { question: text(item?.question), answer: text(item?.answer) },
    )
    .filter(({ question }) => question);

const readJson = async (reply: string): Promise<Record<string, unknown> | null> => {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  const [{ parsePartialJson }] = await loadSDK();
  const { value } = await parsePartialJson(reply.slice(start, end + 1));
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
};

/**
 * Reads the AI's reply, given how many marks there were; null when it holds no
 * usable analysis. Quotations and passages still have to be looked up.
 */
export const parseAnalysis = async (
  reply: string,
  count: number,
): Promise<DraftAnalysis | null> => {
  const raw = await readJson(reply);
  if (!raw) return null;
  const type = oneOf(BOOK_TYPES, raw['type']);
  if (!type) return null;

  // Items are pointed to by the number the AI gave them, before any is dropped.
  const items = list(raw['ideas'] ?? raw['map']);
  const kept = items.filter((item) => text(item['title']));
  const itemAt = (value: unknown) => {
    const number = place(value, items.length);
    const index = number ? kept.indexOf(items[number - 1]!) : -1;
    return index >= 0 ? index : undefined;
  };

  const weakest = (raw['weakest'] ?? {}) as Record<string, unknown>;
  const span = (item: Record<string, unknown>): Span | undefined => {
    const from = place(item['from'], count);
    if (!from) return undefined;
    const to = place(item['to'], count) ?? from;
    return {
      from: Math.min(from, to),
      to: Math.max(from, to),
      first: text(item['first']) || undefined,
      last: text(item['last']) || undefined,
    };
  };
  const result: DraftAnalysis = {
    type,
    typeReason: text(raw['typeReason']),
    core: text(raw['core']),
    asks: text(raw['asks']) || undefined,
    map: kept.map((item) => {
      const options = list(item['options'])
        .map((option) => ({ text: text(option['text']), chosen: option['chosen'] === true }))
        .filter((option) => option.text);
      return {
        title: text(item['title']),
        detail: text(item['explain'] ?? item['detail']),
        support: oneOf(SUPPORTS, item['support']),
        at: place(item['at'] ?? item['from'], count),
        figure: toFigure(item['figure']),
        proof: text(item['proof']) || undefined,
        said: text(item['quote']) || undefined,
        against: text(item['against']) || undefined,
        span: span(item),
        question: text(item['question']) || undefined,
        answer: text(item['answer']) || undefined,
        label: text(item['label']) || undefined,
        note: text(item['note']) || undefined,
        when: text(item['when']) || undefined,
        // One way open is no choice, and one not known to be taken tells nothing.
        options:
          options.length > 1 && options.some((option) => option.chosen) ? options : undefined,
      };
    }),
    links: list(raw['links']).flatMap((link) => {
      const from = itemAt(link['from']);
      const to = itemAt(link['to']);
      return from === undefined || to === undefined || from === to
        ? []
        : [{ from, to, label: text(link['label']) }];
    }),
    weakest: text(weakest['text'])
      ? {
          text: text(weakest['text']),
          at: place(weakest['at'], count),
          item: itemAt(weakest['item']),
        }
      : undefined,
    chapters: list(raw['chapters'])
      .map((item) => ({
        title: text(item['title']),
        at: place(item['at'], count),
        point: text(item['point']),
        rating: oneOf(RATINGS, item['rating']) ?? ('skim' as const),
        reason: text(item['reason']),
      }))
      .filter((item) => item.title),
    mustRead: list(raw['mustRead']).flatMap((item) => {
      const found = span(item);
      return found ? [{ from: found.from, to: found.to, why: text(item['why']) }] : [];
    }),
    objections: texts(raw['objections']),
    questions: toQuestions(raw['questions']),
    left: list(raw['skipped']).flatMap((item) => {
      const found = span(item);
      const title = text(item['title']);
      return found && title ? [{ ...found, title, why: text(item['why']) }] : [];
    }),
  };
  if (type === 'fiction') return { ...result, map: [] };
  return result.core && result.map.length ? result : null;
};

const endOf = (marks: BookMark[], chars: number, mark: number) => marks[mark]?.start ?? chars;

/** How long a text of this many characters takes to read. */
export const bookMinutes = (chars: number) => Math.max(1, Math.round(chars / CHARS_PER_MINUTE));

/** How long a passage takes to read. */
export const passageMinutes = ({ start, end }: Pick<Passage, 'start' | 'end'>) =>
  bookMinutes(end - start);

/** How long an idea takes: its own screen, the author's pages, and its question. */
export const ideaMinutes = ({ detail, proof, against, quote, read }: MapItem) => {
  const words = [detail, proof, against, quote?.text].join(' ').split(/\s+/).length;
  return (
    Math.max(1, Math.round(words / GUIDE_WORDS_PER_MINUTE)) +
    QUESTION_MINUTES +
    (read ? passageMinutes(read) : 0)
  );
};

/** How long the text from one mark through another takes to read. */
export const minutesFor = (marks: BookMark[], chars: number, from: number, to: number) =>
  bookMinutes(endOf(marks, chars, to) - (marks[from - 1]?.start ?? 0));

export const percentAt = (marks: BookMark[], chars: number, mark: number) =>
  Math.round(((marks[mark - 1]?.start ?? 0) / Math.max(1, chars)) * 100);

/** The report as plain text, to copy. */
const figureToText = (figure: Figure): string => {
  if (figure.kind === 'bars') {
    return figure.bars.map(({ label, shown }) => `${label}: ${shown}`).join(' | ');
  }
  if (figure.kind === 'chain') return figure.steps.join(' > ');
  return figure.sides.map(({ title, points }) => `${title}: ${points.join(', ')}`).join(' | ');
};

export const analysisToText = ({ result, marks, chars }: SavedAnalysis): string => {
  const where = (mark?: number) => (mark ? ` (${percentAt(marks, chars, mark)}%)` : '');
  const block = (title: string, lines: string[]) =>
    lines.length ? `${title}\n${lines.join('\n')}` : '';
  return [
    `${result.type}: ${result.typeReason}`,
    [result.asks, result.core].filter(Boolean).join('\n'),
    block(
      'IDEAS',
      result.map.map((m, i) =>
        [
          `${i + 1}. ${m.title}${m.support ? ` [${m.support}]` : ''}${where(m.at)}\n   ${m.detail}`,
          m.figure && `Figure: ${figureToText(m.figure)}`,
          m.quote ? `Quote: “${m.quote.text}”` : m.question && 'Quote: none found',
          m.proof && `Proof: ${m.proof}`,
          m.against && `Against: ${m.against}`,
          m.read &&
            `Pages: ${Math.round((m.read.start / chars) * 100)}%, ${passageMinutes(m.read)} min`,
          m.question && `Question: ${m.question}\n   Answer: ${m.answer ?? ''}`,
        ]
          .filter(Boolean)
          .join('\n   '),
      ),
    ),
    result.weakest ? `WEAKEST LINK\n${result.weakest.text}${where(result.weakest.at)}` : '',
    block(
      'READ IN FULL',
      result.mustRead.map(
        (m) =>
          `- ${percentAt(marks, chars, m.from)}% (${minutesFor(marks, chars, m.from, m.to)} min): ${m.why}`,
      ),
    ),
    block(
      'CHAPTERS',
      result.chapters.map((c) => `- ${c.title}${where(c.at)} [${c.rating}]: ${c.point}`),
    ),
    block(
      'LEFT OUT',
      (result.skipped ?? []).map((s) => `- ${s.title} (${passageMinutes(s)} min): ${s.why}`),
    ),
    block(
      'OBJECTIONS',
      result.objections.map((o) => `- ${o}`),
    ),
    block(
      'QUESTIONS',
      result.questions.map(
        ({ question, answer }, i) => `${i + 1}. ${question}${answer ? `\n   ${answer}` : ''}`,
      ),
    ),
  ]
    .filter(Boolean)
    .join('\n\n');
};

const getAnalysisFilename = (book: Book) => `${getDir(book)}/analysis.json`;

/** The saved analysis of a book; null when there is none, or it can't be read. */
export const loadAnalysis = async (
  appService: AppService,
  book: Book,
): Promise<SavedAnalysis | null> => {
  const path = getAnalysisFilename(book);
  try {
    if (!(await appService.exists(path, 'Books'))) return null;
    const saved = JSON.parse((await appService.readFile(path, 'Books', 'text')) as string);
    const { result } = saved as SavedAnalysis;
    return { ...saved, result: { ...result, questions: toQuestions(result.questions) } };
  } catch (err) {
    console.warn('Unreadable book analysis', err);
    return null;
  }
};

const cancelled = () => new DOMException('Cancelled', 'AbortError');

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(cancelled());
    const abort = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });

const ask = async (
  translator: CustomTranslator,
  system: string,
  prompt: string,
  signal: AbortSignal,
  json: boolean,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<string> => {
  signal.throwIfAborted();
  // Our own controller, as in explainInContext, so a finished request's signal
  // never fires into tauriFetch.
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer: ReturnType<typeof setTimeout>;
  // A reader who switches apps during a long request freezes this one; the
  // reply may be waiting when the timer fires late, so it waits again.
  const wait = () => {
    const due = Date.now() + timeoutMs;
    timer = setTimeout(() => {
      if (Date.now() - due > FROZEN_MS) wait();
      else abort();
    }, timeoutMs);
  };
  wait();
  signal.addEventListener('abort', abort, { once: true });
  try {
    const reply = await generateChatText(translator, {
      system,
      prompt,
      maxRetries: 1,
      abortSignal: controller.signal,
      json,
    });
    return stripReasoning(reply);
  } catch (err) {
    if (signal.aborted) throw cancelled();
    if (controller.signal.aborted) throw new Error(_('The AI took too long to answer.'));
    throw err;
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener('abort', abort);
  }
};

/** Turns what the AI pointed to into places in the book, and drops what the book doesn't bear out. */
const settle = async (
  draft: DraftAnalysis,
  book: CollectedBook,
  index: BookIndex,
): Promise<AnalysisResult> => {
  const { marks, chars, cfiAt } = book;
  const passageOf = ({ from, to, first, last }: Span, most = Infinity) => {
    const start = marks[from - 1]!.start;
    const end = Math.min(endOf(marks, chars, to), start + most);
    // The words copied are surer than the mark, which can be miscounted.
    const opening = first && (index.find(first, start - MARK_CHARS, end) ?? index.find(first));
    const opensAt = opening ? opening.start : start;
    const longest = opensAt + Math.min(most, end - start + 2 * MARK_CHARS);
    const closing = last && index.find(last, opensAt, longest);
    return { start: opensAt, end: closing ? closing.end : opensAt + end - start };
  };
  const passages = draft.map.map(({ span }) =>
    span ? passageOf(span, MAX_MARKS_AN_IDEA * MARK_CHARS) : null,
  );
  // The longest give way first when there are too many pages.
  const lengthOf = (passage: { start: number; end: number } | null) =>
    passage ? passage.end - passage.start : 0;
  const most = maxPassageMarks(chars) * MARK_CHARS * 1.15;
  while (passages.reduce((sum, passage) => sum + lengthOf(passage), 0) > most) {
    const longest = passages.reduce((a, b) => (lengthOf(b) > lengthOf(a) ? b : a));
    if (!longest || lengthOf(longest) < 2 * MARK_CHARS) break;
    const cut = longest.end - MARK_CHARS;
    const stop = /[.!?]["”’)]*\s/.exec(book.text.slice(cut, longest.end));
    longest.end = stop ? cut + stop.index + stop[0].length : cut;
  }
  const passage = async ({ start, end }: { start: number; end: number }): Promise<Passage> => {
    const sentence = /^[\s\S]*?[.!?]["”’)]*(?=\s)/.exec(
      book.text.slice(start, start + SENTENCE_CHARS),
    );
    return {
      start,
      end,
      cfi: await cfiAt(start, start + (sentence?.[0].length ?? SENTENCE_CHARS / 4)),
      endCfi: await cfiAt(end - 1),
    };
  };
  const { left, map, ...rest } = draft;
  return {
    ...rest,
    map: await Promise.all(
      map.map(async ({ said, span: _span, ...idea }, i) => {
        const found = said ? index.find(said) : undefined;
        const { figure } = idea;
        const isSound =
          figure?.kind !== 'bars' || figure.bars.every((b) => index.hasNumber(b.value));
        return {
          ...idea,
          figure: isSound ? figure : undefined,
          quote: found && {
            text: book.text.slice(found.start, found.end),
            cfi: await cfiAt(found.start, found.end),
          },
          read: passages[i] ? await passage(passages[i]) : undefined,
        };
      }),
    ),
    skipped: await Promise.all(
      left.map(async ({ title, why, ...span }) => ({
        title,
        why,
        ...(await passage(passageOf(span))),
      })),
    ),
  };
};

const SENTENCE_CHARS = 400;

/** Around a quotation, for the check: about a page on either side. */
const CHECK_CHARS = 1_800;
/** Of a passage, for the check. */
const CHECK_PASSAGE_CHARS = 9_000;

/**
 * Holds each idea against the pages it came from, in a request of its own: an
 * idea the pages say otherwise is put right, and one they don't say is dropped.
 */
const check = async (
  draft: DraftAnalysis,
  { text: whole, marks, chars }: CollectedBook,
  index: BookIndex,
  request: (prompt: string) => Promise<string>,
): Promise<DraftAnalysis> => {
  const prompt = draft.map
    .map((idea, i) => {
      const found = idea.said ? index.find(idea.said) : undefined;
      const start = idea.span ? marks[idea.span.from - 1]!.start : 0;
      const end = idea.span ? endOf(marks, chars, idea.span.to) : 0;
      const pages = [
        found && whole.slice(Math.max(0, found.start - CHECK_CHARS), found.end + CHECK_CHARS),
        whole.slice(start, Math.min(end, start + CHECK_PASSAGE_CHARS)),
      ].filter(Boolean);
      return `IDEA ${i + 1}: ${idea.title}\n${idea.detail}\n\nPAGES:\n${pages.join('\n[…]\n')}`;
    })
    .join('\n\n=====\n\n');
  const raw = await readJson(await request(prompt));
  const verdicts = new Map(list(raw?.['ideas']).map((v) => [Number(v['idea']), v]));
  const checked = draft.map.map((idea, i) => {
    const verdict = verdicts.get(i + 1) ?? {};
    const better = text(verdict['quote']);
    const isPartly = verdict['holds'] === 'partly';
    return {
      isWrong: verdict['holds'] === 'no',
      idea: {
        ...idea,
        title: (isPartly && text(verdict['title'])) || idea.title,
        detail: (isPartly && text(verdict['explain'])) || idea.detail,
        // Its own stays when it is in the book.
        said: idea.said && index.find(idea.said) ? idea.said : better || undefined,
      },
    };
  });
  const sound = checked.filter(({ isWrong }) => !isWrong).map(({ idea }) => idea);
  // A guide with too little left says more about the check than about the ideas.
  if (sound.length === checked.length || sound.length < 3) {
    return { ...draft, map: checked.map(({ idea }) => idea) };
  }
  const placeNow = (item: number) =>
    checked[item]!.isWrong ? undefined : sound.indexOf(checked[item]!.idea);
  const { weakest, links } = draft;
  const weakestNow = weakest?.item === undefined ? undefined : placeNow(weakest.item);
  return {
    ...draft,
    map: sound,
    weakest:
      weakest && (weakest.item === undefined || weakestNow !== undefined)
        ? { ...weakest, item: weakestNow }
        : undefined,
    links: links?.flatMap(({ from, to, label }) => {
      const [a, b] = [placeNow(from), placeNow(to)];
      return a === undefined || b === undefined ? [] : [{ from: a, to: b, label }];
    }),
  };
};

export const askForJson = async (
  translator: CustomTranslator,
  system: string,
  prompt: string,
  signal: AbortSignal,
  timeoutMs?: number,
) => readJson(await ask(translator, system, prompt, signal, true, timeoutMs));

interface AnalyseInput {
  appService: AppService;
  translator: CustomTranslator;
  book: Book;
  bookDoc: BookDoc;
  targetLang: string;
}

const analyse = async (input: AnalyseInput, signal: AbortSignal): Promise<SavedAnalysis> => {
  const { appService, translator, book, bookDoc, targetLang } = input;
  const collected = await collectBook(bookDoc, signal);
  const { parts, marks, chars, text: whole } = collected;
  if (!chars) throw new Error(_('This book has no text to read. It may be a scan.'));
  let prompt = parts[0]!;
  if (parts.length > 1) {
    const notes: string[] = [];
    for (const part of parts) {
      notes.push(await ask(translator, buildNotesPrompt(), part, signal, false));
      await pause(PART_PAUSE_MS, signal);
    }
    prompt = notes.join('\n\n');
  }
  const system = buildAnalysisPrompt(targetLang, { marks: marks.length, chars });
  const draft = await parseAnalysis(
    await ask(translator, system, prompt, signal, true),
    marks.length,
  );
  if (!draft) throw new Error(_('The AI provider returned an incomplete entry.'));
  const index = new BookIndex(whole);
  let checked = draft;
  if (draft.map.length) {
    try {
      checked = await check(draft, collected, index, (pages) =>
        ask(translator, buildCheckPrompt(targetLang), pages, signal, true),
      );
    } catch (err) {
      signal.throwIfAborted();
      // The guide stands on its own; what can be looked up still is.
      console.warn('The analysis was not checked', err);
    }
  }
  const result = await settle(checked, collected, index);
  signal.throwIfAborted();
  const saved: SavedAnalysis = { result, marks, chars, createdAt: Date.now() };
  await appService.writeFile(getAnalysisFilename(book), 'Books', JSON.stringify(saved));
  return saved;
};

interface Running {
  promise: Promise<SavedAnalysis>;
  cancel: () => void;
}
const running = new Map<string, Running>();

/** The analysis of a book in progress, which goes on when its dialog closes. */
export const runningAnalysis = (bookHash: string) => running.get(bookHash);

/** Analyses a book and saves the result, or joins the run already in progress. */
export const analyseBook = (input: AnalyseInput): Promise<SavedAnalysis> => {
  const { hash } = input.book;
  const current = running.get(hash);
  if (current) return current.promise;
  const controller = new AbortController();
  const promise = analyse(input, controller.signal).finally(() => running.delete(hash));
  running.set(hash, { promise, cancel: () => controller.abort() });
  return promise;
};
