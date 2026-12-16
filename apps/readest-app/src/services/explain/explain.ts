/**
 * Explain in simple words, without spoilers.
 *
 * Only the selection and the text before it are sent, never the title, the
 * author or anything after the selection, so the model cannot say what the
 * book goes on to do.
 */
import type { CustomTranslator } from '@/types/translation';
import { md5Fingerprint } from '@/utils/md5';
import { generateChatText, stripReasoning } from '@/services/translators/custom/openaiCompatible';

const REQUEST_TIMEOUT_MS = 60_000;
const MAX_CACHE_ENTRIES = 100;

export type ExplainLevel = 'simple' | 'simpler' | 'detail';

const LEVELS: Record<ExplainLevel, { words: number; grade: number }> = {
  simple: { words: 60, grade: 6 },
  simpler: { words: 60, grade: 4 },
  detail: { words: 150, grade: 8 },
};

export interface ExplainInput {
  text: string;
  /** The passage up to the start of the selection. */
  before: string;
  targetLang: string;
  level?: ExplainLevel;
}

export const buildExplainSystemPrompt = (targetLang: string, level: ExplainLevel) => {
  const { words, grade } = LEVELS[level];
  return `You explain a passage from a book to a reader who has read only the text given.
Say what the selected text means in plain words, in at most ${words} words, at a reading level of grade ${grade}.
Use only the passage and general knowledge about words, people, places and ideas. Never say or hint at what happens later in the book, and never guess at it.
If the selection is a word or phrase, give its meaning as used here. If it is a sentence or longer, say what it means.
Write in ${targetLang}. Reply with plain text only: no markdown, no lists, no headings.`;
};

const cache = new Map<string, string>();

export const __clearExplainCacheForTests = () => cache.clear();

export const explainInContext = async (
  translator: CustomTranslator,
  input: ExplainInput,
  signal: AbortSignal,
  onUpdate?: (text: string) => void,
): Promise<string> => {
  const system = buildExplainSystemPrompt(input.targetLang, input.level ?? 'simple');
  const prompt = JSON.stringify({ selectedText: input.text, before: input.before });
  const key = md5Fingerprint(
    JSON.stringify([translator.id, translator.updatedAt, translator.model, system, prompt]),
  );
  const cached = cache.get(key);
  if (cached) return cached;

  signal.throwIfAborted();
  // Our own controller rather than the caller's signal, as in lookupInContext:
  // the popup aborts every request when it closes, and tauriFetch leaves an
  // unhandled rejection when a finished request's signal fires.
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const reply = await generateChatText(translator, {
      system,
      prompt,
      maxRetries: 1,
      abortSignal: controller.signal,
      onProgress: () => {
        clearTimeout(timer);
        timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
      },
      onText: (partial) => {
        const text = stripReasoning(partial);
        // A leading reasoning block may arrive across several chunks.
        if (!text || '<think>'.startsWith(text) || text.startsWith('<think>')) return;
        if (!signal.aborted) onUpdate?.(text);
      },
    });
    signal.throwIfAborted();
    const text = stripReasoning(reply);
    if (!text) throw new Error('The AI provider returned an incomplete entry.');
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, text);
    return text;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
};
