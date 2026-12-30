/**
 * Which model writes a guide. The small one, which answers for the chosen one
 * elsewhere when that is over its limit, writes a much poorer guide, so it is
 * asked only when the reader says so. Google counts its limits per model, so
 * the other full ones come first.
 */
import { AnswerError, isDailyLimit, isTurnedAway } from '@/services/translators/custom/aiErrors';
import { GEMINI_MODELS, SMALL_GEMINI_MODEL } from '@/services/translators/custom/gemini';
import { lightModelOf } from '@/services/translators/custom/openaiCompatible';
import { isUnready, isUsedUp, noteTrouble } from '@/store/aiUsageStore';
import type { CustomTranslator } from '@/types/translation';
import { stubTranslation as _ } from '@/utils/misc';

/** Limits per minute are over by then. */
const PAUSE_MS = 65_000;
const ROUNDS = 2;

// How long a model may be silent, counted in ticks: those stop when Android
// freezes the app, so the time it was frozen doesn't count.
const TICK_S = 5;
/**
 * Before its answer and within it, until the next model is asked as well. A
 * model that is well thinks about a whole book for some 50 seconds.
 */
const LATE_S = 75;
const STALLED_S = 45;
/** Until it is given up on; longer when there is no other. */
const GIVE_UP_S = 180;
const GIVE_UP_ALONE_S = 300;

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

/** A request to one model. */
interface Attempt {
  controller: AbortController;
  /** Seconds since it last wrote anything. */
  silent: number;
  hasBegun: boolean;
}

interface WriteOptions<T> {
  request: (
    model: CustomTranslator,
    options: { signal: AbortSignal; onText: () => void },
  ) => Promise<T>;
  signal: AbortSignal;
  pause: (ms: number) => Promise<void>;
  /** Told of the models at work, the last one asked last; none when all are busy. */
  onAsked: (models: string[]) => void;
}

const NO_ACCESS = _('Your key can’t use it.');

const isLate = ({ silent, hasBegun }: Attempt) => silent >= (hasBegun ? STALLED_S : LATE_S);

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

/**
 * Asks the models in turn, and stays with the one that answered. One that is
 * slow gets company rather than being waited for, and the first whole answer
 * is taken.
 */
export class GuideWriter {
  private writers: CustomTranslator[];
  private readonly chosen: CustomTranslator;
  private readonly canBeLight: boolean;

  constructor(translator: CustomTranslator, isLight?: boolean) {
    this.writers = writersOf(translator, isLight);
    this.chosen = this.writers[0]!;
    this.canBeLight = !isLight && this.writers.length > 1;
  }

  /** The ones that were asked before one that answered, and why they did not. */
  readonly passedOver: GuideTry[] = [];

  /** The one that answered last. */
  get model() {
    return this.writers[0]!.model;
  }

  async write<T>(options: WriteOptions<T>): Promise<T> {
    const tries = new Map<CustomTranslator, GuideTry>();
    /** The error to show, should none answer: a bad answer says more than a refusal. */
    let failure: Error | undefined;
    const fail = (writer: CustomTranslator, err: Error, why: Omit<GuideTry, 'model'>) => {
      tries.set(writer, { model: writer.model ?? '', ...why });
      if (!failure || (err instanceof AnswerError && !(failure instanceof AnswerError))) {
        failure = err;
      }
    };
    /** The ones that answered in time, if only to say that they are busy. */
    const prompt = new Set(this.writers);
    let open = this.writers;
    for (let round = 1; ; round++) {
      // The reader's choice stands even if that one was slow the last time.
      const isLast = (writer: CustomTranslator) =>
        writer === this.chosen ? isUsedUp(writer) : isUnready(writer);
      const ordered = [
        ...open.filter((writer) => !isLast(writer)),
        ...open.filter((writer) => isLast(writer)),
      ];
      const found = await this.race(ordered, options, tries, fail, prompt);
      if (found) {
        const { writer, answer } = found;
        this.writers = [writer, ...this.writers.filter((other) => other !== writer)];
        tries.delete(writer);
        this.passedOver.push(...tries.values());
        return answer;
      }
      open = open.filter((writer) => tries.get(writer)?.limit === 'busy' && prompt.has(writer));
      if (!open.length || round === ROUNDS) break;
      options.onAsked([]);
      await options.pause(PAUSE_MS);
    }
    if (!this.canBeLight) throw failure;
    const all = this.writers.map((writer) => tries.get(writer)!);
    const isFull = all.every(({ limit, reason }) => limit || reason === NO_ACCESS);
    throw Object.assign(failure!, {
      ...(isFull && { limit: all.some(({ limit }) => limit === 'busy') ? 'busy' : 'day' }),
      tries: all,
      canBeLight: true,
    } satisfies GuideFailure);
  }

  /** The first whole answer, or null when none of them has one. */
  private race<T>(
    writers: CustomTranslator[],
    { request, signal, onAsked }: WriteOptions<T>,
    tries: Map<CustomTranslator, GuideTry>,
    fail: (writer: CustomTranslator, err: Error, why: Omit<GuideTry, 'model'>) => void,
    prompt: Set<CustomTranslator>,
  ) {
    return new Promise<{ writer: CustomTranslator; answer: T } | null>((resolve, reject) => {
      const waiting = [...writers];
      const running = new Map<CustomTranslator, Attempt>();
      const giveUpAfter = this.writers.length > 1 ? GIVE_UP_S : GIVE_UP_ALONE_S;

      const stop = () => {
        clearInterval(ticker);
        signal.removeEventListener('abort', cancel);
        for (const { controller } of running.values()) controller.abort();
        running.clear();
      };
      const cancel = () => {
        stop();
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      const start = (writer: CustomTranslator) => {
        const attempt: Attempt = { controller: new AbortController(), silent: 0, hasBegun: false };
        running.set(writer, attempt);
        const isOn = () => running.get(writer) === attempt;
        const onText = () => {
          attempt.silent = 0;
          attempt.hasBegun = true;
        };
        request(writer, { signal: attempt.controller.signal, onText }).then(
          (answer) => {
            if (!isOn()) return;
            running.delete(writer);
            for (const [other, it] of running) {
              if (!isLate(it)) continue;
              noteTrouble(other, 'slow');
              tries.set(other, { model: other.model ?? '', reason: _('It took longer.') });
            }
            stop();
            resolve({ writer, answer });
          },
          (err: Error) => {
            if (!isOn()) return;
            running.delete(writer);
            const why = this.reasonFor(writer, err);
            // Anything else, such as no connection, the others would meet as well.
            if (!why && !attempt.hasBegun && !running.size) {
              stop();
              reject(err);
              return;
            }
            fail(writer, err, why ?? { reason: err.message });
            step();
          },
        );
      };
      const step = () => {
        for (const [writer, { controller, silent }] of running) {
          if (silent < giveUpAfter) continue;
          running.delete(writer);
          prompt.delete(writer);
          controller.abort();
          noteTrouble(writer, 'slow');
          fail(writer, new Error(_('The AI took too long to answer.')), {
            limit: 'busy',
            reason: _('It took too long to answer.'),
          });
        }
        if (waiting.length && [...running.values()].every(isLate)) {
          start(waiting.shift()!);
          onAsked([...running.keys()].map(({ model = '' }) => model));
        }
        if (running.size) return;
        stop();
        resolve(null);
      };
      const ticker = setInterval(() => {
        for (const attempt of running.values()) attempt.silent += TICK_S;
        step();
      }, TICK_S * 1000);
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      else step();
    });
  }

  /** Why a model gives way to the next one; undefined when that would not help. */
  private reasonFor(writer: CustomTranslator, err: Error): Omit<GuideTry, 'model'> | undefined {
    if (writer !== this.chosen && (err as { statusCode?: number }).statusCode === 404) {
      return { reason: NO_ACCESS };
    }
    if (err instanceof AnswerError) return { reason: err.message };
    if (!isTurnedAway(err)) return undefined;
    return isDailyLimit(err.cause)
      ? { limit: 'day', reason: _('Its requests for today are used up.') }
      : { limit: 'busy', reason: _('It is busy.') };
  }
}
