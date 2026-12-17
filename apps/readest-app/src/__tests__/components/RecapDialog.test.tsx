// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const { translatorMock, collectMock, recapMock, progressMock, bookDataMock } = vi.hoisted(() => ({
  translatorMock: vi.fn(),
  collectMock: vi.fn(),
  recapMock: vi.fn(),
  progressMock: vi.fn(),
  bookDataMock: vi.fn(),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation:
    () =>
    (key: string, options: Record<string, string> = {}) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => options[name] ?? ''),
}));
vi.mock('@/components/Dialog', () => ({
  default: ({
    id,
    isOpen,
    children,
  }: {
    id: string;
    isOpen: boolean;
    children: React.ReactNode;
  }) => <div id={id}>{isOpen ? children : null}</div>,
}));
vi.mock('@/services/dictionaries/providers/contextProvider', () => ({
  getAITranslator: translatorMock,
}));
vi.mock('@/services/recap/recap', () => ({
  RECAP_CHARS: { story: 400, recent: 12 },
  collectStoryText: collectMock,
  recapStory: recapMock,
}));
vi.mock('@/store/readerProgressStore', () => ({ getBookProgress: progressMock }));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: { getState: () => ({ getBookData: bookDataMock }) },
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: { getState: () => ({ getViewSettings: () => ({}) }) },
}));
vi.mock('@/services/translators/utils', () => ({ resolveTargetLang: () => 'en' }));
vi.mock('@/utils/misc', () => ({ getTargetLang: () => 'en' }));

import { RecapDialog, setRecapDialogVisible } from '@/app/reader/components/RecapDialog';

const open = async () => {
  render(<RecapDialog />);
  await act(async () => setRecapDialogVisible(true, 'book-1'));
};

describe('RecapDialog', () => {
  beforeEach(() => {
    translatorMock.mockResolvedValue({ id: 'llm', name: 'My LLM' });
    progressMock.mockReturnValue({ location: 'epubcfi(/6/8)' });
    bookDataMock.mockReturnValue({ book: { title: 'B' }, bookDoc: {} });
    collectMock.mockResolvedValue({ text: 'Anna met Ben.', startsMidway: false });
    recapMock.mockResolvedValue('Anna met Ben.');
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows a short recap of the last bit first', async () => {
    await open();
    await waitFor(() => expect(screen.getByText('Anna met Ben.')).toBeTruthy());
    expect(collectMock).toHaveBeenCalledWith({}, 'epubcfi(/6/8)', 12);
    expect(recapMock.mock.calls[0]![1]).toMatchObject({ scope: 'recent', targetLang: 'en' });
  });

  it('reads the whole story when asked', async () => {
    await open();
    await waitFor(() => screen.getByText('Anna met Ben.'));
    await act(async () => screen.getByText('Story so far').click());
    await waitFor(() => expect(collectMock).toHaveBeenLastCalledWith({}, 'epubcfi(/6/8)', 400));
    expect(recapMock.mock.calls.at(-1)![1]).toMatchObject({ scope: 'story' });
  });

  it('says so when there is nothing before the page', async () => {
    collectMock.mockResolvedValue({ text: '', startsMidway: false });
    await open();
    await waitFor(() =>
      expect(screen.getByText('Nothing to recap yet. Read a little further.')).toBeTruthy(),
    );
    expect(recapMock).not.toHaveBeenCalled();
  });

  it('points to the AI settings when none is set up', async () => {
    translatorMock.mockResolvedValue(undefined);
    await open();
    await waitFor(() => expect(screen.getByText(/Set up an AI in Settings/)).toBeTruthy());
    expect(collectMock).not.toHaveBeenCalled();
  });

  it('shows why a recap failed', async () => {
    recapMock.mockRejectedValue(new Error('bad key'));
    await open();
    await waitFor(() => expect(screen.getByText('Recap failed: bad key')).toBeTruthy());
  });
});
