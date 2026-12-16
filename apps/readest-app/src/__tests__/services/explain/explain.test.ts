// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { generateTextMock } = vi.hoisted(() => ({ generateTextMock: vi.fn() }));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return {
    ...actual,
    generateText: generateTextMock,
    streamText: (args: unknown) => ({
      fullStream: (async function* () {
        const { text } = await generateTextMock(args);
        yield { type: 'text-delta', text };
      })(),
    }),
  };
});
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => vi.fn() }));

import { explainInContext, __clearExplainCacheForTests } from '@/services/explain/explain';
import type { CustomTranslator } from '@/types/translation';

const translator: CustomTranslator = {
  id: 'llm',
  type: 'openai-compatible',
  name: 'My LLM',
  baseUrl: 'https://llm.example.com/v1',
  apiKey: 'sk-test',
  model: 'gpt-test',
  addedAt: 1,
  updatedAt: 1,
};

const input = {
  text: 'the invisible hand',
  before: 'Smith wrote that each trader, seeking only his own gain, is led by',
  targetLang: 'en',
};

const lastCall = () => generateTextMock.mock.calls.at(-1)![0] as { system: string; prompt: string };

describe('explainInContext', () => {
  beforeEach(() => {
    __clearExplainCacheForTests();
    generateTextMock.mockReset();
    generateTextMock.mockResolvedValue({
      text: '  It means markets guide people without a plan.  ',
    });
  });

  it('sends only the selection and the text before it', async () => {
    await explainInContext(translator, input, new AbortController().signal);
    const { prompt } = lastCall();
    expect(prompt).toContain('the invisible hand');
    expect(prompt).toContain('each trader, seeking only his own gain');
    expect(prompt.toLowerCase()).not.toContain('title');
    expect(prompt.toLowerCase()).not.toContain('author');
    expect(prompt).not.toContain('after');
  });

  it('tells the model to stay spoiler free and under 60 words by default', async () => {
    await explainInContext(translator, input, new AbortController().signal);
    const { system } = lastCall();
    expect(system).toContain('60 words');
    expect(system).toContain('grade 6');
    expect(system.toLowerCase()).toContain('never say or hint at what happens later');
  });

  it('asks for up to 150 words in detail mode and grade 4 in simpler mode', async () => {
    await explainInContext(translator, { ...input, level: 'detail' }, new AbortController().signal);
    expect(lastCall().system).toContain('150 words');
    await explainInContext(
      translator,
      { ...input, level: 'simpler' },
      new AbortController().signal,
    );
    expect(lastCall().system).toContain('grade 4');
  });

  it('returns the trimmed answer and keeps each level in its own cache entry', async () => {
    const signal = new AbortController().signal;
    expect(await explainInContext(translator, input, signal)).toBe(
      'It means markets guide people without a plan.',
    );
    await explainInContext(translator, input, signal);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    await explainInContext(translator, { ...input, level: 'simpler' }, signal);
    expect(generateTextMock).toHaveBeenCalledTimes(2);
  });

  it('writes the answer in the requested language', async () => {
    await explainInContext(
      translator,
      { ...input, targetLang: 'Hindi' },
      new AbortController().signal,
    );
    expect(lastCall().system).toContain('Hindi');
  });

  it('throws when the model returns nothing', async () => {
    generateTextMock.mockResolvedValue({ text: '   ' });
    await expect(explainInContext(translator, input, new AbortController().signal)).rejects.toThrow(
      'The AI provider returned an incomplete entry.',
    );
  });

  it('gives up with a clear message when the AI never answers', async () => {
    vi.useFakeTimers();
    try {
      generateTextMock.mockImplementation(
        ({ abortSignal }: { abortSignal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            abortSignal.addEventListener('abort', () => reject(abortSignal.reason));
          }),
      );
      const pending = explainInContext(translator, input, new AbortController().signal);
      const outcome = expect(pending).rejects.toThrow('The AI took too long to answer.');
      await vi.advanceTimersByTimeAsync(61_000);
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  });
});
