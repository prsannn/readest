/**
 * Recap: catch a reader up on the story so far, without spoilers.
 *
 * The AI is given only the book's text up to the page being read, and never
 * its name or its author, so it has nothing to say about what comes next.
 */
import type { BookDoc } from '@/libs/document';
import { generateChatText, stripReasoning } from '@/services/translators/custom/openaiCompatible';
import { readPassages } from '@/services/xray/bookText';
import type { CustomTranslator } from '@/types/translation';
import { md5Fingerprint } from '@/utils/md5';
import { stubTranslation as _ } from '@/utils/misc';

const REQUEST_TIMEOUT_MS = 180_000;
const MAX_CACHE_ENTRIES = 50;

export type RecapScope = 'story' | 'recent';

/** How much text each scope reads, counted back from the current page. */
export const RECAP_CHARS: Record<RecapScope, number> = {
  // About 60,000 words, which a long-context model reads in one request.
  story: 400_000,
  // About two chapters.
  recent: 12_000,
};

const WORDS: Record<RecapScope, number> = { story: 250, recent: 100 };

export interface RecapInput {
  text: string;
  targetLang: string;
  scope: RecapScope;
  /** The text begins partway through the book, as it was too long to give whole. */
  startsMidway?: boolean;
}

export const buildRecapSystemPrompt = (
  targetLang: string,
  scope: RecapScope,
  startsMidway: boolean,
) => {
  const task =
    scope === 'story'
      ? `Tell the story so far in at most ${WORDS.story} words: who the main people are, what has happened, and where things stand now.`
      : `Say what has happened most recently in at most ${WORDS.recent} words, so that a reader who put the book down can carry on.`;
  const partway = startsMidway
    ? '\nThe passages begin partway through the book, so earlier events may be missing. Do not guess at them.'
    : '';
  return `You catch a reader up on a book they are in the middle of. You are given the passages they have read so far.
${task}
Use only the passages given. Never say or hint at what happens later in the book, and never guess at it, even if you think you know the book.${partway}
Write in ${targetLang}. Reply with plain text only: no markdown, no lists, no headings.`;
};

/**
 * The text of the book up to the page at `location`. Over `maxChars`, the
 * latest text is kept and `startsMidway` says the start was left out.
 */
export const collectStoryText = async (
  bookDoc: BookDoc,
  location: string,
  maxChars: number,
): Promise<{ text: string; startsMidway: boolean }> => {
  const parts: string[] = [];
  let length = 0;
  let startsMidway = false;
  for await (const { text } of readPassages(bookDoc, 0, location)) {
    parts.push(text);
    length += text.length;
    // Dropping from the front keeps the memory of a long book in bounds.
    while (length > maxChars * 2 && parts.length > 1) {
      length -= parts.shift()!.length;
      startsMidway = true;
    }
  }
  let text = parts.join('');
  if (!text.trim()) return { text: '', startsMidway: false };
  if (text.length > maxChars) {
    text = text.slice(text.length - maxChars);
    startsMidway = true;
  }
  return { text, startsMidway };
};

const cache = new Map<string, string>();

export const __clearRecapCacheForTests = () => cache.clear();

export const recapStory = async (
  translator: CustomTranslator,
  input: RecapInput,
  signal: AbortSignal,
): Promise<string> => {
  const system = buildRecapSystemPrompt(input.targetLang, input.scope, !!input.startsMidway);
  const key = md5Fingerprint(
    JSON.stringify([translator.id, translator.updatedAt, translator.model, system, input.text]),
  );
  const cached = cache.get(key);
  if (cached) return cached;

  signal.throwIfAborted();
  // Our own controller, as in explainInContext: the popup aborts every request
  // when it closes, and tauriFetch leaves an unhandled rejection when a
  // finished request's signal fires.
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const reply = await generateChatText(translator, {
      system,
      prompt: input.text,
      maxRetries: 1,
      abortSignal: controller.signal,
    });
    signal.throwIfAborted();
    const text = stripReasoning(reply);
    if (!text) throw new Error('The AI provider returned an incomplete entry.');
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, text);
    return text;
  } catch (err) {
    // Our own timer, not the reader closing the dialog, ended the request.
    if (controller.signal.aborted && !signal.aborted) {
      throw new Error(_('The AI took too long to answer.'));
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
};
