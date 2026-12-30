import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  make: vi.fn(),
  goTo: vi.fn(),
  dispatch: vi.fn(),
  updateBooks: vi.fn(),
  keepAwake: vi.fn(),
}));
vi.mock('@/hooks/useScreenWakeLock', () => ({ useScreenWakeLock: mocks.keepAwake }));
const appService = vi.hoisted(() => ({}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({
    appService,
    envConfig: { getAppService: async () => ({ saveSettings: vi.fn() }) },
  }),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, number | string>) =>
    key.replace(/{{(\w+)}}/g, (_match, name) => String(options?.[name])),
}));
vi.mock('@/hooks/useKeyDownActions', () => ({ useKeyDownActions: vi.fn() }));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
vi.mock('@/utils/coverTint', () => ({ useCoverTint: () => ({}) }));
vi.mock('@/utils/event', () => ({ eventDispatcher: { dispatch: mocks.dispatch } }));
vi.mock('@/app/reader/utils/transientHighlight', () => ({ showTransientHighlight: vi.fn() }));
vi.mock('@/services/analysis/guideJobs', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  makeGuide: mocks.make,
}));
vi.mock('@/services/analysis/analysis', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadAnalysis: mocks.load,
}));

import GuideScreen from '@/app/reader/components/guide/GuideScreen';
import type { MapItem } from '@/services/analysis/analysis';
import type { BookGuide } from '@/services/analysis/guides';
import { useGuideStore } from '@/store/guideStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

const book = { hash: 'h', title: 'On Trade', author: 'A. Smith', format: 'EPUB' } as Book;
const idea = (n: number, extra: Partial<MapItem> = {}): MapItem => ({
  title: `Idea title ${n}`,
  detail: `Detail ${n}`,
  support: 'mixed',
  proof: 'Some tables.',
  against: 'A critic.',
  question: `Question ${n}?`,
  answer: `Answer ${n}.`,
  read: { cfi: `cfi-${n}`, endCfi: 'end', start: 0, end: 13_000 },
  ...extra,
});
const saved = (...map: MapItem[]) => ({
  result: {
    type: 'argument',
    typeReason: 'r',
    asks: 'What feeds us?',
    core: 'Trade feeds us.',
    map,
    chapters: [],
    mustRead: [],
    objections: [],
    questions: [],
    skipped: [
      { title: 'The portrait', why: 'Funny.', cfi: 'cfi-s', endCfi: 'e', start: 0, end: 2600 },
    ],
  },
  marks: [{ cfi: 'm1', start: 0, section: 0 }],
  chars: 100_000,
  createdAt: 1,
});
const guideNow = () => useSettingsStore.getState().settings.guides!['h']!;
const show = async (guide: BookGuide, from: 'library' | 'reader' = 'library') => {
  useSettingsStore.setState({ settings: { guides: { h: guide } } as unknown as SystemSettings });
  useGuideStore.setState({ jobs: {}, open: { hash: 'h', from, view: 'home' }, reading: null });
  await act(async () => void render(<GuideScreen />));
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.load.mockResolvedValue(saved(idea(1), idea(2)));
  mocks.make.mockResolvedValue(null);
  Element.prototype.scrollIntoView = vi.fn();
  useLibraryStore.setState({ library: [book], updateBooks: mocks.updateBooks });
  useReaderStore.setState({
    bookKeys: ['h-1'],
    getView: () => ({ goTo: mocks.goTo }) as never,
    getViewState: () => ({ inited: true }) as never,
  });
});
afterEach(cleanup);

describe('GuideScreen', () => {
  it('goes from the big idea through each idea and its question to the end', async () => {
    await show({ way: 'skim', minutes: [12, 12] });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Trade feeds us.');
    // Being read, though no page has been turned.
    expect(mocks.updateBooks.mock.calls[0]![1][0]).toMatchObject({ readingStatus: 'reading' });
    click(/Start with idea 1/);
    expect(screen.getByRole('heading', { name: 'Idea title 1' })).toBeTruthy();
    click('Skip to the question');
    expect(screen.queryByText('Answer 1.')).toBeNull();
    click('Show the answer');
    click('Not quite');
    expect(guideNow().answers![0]).toMatchObject({ knew: false });
    expect(screen.getByRole('heading', { name: 'Idea title 2' })).toBeTruthy();
    click('Skip to the question');
    click('Show the answer');
    click('I had it');
    expect(screen.getByText('2 ideas, and 1 of 2 questions right.')).toBeTruthy();
    expect(screen.getByText('The portrait')).toBeTruthy();
    click('Done with this book');
    expect(mocks.updateBooks.mock.lastCall![1][0]).toMatchObject({ readingStatus: 'finished' });
    expect(mocks.dispatch).toHaveBeenCalledWith('close-reader', expect.anything());
  });

  it('gives way to the author’s pages, and remembers the idea', async () => {
    await show({ way: 'skim', minutes: [12, 12] });
    click(/Idea title 2/);
    click(/Read the author’s pages/);
    expect(useGuideStore.getState()).toMatchObject({ open: null, reading: { hash: 'h', idea: 1 } });
    await waitFor(() => expect(mocks.goTo).toHaveBeenCalledWith('cfi-2'));
  });

  it('makes a guide that was cut short, once, and shows how it is getting on', async () => {
    mocks.load.mockResolvedValue(null);
    await show({ verdict: { way: 'skim', type: 'argument', reason: 'r', chars: 1 } });
    expect(mocks.make).toHaveBeenCalledTimes(1);
    act(() => useGuideStore.getState().setJob('h', { step: 'making' }));
    expect(screen.getByRole('heading', { name: 'Reading the whole book for you' })).toBeTruthy();
    click('Stop');
    expect(screen.getByRole('button', { name: 'Make the guide' })).toBeTruthy();
    expect(mocks.make).toHaveBeenCalledTimes(1);
  });

  it('leaves the choice when the AI is over its limit, and keeps the guide there was', async () => {
    const limit = { step: 'making', error: 'used up', limit: 'day' } as const;
    await show({ way: 'skim', minutes: [12, 12] });
    act(() => useGuideStore.getState().setJob('h', limit));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Your AI is done for today');
    const slow = {
      model: 'gemini-3-flash-preview',
      limit: 'busy',
      reason: 'It took too long.',
    } as const;
    act(() => useGuideStore.getState().setJob('h', { ...limit, limit: 'busy', tries: [slow] }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Your AI is busy');
    expect(screen.getByRole('status').textContent).toContain('This is not your daily limit.');
    expect(screen.getByRole('listitem').textContent).toBe('3 FlashIt took too long.');
    click('Make a rougher one now');
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ isLight: true });
    await act(async () => click('Keep the one I have'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Trade feeds us.');
  });

  it('shows who is reading the book, and the ideas as they are written', async () => {
    await show({ way: 'skim', minutes: [12, 12] });
    const at = (progress: object) =>
      act(() =>
        useGuideStore.getState().setJob('h', {
          step: 'making',
          progress: { step: 'reading', models: ['gemini-3.8-flash'], titles: [], ...progress },
        }),
      );
    const says = () => screen.getByRole('status').textContent;
    at({});
    expect(says()).toContain('3.8 Flash is reading it.');
    at({ models: ['gemini-3.8-flash', 'gemini-3.6-flash'] });
    expect(says()).toContain('3.8 Flash is slow, so 3.6 Flash is reading it too.');
    at({ models: [] });
    expect(says()).toContain('All of them are busy.');
    at({ titles: ['Trade feeds us.', 'War does not.'] });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Writing your guide');
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '1Trade feeds us.',
      '2War does not.',
    ]);
    expect(says()).toContain('3.8 Flash is writing it.');
    // The screen going dark would stop it.
    expect(mocks.keepAwake.mock.lastCall![0]).toBe(true);
    at({ step: 'checking', titles: ['Trade feeds us.'] });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Checking it');
  });

  it('says what went wrong with each model, and that it is not the limit', async () => {
    await show({ way: 'skim', minutes: [12, 12] });
    const tries = [
      { model: 'gemini-3.8-flash', reason: 'It is busy.' },
      { model: 'gemini-3.6-flash', reason: 'The answer could not be read.' },
    ];
    const fail = (first: object = {}) =>
      act(() =>
        useGuideStore.getState().setJob('h', {
          step: 'making',
          error: 'unread',
          canBeLight: true,
          tries: [{ ...tries[0]!, ...first }, tries[1]!],
        }),
      );
    fail();
    expect(screen.getByText('3.6 Flash')).toBeTruthy();
    expect(screen.getByText('The answer could not be read.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('This is not your daily limit.');
    click('Make a rougher one now');
    expect(mocks.make.mock.calls[0]![0]).toMatchObject({ isLight: true });
    fail({ limit: 'day' });
    expect(screen.getByRole('status').textContent).not.toContain('not your daily limit');
  });

  it('tries again when it is opened after a limit, and can be left for later', async () => {
    mocks.load.mockResolvedValue(null);
    useSettingsStore.setState({
      settings: { guides: { h: { way: 'skim' } } } as unknown as SystemSettings,
    });
    useGuideStore.setState({
      jobs: { h: { step: 'making', error: 'busy', limit: 'busy' } },
      open: { hash: 'h', from: 'library', view: 'home' },
    });
    await act(async () => void render(<GuideScreen />));
    expect(mocks.make).toHaveBeenCalledTimes(1);
    click('Wait for the better one');
    expect(useGuideStore.getState()).toMatchObject({ jobs: {}, open: null });
    // It is still to be skimmed.
    expect(guideNow().way).toBe('skim');
  });

  it('says why there is none, and does not spoil a novel', async () => {
    mocks.load.mockResolvedValue({
      ...saved(),
      result: { ...saved().result, type: 'fiction', typeReason: 'It is a novel.' },
    });
    await show({}, 'reader');
    expect(screen.getByText('It is a novel.')).toBeTruthy();
    click('Read the book');
    expect(guideNow().way).toBe('read');
    expect(useGuideStore.getState().open).toBeNull();
  });
});
