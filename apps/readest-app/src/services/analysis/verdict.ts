/**
 * How a book is best read: skimmed with a guide, as one that argues or teaches
 * can be, or in full, as one whose worth is in the telling. It is judged from
 * the chapter titles and a few short excerpts, never from the title or author.
 */
import type { BookDoc } from '@/libs/document';
import { readPassages } from '@/services/xray/bookText';
import { lightModelOf } from '@/services/translators/custom/openaiCompatible';
import type { CustomTranslator } from '@/types/translation';
import { formatTitle } from '@/utils/book';
import { stubTranslation as _ } from '@/utils/misc';
import { askForJson, BOOK_TYPES, type BookType } from './analysis';

const EXCERPTS = 6;
const EXCERPT_CHARS = 900;
const CONTENTS_CHARS = 1_800;
/** About half an hour's reading: a shorter text is read as quickly as its guide. */
const MIN_CHARS = 40_000;
const TIMEOUT_MS = 60_000;

export interface Verdict {
  /** `unsure` leaves it to the reader. */
  way: 'skim' | 'read' | 'unsure';
  type: BookType;
  reason: string;
  /** The length of the book's text. */
  chars: number;
}

export const buildVerdictPrompt = (
  targetLang: string,
) => `You help a reader decide how to read a book they have just added. You are given its table of contents, when it has one, and short excerpts from across it. There are two ways:
- "skim": it argues, explains or teaches. Most of its pages are there to support a few ideas, so a good guide with the key passages gives most of what the book has to give.
- "read": it is worth its whole length, because what it gives is in the telling. A novel, stories, poetry, letters, meditations, and also a memoir, biography or history that lives by its people and scenes: a guide would keep the facts and lose the book.
Being true is not the test. A history that defends a thesis is "skim"; one that tells what happened to people is "read". Essays are "skim" when each makes a case, and "read" when the voice is the point.
Reply with one JSON object with these fields:
- "type": "argument", "explanation", "practical", "narrative", "reflective" or "fiction".
- "way": "skim" or "read".
- "sure": true only when a well-read friend would agree at once; false when good readers would differ.
- "reason": what this book does and why that makes it one or the other, said to the reader in one or two short sentences, at most 32 words. Be concrete about this book. Never tell what happens in a story. Do not begin with "This book".
Write "reason" in ${targetLang}. Plain text, no markdown, no em dashes.`;

interface TocEntry {
  label?: string;
  subitems?: TocEntry[] | null;
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const getTitle = ({ metadata }: BookDoc) => formatTitle(metadata?.title ?? '');

/** The chapter titles, and excerpts at even distances through the text. */
export const sampleBook = async (
  bookDoc: BookDoc,
  signal: AbortSignal,
): Promise<{ sample: string; chars: number }> => {
  const passages: string[] = [];
  let chars = 0;
  for await (const { text } of readPassages(bookDoc, 0)) {
    signal.throwIfAborted();
    passages.push(text);
    chars += text.length;
  }
  // Often one entry with the book's title, and the chapters under it.
  const title = plain(getTitle(bookDoc));
  const contents = ((bookDoc.toc ?? []) as TocEntry[])
    .flatMap(({ label, subitems }) => [label, ...(subitems ?? []).map((item) => item.label)])
    .map((label) => label?.trim() ?? '')
    .filter((label) => label && (!title || !plain(label).includes(title)))
    .join('\n')
    .slice(0, CONTENTS_CHARS);
  // Not the very start, which may be a preface, nor the very end, often notes.
  const excerpts = Array.from({ length: EXCERPTS }, (_, i) => {
    const at = Math.floor(((i + 0.5) / EXCERPTS) * passages.length);
    return passages[at]?.trim().slice(0, EXCERPT_CHARS);
  }).filter((text, i, all) => text && all.indexOf(text) === i);
  return {
    sample: [
      contents && `TABLE OF CONTENTS:\n${contents}`,
      ...excerpts.map((text, i) => `EXCERPT ${i + 1}:\n${text}`),
    ]
      .filter(Boolean)
      .join('\n\n'),
    chars,
  };
};

export const parseVerdict = (
  raw: Record<string, unknown> | null,
  chars: number,
): Verdict | null => {
  const type = BOOK_TYPES.find((value) => value === raw?.['type']);
  const way = raw?.['way'];
  const reason = raw?.['reason'];
  if (!type || (way !== 'skim' && way !== 'read') || typeof reason !== 'string') return null;
  if (type === 'fiction') return { type, way: 'read', reason: reason.trim(), chars };
  return { type, way: raw?.['sure'] === true ? way : 'unsure', reason: reason.trim(), chars };
};

/** Judges a book; `nothing` when it is too short to skim, or has no text. */
export const judgeBook = async (
  translator: CustomTranslator,
  bookDoc: BookDoc,
  targetLang: string,
  signal: AbortSignal,
): Promise<Verdict | 'nothing'> => {
  const { sample, chars } = await sampleBook(bookDoc, signal);
  if (chars < MIN_CHARS) return 'nothing';
  const system = buildVerdictPrompt(targetLang);
  const judge = async (model: CustomTranslator) => {
    const reply = await askForJson(model, system, sample, signal, TIMEOUT_MS);
    const verdict = parseVerdict(reply, chars);
    if (!verdict) throw new Error(_('The AI provider returned an incomplete entry.'));
    return verdict;
  };
  // A free plan allows few requests a day to the larger models: those are for the guides.
  const light = lightModelOf(translator);
  try {
    return await judge(light);
  } catch (err) {
    if (light === translator) throw err;
    return judge(translator);
  }
};
