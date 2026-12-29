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
}

const STORAGE_KEY = 'aiUsage';
const EMPTY: AIUsage = { day: '', used: {}, limits: {} };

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

/** The limit a refusal names: requests a day, or something else there is no more of today. */
const DAILY_REQUESTS = /"quotaId":\s*"[^"]*RequestsPerDay[^"]*"[^{}]*"quotaValue":\s*"(\d+)"/;

export const noteResponse = async (config: Asked, response: Response, now?: Date) => {
  if (!isGemini(config)) return;
  const refusal = response.status === 429 ? await response.clone().text() : '';
  const isUsedUp = /per\s?day/i.test(refusal);
  if (!response.ok && !isUsedUp) return;
  const day = geminiDay(now);
  const { usage } = useAIUsageStore.getState();
  const key = keyOf(config);
  const { used, limit } = usageOf(usage, config, now);
  const limits = { ...usage.limits };
  let count = used + 1;
  if (isUsedUp) {
    const said = DAILY_REQUESTS.exec(refusal)?.[1];
    if (said) limits[key] = Number(said);
    count = said ? Number(said) : (limit ?? used);
  } else if (limit !== undefined && count > limit) {
    limits[key] = null;
  }
  const next = { day, used: { ...(usage.day === day && usage.used), [key]: count }, limits };
  useAIUsageStore.setState({ usage: next });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Without storage it is counted until the app is closed.
  }
};
