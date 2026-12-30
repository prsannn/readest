// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { chatMock, passagesMock } = vi.hoisted(() => ({ chatMock: vi.fn(), passagesMock: vi.fn() }));
vi.mock('@/services/translators/custom/openaiCompatible', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/services/translators/custom/openaiCompatible')>();
  return { ...actual, generateChatText: chatMock };
});
vi.mock('@/services/xray/bookText', () => ({
  readPassages: passagesMock,
  loadSection: async (_doc: unknown, index: number) => ({
    cfiAt: (offset: number, end?: number) => `cfi-${index}+${offset}${end ? `-${end}` : ''}`,
  }),
}));

import { AnswerError } from '@/services/translators/custom/aiErrors';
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
  type GuideProgress,
} from '@/services/analysis/analysis';
import { noteResponse, noteTrouble, useAIUsageStore } from '@/store/aiUsageStore';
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
  const prompt = buildAnalysisPrompt('en', { marks: 130, chars: 354_000 });
  it('stops at fiction, asks for places, and bars invented sources', () => {
    expect(prompt).toMatch(/fiction/);
    expect(prompt).toContain('[[12]]');
    expect(prompt).toMatch(/never invent/i);
    expect(prompt).toMatch(/JSON/);
    expect(prompt).toMatch(/copied exactly/);
    expect(prompt).toContain('There are 130 marks');
    // A fifth of the book, in marks of 2,500 characters.
    expect(prompt).toContain('take 16 to 31 marks');
  });
});

describe('parseAnalysis', () => {
  it('keeps what is sound and drops places that do not exist', async () => {
    const result = (await parseAnalysis(`Here:\n${JSON.stringify(raw)}`, 4))!;
    expect(result.type).toBe('argument');
    expect(result.map[0]).toMatchObject({ support: 'weak', at: 2 });
    expect(result.map[1]!.at).toBeUndefined();
    expect(result.map[1]!.support).toBeUndefined();
    expect(result.weakest).toMatchObject({ text: 'Burial is read as belief.', at: 2 });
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

  it('asks, has it checked, saves the result, and loads it again', async () => {
    chatMock.mockResolvedValue(JSON.stringify(raw));
    const saved = await run();
    expect(chatMock).toHaveBeenCalledTimes(2);
    expect(saved.chars).toBe(12_000);
    expect(await loadAnalysis(appService, target)).toEqual(saved);
    expect(runningAnalysis('h1')).toBeUndefined();
  });

  it('joins a run in progress rather than asking twice', async () => {
    chatMock.mockResolvedValue(JSON.stringify(raw));
    const first = run();
    expect(runningAnalysis('h1')).toBeDefined();
    expect(await run()).toEqual(await first);
    expect(chatMock).toHaveBeenCalledTimes(2);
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
    await expect(run()).rejects.toThrow('The answer could not be read.');
  });

  it('takes notes on each part of a very long book, a minute apart, then analyses them', async () => {
    vi.useFakeTimers();
    try {
      book(900);
      chatMock
        .mockResolvedValueOnce('notes one')
        .mockResolvedValueOnce('notes two')
        .mockResolvedValueOnce(JSON.stringify(raw))
        .mockResolvedValueOnce('{}');
      const pending = run();
      await vi.advanceTimersByTimeAsync(1000);
      expect(chatMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(140_000);
      await pending;
      expect(chatMock).toHaveBeenCalledTimes(4);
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
    const { left: _left, map, ...rest } = result;
    const text = analysisToText({
      result: { ...rest, map: map.map(({ said: _said, span: _span, ...idea }) => idea) },
      marks,
      chars: 10_400,
      createdAt: 0,
    });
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

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai/';

describe('a guide', () => {
  const words = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => `w${from + i}`).join(' ');
  /** Eight pages of numbered words, so that every sentence stands in one place. */
  const pages = Array.from({ length: 24 }, (_, i) => `${words(i * 100, 100)}. `);
  const at = (word: string) => pages.join('').indexOf(`${word} `);
  const idea = (extra: object = {}) => ({
    title: 'Trade feeds people',
    explain: 'Because it does.',
    quote: words(210, 8),
    from: 1,
    to: 2,
    question: 'Why?',
    answer: 'So.',
    ...extra,
  });
  const reply = (...ideas: object[]) =>
    JSON.stringify({ type: 'argument', asks: 'What feeds us?', core: 'Trade.', ideas });
  const make = (...replies: string[]) => {
    for (const text of replies) chatMock.mockResolvedValueOnce(text);
    return run().then((saved) => saved.result);
  };
  const run = (
    model: CustomTranslator = translator,
    onProgress?: (progress: GuideProgress) => void,
  ) =>
    analyseBook({
      onProgress,
      appService,
      translator: model,
      book: { hash: 'g' } as Book,
      bookDoc,
      targetLang: 'en',
    });
  let untouched: string[] | undefined;
  beforeEach(() => {
    // Some tests put a page of their own into the book.
    untouched ??= [...pages];
    pages.splice(0, pages.length, ...untouched);
    chatMock.mockReset();
    chatMock.mockResolvedValue('{}');
    passagesMock.mockImplementation(async function* () {
      let position = 0;
      for (const text of pages) {
        position += text.length;
        yield { position, text, cfiAt: () => 'mark' };
      }
    });
  });

  it('shows a quotation in the words of the book, and none that is not there', async () => {
    const result = await make(
      reply(
        idea({ quote: `"${words(210, 8).toUpperCase()}!"` }),
        idea({ quote: 'He never said any such thing' }),
      ),
    );
    expect(result.asks).toBe('What feeds us?');
    // From the start of its sentence, which is near.
    expect(result.map[0]!.quote).toMatchObject({
      text: `${words(200, 18)}…`,
      cfi: `cfi-0+${at('w200')}-${at('w200') + words(200, 18).length}`,
    });
    expect(result.map[1]!.quote).toBeUndefined();
  });

  it('starts and stops the pages where the AI says, not at the nearest mark', async () => {
    const result = await make(
      reply(
        idea({ first: words(150, 6), last: words(694, 6) }),
        idea({ first: 'not in the book at all', from: 2, to: 3 }),
      ),
    );
    const { start, end } = result.map[0]!.read!;
    expect([start, end]).toEqual([at('w150'), at('w699.') + 'w699.'.length]);
    // At a sentence near the mark, when the words are not there.
    expect(result.map[1]!.read!.opens).toMatch(/^w\d+00 /);
  });

  it('draws a figure only with numbers the book prints', async () => {
    const bars = (value: number) => ({
      figure: {
        kind: 'bars',
        bars: [
          { label: 'a', value: 12_345, shown: '12' },
          { label: 'b', value, shown: String(value) },
        ],
      },
    });
    pages[3] = 'It was 12,345 then and 99 later. ';
    const result = await make(reply(idea(bars(99)), idea(bars(98_765))));
    expect(result.map.map(({ figure }) => figure?.kind)).toEqual(['bars', undefined]);
  });

  it('puts right what the pages say otherwise, and drops what they do not say', async () => {
    const result = await make(
      JSON.stringify({
        ...JSON.parse(
          reply(idea(), idea({ title: 'B' }), idea({ title: 'C' }), idea({ title: 'D' })),
        ),
        weakest: { text: 'w', item: 4 },
        links: [
          { from: 1, to: 2, label: 'gone' },
          { from: 3, to: 4, label: 'stays' },
        ],
      }),
      JSON.stringify({
        ideas: [
          { idea: 1, holds: 'yes' },
          { idea: 2, holds: 'no' },
          { idea: 3, holds: 'partly', title: 'C, but less', explain: 'Only a little.' },
        ],
      }),
    );
    expect(result.map.map(({ title }) => title)).toEqual([
      'Trade feeds people',
      'C, but less',
      'D',
    ]);
    expect(result.weakest?.item).toBe(2);
    expect(result.links).toEqual([{ from: 1, to: 2, label: 'stays' }]);
    const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
    expect(prompt).toContain('IDEA 2: B');
    expect(prompt).toContain(words(210, 8));
  });

  it('puts an idea right that the pages say otherwise, rather than lose it', async () => {
    const result = await make(
      reply(idea(), idea({ title: 'B' }), idea({ title: 'C' })),
      JSON.stringify({
        ideas: [{ idea: 2, holds: 'no', title: 'The opposite of B', explain: 'As it says.' }],
      }),
    );
    expect(result.map[1]).toMatchObject({ title: 'The opposite of B', detail: 'As it says.' });
  });

  describe('that left out what the book’s case depends on', () => {
    const claim = 'Germany could never repay forty billion dollars of reparations by exporting.';
    const written = {
      idea: 3,
      holds: 'yes',
      title: 'Germany could not pay',
      explain: 'It sold too little.',
      question: 'How would it pay?',
      answer: 'With goods.',
      against: 'It might.',
      support: 'mixed',
      quote: words(1210, 8),
      read: { first: words(1205, 6), last: words(1290, 6) },
    };
    const forgot = (item?: number) =>
      JSON.stringify({
        ...JSON.parse(reply(idea(), idea({ title: 'B', from: 4, to: 4, first: words(1800, 6) }))),
        weakest: { text: claim, item, at: 4 },
        links: [{ from: 1, to: 2, label: 'leads to' }],
      });

    it('has it written by the check, from its pages, and put in its place', async () => {
      const result = await make(forgot(1), JSON.stringify({ ideas: [written] }));
      const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
      expect(prompt).toContain(`IDEA 3, TO WRITE: ${claim}`);
      expect(prompt).toContain(words(1210, 8));
      expect(result.map.map(({ title }) => title)).toEqual([
        'Trade feeds people',
        'Germany could not pay',
        'B',
      ]);
      expect(result.map[1]).toMatchObject({
        detail: 'It sold too little.',
        against: 'It might.',
        support: 'mixed',
        quote: { text: `${words(1200, 18)}…` },
      });
      expect(result.map[1]!.read!.start).toBe(at('w1205'));
      expect(result.weakest).toEqual({ text: claim, item: 1, at: 4 });
      expect(result.links).toEqual([{ from: 0, to: 2, label: 'leads to' }]);
    });

    it('goes without when the pages do not bear it out', async () => {
      for (const extra of [
        { holds: 'no', title: '' },
        { read: null, quote: 'Not in the book at all' },
      ]) {
        const result = await make(forgot(), JSON.stringify({ ideas: [{ ...written, ...extra }] }));
        expect(result.map).toHaveLength(2);
      }
    });

    it('goes without when it is proved by the pages of another idea', async () => {
      const { read } = written;
      const result = await make(
        forgot(),
        JSON.stringify({ ideas: [{ idea: 1, holds: 'yes', read }, written] }),
      );
      expect(result.map).toHaveLength(2);
    });

    it('asks for nothing when an idea makes the claim', async () => {
      await make(
        JSON.stringify({
          ...JSON.parse(reply(idea({ explain: claim }))),
          weakest: { text: claim },
        }),
      );
      const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
      expect(prompt).not.toContain('TO WRITE');
    });
  });

  it('never shows what the check says of its own work, and keeps it for the copy', async () => {
    chatMock
      .mockResolvedValueOnce(reply(idea(), idea({ title: 'B' }), idea({ title: 'C' })))
      .mockResolvedValueOnce(
        JSON.stringify({
          ideas: [
            {
              idea: 1,
              wrong: 'Nathan said nothing of trade.',
              holds: 'partly',
              title: 'Trade fed them',
              explain:
                'Ships came in. The guide mistakenly credits Nathan, who is not mentioned in these pages. Bread got cheaper.',
              question: 'What came?',
              answer: 'Ships. This guide had it wrong.',
            },
            { idea: 2, holds: 'partly', title: 'B', explain: 'The guide overstates this.' },
          ],
        }),
      );
    const saved = await run();
    expect(saved.result.map[0]).toMatchObject({
      title: 'Trade fed them',
      detail: 'Ships came in. Bread got cheaper.',
      answer: 'Ships.',
    });
    expect(saved.result.map[1]!.detail).toBe('Because it does.');
    expect(analysisToText(saved)).toContain(
      'Put right by the check: Trade feeds people (Nathan said nothing of trade.); B',
    );
  });

  it('has the proof, the objection and the picture written anew as well', async () => {
    const figure = { kind: 'chain', steps: ['Ships land', 'Bread is cheap'] };
    const extra = { proof: 'It rests on w5 and on Karbala in 1999.', against: 'Gods are false.' };
    const result = await make(
      reply(
        idea({ ...extra, figure, support: 'weak' }),
        idea({ title: 'B', figure }),
        idea({ title: 'C' }),
      ),
      JSON.stringify({
        ideas: [
          {
            idea: 1,
            holds: 'yes',
            support: 'strong',
            proof: 'It rests on w5.',
            against: 'The w5 is late.',
          },
          { idea: 2, holds: 'yes', figure: null },
          { idea: 3, holds: 'yes', figure },
        ],
      }),
    );
    const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
    expect(prompt).toContain(`PROOF: ${extra.proof}`);
    expect(prompt).toContain('AGAINST: Gods are false.');
    expect(prompt).toContain('PICTURE: Ships land > Bread is cheap');
    expect(result.map[0]).toMatchObject({
      // Its grade goes with its own proof.
      support: 'strong',
      proof: 'It rests on w5.',
      against: 'The w5 is late.',
    });
    expect(result.map.map(({ figure }) => figure?.kind)).toEqual(['chain', undefined, 'chain']);
  });

  it('has its question and the big idea said in plain words as well', async () => {
    pages[3] =
      'The men had to buy their bread from the ships that come with it when they came late to the town. ';
    const heavy = {
      ...JSON.parse(reply(idea())),
      asks: 'How did the men buy their bread in the institutionalized town?',
      core: 'The ships had to come to the town with bread, notwithstanding institutionalization.',
    };
    const said = async (told: object) => {
      chatMock.mockReset();
      chatMock.mockResolvedValue('{}');
      const { asks, core } = await make(
        JSON.stringify(heavy),
        JSON.stringify({ ideas: [], ...told }),
      );
      return [asks, core];
    };
    const plain = { asks: 'How did the men buy bread?', core: 'The ships had to come.' };
    expect(await said(plain)).toEqual([plain.asks, plain.core]);
    const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
    expect(prompt).toMatch(/THE BOOK ASKS: How did.*\nIT ANSWERS: The ships.*\nTOO HEAVY: insti/);
    // Not when it says more, or in heavier words.
    expect(await said({ core: 'The ships had to come to Rome.' })).toEqual([
      heavy.asks,
      heavy.core,
    ]);
    expect(
      await said({
        core: 'Institutionalization notwithstanding, the ships had to come to it.',
        asks: '',
      }),
    ).toEqual([heavy.asks, heavy.core]);
  });

  it('is written from the pages, also where the draft was right', async () => {
    const { map } = await make(
      reply(
        idea(),
        idea({ title: 'B', figure: { kind: 'chain', steps: ['Ships land', 'Bread is cheap'] } }),
        idea({ title: 'C' }),
      ),
      JSON.stringify({
        ideas: [
          { idea: 1, holds: 'yes', title: 'Ships bring bread', explain: 'One came in at dawn.' },
          // Of its pages it could make nothing.
          { idea: 2, holds: 'yes', title: null, explain: null, figure: null },
        ],
      }),
    );
    expect(map.map(({ title, detail }) => [title, detail])).toEqual([
      ['Ships bring bread', 'One came in at dawn.'],
      ['B', 'Because it does.'],
      ['C', 'Because it does.'],
    ]);
    expect(map[1]!.figure?.kind).toBe('chain');
  });

  it('shows the new titles in place of the draft’s while they are written', async () => {
    const parts = [
      '{"ideas": [{"idea": 1, "title": null, "explain": null}, {"idea": 2, "wrong": null, "title": "Ne',
      'w B", "explain": "One',
      ' came."}]}',
    ];
    chatMock
      .mockResolvedValueOnce(reply(idea(), idea({ title: 'B' }), idea({ title: 'C' })))
      .mockImplementationOnce(async (_config, { onText }) => {
        parts.forEach((_part, i) => onText(parts.slice(0, i + 1).join('')));
        return parts.join('');
      });
    const seen: string[][] = [];
    await run(translator, ({ titles }) => seen.push(titles));
    expect(seen.at(-1)).toEqual(['Trade feeds people', 'New B', 'C']);
    expect(seen).toContainEqual(['Trade feeds people', 'B', 'C']);
  });

  describe('in words heavier than the book’s', () => {
    const heavy = {
      title: 'The people had to come from the ships',
      explain:
        'The institutionalization of bread had to come, and when the ships came late the people went hungry.',
    };
    const plain = {
      title: 'The ships came late',
      explain: 'So they had no bread when the men came.',
    };
    const rewrite = async (told: object) => {
      pages[3] =
        'The men had to buy their bread from the ships, and when the ships came late the people had no bread and went hungry. So it was and they had to come and go. ';
      chatMock
        .mockResolvedValueOnce(reply(idea(heavy), idea(plain)))
        .mockResolvedValueOnce('{}')
        .mockResolvedValueOnce(JSON.stringify({ ideas: [{ idea: 1, ...told }] }));
      return await run();
    };

    it('is said again without them', async () => {
      const saved = await rewrite(plain);
      expect(saved.result.map[0]).toMatchObject({ title: plain.title, detail: plain.explain });
      const [, { prompt }] = chatMock.mock.calls[2] as [unknown, { prompt: string }];
      expect(prompt).toContain('TOO HEAVY: institutionalization');
      expect(prompt).not.toContain('IDEA 2');
      expect(chatMock.mock.calls[1]![1].prompt).toContain('TOO HEAVY: institutionalization');
      expect(analysisToText(saved)).toMatch(
        /Words against the book’s: \+\d\.\d, then \+\d\.\d, then -\d\.\d/,
      );
    });

    it('stays when what comes back is no plainer, or says more', async () => {
      const kept = async (told: object) => {
        chatMock.mockReset();
        return (await rewrite(told)).result.map[0]!.title;
      };
      expect(await kept({ ...plain, explain: `${plain.explain} 98765 went.` })).toBe(heavy.title);
      expect(await kept({ ...plain, explain: `The people of Rome had no bread.` })).toBe(
        heavy.title,
      );
      expect(await kept({ ...heavy, title: 'The institutionalization came' })).toBe(heavy.title);
      expect(await kept({ title: plain.title })).toBe(heavy.title);
      chatMock.mockReset();
      chatMock
        .mockResolvedValueOnce(reply(idea(heavy)))
        .mockResolvedValueOnce('{}')
        .mockRejectedValue(new Error('No connection'));
      expect((await run()).result.map[0]!.title).toBe(heavy.title);
    });
  });

  it('says in the copy what the book comes back to, and what is not in it', async () => {
    pages[3] = 'The price of bread in Rome was so high that they went to the ships for it. ';
    chatMock.mockResolvedValueOnce(
      JSON.stringify({
        ...JSON.parse(reply(idea({ explain: 'The price of bread in Rome and Karbala was high.' }))),
        threads: ['Bread runs short [3, 9]'],
      }),
    );
    const copy = analysisToText(await run());
    expect(copy).toContain('Runs through the book: Bread runs short [3, 9]');
    expect(copy).toContain('Not in the book: Karbala');
  });

  it('tells the check which names and numbers are nowhere in the book', async () => {
    pages[3] = 'The people of Rome had to pay for bread and it was the price of 12 ships in 680. ';
    const told = {
      explain: 'The price of bread in Rome had to pay for the ships. It was so at Karbala in 680.',
      proof: 'Bread was the price of 98,765 ships.',
    };
    await make(reply(idea(told), idea({ explain: 'Das Brot der Stadt Rom war teuer im Winter.' })));
    const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
    expect(prompt).toContain('NOT IN THE BOOK: Karbala, 98,765\n');
    // In another language than the book's, that says nothing.
    expect(prompt.match(/NOT IN THE BOOK/g)).toHaveLength(1);
  });

  it('has what it calls the weakest link checked against the pages too', async () => {
    const draft = JSON.stringify({
      ...JSON.parse(reply(idea(), idea({ title: 'B' }), idea({ title: 'C' }))),
      weakest: { text: 'The book relies on trade.', item: 1, at: 3 },
    });
    const weakest = async (verdict?: object) =>
      (await make(draft, JSON.stringify({ ideas: [], weakest: verdict }))).weakest;
    expect(await weakest()).toMatchObject({ text: 'The book relies on trade.', item: 0 });
    const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
    expect(prompt).toMatch(/WEAKEST LINK: The book relies on trade\.\n[^=]*w\d+/);
    expect(await weakest({ holds: 'yes', text: null })).toMatchObject({
      text: 'The book relies on trade.',
    });
    expect(await weakest({ holds: 'no', text: 'It leaves open whether trade did it.' })).toEqual({
      text: 'It leaves open whether trade did it.',
    });
    expect(await weakest({ holds: 'no', text: null })).toBeUndefined();
    // What it thinks of the claim is not the claim.
    expect(
      await weakest({ holds: 'no', text: 'The author does not lean on it. He leans most on tea.' }),
    ).toBeUndefined();
  });

  it('draws no amounts of different things beside each other', async () => {
    const bars = (...shown: string[]) => ({
      figure: {
        kind: 'bars',
        bars: shown.map((text) => ({ label: text, value: 12, shown: text })),
      },
    });
    pages[3] = 'It was 12 then. ';
    const { map } = await make(
      reply(
        idea(bars('8m lives', '1 judgment')),
        idea(bars('3 days', '1 day')),
        idea(bars('$40bn', '$800 million')),
        idea(bars('40', '12 ships')),
        // An amount that is none.
        idea(bars('One path', 'Many paths')),
      ),
    );
    expect(map.map(({ figure }) => figure?.kind)).toEqual([
      undefined,
      'bars',
      'bars',
      'bars',
      undefined,
    ]);
  });

  it('says in the copy how long each model took', async () => {
    chatMock
      .mockRejectedValueOnce(new AnswerError('It was cut off.'))
      .mockResolvedValueOnce(reply(idea()));
    const saved = await run({ ...translator, baseUrl: GEMINI, model: 'gemini-3.8-flash' });
    expect(analysisToText(saved)).toMatch(
      /Time: 0 s in all; reading: gemini-3\.8-flash failed after 0 s; reading: gemini-3\.6-flash 0 s; writing: gemini-3\.6-flash 0 s/,
    );
  });

  it('shows a quotation from the start of its sentence, and says when it stops short', async () => {
    pages[4] = `${words(400, 60)}. But as it was, ${words(470, 20)}, ${words(490, 10)}. `;
    const result = await make(
      reply(idea({ quote: words(470, 20) }), idea({ quote: words(430, 8) })),
    );
    expect(result.map[0]!.quote!.text).toBe(`But as it was, ${words(470, 20)}…`);
    // Too far from its start to take all of it in.
    expect(result.map[1]!.quote!.text).toBe(`…${words(430, 8)}…`);
  });

  it('is copied whole, with what was not found in the book', async () => {
    const result = await make(
      reply(
        idea({
          proof: 'Tables.',
          against: 'A critic.',
          figure: { kind: 'chain', steps: ['a', 'b'] },
        }),
        idea({ quote: 'He never said any such thing' }),
      ),
    );
    const text = analysisToText({ result, marks, chars: 10_400, createdAt: 0 });
    for (const part of [
      'What feeds us?',
      `Quote: “${words(200, 18)}…”`,
      'Quote: none found',
      'Figure: a > b',
      'Proof: Tables.',
      'Against: A critic.',
      'Question: Why?\n   Answer: So.',
    ]) {
      expect(text).toContain(part);
    }
  });

  describe('the author’s own pages', () => {
    const proof =
      'Wages rose because foreign grain arrived cheaply, 12,345 ships of it, and bakers halved the price of bread. ';
    const cheap = {
      title: 'Cheap foreign grain raised wages',
      explain: 'Foreign grain arrived cheaply, bakers halved the price of bread, and wages rose.',
      question: 'Why did bread get cheaper?',
      answer: 'Because ships brought foreign grain.',
      quote: undefined,
      first: words(0, 6),
    };
    const place = () => pages.join('').indexOf(proof);
    beforeEach(() => {
      for (let i = 24; i < 80; i++) pages[i] = `${words(i * 100, 100)}. `;
      pages[18] = `${words(1800, 30)}. ${proof}${words(1840, 60)}. `;
    });

    it('are moved to where the proof is, when the ones given lack it', async () => {
      const { map } = await make(reply(idea(cheap)));
      const { start, end } = map[0]!.read!;
      expect(start).toBeLessThanOrEqual(place());
      expect(end).toBeGreaterThanOrEqual(place() + proof.length);
      // The chapter shown above the idea goes by it.
      expect(map[0]!.at).toBeGreaterThan(1);
    });

    it('stay where they are when the proof is there, or nowhere', async () => {
      const elsewhere = { first: words(1700, 6), from: 5, to: 6 };
      const { map } = await make(
        reply(
          idea({ ...cheap, ...elsewhere }),
          idea({ title: 'Ganz anders', explain: 'Nichts davon.', first: words(500, 6) }),
        ),
      );
      expect(map[0]!.read!.start).toBe(at('w1700'));
      expect(map[1]!.read!.start).toBe(at('w500'));
    });

    it('go to the best place even where it touches the pages of another idea', async () => {
      const near = { first: words(1860, 6), last: words(1950, 6), from: 5, to: 6 };
      const { map } = await make(
        reply(idea(cheap), idea({ title: 'Ganz anders', explain: 'Nichts davon.', ...near })),
      );
      expect(map[0]!.read!.start).toBeLessThanOrEqual(place());
      expect(map[0]!.read!.end).toBeGreaterThanOrEqual(place() + proof.length);
    });

    it('are the ones the check chose from the pages it was shown', async () => {
      const read = { first: 'Wages rose because foreign grain arrived', last: words(1850, 6) };
      const { map } = await make(
        reply(idea(cheap)),
        JSON.stringify({ ideas: [{ idea: 1, holds: 'yes', read }] }),
      );
      expect(map[0]!.read).toMatchObject({
        start: place(),
        // With the sentence those words are from.
        end: at('w1899.') + 'w1899.'.length,
      });
      const [, { prompt }] = chatMock.mock.calls[1] as [unknown, { prompt: string }];
      expect(prompt).toContain(proof.trim());
      expect(prompt).toContain('QUESTION: Why did bread get cheaper?');
    });

    it('go on to where the question is answered, when they stop just short of it', async () => {
      const answer = 'Shipowners in Rotterdam undercut each neighbouring harbour that spring. ';
      pages[22] = `${words(2200, 20)}. ${answer}${words(2230, 40)}. `;
      const read = { first: 'Wages rose because foreign grain arrived', last: words(2190, 6) };
      const { map } = await make(
        reply(
          idea({ ...cheap, question: 'Who undercut the neighbouring harbour?', answer }),
          idea({ title: 'Ganz anders', explain: 'Nichts davon.', first: words(5000, 6) }),
        ),
        JSON.stringify({ ideas: [{ idea: 1, holds: 'yes', read }] }),
      );
      const { start, end } = map[0]!.read!;
      expect(start).toBe(place());
      expect(end).toBeGreaterThan(pages.join('').indexOf(answer) + answer.length - 2);
    });

    it('end with a sentence when the words they should end with are not there', async () => {
      const { map } = await make(
        reply(idea({ first: words(500, 6), last: 'nowhere to be found' })),
      );
      expect(map[0]!.read!.closes).toMatch(/\.$/);
    });

    it('are not too short to follow', async () => {
      const { map } = await make(reply(idea({ first: words(150, 6), last: words(160, 6) })));
      expect(map[0]!.read!.end - map[0]!.read!.start).toBeGreaterThan(1000);
    });
  });

  it('is graded by what its proof consists of, however sure the AI is', async () => {
    const graded = (basis: string, support = 'strong') => ({ basis, support, proof: 'So.' });
    const { map } = await make(
      reply(idea(), idea(), idea(), idea()),
      JSON.stringify({
        ideas: [
          graded('counted'),
          graded('story'),
          graded('word'),
          graded('document', 'mixed'),
        ].map((verdict, i) => ({ idea: i + 1, holds: 'yes', ...verdict })),
      }),
    );
    expect(map.map(({ support }) => support)).toEqual(['strong', 'mixed', 'weak', 'mixed']);
  });

  it('does not end a little way into the next chapter', async () => {
    passagesMock.mockImplementation(async function* () {
      for (const [i, text] of pages.entries()) {
        const section = i < 16 ? 0 : 1;
        const page = section ? i - 16 : i;
        yield { position: section * 1e8 + (page + 1) * text.length, text, cfiAt: () => 'mark' };
      }
    });
    const first = words(1000, 6);
    const { map } = await make(
      reply(
        idea({ from: 3, to: 4, first, last: words(1644, 6) }),
        idea({ from: 4, to: 4, first: words(1500, 6), last: words(1690, 6) }),
      ),
    );
    expect(map[0]!.read!.start).toBe(at('w1000'));
    expect(map[0]!.read!.closes).toMatch(/w1599\.$/);
    // One that is about both keeps both.
    expect(map[1]!.read!.closes).not.toMatch(/w1599\.$/);
  });

  describe('when its parts do not belong together', () => {
    const story = 'The baker counted his loaves and the miller hid the flour in the well. ';
    const elsewhere = 'The king kept a tame bear that danced for the guests at supper. ';
    const pagesWith = async (mended: object, extra: object = {}) => {
      pages[3] = story;
      pages[20] = elsewhere;
      chatMock
        .mockResolvedValueOnce(
          reply(
            idea({
              from: 1,
              to: 1,
              explain: 'The miller hid the flour in the well, and that well had more than that.',
              quote: story.trim(),
              question: 'Why did the king keep a tame bear?',
              answer: 'It danced for the guests at supper.',
              ...extra,
            }),
            idea(),
          ),
        )
        .mockResolvedValueOnce('{}')
        .mockResolvedValueOnce(JSON.stringify({ ideas: [{ idea: 1, ...mended }] }));
      const saved = await run();
      return { saved, idea: saved.result.map[0]! };
    };
    const sound = {
      question: 'Why did the miller hide the flour?',
      answer: 'The baker counted his loaves.',
    };

    it('gets a question that its pages answer', async () => {
      const { saved, idea } = await pagesWith({ ...sound, title: 'Not asked for', explain: 'So.' });
      expect(idea).toMatchObject({ ...sound, title: 'Trade feeds people' });
      const [, { prompt }] = chatMock.mock.calls[2] as [unknown, { prompt: string }];
      expect(prompt).toContain('THESE PAGES DO NOT ANSWER THE QUESTION');
      expect(prompt).toContain(story.trim());
      expect(prompt).not.toContain('IDEA 2');
      expect(analysisToText(saved)).toContain('Sent back: 1 (question)');
    });

    it('keeps the one it had when the new one is no better', async () => {
      const { idea } = await pagesWith({
        question: 'Why did the bear dance at supper?',
        answer: 'For the king.',
      });
      expect(idea.question).toBe('Why did the king keep a tame bear?');
    });

    it('gets a quotation from its pages, and is told from them', async () => {
      const quote = 'The baker counted his loaves and the miller hid the flour in the well.';
      const mended = { quote, title: 'The miller hid the flour', explain: 'In the well.' };
      const { idea, saved } = await pagesWith(mended, { ...sound, quote: elsewhere.trim() });
      expect(idea.quote!.text).toBe(quote);
      expect(idea).toMatchObject({ title: mended.title, detail: mended.explain, ...sound });
      expect(analysisToText(saved)).toContain('Sent back: 1 (quote)');
    });
  });

  it('takes a better question from the check, and the lower of two grades', async () => {
    const verdict = { holds: 'yes', question: 'What if none came?', answer: 'Hunger.' };
    const { map } = await make(
      reply(idea({ support: 'strong' }), idea({ support: 'weak' }), idea({ support: 'strong' })),
      JSON.stringify({
        ideas: [
          { idea: 1, ...verdict, support: 'mixed' },
          { idea: 2, holds: 'yes', support: 'strong', question: 'Half an answer?' },
        ],
      }),
    );
    expect(map.map(({ support }) => support)).toEqual(['mixed', 'weak', 'strong']);
    expect(map.map(({ question }) => question)).toEqual(['What if none came?', 'Why?', 'Why?']);
    expect(map[0]!.answer).toBe('Hunger.');
  });

  describe('its model', () => {
    const refusal = (status: number, body = '') =>
      Object.assign(new Error('refused'), {
        statusCode: status,
        cause: { statusCode: status, responseBody: body },
      });
    const gemini = {
      ...translator,
      baseUrl: GEMINI,
      model: 'gemini-3.8-flash',
      thinking: 'off',
    } as CustomTranslator;
    const start = (extra: object = {}) =>
      analyseBook({
        appService,
        translator: gemini,
        book: { hash: 'm' } as Book,
        bookDoc,
        targetLang: 'en',
        ...extra,
      });
    const asked = () => chatMock.mock.calls.map(([{ model }]) => model);
    beforeEach(() =>
      useAIUsageStore.setState({ usage: { day: '', used: {}, limits: {}, trouble: {} } }),
    );

    it('is another full one when the chosen one is over its limit, and stays that', async () => {
      chatMock
        .mockRejectedValueOnce(refusal(429, 'PerDay'))
        .mockRejectedValueOnce(refusal(404))
        .mockResolvedValueOnce(reply(idea()));
      const saved = await start();
      expect(asked()).toEqual([
        'gemini-3.8-flash',
        'gemini-3.6-flash',
        'gemini-3-flash-preview',
        'gemini-3-flash-preview',
      ]);
      expect(saved).toMatchObject({ model: 'gemini-3-flash-preview' });
      expect(saved.isLight).toBeUndefined();
      const copy = analysisToText(saved);
      expect(copy).toContain('Made by gemini-3-flash-preview');
      expect(copy).toContain(
        'Asked before: gemini-3.8-flash (Its requests for today are used up.)',
      );
      const [config, options] = chatMock.mock.calls[0]!;
      // It is not to fall back on the small one by itself, and may think.
      expect(options.backup).toBe(false);
      expect(config.thinking).toBeUndefined();
    });

    it('is the small one only when told to', async () => {
      chatMock.mockRejectedValue(refusal(429, 'PerDay'));
      await expect(start()).rejects.toMatchObject({ limit: 'day' });
      expect(asked()).not.toContain('gemini-3.5-flash-lite');
      chatMock.mockReset().mockResolvedValue(reply(idea()));
      expect(await start({ isLight: true })).toMatchObject({ isLight: true });
      expect(new Set(asked())).toEqual(new Set(['gemini-3.5-flash-lite']));
      // Nothing smaller is left to offer, here or with another service.
      chatMock.mockReset().mockRejectedValue(refusal(429, 'PerDay'));
      for (const extra of [{ isLight: true }, { translator }]) {
        const error = await start(extra).catch((err) => err);
        expect(error.message).toBe('refused');
        expect(error.limit).toBeUndefined();
      }
    });

    it('gives way to the next one when its answer is no use, and says why when all fail', async () => {
      chatMock
        .mockRejectedValueOnce(refusal(429, 'PerDay'))
        .mockResolvedValueOnce('Sorry, I cannot.')
        .mockResolvedValue(reply(idea()));
      expect(await start()).toMatchObject({ model: 'gemini-3-flash-preview' });

      chatMock
        .mockReset()
        .mockRejectedValueOnce(refusal(429, 'PerDay'))
        .mockRejectedValueOnce(new AnswerError('The answer was cut off: it ran out of room.'))
        .mockResolvedValue('Sorry, I cannot.');
      const error = await start().catch((err) => err);
      expect(chatMock).toHaveBeenCalledTimes(3);
      expect(error.limit).toBeUndefined();
      expect(error.canBeLight).toBe(true);
      expect(error.tries).toEqual([
        { model: 'gemini-3.8-flash', limit: 'day', reason: 'Its requests for today are used up.' },
        { model: 'gemini-3.6-flash', reason: 'The answer was cut off: it ran out of room.' },
        { model: 'gemini-3-flash-preview', reason: 'The answer could not be read.' },
      ]);
    });

    it('may leave out what kind of book it is', async () => {
      const { type: _type, ...rest } = JSON.parse(reply(idea()));
      chatMock.mockResolvedValue(JSON.stringify(rest));
      expect((await start()).result.map).toHaveLength(1);
    });

    describe('when it takes its time', () => {
      beforeEach(() => void vi.useFakeTimers());
      afterEach(() => void vi.useRealTimers());
      /** Never answers, and says so when it is given up on. */
      const hang = (_config: unknown, { abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise<string>((_resolve, reject) =>
          abortSignal.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))),
        );
      const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

      it('gets company when it is silent, and the first whole answer counts', async () => {
        chatMock.mockImplementationOnce(hang).mockResolvedValue(reply(idea()));
        const seen: GuideProgress[] = [];
        const made = start({ onProgress: (progress: GuideProgress) => seen.push(progress) });
        await wait(70);
        expect(asked()).toEqual(['gemini-3.8-flash']);
        await wait(10);
        const saved = await made;
        expect(saved.model).toBe('gemini-3.6-flash');
        expect(analysisToText(saved)).toContain('gemini-3.8-flash (It took longer.)');
        expect(chatMock.mock.calls[0]![1].abortSignal.aborted).toBe(true);
        expect(seen.map(({ models }) => models)).toContainEqual([
          'gemini-3.8-flash',
          'gemini-3.6-flash',
        ]);
        expect(seen.at(-1)).toMatchObject({ step: 'checking', models: ['gemini-3.6-flash'] });
        // The next guide starts with the chosen one all the same.
        chatMock.mockClear();
        await start();
        expect(asked()[0]).toBe('gemini-3.8-flash');
      });

      it('is asked first when it was chosen, unless it has none left', async () => {
        const gemini = (model: string) => ({ ...translator, baseUrl: GEMINI, model });
        chatMock.mockRejectedValue(refusal(503));
        const failed = () => expect(start()).rejects.toThrow();
        noteTrouble(gemini('gemini-3.8-flash'), 'slow');
        noteTrouble(gemini('gemini-3.6-flash'), 'slow');
        const first = failed();
        await wait(1);
        // The others are asked by how they did last.
        expect(asked()).toEqual(['gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-3.6-flash']);
        await wait(70);
        await first;
        chatMock.mockClear();
        const usedUp = '{"error": {"details": [{"quotaId": "PerDay", "quotaValue": "20"}]}}';
        await noteResponse(gemini('gemini-3.8-flash'), new Response(usedUp, { status: 429 }));
        const second = failed();
        await wait(70);
        await second;
        expect(asked()[0]).toBe('gemini-3-flash-preview');
      });

      it('is left alone once it is answering, and its ideas can be seen coming', async () => {
        const whole = reply(idea(), idea({ title: 'A "second" one' }));
        chatMock
          .mockImplementationOnce(async (_config, { onText }) => {
            await new Promise((resolve) => setTimeout(resolve, 30_000));
            for (const share of [0.55, 1]) {
              onText(whole.slice(0, whole.length * share));
              await new Promise((resolve) => setTimeout(resolve, 40_000));
            }
            return whole;
          })
          .mockResolvedValue('{}');
        const titles: string[][] = [];
        const made = start({
          onProgress: (progress: GuideProgress) => titles.push(progress.titles),
        });
        await wait(130);
        await made;
        expect(asked()).toEqual(['gemini-3.8-flash', 'gemini-3.8-flash']);
        expect(titles).toContainEqual(['Trade feeds people']);
        expect(titles.at(-1)).toEqual(['Trade feeds people', 'A "second" one']);
      });

      it('is the only one named once it begins to write', async () => {
        chatMock
          .mockImplementationOnce(async (_config, { onText }) => {
            await new Promise((resolve) => setTimeout(resolve, 90_000));
            onText(reply(idea()).slice(0, 40));
            await new Promise((resolve) => setTimeout(resolve, 10_000));
            return reply(idea());
          })
          .mockImplementationOnce(hang)
          .mockResolvedValue('{}');
        const models: string[][] = [];
        const made = start({ onProgress: (at: GuideProgress) => models.push(at.models) });
        await wait(85);
        expect(models.at(-1)).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash']);
        await wait(10);
        expect(models.at(-1)).toEqual(['gemini-3.8-flash']);
        await wait(20);
        await made;
      });

      it('gives way when it stops halfway, and is named as slow when none answers', async () => {
        chatMock
          .mockImplementationOnce((config, options) => {
            options.onText('{');
            return hang(config, options);
          })
          .mockImplementation(hang);
        const failed = start().catch((err) => err);
        await wait(70);
        expect(asked()).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash']);
        await wait(400);
        const error = await failed;
        expect(asked()).toHaveLength(3);
        expect(error.limit).toBe('busy');
        expect(error.tries.map(({ reason }: { reason: string }) => reason)).toEqual(
          Array(3).fill('It took too long to answer.'),
        );
      });

      it('is given up on when the reader stops it', async () => {
        chatMock.mockImplementation(hang);
        const failed = expect(start()).rejects.toMatchObject({ name: 'AbortError' });
        await wait(70);
        runningAnalysis('m')!.cancel();
        await failed;
        for (const [, { abortSignal }] of chatMock.mock.calls)
          expect(abortSignal.aborted).toBe(true);
      });
    });

    it('is asked again after a minute when all are busy', async () => {
      vi.useFakeTimers();
      try {
        chatMock.mockRejectedValue(refusal(503));
        const failed = expect(start()).rejects.toMatchObject({ limit: 'busy' });
        await vi.advanceTimersByTimeAsync(1000);
        expect(chatMock).toHaveBeenCalledTimes(3);
        await vi.advanceTimersByTimeAsync(70_000);
        await failed;
        expect(chatMock).toHaveBeenCalledTimes(6);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('says in the copy where its pages start and stop', async () => {
    const result = await make(reply(idea({ first: words(150, 6), last: words(694, 6) })));
    const text = analysisToText({ result, marks, chars: 12_000, createdAt: 0 });
    expect(text).toMatch(/Pages: 5% to \d+%, \d+ min\. “w150 w151 .*…” to “…w1090 .*”/);
  });

  it('stands without the check when that fails', async () => {
    chatMock.mockResolvedValueOnce(reply(idea())).mockRejectedValueOnce(new Error('busy'));
    const saved = await run();
    expect(saved.result.map).toHaveLength(1);
    expect(analysisToText(saved)).toContain('Not checked: busy');
  });

  it('says in the copy which ideas the check dropped', async () => {
    chatMock
      .mockResolvedValueOnce(reply(idea(), idea({ title: 'B' }), idea(), idea()))
      .mockResolvedValueOnce(JSON.stringify({ ideas: [{ idea: 2, holds: 'no' }] }));
    const saved = await run();
    expect(saved.result.map).toHaveLength(3);
    expect(analysisToText(saved)).toContain('Dropped by the check: B');
  });
});
