// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { generateTextMock } = vi.hoisted(() => ({ generateTextMock: vi.fn() }));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return { ...actual, generateText: generateTextMock };
});
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => vi.fn() }));

import {
  __clearArgCheckCacheForTests,
  buildArgCheckSystemPrompt,
  checkArgument,
  parseArgCheck,
} from '@/services/argcheck/argcheck';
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
  passage: 'Everyone says the fund is safe, so it must be safe.',
  earlier: 'The author describes a savings fund.',
  targetLang: 'en',
};

const REPLY = `CLAIM: The fund is safe because everyone says so.
WEAK POINTS: Appeals to popularity. No evidence given.
FOR: Widely held beliefs sometimes reflect real track records.
AGAINST: Popularity is not proof; funds that looked safe have failed.`;

const lastCall = () => generateTextMock.mock.calls.at(-1)![0] as { system: string; prompt: string };

describe('checkArgument', () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    __clearArgCheckCacheForTests();
  });

  it('sends the passage and the text before it as JSON', async () => {
    generateTextMock.mockResolvedValue({ text: REPLY });
    await checkArgument(translator, input, new AbortController().signal);
    expect(JSON.parse(lastCall().prompt)).toEqual({
      earlierText: 'The author describes a savings fund.',
      passage: 'Everyone says the fund is safe, so it must be safe.',
    });
  });

  it('asks for the four labelled sections and says nothing about the book by name', async () => {
    generateTextMock.mockResolvedValue({ text: REPLY });
    await checkArgument(translator, input, new AbortController().signal);
    const { system } = lastCall();
    for (const label of ['CLAIM:', 'WEAK POINTS:', 'FOR:', 'AGAINST:']) {
      expect(system).toContain(label);
    }
    expect(system).toMatch(/never say or hint at what happens later/i);
    expect(system).not.toMatch(/title|author/i);
  });

  it('tells the model to judge the reasoning and not to flatter it', () => {
    const system = buildArgCheckSystemPrompt('en');
    expect(system).toMatch(/do not praise/i);
    expect(system).toMatch(/makes no argument/i);
    expect(system).toContain('CLAIM: NONE');
  });

  it('asks for the reply in the target language, in at most 220 words', () => {
    const system = buildArgCheckSystemPrompt('fr');
    expect(system).toContain('fr');
    expect(system).toContain('220 words');
  });

  it('rejects an empty reply', async () => {
    generateTextMock.mockResolvedValue({ text: '  ' });
    await expect(checkArgument(translator, input, new AbortController().signal)).rejects.toThrow(
      'The AI provider returned an incomplete entry.',
    );
  });

  it('answers a repeated check from the cache', async () => {
    generateTextMock.mockResolvedValue({ text: REPLY });
    await checkArgument(translator, input, new AbortController().signal);
    await checkArgument(translator, input, new AbortController().signal);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
  });

  it('does not call the model when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(checkArgument(translator, input, controller.signal)).rejects.toThrow();
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it('says so when the AI is too slow, not when the reader closes the dialog', async () => {
    vi.useFakeTimers();
    try {
      generateTextMock.mockImplementation(
        ({ abortSignal }: { abortSignal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            if (abortSignal.aborted) return reject(new Error('aborted'));
            abortSignal.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      );
      const caller = new AbortController();
      const pending = checkArgument(translator, input, caller.signal);
      const assertion = expect(pending).rejects.toThrow('The AI took too long to answer.');
      await vi.advanceTimersByTimeAsync(91_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('parseArgCheck', () => {
  it('splits the four labelled sections', () => {
    expect(parseArgCheck(REPLY)).toEqual([
      { key: 'claim', body: 'The fund is safe because everyone says so.' },
      { key: 'weak', body: 'Appeals to popularity. No evidence given.' },
      { key: 'for', body: 'Widely held beliefs sometimes reflect real track records.' },
      { key: 'against', body: 'Popularity is not proof; funds that looked safe have failed.' },
    ]);
  });

  it('keeps a section that runs over several lines', () => {
    const text = 'CLAIM: A.\nWEAK POINTS:\n- one\n- two\nFOR: B.\nAGAINST: C.';
    expect(parseArgCheck(text)?.[1]).toEqual({ key: 'weak', body: '- one\n- two' });
  });

  it('accepts bold labels and lower case', () => {
    const text = '**Claim:** A.\n**Weak points:** B.\n**For:** C.\n**Against:** D.';
    expect(parseArgCheck(text)?.map((s) => s.key)).toEqual(['claim', 'weak', 'for', 'against']);
    expect(parseArgCheck(text)?.[0]?.body).toBe('A.');
  });

  it('returns null when the reply has no labels, so the caller shows it as is', () => {
    expect(parseArgCheck('This passage is fine.')).toBeNull();
  });

  it('returns null when a section is missing', () => {
    expect(parseArgCheck('CLAIM: A.\nFOR: B.')).toBeNull();
  });

  it.each([
    'CLAIM: NONE',
    '**Claim:** None.',
    'CLAIM: NONE\nWEAK POINTS: None.\nFOR: x\nAGAINST: y',
  ])('returns no sections when the passage makes no argument: %s', (text) => {
    expect(parseArgCheck(text)).toEqual([]);
  });
});
