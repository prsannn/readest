// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { translatorMock, collectMock, askMock, progressMock, bookDataMock } = vi.hoisted(() => ({
  translatorMock: vi.fn(),
  collectMock: vi.fn(),
  askMock: vi.fn(),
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
vi.mock('@/services/ask/ask', () => ({
  ASK_CONTEXT_CHARS: 500,
  ASK_BOOK_CHARS: 9000,
  askAboutPassage: askMock,
}));
vi.mock('@/store/readerProgressStore', () => ({ getBookProgress: progressMock }));
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: { getState: () => ({ getBookData: bookDataMock }) },
}));

import { AskDialog, setAskDialogVisible } from '@/app/reader/components/AskDialog';

const open = async () => {
  render(<AskDialog />);
  await act(async () =>
    setAskDialogVisible(true, {
      bookKey: 'book-1',
      text: 'Ben lowered his voice.',
      targetLang: 'en',
    }),
  );
};

describe('AskDialog', () => {
  beforeEach(() => {
    translatorMock.mockResolvedValue({ id: 'llm', name: 'My LLM' });
    progressMock.mockReturnValue({ location: 'epubcfi(/6/8)' });
    bookDataMock.mockReturnValue({ book: { title: 'B' }, bookDoc: {} });
    collectMock.mockResolvedValue({ text: 'Anna met Ben.', startsMidway: false });
    askMock.mockResolvedValue('He fears being heard.');
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the selected passage and offers questions to start with', async () => {
    await open();
    expect(screen.getByText(/Ben lowered his voice\./)).toBeTruthy();
    expect(screen.getByText('What does this mean?')).toBeTruthy();
    expect(screen.getByText('Who is this?')).toBeTruthy();
    expect(askMock).not.toHaveBeenCalled();
  });

  it('answers a question using the text read before the page', async () => {
    await open();
    await act(async () => screen.getByText('What does this mean?').click());
    await waitFor(() => expect(screen.getByText('He fears being heard.')).toBeTruthy());
    expect(collectMock).toHaveBeenCalledWith({}, 'epubcfi(/6/8)', 500);
    expect(askMock.mock.calls[0]![1]).toEqual({
      passage: 'Ben lowered his voice.',
      earlier: 'Anna met Ben.',
      history: [],
      question: 'What does this mean?',
      targetLang: 'en',
    });
  });

  it('keeps earlier questions for the next one', async () => {
    await open();
    await act(async () => screen.getByText('What does this mean?').click());
    await waitFor(() => screen.getByText('He fears being heard.'));
    askMock.mockResolvedValue('Because of the guard.');
    fireEvent.change(screen.getByPlaceholderText('Ask about this passage'), {
      target: { value: 'Why?' },
    });
    await act(async () => screen.getByText('Send').click());
    await waitFor(() => screen.getByText('Because of the guard.'));
    expect(askMock.mock.calls[1]![1].history).toEqual([
      { question: 'What does this mean?', answer: 'He fears being heard.' },
    ]);
    expect(askMock.mock.calls[1]![1].question).toBe('Why?');
  });

  it('does not send an empty question', async () => {
    await open();
    await act(async () => screen.getByText('Send').click());
    expect(askMock).not.toHaveBeenCalled();
  });

  it('points to the AI settings when none is set up', async () => {
    translatorMock.mockResolvedValue(undefined);
    await open();
    await act(async () => screen.getByText('What does this mean?').click());
    await waitFor(() => expect(screen.getByText(/Set up an AI in Settings/)).toBeTruthy());
    expect(askMock).not.toHaveBeenCalled();
  });

  it('shows why an answer failed and lets the reader try again', async () => {
    askMock.mockRejectedValueOnce(new Error('bad key'));
    await open();
    await act(async () => screen.getByText('What does this mean?').click());
    await waitFor(() => expect(screen.getByText('Ask failed: bad key')).toBeTruthy());
    askMock.mockResolvedValue('He fears being heard.');
    await act(async () => screen.getByText('What does this mean?').click());
    await waitFor(() => expect(screen.getByText('He fears being heard.')).toBeTruthy());
    expect(askMock.mock.calls[1]![1].history).toEqual([]);
  });

  it('answers about the whole book so far, and keeps the chat with the book', async () => {
    localStorage.clear();
    const openBook = () =>
      act(async () => setAskDialogVisible(true, { bookKey: 'hash-1', text: '' }));
    render(<AskDialog />);
    await openBook();
    await act(async () => screen.getByText('What are the main points so far?').click());
    await waitFor(() => screen.getByText('He fears being heard.'));
    expect(collectMock).toHaveBeenCalledWith({}, 'epubcfi(/6/8)', 9000);
    expect(askMock.mock.calls[0]![1]).toMatchObject({ passage: '' });

    await act(async () => setAskDialogVisible(false));
    await openBook();
    expect(screen.getByText('He fears being heard.')).toBeTruthy();
    await act(async () => screen.getByText('Clear chat').click());
    expect(screen.queryByText('He fears being heard.')).toBeNull();
    expect(screen.getByText('What are the main points so far?')).toBeTruthy();
  });
});
