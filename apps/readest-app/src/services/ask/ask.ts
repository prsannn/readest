/**
 * Ask: clear up a passage the reader selected, by answering their questions
 * about it from only what they have read so far.
 *
 * The AI gets the book's text up to the current page and the passage, and
 * never the book's name or author, so it has nothing to say about what is next.
 */
import { generateChatText, stripReasoning } from '@/services/translators/custom/openaiCompatible';
import type { CustomTranslator } from '@/types/translation';
import { stubTranslation as _ } from '@/utils/misc';

const REQUEST_TIMEOUT_MS = 90_000;

/** How much of the text before the page is given as the earlier story. */
export const ASK_CONTEXT_CHARS = 20_000;

export interface AskTurn {
  question: string;
  answer: string;
}

export interface AskInput {
  /** What the reader selected. */
  passage: string;
  /** The text read before the current page, or the latest part of it. */
  earlier: string;
  /** Their earlier questions about this passage, oldest first. */
  history: AskTurn[];
  question: string;
  targetLang: string;
}

export const buildAskSystemPrompt = (
  targetLang: string,
) => `You help a reader who is in the middle of a book. They selected a passage and ask a question about it.
You are given the text they have read before it (earlierText), the passage, and their earlier questions about it (conversation).
Answer in plain words, in at most 120 words.
Use only the text given and general knowledge about words, people, places and ideas. If the answer is not in the text read so far, say it is not clear yet. Never say or hint at what happens later in the book, and never guess at it, even if you think you know the book.
Write in ${targetLang}. Reply with plain text only: no markdown, no lists, no headings.`;

export const askAboutPassage = async (
  translator: CustomTranslator,
  input: AskInput,
  signal: AbortSignal,
): Promise<string> => {
  signal.throwIfAborted();
  // Our own controller, as in explainInContext, so a finished request's signal
  // never fires into tauriFetch.
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const reply = await generateChatText(translator, {
      system: buildAskSystemPrompt(input.targetLang),
      prompt: JSON.stringify({
        earlierText: input.earlier,
        passage: input.passage,
        conversation: input.history,
        question: input.question,
      }),
      maxRetries: 1,
      abortSignal: controller.signal,
    });
    signal.throwIfAborted();
    const text = stripReasoning(reply);
    if (!text) throw new Error('The AI provider returned an incomplete entry.');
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
