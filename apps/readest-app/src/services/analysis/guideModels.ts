/**
 * Which model writes a guide. The small one, which answers for the chosen one
 * elsewhere when that is over its limit, writes a much poorer guide, so it is
 * asked only when the reader says so. Google counts its limits per model, so
 * the other full ones come first.
 */
import { isDailyLimit, isTurnedAway } from '@/services/translators/custom/aiErrors';
import { lightModelOf } from '@/services/translators/custom/openaiCompatible';
import type { CustomTranslator } from '@/types/translation';

const FULL_GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash-preview'];
/** Limits per minute are over by then. */
const PAUSE_MS = 65_000;
const ROUNDS = 2;
const DAY_MS = 24 * 60 * 60_000;

/** Why no model could write now: over the day's limit, or busy. */
export type GuideLimit = 'day' | 'busy';

/** The models that may write a guide, in order; without the switch that stops them thinking. */
const writersOf = (translator: CustomTranslator, isLight?: boolean): CustomTranslator[] => {
  const chosen = { ...translator, thinking: undefined };
  const light = lightModelOf(chosen);
  if (isLight) return [light];
  // Only Gemini has a small model to fall back on, and so others to try.
  if (light === chosen) return [chosen];
  const others = FULL_GEMINI_MODELS.filter((model) => model !== chosen.model);
  return [chosen, ...others.map((model) => ({ ...chosen, model }))];
};

/** Asks the models in turn, and stays with the one that answered. */
export class GuideWriter {
  private writers: CustomTranslator[];
  /** Whether a small model is left to turn to. */
  private readonly hasLight: boolean;

  constructor(translator: CustomTranslator, isLight?: boolean) {
    this.writers = writersOf(translator, isLight);
    this.hasLight = !isLight && this.writers.length > 1;
  }

  /** The one that answered last. */
  get model() {
    return this.writers[0]!.model;
  }

  async write(
    request: (model: CustomTranslator) => Promise<string>,
    pause: (ms: number) => Promise<void>,
  ): Promise<string> {
    for (let round = 1; ; round++) {
      let refusal: unknown;
      let limit: GuideLimit = 'day';
      for (const writer of this.writers) {
        try {
          const reply = await request(writer);
          this.writers = [writer, ...this.writers.filter((other) => other !== writer)];
          return reply;
        } catch (err) {
          const isGone =
            writer !== this.writers[0] && (err as { statusCode?: number }).statusCode === 404;
          if (isGone) continue;
          if (!isTurnedAway(err)) throw err;
          refusal ??= err;
          if (!isDailyLimit((err as Error).cause)) limit = 'busy';
        }
      }
      if (limit === 'day' || round === ROUNDS) {
        throw this.hasLight ? Object.assign(refusal as Error, { limit }) : refusal;
      }
      await pause(PAUSE_MS);
    }
  }
}

/** When Google's limits per day start anew: at midnight in California. */
export const nextGeminiReset = (now = new Date()): Date => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const gone = ((part('hour') * 60 + part('minute')) * 60 + part('second')) * 1000;
  return new Date(Math.round((now.getTime() + DAY_MS - gone) / 60_000) * 60_000);
};
