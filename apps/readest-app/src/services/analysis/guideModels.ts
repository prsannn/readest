/**
 * Which model writes a guide. The small one, which answers for the chosen one
 * elsewhere when that is over its limit, writes a much poorer guide, so it is
 * asked only when the reader says so. Google counts its limits per model, so
 * the other full ones come first.
 */
import { AnswerError, isDailyLimit, isTurnedAway } from '@/services/translators/custom/aiErrors';
import { GEMINI_MODELS, SMALL_GEMINI_MODEL } from '@/services/translators/custom/gemini';
import { lightModelOf } from '@/services/translators/custom/openaiCompatible';
import type { CustomTranslator } from '@/types/translation';
import { stubTranslation as _ } from '@/utils/misc';

/** Limits per minute are over by then. */
const PAUSE_MS = 65_000;
const ROUNDS = 2;

/** Why no model could write now: over the day's limit, or busy. */
export type GuideLimit = 'day' | 'busy';

/** A model that was asked, and why it did not write the guide. */
export interface GuideTry {
  model: string;
  limit?: GuideLimit;
  reason: string;
}

/** What is thrown when none could. */
export interface GuideFailure {
  /** When it was only for want of room. */
  limit?: GuideLimit;
  tries?: GuideTry[];
  /** The small model was not asked. */
  canBeLight?: boolean;
}

/** The models that may write a guide, in order; without the switch that stops them thinking. */
const writersOf = (translator: CustomTranslator, isLight?: boolean): CustomTranslator[] => {
  const chosen = { ...translator, thinking: undefined };
  const light = lightModelOf(chosen);
  if (isLight) return [light];
  // Only Gemini has a small model to fall back on, and so others to try.
  if (light === chosen) return [chosen];
  const others = GEMINI_MODELS.filter(
    ({ model }) => model !== chosen.model && model !== SMALL_GEMINI_MODEL,
  );
  return [chosen, ...others.map(({ model }) => ({ ...chosen, model }))];
};

/** Asks the models in turn, and stays with the one that answered. */
export class GuideWriter {
  private writers: CustomTranslator[];
  private readonly canBeLight: boolean;

  constructor(translator: CustomTranslator, isLight?: boolean) {
    this.writers = writersOf(translator, isLight);
    this.canBeLight = !isLight && this.writers.length > 1;
  }

  /** The ones that were asked before one that answered, and why they did not. */
  readonly passedOver: GuideTry[] = [];

  /** The one that answered last. */
  get model() {
    return this.writers[0]!.model;
  }

  async write<T>(
    request: (model: CustomTranslator) => Promise<T>,
    pause: (ms: number) => Promise<void>,
  ): Promise<T> {
    const tries = new Map<CustomTranslator, GuideTry>();
    /** The error to show, should none answer: a bad answer says more than a refusal. */
    let failure: Error | undefined;
    let open = this.writers;
    for (let round = 1; ; round++) {
      for (const writer of open) {
        const { model = '' } = writer;
        try {
          const answer = await request(writer);
          this.writers = [writer, ...this.writers.filter((other) => other !== writer)];
          this.passedOver.push(...tries.values());
          return answer;
        } catch (err) {
          const isGone =
            writer !== this.writers[0] && (err as { statusCode?: number }).statusCode === 404;
          if (isGone) {
            tries.set(writer, { model, reason: _('Your key can’t use it.') });
          } else if (err instanceof AnswerError) {
            tries.set(writer, { model, reason: err.message });
            if (!(failure instanceof AnswerError)) failure = err;
          } else if (isTurnedAway(err)) {
            const isDay = isDailyLimit((err as Error).cause);
            tries.set(writer, {
              model,
              limit: isDay ? 'day' : 'busy',
              reason: isDay ? _('Its requests for today are used up.') : _('It is busy.'),
            });
            failure ??= err as Error;
          } else {
            throw err;
          }
        }
      }
      open = open.filter((writer) => tries.get(writer)?.limit === 'busy');
      if (!open.length || round === ROUNDS) break;
      await pause(PAUSE_MS);
    }
    if (!this.canBeLight) throw failure;
    const isFull = !(failure instanceof AnswerError);
    throw Object.assign(failure!, {
      ...(isFull && { limit: open.length ? 'busy' : 'day' }),
      tries: this.writers.map((writer) => tries.get(writer)!),
      canBeLight: true,
    } satisfies GuideFailure);
  }
}
