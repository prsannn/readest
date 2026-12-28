/**
 * Book analysis: a study map of a whole non-fiction book. It names the kind of
 * book, sets out what it claims and how well it backs that up, rates each
 * chapter, and points to the passages worth reading in full.
 *
 * The text is sent with numbered marks, and the AI points at a mark rather
 * than a page. A mark that doesn't exist is dropped, so every place shown in
 * the report is a real one, and reading times are worked out from the text.
 */
import type { BookDoc } from '@/libs/document';
import {
  generateChatText,
  loadSDK,
  stripReasoning,
} from '@/services/translators/custom/openaiCompatible';
import { readPassages } from '@/services/xray/bookText';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import type { CustomTranslator } from '@/types/translation';
import { getDir } from '@/utils/book';
import { stubTranslation as _ } from '@/utils/misc';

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
/** What a passage's position leaves for the characters of a section. */
const SECTION_CHARS = 100_000_000;

/** A place in the book the AI can point to. */
export interface BookMark {
  cfi: string;
  /** Where it starts, in characters from the start of the book. */
  start: number;
  section: number;
}

const TYPES = [
  'argument',
  'explanation',
  'practical',
  'narrative',
  'reflective',
  'fiction',
] as const;
const SUPPORTS = ['strong', 'mixed', 'weak'] as const;
const RATINGS = ['must', 'worth', 'skim', 'skip'] as const;
export type BookType = (typeof TYPES)[number];
export type Support = (typeof SUPPORTS)[number];
export type Rating = (typeof RATINGS)[number];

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
}

/** `at`, `from` and `to` are the numbers of marks, counted from 1. */
export interface AnalysisResult {
  type: BookType;
  typeReason: string;
  core: string;
  map: MapItem[];
  /** How the ideas of an explanation connect, by their place in `map`. */
  links?: { from: number; to: number; label: string }[];
  /** `item` is the place in `map` of the item it is about. */
  weakest?: { text: string; at?: number; item?: number };
  chapters: { title: string; at?: number; point: string; rating: Rating; reason: string }[];
  mustRead: { from: number; to: number; why: string }[];
  objections: string[];
  questions: { question: string; answer: string }[];
}

export interface SavedAnalysis {
  result: AnalysisResult;
  marks: BookMark[];
  /** The length of the book's text. */
  chars: number;
  createdAt: number;
}

/** Whether a book is one this kind of map would spoil. */
export const isUnsuited = ({ type }: AnalysisResult) => type === 'fiction' || type === 'reflective';

export const buildAnalysisPrompt = (
  targetLang: string,
) => `You make a study map of a book for a reader who finds summaries too thin and does not want to trust the author blindly. You are given the whole book, or dense notes on all of it. Numbers in double brackets, such as [[12]], mark places in it. Point to a place by the number of the mark at or just before it.
First decide what kind of book it is:
- "argument": it defends a thesis.
- "explanation": it explains how something works.
- "practical": it gives rules or steps to apply.
- "narrative": history, biography or a true story.
- "reflective": meditations or aphorisms on living.
- "fiction": a novel or stories.
Many books mix two: choose the one that carries its main claim, and name the other in typeReason.
If it is "fiction" or "reflective", reply with only {"type": ..., "typeReason": ...}, the reason in one sentence.
Otherwise read all of it and reply with one JSON object with these fields:
- "type" and "typeReason": the reason in one sentence.
- "core": the heart of the book in at most 3 sentences.
- "map": 4 to 8 items, each {"title", "detail", "support", "at"}. By type: argument, the core claims the thesis rests on, with the evidence given and what must be true for each to hold; explanation, the core models, each with why it works and where it breaks; practical, the rules, each with when it applies, when it does not and its cost; narrative, the key turning points, each with who decided, why, and whether the book shows the cause or only assumes it with hindsight. "detail" is at most 60 words. "support" is "strong" for sourced data or research, "mixed", or "weak" for anecdote or assertion.
  Each item also has two short fields for a diagram: "label", a name of at most 5 words, and "note", at most 14 words. The note is, for argument, the main evidence given; for explanation, the idea in plain words; for practical, the situation in which the rule applies, written to follow the word "if"; for narrative, what it led to.
  For narrative, put the items in the order they happened, and add "when", the date or period as the book gives it, and, only where the book says what else could have been done, "options", 2 or 3 of {"text", "chosen"}, each at most 8 words, with "chosen" true for what was done.
- "links": only for explanation, how the items connect: up to 10 of {"from", "to", "label"}, where "from" and "to" are the numbers of two items in "map", counted from 1, and "label" says in at most 5 words what the first does to the second.
- "weakest": {"text", "at", "item"}: the one claim the book most depends on that is least supported, and why. "item" is its number in "map".
- "chapters": every chapter in order, each {"title", "at", "point", "rating", "reason"}. "point" is its main point in at most 25 words. "rating" is "must", "worth", "skim" or "skip", and "reason" says why in at most 12 words. Most books repeat themselves, so be strict with "must".
- "mustRead": 3 to 8 passages, each {"from", "to", "why"}, that lose their essence when shortened: a case built step by step, the main evidence for a contested claim, a pivotal decision told in detail, the definition of a key term. Together they are at most a fifth of the book. "from" and "to" are the first and last marks.
- "objections": 2 to 4 of the strongest objections an informed critic would raise. Use general knowledge, but never invent a source, study, figure or critic, and name none you are not certain of.
- "questions": 3 to 5 of {"question", "answer"} that test whether the reader can explain and defend the ideas without notes. "answer" is a good answer in at most 50 words.
Be blunt about weak evidence and padding. Paraphrase: a quotation is rare and under 15 words. Never invent a claim, a chapter or a place.
Write the text in ${targetLang}, but keep the field names and the fixed values in English. Plain text in every field: no markdown.`;

const buildNotesPrompt =
  () => `You take notes on one part of a long book, for someone who will study the whole book from your notes. Numbers in double brackets, such as [[12]], mark places in it.
Go through every chapter in this part in order. For each, give its title, its main point, the claims it makes, the evidence for each and how strong that is, the key decisions or definitions, and which passages are tightly reasoned and which are padding. After every note, copy the mark of the place it comes from.
Write at most 2,500 words of plain text. Do not judge the book as a whole, and add nothing that is not in the text.`;

/** The text of the whole book with its marks, split where it is too long to send at once. */
export const collectBook = async (
  bookDoc: BookDoc,
  signal: AbortSignal,
): Promise<{ parts: string[]; marks: BookMark[]; chars: number }> => {
  const parts: string[] = [];
  const marks: BookMark[] = [];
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
    pieces.push(text);
    chars += text.length;
  }
  if (pieces.length) parts.push(pieces.join(''));
  return { parts, marks, chars };
};

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'object' && item !== null) : [];
const texts = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((v) => v === text(value).toLowerCase());

/** The mark a reply points to, written as 12, "[[12]]" or [12]; none when there is no such mark. */
const place = (value: unknown, count: number): number | undefined => {
  const number = Number(/\d+/.exec(String(Array.isArray(value) ? value[0] : value))?.[0]);
  return number >= 1 && number <= count ? number : undefined;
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

/** Reads the AI's reply, given how many marks there were; null when it holds no usable analysis. */
export const parseAnalysis = async (
  reply: string,
  count: number,
): Promise<AnalysisResult | null> => {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  const [{ parsePartialJson }] = await loadSDK();
  const { value } = await parsePartialJson(reply.slice(start, end + 1));
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const type = oneOf(TYPES, raw['type']);
  if (!type) return null;

  // Items are pointed to by the number the AI gave them, before any is dropped.
  const items = list(raw['map']);
  const kept = items.filter((item) => text(item['title']));
  const itemAt = (value: unknown) => {
    const number = place(value, items.length);
    const index = number ? kept.indexOf(items[number - 1]!) : -1;
    return index >= 0 ? index : undefined;
  };

  const weakest = (raw['weakest'] ?? {}) as Record<string, unknown>;
  const result: AnalysisResult = {
    type,
    typeReason: text(raw['typeReason']),
    core: text(raw['core']),
    map: kept.map((item) => {
      const options = list(item['options'])
        .map((option) => ({ text: text(option['text']), chosen: option['chosen'] === true }))
        .filter((option) => option.text);
      return {
        title: text(item['title']),
        detail: text(item['detail']),
        support: oneOf(SUPPORTS, item['support']),
        at: place(item['at'], count),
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
      const from = place(item['from'], count);
      if (!from) return [];
      const to = place(item['to'], count) ?? from;
      return [{ from: Math.min(from, to), to: Math.max(from, to), why: text(item['why']) }];
    }),
    objections: texts(raw['objections']),
    questions: toQuestions(raw['questions']),
  };
  if (isUnsuited(result)) return result;
  return result.core && result.map.length ? result : null;
};

const endOf = (marks: BookMark[], chars: number, mark: number) => marks[mark]?.start ?? chars;

/** How long the text from one mark through another takes to read. */
export const minutesFor = (marks: BookMark[], chars: number, from: number, to: number) =>
  Math.max(
    1,
    Math.round((endOf(marks, chars, to) - (marks[from - 1]?.start ?? 0)) / CHARS_PER_MINUTE),
  );

export const percentAt = (marks: BookMark[], chars: number, mark: number) =>
  Math.round(((marks[mark - 1]?.start ?? 0) / Math.max(1, chars)) * 100);

/** The report as plain text, to copy. */
export const analysisToText = ({ result, marks, chars }: SavedAnalysis): string => {
  const where = (mark?: number) => (mark ? ` (${percentAt(marks, chars, mark)}%)` : '');
  const block = (title: string, lines: string[]) =>
    lines.length ? `${title}\n${lines.join('\n')}` : '';
  return [
    `${result.type}: ${result.typeReason}`,
    result.core,
    block(
      'MAP',
      result.map.map(
        (m) => `- ${m.title}${m.support ? ` [${m.support}]` : ''}${where(m.at)}: ${m.detail}`,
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
    const due = Date.now() + REQUEST_TIMEOUT_MS;
    timer = setTimeout(() => {
      if (Date.now() - due > FROZEN_MS) wait();
      else abort();
    }, REQUEST_TIMEOUT_MS);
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

interface AnalyseInput {
  appService: AppService;
  translator: CustomTranslator;
  book: Book;
  bookDoc: BookDoc;
  targetLang: string;
}

const analyse = async (input: AnalyseInput, signal: AbortSignal): Promise<SavedAnalysis> => {
  const { appService, translator, book, bookDoc, targetLang } = input;
  const { parts, marks, chars } = await collectBook(bookDoc, signal);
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
  const reply = await ask(translator, buildAnalysisPrompt(targetLang), prompt, signal, true);
  const result = await parseAnalysis(reply, marks.length);
  if (!result) throw new Error(_('The AI provider returned an incomplete entry.'));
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
