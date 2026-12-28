// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { chatMock, passagesMock } = vi.hoisted(() => ({ chatMock: vi.fn(), passagesMock: vi.fn() }));
vi.mock('@/services/translators/custom/openaiCompatible', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/services/translators/custom/openaiCompatible')>();
  return { ...actual, generateChatText: chatMock };
});
vi.mock('@/services/xray/bookText', () => ({ readPassages: passagesMock }));

import {
  analyseBook,
  analysisToText,
  buildAnalysisPrompt,
  collectBook,
  loadAnalysis,
  minutesFor,
  parseAnalysis,
  runningAnalysis,
  type BookMark,
} from '@/services/analysis/analysis';
import type { Book } from '@/types/book';
import type { BookDoc } from '@/libs/document';
import type { AppService } from '@/types/system';
import type { CustomTranslator } from '@/types/translation';

const SECTION = 100_000_000;
/** Sections of `count` passages of 1,000 characters each. */
const book = (...counts: number[]) => {
  passagesMock.mockImplementation(async function* () {
    for (const [index, count] of counts.entries()) {
      for (let i = 0; i < count; i++) {
        const cfi = `cfi-${index}-${i}`;
        yield {
          position: index * SECTION + (i + 1) * 1000,
          text: 'x'.repeat(1000),
          cfiAt: () => cfi,
        };
      }
    }
  });
};
const bookDoc = {} as BookDoc;
const translator = {
  id: 't',
  type: 'openai-compatible',
  name: 'G',
  model: 'm',
} as CustomTranslator;

const files = new Map<string, string>();
const appService = {
  exists: async (path: string) => files.has(path),
  readFile: async (path: string) => files.get(path)!,
  writeFile: async (path: string, _base: string, content: string) => void files.set(path, content),
} as unknown as AppService;

const marks: BookMark[] = [0, 2600, 5200, 7800].map((start, i) => ({
  cfi: `cfi-${i}`,
  start,
  section: i,
}));
const raw = {
  type: 'argument',
  typeReason: 'It defends one thesis.',
  core: 'Religion began with death.',
  map: [
    { title: 'Burial implies belief', detail: 'Graves held goods.', support: 'weak', at: 2 },
    { title: 'Bad place', detail: 'd', support: 'strange', at: 99 },
  ],
  weakest: { text: 'Burial is read as belief.', at: '[[2]]' },
  chapters: [
    { title: 'One', at: 1, point: 'p', rating: 'must', reason: 'r' },
    { title: 'Two', at: [3], point: 'p', rating: 'odd', reason: 'r' },
    { nope: true },
  ],
  mustRead: [
    { from: 2, to: 3, why: 'core case' },
    { from: 50, to: 60, why: 'made up' },
  ],
  objections: ['Goods may show status.'],
  questions: ['Why?'],
};

describe('collectBook', () => {
  it('marks each section and about every 2,500 characters', async () => {
    book(4, 1);
    const { parts, marks, chars } = await collectBook(bookDoc, new AbortController().signal);
    expect(marks.map((m) => [m.start, m.section, m.cfi])).toEqual([
      [0, 0, 'cfi-0-0'],
      [3000, 0, 'cfi-0-3'],
      [4000, 1, 'cfi-1-0'],
    ]);
    expect(chars).toBe(5000);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatch(/^\n\[\[1\]\] x+\n\[\[2\]\] x+\n\[\[3\]\] x+$/);
  });

  it('splits a very long book into parts at a mark', async () => {
    book(900, 900);
    const { parts } = await collectBook(bookDoc, new AbortController().signal);
    expect(parts).toHaveLength(3);
    for (const part of parts) expect(part.startsWith('\n[[')).toBe(true);
  });

  it('stops when cancelled', async () => {
    book(10);
    const controller = new AbortController();
    controller.abort();
    await expect(collectBook(bookDoc, controller.signal)).rejects.toThrow();
  });
});

describe('buildAnalysisPrompt', () => {
  const prompt = buildAnalysisPrompt('en');
  it('stops at fiction, asks for places, and bars invented sources', () => {
    expect(prompt).toMatch(/fiction/);
    expect(prompt).toContain('[[12]]');
    expect(prompt).toMatch(/never invent/i);
    expect(prompt).toMatch(/JSON/);
    expect(prompt).toMatch(/under 15 words/);
  });
});

describe('parseAnalysis', () => {
  it('keeps what is sound and drops places that do not exist', async () => {
    const result = (await parseAnalysis(`Here:\n${JSON.stringify(raw)}`, 4))!;
    expect(result.type).toBe('argument');
    expect(result.map[0]).toMatchObject({ support: 'weak', at: 2 });
    expect(result.map[1]!.at).toBeUndefined();
    expect(result.map[1]!.support).toBeUndefined();
    expect(result.weakest).toEqual({ text: 'Burial is read as belief.', at: 2 });
    expect(result.chapters.map((c) => [c.title, c.at, c.rating])).toEqual([
      ['One', 1, 'must'],
      ['Two', 3, 'skim'],
    ]);
    expect(result.mustRead).toEqual([{ from: 2, to: 3, why: 'core case' }]);
  });

  it.each([
    'no json',
    '{"type":"cookbook"}',
    '{"type":"argument"}',
  ])('rejects a reply without a usable analysis: %s', async (text) => {
    expect(await parseAnalysis(text, 4)).toBeNull();
  });

  it('takes a refusal of fiction with only a reason', async () => {
    const result = await parseAnalysis('{"type":"fiction","typeReason":"A novel."}', 4);
    expect(result).toMatchObject({ type: 'fiction', typeReason: 'A novel.', chapters: [] });
  });
});

describe('minutesFor', () => {
  it('works the time out from the text, not from the AI', () => {
    expect(minutesFor(marks, 10_400, 2, 3)).toBe(4);
    expect(minutesFor(marks, 10_400, 4, 4)).toBe(2);
    expect(minutesFor(marks, 10_400, 1, 4)).toBe(8);
  });
});

describe('analyseBook', () => {
  const target = { hash: 'h1' } as Book;
  const run = (hash = 'h1') =>
    analyseBook({ appService, translator, book: { ...target, hash }, bookDoc, targetLang: 'en' });
  beforeEach(() => {
    files.clear();
    chatMock.mockReset();
    book(12);
  });

  it('asks once, saves the result, and loads it again', async () => {
    chatMock.mockResolvedValue(JSON.stringify(raw));
    const saved = await run();
    expect(chatMock).toHaveBeenCalledTimes(1);
    expect(saved.chars).toBe(12_000);
    expect(await loadAnalysis(appService, target)).toEqual(saved);
    expect(runningAnalysis('h1')).toBeUndefined();
  });

  it('joins a run in progress rather than asking twice', async () => {
    chatMock.mockResolvedValue(JSON.stringify(raw));
    const first = run();
    expect(runningAnalysis('h1')).toBeDefined();
    expect(await run()).toEqual(await first);
    expect(chatMock).toHaveBeenCalledTimes(1);
  });

  it('can be cancelled, and saves nothing', async () => {
    chatMock.mockImplementation(
      (_t: unknown, { abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          if (abortSignal.aborted) return reject(new Error('Request canceled'));
          abortSignal.addEventListener('abort', () => reject(new Error('Request canceled')));
        }),
    );
    const pending = run();
    const failed = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(chatMock).toHaveBeenCalled());
    runningAnalysis('h1')!.cancel();
    await failed;
    expect(files.size).toBe(0);
  });

  it('says when the book has no text, as in a scan', async () => {
    book();
    await expect(run()).rejects.toThrow('This book has no text to read. It may be a scan.');
    expect(chatMock).not.toHaveBeenCalled();
  });

  it('says when the reply makes no sense', async () => {
    chatMock.mockResolvedValue('sorry');
    await expect(run()).rejects.toThrow('The AI provider returned an incomplete entry.');
  });

  it('takes notes on each part of a very long book, a minute apart, then analyses them', async () => {
    vi.useFakeTimers();
    try {
      book(900);
      chatMock
        .mockResolvedValueOnce('notes one')
        .mockResolvedValueOnce('notes two')
        .mockResolvedValueOnce(JSON.stringify(raw));
      const pending = run();
      await vi.advanceTimersByTimeAsync(1000);
      expect(chatMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(140_000);
      await pending;
      expect(chatMock).toHaveBeenCalledTimes(3);
      const { prompt } = chatMock.mock.calls[2]![1] as { prompt: string };
      expect(prompt).toContain('notes one');
      expect(prompt).toContain('notes two');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a saved file it cannot read', async () => {
    files.set('h1/analysis.json', '{broken');
    expect(await loadAnalysis(appService, target)).toBeNull();
  });
});

describe('analysisToText', () => {
  it('writes the whole report out for copying', async () => {
    const result = (await parseAnalysis(JSON.stringify(raw), 4))!;
    const text = analysisToText({ result, marks, chars: 10_400, createdAt: 0 });
    for (const part of ['Religion began with death.', 'Burial implies belief', 'Why?', '25%']) {
      expect(text).toContain(part);
    }
  });
});

describe('what the diagrams need', () => {
  const reply = (extra: object) =>
    parseAnalysis(JSON.stringify({ type: 'explanation', core: 'c', ...extra }), 4);

  it('points links and the weakest claim at items by number, after dropping empty ones', async () => {
    const result = (await reply({
      map: [{ title: 'A', label: 'a', note: 'n' }, { detail: 'no title' }, { title: 'C' }],
      links: [
        { from: 1, to: 3, label: 'feeds' },
        { from: 1, to: 2, label: 'dropped item' },
        { from: 3, to: 3, label: 'itself' },
        { from: 1, to: 9, label: 'no such item' },
      ],
      weakest: { text: 'w', item: 3 },
    }))!;
    expect(result.map.map((m) => m.title)).toEqual(['A', 'C']);
    expect(result.map[0]).toMatchObject({ label: 'a', note: 'n' });
    expect(result.links).toEqual([{ from: 0, to: 1, label: 'feeds' }]);
    expect(result.weakest?.item).toBe(1);
  });

  it('keeps a choice only when it had ways open and one was taken', async () => {
    const option = (text: string, chosen = false) => ({ text, chosen });
    const result = (await reply({
      map: [
        { title: 'A', when: '1517', options: [option('go', true), option('stay')] },
        { title: 'B', options: [option('go', true)] },
        { title: 'C', options: [option('go'), option('stay')] },
      ],
    }))!;
    expect(result.map.map((m) => m.options?.length)).toEqual([2, undefined, undefined]);
    expect(result.map[0]!.when).toBe('1517');
  });

  it('reads questions with answers, and reports saved without them', async () => {
    const result = (await reply({
      map: [{ title: 'A' }],
      questions: ['Old?', { question: 'New?', answer: 'Yes.' }, { answer: 'lost' }],
    }))!;
    expect(result.questions).toEqual([
      { question: 'Old?', answer: '' },
      { question: 'New?', answer: 'Yes.' },
    ]);
    files.set('old/analysis.json', JSON.stringify({ result: { ...raw }, marks, chars: 1 }));
    const old = await loadAnalysis(appService, { hash: 'old' } as Book);
    expect(old!.result.questions).toEqual([{ question: 'Why?', answer: '' }]);
  });
});
