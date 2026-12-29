import { stubTranslation as _ } from '@/utils/misc';

interface CallError {
  statusCode?: number;
  responseBody?: string;
  /** The last refusal, when the SDK gave up after retrying. */
  lastError?: unknown;
}

/** The refusal behind an error: the SDK wraps the last one when it retried. */
const refusalOf = (err: unknown): CallError => {
  const error = (err ?? {}) as CallError;
  return error.statusCode === undefined && error.lastError
    ? ((error.lastError ?? {}) as CallError)
    : error;
};

export const isDailyLimit = (err: unknown) => {
  const { statusCode, responseBody } = refusalOf(err);
  return statusCode === 429 && /per\s?day/i.test(responseBody ?? '');
};

/** Whether the service turned the request away for now: over a limit, or overloaded. */
export const isTurnedAway = (err: unknown) => {
  const { statusCode } = refusalOf(err);
  return statusCode === 429 || (statusCode !== undefined && statusCode >= 500);
};

/** An answer that came but is no use; its message says why. */
export class AnswerError extends Error {}

const plainMessage = (err: unknown): string | null => {
  if (isDailyLimit(err)) {
    return _("Your AI's daily limit is used up. Try again tomorrow or change the model.");
  }
  if (refusalOf(err).statusCode === 429) {
    return _('Too many requests to your AI. Wait a minute and try again.');
  }
  if (isTurnedAway(err)) return _('The AI service is busy. Try again in a few minutes.');
  // The native client rejects with a string.
  const text = err instanceof Error ? err.message : String(err);
  return /error sending request|failed to fetch/i.test(text)
    ? _('Could not reach the AI service. Check your internet connection.')
    : null;
};

/** The error to show the reader. Keeps the status, which some callers act on. */
export const toPlainError = (err: unknown): unknown => {
  const message = plainMessage(err);
  if (!message) return err;
  const { statusCode } = refusalOf(err);
  return Object.assign(new Error(message, { cause: err }), { statusCode });
};
