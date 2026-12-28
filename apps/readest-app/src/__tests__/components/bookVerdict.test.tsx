import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  welcome: vi.fn(),
  check: vi.fn(),
  make: vi.fn(),
  dispatch: vi.fn(),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: { getAppService: async () => ({ saveSettings: vi.fn() }) } }),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, number | string>) =>
    key.replace(/{{(\w+)}}/g, (_match, name) => String(options?.[name])),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div role='dialog'>{children}</div> : null,
}));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
vi.mock('@/utils/coverTint', () => ({ useCoverTint: () => ({}) }));
vi.mock('@/utils/event', () => ({ eventDispatcher: { dispatch: mocks.dispatch } }));
vi.mock('@/services/analysis/guideJobs', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  welcomeBook: mocks.welcome,
  checkBook: mocks.check,
  makeGuide: mocks.make,
}));

import AddedBook from '@/app/library/components/AddedBook';
import GuideOffer from '@/app/reader/components/guide/GuideOffer';
import { guideOf } from '@/services/analysis/guideJobs';
import { useBookDataStore } from '@/store/bookDataStore';
import { useGuideStore } from '@/store/guideStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';
import type { SystemSettings } from '@/types/settings';

const book = (hash: string) => ({ hash, title: 'On Trade', author: 'A. Smith' }) as Book;
const verdict = { way: 'skim', type: 'argument', reason: 'It argues.', chars: 90_000 };
const toasts = () =>
  mocks.dispatch.mock.calls.filter(([name]) => name === 'toast').map(([, { message }]) => message);

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  useSettingsStore.setState({ settings: {} as SystemSettings });
  useLibraryStore.setState({ library: [book('h')] });
  useGuideStore.setState({ jobs: {}, open: null, added: 'h' });
});
afterEach(cleanup);

describe('a book just added', () => {
  it('says why it could not be checked, and leaves the choice to the reader', async () => {
    mocks.welcome.mockRejectedValue(new Error('The daily limit is used up.'));
    const onOpen = vi.fn();
    render(<AddedBook onOpen={onOpen} />);
    expect(await screen.findByText('I couldn’t check this one')).toBeTruthy();
    expect(screen.getByText('The daily limit is used up.')).toBeTruthy();
    fireEvent.click(screen.getByText('Skim it with a guide'));
    await waitFor(() => expect(guideOf('h')?.way).toBe('skim'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a book opened for the first time since', () => {
  const open = (hash: string, progress?: [number, number]) => {
    useReaderStore.setState({
      bookKeys: [`${hash}-1`],
      viewStates: { [`${hash}-1`]: { inited: true } },
    } as never);
    useBookDataStore.setState({
      booksData: { [hash]: { book: { ...book(hash), progress }, bookDoc: {} } },
    } as never);
    cleanup();
    render(<GuideOffer />);
  };

  it('offers a guide', async () => {
    mocks.check.mockResolvedValue(verdict);
    open('h');
    expect(await screen.findByText('You can skim this one')).toBeTruthy();
  });

  it('says so when it is best read in full', async () => {
    mocks.check.mockResolvedValue({ ...verdict, way: 'read', reason: 'It tells a story.' });
    open('h');
    await waitFor(() => expect(toasts()).toEqual(['Best read in full. It tells a story.']));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says why it could not be checked, once', async () => {
    mocks.check.mockRejectedValue(new Error('Too many requests.'));
    open('h');
    await waitFor(() =>
      expect(toasts()).toEqual(['I couldn’t check if you can skim this book. Too many requests.']),
    );
    open('i');
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(toasts()).toHaveLength(1);
  });
});
