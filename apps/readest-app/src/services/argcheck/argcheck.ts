/**
 * Argument check: tests the reasoning in a passage the reader selected, and
 * gives the strongest case for it and against it.
 *
 * Only the passage and the text before it are sent, never the book's name or
 * author, so the model has nothing to say about what comes next.
 */
import { generateChatText, stripReasoning } from '@/services/translators/custom/openaiCompatible';
import type { CustomTranslator } from '@/types/translation';
import { md5Fingerprint } from '@/utils/md5';
import { stubTranslation as _ } from '@/utils/misc';

const REQUEST_TIMEOUT_MS = 90_000;
const MAX_CACHE_ENTRIES = 50;

/** How much of the text before the passage is given as the setup. */
export const ARGCHECK_CONTEXT_CHARS = 12_000;

export interface ArgCheckInput {
  /** What the reader selected. */
  passage: string;
  /** The text read before the passage, or the latest part of it. */
  earlier: string;
  targetLang: string;
}

export type ArgCheckKey = 'claim' | 'weak' | 'for' | 'against';

export interface ArgCheckSection {
  key: ArgCheckKey;
  body: string;
}

export const buildArgCheckSystemPrompt = (
  targetLang: string,
) => `You test the reasoning in a passage a reader selected from a book. You are given the text they have read before it (earlierText) and the passage.
Judge the reasoning, not the person who wrote it. Do not praise it and do not be polite about it. Find the real weaknesses: claims without evidence, unstated assumptions, loaded wording, one-sided choice of examples, a cause assumed from a correlation, a leap from some cases to all, and any other named fallacy that applies. Say which of these you found and quote the few words where it happens. If you find none, say so.
Then give the strongest honest case for the passage and the strongest honest case against it, as a thoughtful supporter and a thoughtful critic would each put it. Do not weaken either side.
If the passage makes no argument, because it only describes something, asks a question or leads into what follows, reply with exactly "CLAIM: NONE" and nothing else.
Use only the text given and well established general knowledge. Mark anything you cannot check from the text as unverified. Never say or hint at what happens later in the book, and never guess at it.
Answer in at most 220 words, in exactly this form, each label at the start of its own line:
CLAIM: the main claim, in one sentence.
WEAK POINTS: the weaknesses, in short plain sentences.
FOR: the strongest case for the passage.
AGAINST: the strongest case against the passage.
Write in ${targetLang}, but keep the four labels in English. Plain text only: no markdown and no extra headings.`;

const LABELS: Array<[ArgCheckKey, string]> = [
  ['claim', 'claim'],
  ['weak', 'weak points'],
  ['for', 'for'],
  ['against', 'against'],
];

/**
 * Splits a reply into its four labelled sections. Returns null when any is
 * missing, so the caller can show the reply as it came, and an empty list when
 * the passage makes no argument.
 */
export const parseArgCheck = (text: string): ArgCheckSection[] | null => {
  const labelPattern = new RegExp(
    `^[\\s*_#]*(${LABELS.map(([, label]) => label).join('|')})[\\s*_]*:[\\s*_]*`,
    'i',
  );
  const found: ArgCheckSection[] = [];
  for (const line of text.split('\n')) {
    const match = labelPattern.exec(line);
    if (match) {
      const key = LABELS.find(([, label]) => label === match[1]!.toLowerCase())![0];
      found.push({ key, body: line.slice(match[0].length) });
    } else if (found.length > 0) {
      const last = found[found.length - 1]!;
      last.body = `${last.body}\n${line}`;
    }
  }
  const sections = found.map((section) => ({ ...section, body: section.body.trim() }));
  if (sections[0]?.key === 'claim' && /^none\W*$/i.test(sections[0].body)) return [];
  const keys = sections.map((section) => section.key);
  if (!LABELS.every(([key]) => keys.includes(key))) return null;
  return sections;
};

const cache = new Map<string, string>();

export const __clearArgCheckCacheForTests = () => cache.clear();

export const checkArgument = async (
  translator: CustomTranslator,
  input: ArgCheckInput,
  signal: AbortSignal,
): Promise<string> => {
  const system = buildArgCheckSystemPrompt(input.targetLang);
  const prompt = JSON.stringify({ earlierText: input.earlier, passage: input.passage });
  const key = md5Fingerprint(
    JSON.stringify([translator.id, translator.updatedAt, translator.model, system, prompt]),
  );
  const cached = cache.get(key);
  if (cached) return cached;

  signal.throwIfAborted();
  // Our own controller, as in explainInContext, so a finished request's signal
  // never fires into tauriFetch.
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const reply = await generateChatText(translator, {
      system,
      prompt,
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
