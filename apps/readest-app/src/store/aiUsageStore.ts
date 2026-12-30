import { create } from 'zustand';
import { GEMINI_MODELS, geminiDay, isGemini } from '@/services/translators/custom/gemini';
import type { CustomTranslator } from '@/types/translation';
import { md5Fingerprint } from '@/utils/md5';

/**
 * How many of a day's requests to Gemini are gone. Google has no way to ask, so
 * they are counted here as they are answered, and put right when it refuses one
 * with the limit it goes by. Requests made elsewhere with the key are missed.
 */
interface AIUsage {
  day: string;
  /** By key and model. */
  used: Record<string, number>;
  /** What Google said the limit is; null once more was answered than a free key has. */
  limits: Record<string, number | null>;
  /** The models that were of no use when last asked. */
  trouble: Record<string, AITrouble>;
}

/** When a model turned a request away for want of room, or took too long over one. */
export interface AITrouble {
  at: number;
  kind: 'busy' | 'slow';
}

/** For this long it is asked after the others, and for this long worth telling. */
const UNREADY_MS = { busy: 15 * 60_000, slow: 3 * 60 * 60_000 };
const TROUBLE_MS = { busy: 60 * 60_000, slow: 3 * 60 * 60_000 };

const STORAGE_KEY = 'aiUsage';
const EMPTY: AIUsage = { day: '', used: {}, limits: {}, trouble: {} };

const load = (): AIUsage => {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return EMPTY;
  }
};

export const useAIUsageStore = create<{ usage: AIUsage }>(() => ({ usage: load() }));

type Asked = Pick<CustomTranslator, 'baseUrl' | 'apiKey' | 'model'>;
const keyOf = ({ apiKey, model }: Asked) => `${md5Fingerprint(apiKey ?? '')}/${model}`;

export const usageOf = (
  { day, used, limits }: AIUsage,
  config: Asked,
  now?: Date,
): { used: number; limit?: number; left?: number } => {
  const key = keyOf(config);
  const count = day === geminiDay(now) ? (used[key] ?? 0) : 0;
  const free = GEMINI_MODELS.find(({ model }) => model === config.model)?.freeADay;
  const limit = key in limits ? limits[key] : free;
  if (!isGemini(config) || limit === null || limit === undefined) return { used: count };
  return { used: count, limit, left: Math.max(0, limit - count) };
};

const keep = (change: Partial<AIUsage>) => {
  const usage = { ...useAIUsageStore.getState().usage, ...change };
  useAIUsageStore.setState({ usage });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // Without storage it is counted until the app is closed.
  }
};

export const troubleOf = ({ trouble }: AIUsage, config: Asked, now = new Date()) => {
  const last = trouble[keyOf(config)];
  return last && now.getTime() - last.at < TROUBLE_MS[last.kind] ? last : undefined;
};

export const noteTrouble = (config: Asked, kind: AITrouble['kind'], now = new Date()) => {
  if (!isGemini(config)) return;
  const { trouble } = useAIUsageStore.getState().usage;
  keep({ trouble: { ...trouble, [keyOf(config)]: { at: now.getTime(), kind } } });
};

export const isUsedUp = (config: Asked, now = new Date()): boolean =>
  usageOf(useAIUsageStore.getState().usage, config, now).left === 0;

/** Whether another model is better asked first: this one has none left, or was just no use. */
export const isUnready = (config: Asked, now = new Date()): boolean => {
  const { usage } = useAIUsageStore.getState();
  const last = troubleOf(usage, config, now);
  return isUsedUp(config, now) || (!!last && now.getTime() - last.at < UNREADY_MS[last.kind]);
};

/** Sets how many of the day's requests are gone. */
const count = (config: Asked, used: number, now?: Date, change?: Partial<AIUsage>) => {
  const { usage } = useAIUsageStore.getState();
  const day = geminiDay(now);
  keep({
    day,
    used: { ...(usage.day === day && usage.used), [keyOf(config)]: used },
    ...change,
  });
};

/** A request given up on before it was answered, which Google has had all the same. */
export const noteAborted = (config: Asked, now?: Date) => {
  if (!isGemini(config)) return;
  const { usage } = useAIUsageStore.getState();
  count(config, usageOf(usage, config, now).used + 1, now);
};

/** The limit a refusal names: requests a day, or something else there is no more of today. */
const DAILY_REQUESTS = /"quotaId":\s*"[^"]*RequestsPerDay[^"]*"[^{}]*"quotaValue":\s*"(\d+)"/;

export const noteResponse = async (config: Asked, response: Response, now?: Date) => {
  if (!isGemini(config)) return;
  const refusal = response.status === 429 ? await response.clone().text() : '';
  const isUsedUp = /per\s?day/i.test(refusal);
  if (!response.ok && !isUsedUp) {
    if (response.status === 429 || response.status >= 500) noteTrouble(config, 'busy', now);
    return;
  }
  const { usage } = useAIUsageStore.getState();
  const { used, limit } = usageOf(usage, config, now);
  const key = keyOf(config);
  const { [key]: _over, ...trouble } = usage.trouble;
  const limits = { ...usage.limits };
  let gone = used + 1;
  if (isUsedUp) {
    const said = DAILY_REQUESTS.exec(refusal)?.[1];
    if (said) limits[key] = Number(said);
    gone = said ? Number(said) : (limit ?? used);
  } else if (limit !== undefined && gone > limit) {
    limits[key] = null;
  }
  count(config, gone, now, { limits, trouble });
};
