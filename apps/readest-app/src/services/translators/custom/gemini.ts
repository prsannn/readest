/** What is known of Google's own service beyond the common protocol: its models and free limits. */
import type { CustomTranslator } from '@/types/translation';

/** The models offered, best first, with the requests a free key has each day. */
export const GEMINI_MODELS = [
  { model: 'gemini-3.8-flash', freeADay: 20 },
  { model: 'gemini-3.6-flash', freeADay: 20 },
  { model: 'gemini-3-flash-preview', freeADay: 20 },
  // Small: it writes a rougher guide, and has far more to spare.
  { model: 'gemini-3.5-flash-lite', freeADay: 500 },
] as const;
export const SMALL_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const TIME_ZONE = 'America/Los_Angeles';
const DAY_MS = 24 * 60 * 60_000;

export const isGemini = ({ baseUrl }: Pick<CustomTranslator, 'baseUrl'>) =>
  !!baseUrl?.includes('generativelanguage.googleapis.com');

/** As one would say it: "3.5 Flash-Lite". */
export const modelName = (model: string) => {
  const [, version, kind] = /^gemini-([\d.]+)-(.+?)(?:-preview.*)?$/.exec(model) ?? [];
  if (!version || !kind) return model;
  const words = kind.replace(/(^|-)(\w)/g, (_match, dash, letter) => dash + letter.toUpperCase());
  return `${version} ${words}`;
};

/** The day a request counts towards: Google's end at midnight in California. */
export const geminiDay = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);

/** When the limits per day start anew. */
export const nextGeminiReset = (now = new Date()): Date => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const gone = ((part('hour') * 60 + part('minute')) * 60 + part('second')) * 1000;
  return new Date(Math.round((now.getTime() + DAY_MS - gone) / 60_000) * 60_000);
};
