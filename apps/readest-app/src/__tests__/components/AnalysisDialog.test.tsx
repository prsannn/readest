// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

const { translatorMock, loadMock, analyseMock, runningMock, goToMock, toastMock, cancelMock } =
  vi.hoisted(() => ({
    translatorMock: vi.fn(),
    loadMock: vi.fn(),
    analyseMock: vi.fn(),
    runningMock: vi.fn(),
    goToMock: vi.fn(),
    toastMock: vi.fn(),
    cancelMock: vi.fn(),
  }));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation:
    () =>
    (key: string, options: Record<string, string | number> = {}) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name] ?? '')),
}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: {} }) }));
vi.mock('@/utils/event', () => ({ eventDispatcher: { dispatch: toastMock } }));
vi.mock('@/components/Dialog', () => ({
  default: (p: { id: string; isOpen: boolean; onClose: () => void; children: React.ReactNode }) => (
    <div id={p.id}>
      <button type='button' onClick={p.onClose}>
        close
      </button>
      {p.isOpen ? p.children : null}
    </div>
  ),
}));
vi.mock('@/services/dictionaries/providers/contextProvider', () => ({
  getAITranslator: translatorMock,
}));
vi.mock('@/services/analysis/analysis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/analysis/analysis')>();
  return {
    ...actual,
    loadAnalysis: loadMock,
    analyseBook: analyseMock,
    runningAnalysis: runningMock,
  };
});
vi.mock('@/services/translators/utils', () => ({ resolveTargetLang: () => 'en' }));
const book = { hash: 'h1', format: 'EPUB' };
vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: { getState: () => ({ getBookData: () => ({ book, bookDoc: {} }) }) },
}));
vi.mock('@/store/readerStore', () => ({
  useReaderStore: {
    getState: () => ({ getViewSettings: () => ({}), getView: () => ({ goTo: goToMock }) }),
  },
}));

import { AnalysisDialog, setAnalysisDialogVisible } from '@/app/reader/components/AnalysisDialog';
import type { SavedAnalysis } from '@/services/analysis/analysis';

const saved: SavedAnalysis = {
  result: {
    type: 'argument',
    typeReason: 'It defends one thesis.',
    core: 'Religion began with death.',
    map: [
      {
        title: 'Burial implies belief',
        detail: 'Graves.',
        support: 'weak',
        at: 2,
        label: 'Burial',
        note: 'Tools in graves',
      },
    ],
    weakest: { text: 'Burial is read as belief.', at: 2 },
    chapters: [{ title: 'One', at: 1, point: 'The start.', rating: 'must', reason: 'Dense.' }],
    mustRead: [{ from: 2, to: 2, why: 'The core case.' }],
    objections: ['Goods may show status.'],
    questions: [{ question: 'Why?', answer: 'Because of graves.' }],
  },
  marks: [
    { cfi: 'cfi-1', start: 0, section: 0 },
    { cfi: 'cfi-2', start: 5000, section: 6 },
  ],
  chars: 10_000,
  createdAt: 1,
};

const open = async () => {
  render(<AnalysisDialog />);
  await act(async () => setAnalysisDialogVisible(true, 'h1-key'));
};
const click = (name: string | RegExp) =>
  act(async () => screen.getAllByRole('button', { name })[0]!.click());

describe('AnalysisDialog', () => {
  beforeEach(() => {
    book.format = 'EPUB';
    translatorMock.mockResolvedValue({ id: 'llm' });
    loadMock.mockResolvedValue(null);
    runningMock.mockReturnValue(undefined);
    analyseMock.mockResolvedValue(saved);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('warns about spoilers and waits for the reader to start', async () => {
    await open();
    expect(screen.getByText(/gives away what comes later/)).toBeTruthy();
    expect(analyseMock).not.toHaveBeenCalled();
    await click('Analyse this book');
    await waitFor(() => screen.getByText('Religion began with death.'));
    expect(analyseMock.mock.calls[0]![0]).toMatchObject({ book, targetLang: 'en' });
  });

  it('shows a saved report without asking the AI', async () => {
    loadMock.mockResolvedValue(saved);
    await open();
    await waitFor(() => screen.getByText('Burial implies belief'));
    for (const part of ['Weak evidence', 'The core case.', 'The start.', 'Must read', 'Why?']) {
      expect(screen.getAllByText(part).length).toBeGreaterThan(0);
    }
    expect(analyseMock).not.toHaveBeenCalled();
  });

  it('jumps to a place and closes', async () => {
    loadMock.mockResolvedValue(saved);
    await open();
    await waitFor(() => screen.getByText('Burial implies belief'));
    await click('Go to 50%');
    expect(goToMock).toHaveBeenCalledWith('cfi-2');
    expect(screen.queryByText('Burial implies belief')).toBeNull();
  });

  it('shows page numbers for a PDF', async () => {
    book.format = 'PDF';
    loadMock.mockResolvedValue(saved);
    await open();
    await waitFor(() => screen.getAllByRole('button', { name: 'Go to page 7' }));
  });

  it('explains why a novel gets no map', async () => {
    loadMock.mockResolvedValue({
      ...saved,
      result: { ...saved.result, type: 'fiction', typeReason: 'A novel.' },
    });
    await open();
    await waitFor(() => screen.getByText('A novel.'));
    expect(screen.queryByText('Burial implies belief')).toBeNull();
  });

  it('shows why it failed and can try again', async () => {
    analyseMock.mockRejectedValueOnce(new Error('busy'));
    await open();
    await click('Analyse this book');
    await waitFor(() => screen.getByText('Analysis failed: busy'));
    await click('Try again');
    await waitFor(() => screen.getByText('Religion began with death.'));
  });

  it('points to the settings without an AI', async () => {
    translatorMock.mockResolvedValue(undefined);
    await open();
    await click('Analyse this book');
    await waitFor(() => screen.getByText(/Set up an AI in Settings/));
  });

  it('carries on when closed, and says when it is ready', async () => {
    let finish!: (value: SavedAnalysis) => void;
    analyseMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await open();
    await click('Analyse this book');
    await click('close');
    expect(cancelMock).not.toHaveBeenCalled();
    await act(async () => finish(saved));
    expect(toastMock).toHaveBeenCalledWith(
      'toast',
      expect.objectContaining({ message: 'Your book analysis is ready.' }),
    );
  });

  it('rejoins a run in progress, and can cancel it', async () => {
    let fail!: (err: unknown) => void;
    const promise = new Promise<SavedAnalysis>((_resolve, reject) => (fail = reject));
    runningMock.mockReturnValue({ promise, cancel: cancelMock });
    await open();
    await waitFor(() => screen.getByText(/Reading the whole book/));
    await click('Cancel');
    expect(cancelMock).toHaveBeenCalled();
    await act(async () => fail(new DOMException('Cancelled', 'AbortError')));
    expect(screen.getByRole('button', { name: 'Analyse this book' })).toBeTruthy();
  });

  it('draws the diagram, and says how to get one for an older report', async () => {
    loadMock.mockResolvedValue(saved);
    await open();
    await waitFor(() => screen.getByText('Tools in graves'));
    expect(screen.getByText('Because of graves.')).toBeTruthy();
    await act(async () => screen.getByText('Tools in graves').click());
    expect(goToMock).toHaveBeenCalledWith('cfi-2');
    cleanup();
    const [{ label: _label, note: _note, ...old }] = saved.result.map as [
      (typeof saved.result.map)[0],
    ];
    loadMock.mockResolvedValue({ ...saved, result: { ...saved.result, map: [old] } });
    await open();
    await waitFor(() => screen.getByText(/made before diagrams/));
  });
});
