import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  judge: vi.fn(),
  analyse: vi.fn(),
  running: vi.fn(),
  translator: vi.fn(),
}));
vi.mock('@/services/analysis/verdict', () => ({ judgeBook: mocks.judge }));
vi.mock('@/services/analysis/analysis', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  analyseBook: mocks.analyse,
  runningAnalysis: mocks.running,
}));
vi.mock('@/services/dictionaries/providers/contextProvider', () => ({
  getAITranslator: mocks.translator,
}));

import {
  checkBook,
  guideOf,
  makeGuide,
  NO_AI,
  stopGuide,
  updateGuide,
  welcomeBook,
} from '@/services/analysis/guideJobs';
import type { BookDoc } from '@/libs/document';
import type { EnvConfigType } from '@/services/environment';
import { useGuideStore } from '@/store/guideStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

const envConfig = {
  getAppService: async () => ({ saveSettings: async () => {} }),
} as unknown as EnvConfigType;
const input = (hash: string) => ({
  envConfig,
  book: { hash, format: 'EPUB' } as Book,
  bookDoc: {} as BookDoc,
});
const skim = { way: 'skim', type: 'argument', reason: 'It argues.', chars: 90_000 };
const saved = {
  result: { map: [{ title: 'A', detail: 'one two', question: 'Why?' }] },
};
const job = (hash: string) => useGuideStore.getState().jobs[hash];

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.translator.mockResolvedValue({});
  mocks.judge.mockResolvedValue(skim);
  mocks.analyse.mockResolvedValue(saved);
  useSettingsStore.setState({ settings: {} as SystemSettings });
  useGuideStore.setState({ jobs: {} });
});

describe('checkBook', () => {
  it('judges a book once and keeps what it found', async () => {
    const [one, two] = await Promise.all([checkBook(input('a')), checkBook(input('a'))]);
    expect(one).toEqual(skim);
    expect(two).toEqual(skim);
    await checkBook(input('a'));
    expect(mocks.judge).toHaveBeenCalledTimes(1);
    expect(guideOf('a')?.verdict).toEqual(skim);
    expect(job('a')).toBeUndefined();
  });

  it('does not ask again about a text with nothing to judge, but does after a failure', async () => {
    mocks.judge.mockResolvedValue('nothing');
    expect(await checkBook(input('a'))).toBeNull();
    await checkBook(input('a'));
    expect(mocks.judge).toHaveBeenCalledTimes(1);
    mocks.judge.mockRejectedValueOnce(new Error('busy'));
    await expect(checkBook(input('b'))).rejects.toThrow('busy');
    expect(job('b')).toBeUndefined();
    mocks.judge.mockResolvedValue(skim);
    expect(await checkBook(input('b'))).toEqual(skim);
  });
});

describe('welcomeBook', () => {
  it('makes the guide to a book that can be skimmed, and to no other', async () => {
    await welcomeBook(input('a'));
    await vi.waitFor(() => expect(guideOf('a')?.minutes).toEqual([2]));
    mocks.judge.mockResolvedValue({ ...skim, way: 'unsure' });
    await welcomeBook(input('b'));
    // Nor one that is there already, when the same file is added again.
    await welcomeBook(input('a'));
    expect(mocks.analyse).toHaveBeenCalledTimes(1);
  });

  it('leaves it when the reader chose to read in full meanwhile', async () => {
    mocks.judge.mockImplementation(async () => {
      await updateGuide(envConfig, 'a', (guide) => ({ ...guide, way: 'read' }));
      return skim;
    });
    await welcomeBook(input('a'));
    expect(mocks.analyse).not.toHaveBeenCalled();
    expect(guideOf('a')?.way).toBe('read');
  });
});

describe('makeGuide', () => {
  it('makes one at a time, and skips one given up on', async () => {
    let finish = (_: unknown) => {};
    mocks.analyse.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const first = makeGuide(input('a'));
    const second = makeGuide(input('b'));
    await vi.waitFor(() => expect(mocks.analyse).toHaveBeenCalledTimes(1));
    expect(job('b')).toEqual({ step: 'making' });
    stopGuide('b');
    finish(saved);
    await first;
    expect(await second).toBeNull();
    expect(mocks.analyse).toHaveBeenCalledTimes(1);
  });

  it('says when it was a limit, which leaves the small model, and asks that when told', async () => {
    mocks.analyse.mockRejectedValueOnce(Object.assign(new Error('used up'), { limit: 'day' }));
    await makeGuide(input('a'));
    expect(job('a')).toEqual({ step: 'making', error: 'used up', limit: 'day' });
    await makeGuide({ ...input('a'), isLight: true });
    expect(mocks.analyse.mock.calls.map(([{ isLight }]) => !!isLight)).toEqual([false, true]);
    expect(job('a')).toBeUndefined();
  });

  it('says how it is getting on, but not once it was stopped', async () => {
    const progress = { step: 'reading', models: ['m'], titles: [] };
    let report = (_progress: unknown) => {};
    let done = (_saved: unknown) => {};
    mocks.analyse.mockImplementation(({ onProgress }) => {
      report = onProgress;
      return new Promise((resolve) => (done = resolve));
    });
    const made = makeGuide(input('a'));
    await vi.waitFor(() => expect(mocks.analyse).toHaveBeenCalled());
    report(progress);
    expect(job('a')).toEqual({ step: 'making', progress });
    stopGuide('a');
    report(progress);
    expect(job('a')).toBeUndefined();
    done(saved);
    await made;
  });

  it('says which models were asked, and why none would do', async () => {
    const tries = [{ model: 'm', reason: 'busy' }];
    mocks.analyse.mockRejectedValueOnce(
      Object.assign(new Error('unread'), { tries, canBeLight: true }),
    );
    await makeGuide(input('a'));
    expect(job('a')).toEqual({ step: 'making', error: 'unread', tries, canBeLight: true });
  });

  it('says why it failed, and forgets the answers to an older guide', async () => {
    mocks.analyse.mockRejectedValueOnce(new Error('too slow'));
    await makeGuide(input('a'));
    expect(job('a')).toEqual({ step: 'making', error: 'too slow' });
    mocks.translator.mockResolvedValueOnce(undefined);
    await makeGuide(input('a'));
    expect(job('a')?.error).toBe(NO_AI);
    await updateGuide(envConfig, 'a', (g) => ({ ...g, answers: { 0: { knew: true, at: 1 } } }));
    await makeGuide(input('a'));
    expect(job('a')).toBeUndefined();
    expect(guideOf('a')).toEqual({ minutes: [2] });
  });
});
