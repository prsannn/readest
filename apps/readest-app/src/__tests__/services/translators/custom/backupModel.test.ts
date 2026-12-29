// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchMock, toastMock } = vi.hoisted(() => ({ fetchMock: vi.fn(), toastMock: vi.fn() }));
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => fetchMock }));
vi.mock('@/utils/event', () => ({ eventDispatcher: { dispatch: toastMock } }));

import {
  __resetBackupModelForTests,
  generateChatText,
} from '@/services/translators/custom/openaiCompatible';
import type { CustomTranslator } from '@/types/translation';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai/';
const LITE = 'gemini-3.5-flash-lite';

const reply = (content: string, finish_reason = 'stop') =>
  new Response(
    JSON.stringify({
      id: 'x',
      object: 'chat.completion',
      created: 0,
      model: 'm',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
// Google wraps the error in an array, which the SDK can't read.
const refusal = (status: number, quotaId = '') =>
  new Response(JSON.stringify([{ error: { code: status, details: [{ quotaId }] } }]), {
    status,
    statusText: 'Refused',
    headers: { 'content-type': 'application/json' },
  });

const config = (extra: Partial<CustomTranslator> = {}): CustomTranslator => ({
  id: 't',
  type: 'openai-compatible',
  name: 'Gemini',
  baseUrl: GEMINI,
  apiKey: 'k',
  model: 'gemini-3.8-flash',
  addedAt: 0,
  updatedAt: 0,
  ...extra,
});
const ask = (cfg = config()) =>
  generateChatText(cfg, {
    system: 's',
    prompt: 'p',
    maxRetries: 0,
    abortSignal: new AbortController().signal,
  });
const models = () =>
  fetchMock.mock.calls.map(
    ([, init]) => (JSON.parse((init as RequestInit).body as string) as { model: string }).model,
  );

describe('backup model', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    toastMock.mockReset();
    __resetBackupModelForTests();
  });

  it.each([429, 503])('asks Flash-Lite when Gemini answers %i', async (status) => {
    fetchMock.mockResolvedValueOnce(refusal(status)).mockResolvedValueOnce(reply('ok'));
    expect(await ask()).toBe('ok');
    expect(models()).toEqual(['gemini-3.8-flash', LITE]);
    expect(toastMock).toHaveBeenCalledTimes(1);
  });

  it('says whether the chosen model was busy or over its limit', async () => {
    const said = () => toastMock.mock.calls.at(-1)![1].message;
    fetchMock.mockResolvedValueOnce(refusal(503)).mockResolvedValueOnce(reply('ok'));
    await ask();
    expect(said()).toMatch(/busy.*not your daily limit/);
    __resetBackupModelForTests();
    fetchMock.mockResolvedValueOnce(refusal(429, 'PerDay')).mockResolvedValueOnce(reply('ok'));
    await ask();
    expect(said()).toMatch(/for today are used up/);
  });

  it('streams an answer, with how hard to think about it, and still says when it is cut off', async () => {
    const chunk = (delta: object, finish_reason: string | null = null) =>
      `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    const stream = (finish: string) =>
      new Response(
        chunk({ role: 'assistant', content: 'One ' }) +
          chunk({ content: 'two' }) +
          chunk({}, finish) +
          'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      );
    const texts: string[] = [];
    const run = () =>
      generateChatText(config(), {
        system: 's',
        prompt: 'p',
        maxRetries: 0,
        isWhole: true,
        effort: 'low',
        onText: (text) => void texts.push(text),
        abortSignal: new AbortController().signal,
      });
    fetchMock.mockImplementation(async () => stream('stop'));
    expect(await run()).toBe('One two');
    expect(texts).toEqual(['One ', 'One two']);
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({
      stream: true,
      reasoning_effort: 'low',
    });
    fetchMock.mockImplementation(async () => stream('length'));
    await expect(run()).rejects.toThrow('ran out of room');
  });

  it('goes straight to the backup for a while, then tries the main model again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      fetchMock.mockResolvedValueOnce(refusal(429));
      fetchMock.mockImplementation(async () => reply('ok'));
      await ask();
      await ask();
      expect(models()).toEqual(['gemini-3.8-flash', LITE, LITE]);
      vi.setSystemTime(Date.now() + 61_000);
      await ask();
      expect(models().at(-1)).toBe('gemini-3.8-flash');
      expect(toastMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits longer after a daily limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      fetchMock.mockResolvedValueOnce(refusal(429, 'GenerateRequestsPerDayPerProjectPerModel'));
      fetchMock.mockImplementation(async () => reply('ok'));
      await ask();
      vi.setSystemTime(Date.now() + 10 * 60_000);
      await ask();
      expect(models()).toEqual(['gemini-3.8-flash', LITE, LITE]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('has no backup for Flash-Lite itself or for another service', async () => {
    fetchMock.mockImplementation(async () => refusal(429));
    await expect(ask(config({ model: LITE }))).rejects.toThrow(/too many requests/i);
    await expect(ask(config({ baseUrl: 'https://llm.example.com/v1' }))).rejects.toThrow();
    expect(models()).toEqual([LITE, 'gemini-3.8-flash']);
  });

  it('says why an answer that has to be whole is not', async () => {
    const abortSignal = new AbortController().signal;
    const whole = (isWhole = true) =>
      generateChatText(config(), { system: 's', prompt: 'p', maxRetries: 0, isWhole, abortSignal });
    fetchMock.mockImplementation(async () => reply('Half an ans', 'length'));
    await expect(whole()).rejects.toThrow('ran out of room');
    expect(await whole(false)).toBe('Half an ans');
    fetchMock.mockImplementation(async () => reply('Half', 'content_filter'));
    await expect(whole()).rejects.toThrow('filter');
    fetchMock.mockImplementation(async () => reply(''));
    await expect(whole()).rejects.toThrow('empty');
  });

  it('leaves the backup out when told to', async () => {
    fetchMock.mockImplementation(async () => refusal(429, 'PerDay'));
    const options = { system: 's', prompt: 'p', maxRetries: 0, backup: false };
    const abortSignal = new AbortController().signal;
    await expect(generateChatText(config(), { ...options, abortSignal })).rejects.toThrow(/daily/);
    expect(models()).toEqual(['gemini-3.8-flash']);
    expect(toastMock).not.toHaveBeenCalled();
  });

  it('does not switch models over a bad key or model name', async () => {
    fetchMock.mockImplementation(async () => refusal(404));
    await expect(ask()).rejects.toThrow();
    expect(models()).toEqual(['gemini-3.8-flash']);
  });

  it('reports the main refusal when the backup model is gone', async () => {
    fetchMock.mockResolvedValueOnce(refusal(503)).mockResolvedValueOnce(refusal(404));
    await expect(ask()).rejects.toThrow('The AI service is busy. Try again in a few minutes.');
  });
});

describe('plain errors', () => {
  const lite = config({ model: LITE });
  beforeEach(() => {
    fetchMock.mockReset();
    __resetBackupModelForTests();
  });

  it.each([
    [429, 'PerDay', "Your AI's daily limit is used up. Try again tomorrow or change the model."],
    [429, 'PerMinute', 'Too many requests to your AI. Wait a minute and try again.'],
    [503, '', 'The AI service is busy. Try again in a few minutes.'],
  ])('words %i %s', async (status, quota, message) => {
    fetchMock.mockImplementation(async () => refusal(status, quota));
    await expect(ask(lite)).rejects.toThrow(message);
  });

  it('keeps the status for callers that act on it', async () => {
    fetchMock.mockImplementation(async () => refusal(429));
    await expect(ask(lite)).rejects.toMatchObject({ statusCode: 429 });
  });

  it('says when the service cannot be reached', async () => {
    fetchMock.mockRejectedValue('error sending request for url (https://x)');
    await expect(ask(lite)).rejects.toThrow(
      'Could not reach the AI service. Check your internet connection.',
    );
  });

  it('leaves other errors as they are', async () => {
    fetchMock.mockRejectedValue(new Error('odd'));
    await expect(ask(lite)).rejects.toThrow('odd');
  });
});
