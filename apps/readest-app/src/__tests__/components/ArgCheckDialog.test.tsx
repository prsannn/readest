// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const { translatorMock, collectMock, checkMock, progressMock, bookDataMock } = vi.hoisted(() => ({
  translatorMock: vi.fn(),
  collectMock: vi.fn(),
  checkMock: vi.fn(),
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
vi.mock('@/services/recap/recap', () => ({ collectStoryText: collectMock }));
vi.mock('@/services/argcheck/argcheck', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/argcheck/argcheck')>();
  return { ...actual, ARGCHECK_CONTEXT_CHARS: 500, checkArgument: checkMock };
});
vi.mock('@/store/readerProgressStore', () => ({ getBookProgress: progressMock }));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: { getState: () => ({ getBookData: bookDataMock }) },
}));

import { ArgCheckDialog, setArgCheckDialogVisible } from '@/app/reader/components/ArgCheckDialog';

const REPLY = `CLAIM: The fund is safe because everyone says so.
WEAK POINTS: Appeals to popularity.
FOR: Beliefs often track real records.
AGAINST: Popularity is not proof.`;

const open = async () => {
  render(<ArgCheckDialog />);
  await act(async () =>
    setArgCheckDialogVisible(true, {
      bookKey: 'book-1',
      text: 'Everyone says the fund is safe.',
      targetLang: 'en',
    }),
  );
};

describe('ArgCheckDialog', () => {
  beforeEach(() => {
    translatorMock.mockResolvedValue({ id: 'llm', name: 'My LLM' });
    progressMock.mockReturnValue({ location: 'epubcfi(/6/8)' });
    bookDataMock.mockReturnValue({ book: { title: 'B' }, bookDoc: {} });
    collectMock.mockResolvedValue({ text: 'The author describes a fund.', startsMidway: false });
    checkMock.mockResolvedValue(REPLY);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('checks the passage as soon as it opens, using the text read before the page', async () => {
    await open();
    await waitFor(() => expect(checkMock).toHaveBeenCalledTimes(1));
    expect(collectMock).toHaveBeenCalledWith({}, 'epubcfi(/6/8)', 500);
    expect(checkMock.mock.calls[0]![1]).toEqual({
      passage: 'Everyone says the fund is safe.',
      earlier: 'The author describes a fund.',
      targetLang: 'en',
    });
  });

  it('shows the four sections under plain headings', async () => {
    await open();
    await waitFor(() => screen.getByText('Appeals to popularity.'));
    expect(screen.getByText('What it claims')).toBeTruthy();
    expect(screen.getByText('Weak points')).toBeTruthy();
    expect(screen.getByText('Strongest case for')).toBeTruthy();
    expect(screen.getByText('Strongest case against')).toBeTruthy();
    expect(screen.getByText('Popularity is not proof.')).toBeTruthy();
  });

  it('shows the reply as it came when it has no labels', async () => {
    checkMock.mockResolvedValue('This is fine.');
    await open();
    await waitFor(() => expect(screen.getByText('This is fine.')).toBeTruthy());
    expect(screen.queryByText('Weak points')).toBeNull();
  });

  it('points to the AI settings when none is set up', async () => {
    translatorMock.mockResolvedValue(undefined);
    await open();
    await waitFor(() => expect(screen.getByText(/Set up an AI in Settings/)).toBeTruthy());
    expect(checkMock).not.toHaveBeenCalled();
  });

  it('shows why the check failed and lets the reader try again', async () => {
    checkMock.mockRejectedValueOnce(new Error('bad key'));
    await open();
    await waitFor(() => expect(screen.getByText('Check failed: bad key')).toBeTruthy());
    checkMock.mockResolvedValue(REPLY);
    await act(async () => screen.getByText('Try again').click());
    await waitFor(() => expect(screen.getByText('Popularity is not proof.')).toBeTruthy());
    expect(checkMock).toHaveBeenCalledTimes(2);
  });

  it('copies the whole check', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await open();
    await waitFor(() => screen.getByText('Copy'));
    await act(async () => screen.getByText('Copy').click());
    expect(writeText).toHaveBeenCalledWith(REPLY);
  });

  it('says so in one line when the passage makes no argument', async () => {
    checkMock.mockResolvedValue('CLAIM: NONE');
    await open();
    await waitFor(() => screen.getByText(/This passage makes no argument/));
    expect(screen.queryByText('Weak points')).toBeNull();
    expect(screen.queryByText('Copy')).toBeNull();
  });
});
