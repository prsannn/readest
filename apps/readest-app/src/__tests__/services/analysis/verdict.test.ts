import { beforeEach, describe, expect, it, vi } from 'vitest';

const { chatMock, passagesMock } = vi.hoisted(() => ({ chatMock: vi.fn(), passagesMock: vi.fn() }));
vi.mock('@/services/translators/custom/openaiCompatible', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  generateChatText: chatMock,
}));
vi.mock('@/services/xray/bookText', () => ({ readPassages: passagesMock, loadSection: vi.fn() }));

import { judgeBook, sampleBook } from '@/services/analysis/verdict';
import type { BookDoc } from '@/libs/document';
import type { CustomTranslator } from '@/types/translation';

const { signal } = new AbortController();
const bookDoc = {
  metadata: { title: 'On Trade' },
  toc: [{ label: 'On Trade', subitems: [{ label: 'I: Bread' }, { label: 'II: Coal' }] }],
} as unknown as BookDoc;
const reply = (extra: object) =>
  chatMock.mockResolvedValue(
    JSON.stringify({ type: 'argument', way: 'skim', sure: true, reason: 'It argues.', ...extra }),
  );
const judge = () => judgeBook({} as CustomTranslator, bookDoc, 'en', signal);

beforeEach(() => {
  chatMock.mockReset();
  passagesMock.mockImplementation(async function* () {
    for (let i = 0; i < 60; i++) yield { position: i, text: `page ${i} `.padEnd(1000, 'x') };
  });
});

describe('sampleBook', () => {
  it('takes the chapters and a few excerpts across the book, without its title', async () => {
    const { sample, chars } = await sampleBook(bookDoc, signal);
    expect(chars).toBe(60_000);
    expect(sample).toContain('I: Bread\nII: Coal');
    expect(sample).not.toContain('On Trade');
    expect(sample.match(/page \d+/g)).toEqual([
      'page 5',
      'page 15',
      'page 25',
      'page 35',
      'page 45',
      'page 55',
    ]);
    expect(sample.length).toBeLessThan(6000);
  });
});

describe('judgeBook', () => {
  it('gives the way, and leaves it to the reader when it is not sure', async () => {
    reply({});
    expect(await judge()).toMatchObject({ way: 'skim', reason: 'It argues.', chars: 60_000 });
    reply({ sure: false });
    expect(await judge()).toMatchObject({ way: 'unsure' });
  });

  it('never skims a novel', async () => {
    reply({ type: 'fiction', way: 'skim' });
    expect(await judge()).toMatchObject({ way: 'read' });
  });

  it('fails on a useless answer, to be asked again', async () => {
    chatMock.mockResolvedValue('no idea');
    await expect(judge()).rejects.toThrow();
  });

  it('asks the small Gemini model, which allows far more a day, and the chosen one if it fails', async () => {
    const gemini = {
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      model: 'gemini-3.8-flash',
    } as CustomTranslator;
    const models = () => chatMock.mock.calls.map(([{ model }]) => model);
    reply({});
    await judgeBook(gemini, bookDoc, 'en', signal);
    expect(models()).toEqual(['gemini-3.5-flash-lite']);
    // Nothing the reader asked for, so nothing to tell them of.
    expect(chatMock.mock.calls[0]![1].backup).toBe(false);
    chatMock.mockRejectedValueOnce(new Error('gone'));
    expect(await judgeBook(gemini, bookDoc, 'en', signal)).toMatchObject({ way: 'skim' });
    expect(models().slice(1)).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
    // Another service has no second model to ask.
    chatMock.mockReset().mockRejectedValue(new Error('busy'));
    await expect(judge()).rejects.toThrow('busy');
    expect(chatMock).toHaveBeenCalledTimes(1);
  });

  it('has nothing to say about a short text or one without text', async () => {
    passagesMock.mockImplementation(async function* () {
      yield { position: 1, text: 'short' };
    });
    expect(await judge()).toBe('nothing');
    expect(chatMock).not.toHaveBeenCalled();
  });
});
