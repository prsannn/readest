import { beforeEach, describe, expect, it } from 'vitest';
import { noteResponse, usageOf, useAIUsageStore } from '@/store/aiUsageStore';
import type { CustomTranslator } from '@/types/translation';

const gemini = (model = 'gemini-3.8-flash', apiKey = 'k') =>
  ({
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model,
    apiKey,
  }) as CustomTranslator;
const ok = () => new Response('{}');
const refusal = (quotaId: string, quotaValue?: string) =>
  new Response(
    JSON.stringify([
      {
        error: {
          details: [
            { violations: [{ quotaId: 'GenerateRequestsPerMinute-FreeTier', quotaValue: '5' }] },
            { violations: [{ quotaMetric: 'm', quotaId, quotaValue }] },
          ],
        },
      },
    ]),
    { status: 429 },
  );
const PER_DAY = 'GenerateRequestsPerDayPerProjectPerModel-FreeTier';
const usage = (config = gemini(), now?: Date) =>
  usageOf(useAIUsageStore.getState().usage, config, now);

beforeEach(() => {
  localStorage.clear();
  useAIUsageStore.setState({ usage: { day: '', used: {}, limits: {} } });
});

describe('aiUsageStore', () => {
  it('counts the requests answered, by model and key, against the free limit', async () => {
    expect(usage()).toEqual({ used: 0, limit: 20, left: 20 });
    await noteResponse(gemini(), ok());
    await noteResponse(gemini(), ok());
    await noteResponse(gemini(), new Response('', { status: 503 }));
    expect(usage()).toEqual({ used: 2, limit: 20, left: 18 });
    expect(usage(gemini('gemini-3.5-flash-lite')).left).toBe(500);
    expect(usage(gemini(undefined, 'other')).left).toBe(20);
    // It is still there when the app starts again, without the key.
    const stored = localStorage.getItem('aiUsage')!;
    expect(JSON.parse(stored).used).toEqual(useAIUsageStore.getState().usage.used);
    expect(stored).not.toContain('"k');
  });

  it('starts anew at midnight in California', async () => {
    await noteResponse(gemini(), ok(), new Date('2026-12-29T07:59:00Z'));
    expect(usage(gemini(), new Date('2026-12-29T07:59:30Z')).used).toBe(1);
    expect(usage(gemini(), new Date('2026-12-29T08:01:00Z')).used).toBe(0);
  });

  it('believes the service when it says the day’s limit is used up, and what that is', async () => {
    const response = refusal(PER_DAY, '15');
    await noteResponse(gemini(), response);
    expect(usage()).toEqual({ used: 15, limit: 15, left: 0 });
    // The caller still has to read it.
    expect(await response.text()).toContain(PER_DAY);
  });

  it('takes nothing from a limit per minute, nor tokens for requests', async () => {
    await noteResponse(gemini(), ok());
    await noteResponse(gemini(), refusal('GenerateContentInputTokensPerMinute', '250000'));
    expect(usage().left).toBe(19);
    await noteResponse(gemini(), refusal('InputTokensPerModelPerDay-FreeTier', '1000000'));
    expect(usage()).toEqual({ used: 20, limit: 20, left: 0 });
  });

  it('claims no limit once more was answered than the free one, as on a paid plan', async () => {
    for (let i = 0; i < 21; i++) await noteResponse(gemini(), ok());
    expect(usage()).toEqual({ used: 21 });
  });

  it('leaves other services alone', async () => {
    const other = { ...gemini(), baseUrl: 'http://localhost/v1' };
    await noteResponse(other, ok());
    expect(usage(other)).toEqual({ used: 0 });
  });
});
