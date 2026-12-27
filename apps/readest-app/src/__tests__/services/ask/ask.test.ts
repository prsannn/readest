// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { generateTextMock } = vi.hoisted(() => ({ generateTextMock: vi.fn() }));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return { ...actual, generateText: generateTextMock };
});
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => vi.fn() }));

import { askAboutPassage, buildAskSystemPrompt } from '@/services/ask/ask';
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
  passage: 'Ben lowered his voice.',
  earlier: 'Anna met Ben at the station.',
  history: [],
  question: 'Why does Ben lower his voice?',
  targetLang: 'en',
};

const lastCall = () => generateTextMock.mock.calls.at(-1)![0] as { system: string; prompt: string };

describe('askAboutPassage', () => {
  beforeEach(() => {
    generateTextMock.mockReset();
  });

  it('sends the passage, the text before it, earlier questions and the new one, as JSON', async () => {
    generateTextMock.mockResolvedValue({ text: 'He fears being heard.' });
    const history = [{ question: 'Who is Ben?', answer: 'A man Anna met.' }];
    await askAboutPassage(translator, { ...input, history }, new AbortController().signal);
    expect(JSON.parse(lastCall().prompt)).toEqual({
      earlierText: 'Anna met Ben at the station.',
      passage: 'Ben lowered his voice.',
      conversation: history,
      question: 'Why does Ben lower his voice?',
    });
  });

  it('forbids outside knowledge and says nothing about the book by name', async () => {
    generateTextMock.mockResolvedValue({ text: 'He fears being heard.' });
    await askAboutPassage(translator, input, new AbortController().signal);
    const { system } = lastCall();
    expect(system).toMatch(/never say or hint at what happens later/i);
    expect(system).toMatch(/not clear yet/i);
    expect(system).not.toMatch(/title|author/i);
  });

  it('asks for the reply in the target language, in at most 120 words', () => {
    const system = buildAskSystemPrompt('fr');
    expect(system).toContain('fr');
    expect(system).toContain('120 words');
  });

  it('trims the reply', async () => {
    generateTextMock.mockResolvedValue({ text: '  He fears being heard.  ' });
    expect(await askAboutPassage(translator, input, new AbortController().signal)).toBe(
      'He fears being heard.',
    );
  });

  it('rejects an empty reply', async () => {
    generateTextMock.mockResolvedValue({ text: '  ' });
    await expect(askAboutPassage(translator, input, new AbortController().signal)).rejects.toThrow(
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
      const pending = askAboutPassage(translator, input, new AbortController().signal);
      const outcome = expect(pending).rejects.toThrow('The AI took too long to answer.');
      await vi.advanceTimersByTimeAsync(91_000);
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops quietly when the reader closes the dialog', async () => {
    const controller = new AbortController();
    generateTextMock.mockImplementation(
      ({ abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          if (abortSignal.aborted) reject(abortSignal.reason);
          abortSignal.addEventListener('abort', () => reject(abortSignal.reason));
        }),
    );
    const pending = askAboutPassage(translator, input, controller.signal);
    controller.abort();
    await expect(pending).rejects.not.toThrow('The AI took too long to answer.');
  });

  it('answers about the book so far when nothing is selected', async () => {
    generateTextMock.mockResolvedValue({ text: 'Two people.' });
    await askAboutPassage(translator, { ...input, passage: '' }, new AbortController().signal);
    const { system, prompt } = generateTextMock.mock.calls.at(-1)![0] as Record<string, string>;
    expect(JSON.parse(prompt!)).not.toHaveProperty('passage');
    expect(system).toMatch(/what they have read so far/);
    expect(system).toMatch(/never say or hint at what happens later/i);
    expect(system).not.toMatch(/title|author/i);
  });
});
