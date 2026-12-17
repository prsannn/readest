// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { generateTextMock, readPassagesMock } = vi.hoisted(() => ({
  generateTextMock: vi.fn(),
  readPassagesMock: vi.fn(),
}));

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>();
  return { ...actual, generateText: generateTextMock };
});
vi.mock('@/services/ai/utils/httpFetch', () => ({ getAIFetch: () => vi.fn() }));
vi.mock('@/services/xray/bookText', () => ({ readPassages: readPassagesMock }));

import {
  buildRecapSystemPrompt,
  collectStoryText,
  recapStory,
  __clearRecapCacheForTests,
} from '@/services/recap/recap';
import type { BookDoc } from '@/libs/document';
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

const passages = (...texts: string[]) =>
  (async function* () {
    for (const text of texts) yield { position: 0, text, cfiAt: () => '' };
  })();

describe('collectStoryText', () => {
  beforeEach(() => readPassagesMock.mockReset());

  it('reads from the start of the book up to the current page', async () => {
    readPassagesMock.mockReturnValue(passages('One. ', 'Two. ', 'Three.'));
    const bookDoc = {} as BookDoc;
    const result = await collectStoryText(bookDoc, 'epubcfi(/6/8!/4/2)', 1000);
    expect(readPassagesMock).toHaveBeenCalledWith(bookDoc, 0, 'epubcfi(/6/8!/4/2)');
    expect(result).toEqual({ text: 'One. Two. Three.', startsMidway: false });
  });

  it('keeps the latest text and says the start was cut when there is too much', async () => {
    readPassagesMock.mockReturnValue(passages('aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc'));
    const result = await collectStoryText({} as BookDoc, 'loc', 15);
    expect(result.startsMidway).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(15);
    expect(result.text.endsWith('cccccccccc')).toBe(true);
  });

  it('returns nothing when no text comes before the page', async () => {
    readPassagesMock.mockReturnValue(passages('   '));
    expect(await collectStoryText({} as BookDoc, 'loc', 1000)).toEqual({
      text: '',
      startsMidway: false,
    });
  });
});

describe('recapStory', () => {
  beforeEach(() => {
    generateTextMock.mockReset();
    __clearRecapCacheForTests();
  });

  const input = { text: 'Anna met Ben at the station.', targetLang: 'en', scope: 'story' as const };

  it('sends the passages only, with no title or author, and forbids outside knowledge', async () => {
    generateTextMock.mockResolvedValue({ text: 'Anna met Ben.' });
    await recapStory(translator, input, new AbortController().signal);
    const args = generateTextMock.mock.calls[0]![0] as { system: string; prompt: string };
    expect(args.prompt).toContain('Anna met Ben at the station.');
    expect(args.system).toMatch(/only (from )?the (passages|text)/i);
    expect(args.system).toMatch(/never say or hint at what happens later/i);
    expect(args.system).not.toMatch(/title|author/i);
  });

  it('asks for a longer recap of the whole story and a short one of the last bit', () => {
    expect(buildRecapSystemPrompt('en', 'story', false)).toContain('250 words');
    expect(buildRecapSystemPrompt('en', 'recent', false)).toContain('100 words');
  });

  it('tells the model when the passages begin partway through the book', () => {
    expect(buildRecapSystemPrompt('en', 'story', true)).toMatch(/begin partway/i);
    expect(buildRecapSystemPrompt('en', 'story', false)).not.toMatch(/begin partway/i);
  });

  it('asks for the reply in the target language', () => {
    expect(buildRecapSystemPrompt('fr', 'story', false)).toContain('fr');
  });

  it('trims the reply and caches it per scope', async () => {
    generateTextMock.mockResolvedValue({ text: '  Anna met Ben.  ' });
    const signal = new AbortController().signal;
    expect(await recapStory(translator, input, signal)).toBe('Anna met Ben.');
    await recapStory(translator, input, signal);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    await recapStory(translator, { ...input, scope: 'recent' }, signal);
    expect(generateTextMock).toHaveBeenCalledTimes(2);
  });

  it('rejects an empty reply', async () => {
    generateTextMock.mockResolvedValue({ text: '   ' });
    await expect(recapStory(translator, input, new AbortController().signal)).rejects.toThrow(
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
      const pending = recapStory(translator, input, new AbortController().signal);
      const outcome = expect(pending).rejects.toThrow('The AI took too long to answer.');
      await vi.advanceTimersByTimeAsync(181_000);
      await outcome;
    } finally {
      vi.useRealTimers();
    }
  });
});
