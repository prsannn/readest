// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { explainMock, translatorMock, dispatchMock } = vi.hoisted(() => ({
  explainMock: vi.fn(),
  translatorMock: vi.fn(),
  dispatchMock: vi.fn(),
}));

vi.mock('@/services/explain/explain', () => ({ explainInContext: explainMock }));
vi.mock('@/services/dictionaries/providers/contextProvider', () => ({
  getAITranslator: translatorMock,
  isAICallsUsedUp: () => false,
}));
vi.mock('@/utils/event', () => ({ eventDispatcher: { dispatch: dispatchMock } }));
vi.mock('@/i18n/i18n', () => ({
  default: {
    t: (key: string, options: Record<string, string> = {}) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => options[name] ?? ''),
  },
}));

import {
  explainProvider,
  EXPLAIN_NOTE_PREFIX,
} from '@/services/dictionaries/providers/explainProvider';
import type { DictionaryLookupContext } from '@/services/dictionaries/types';

const translator = { id: 'llm', name: 'My LLM' };

const makeCtx = (container: HTMLElement): DictionaryLookupContext =>
  ({
    container,
    signal: new AbortController().signal,
    selection: { before: 'He walked to the', after: 'SECRET', bookKey: 'book-1', targetLang: 'en' },
    onUpdate: vi.fn(),
  }) as unknown as DictionaryLookupContext;

const button = (container: HTMLElement, label: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === label)!;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('explainProvider', () => {
  beforeEach(() => {
    explainMock.mockReset();
    translatorMock.mockReset();
    dispatchMock.mockReset();
    translatorMock.mockResolvedValue(translator);
    explainMock.mockResolvedValue('It means a long walk.');
  });

  it('is unsupported without an AI to ask', async () => {
    translatorMock.mockResolvedValue(undefined);
    const outcome = await explainProvider.lookup('mile', makeCtx(document.createElement('div')));
    expect(outcome).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('shows the explanation and sends only the selection and the text before it', async () => {
    const container = document.createElement('div');
    const outcome = await explainProvider.lookup('mile', makeCtx(container));
    expect(outcome.ok).toBe(true);
    expect(container.querySelector('p')!.textContent).toBe('It means a long walk.');
    const [, input] = explainMock.mock.calls[0]!;
    expect(input).toEqual({
      text: 'mile',
      before: 'He walked to the',
      targetLang: 'en',
      level: 'simple',
    });
  });

  it('adds the explanation as a note on the book it was asked in', async () => {
    const container = document.createElement('div');
    await explainProvider.lookup('mile', makeCtx(container));
    button(container, 'Add as note').click();
    expect(dispatchMock).toHaveBeenCalledWith('explain-add-note', {
      bookKey: 'book-1',
      text: `${EXPLAIN_NOTE_PREFIX}It means a long walk.`,
    });
    expect(button(container, 'Added').disabled).toBe(true);
  });

  it('asks again at the simpler and more detailed levels', async () => {
    const container = document.createElement('div');
    await explainProvider.lookup('mile', makeCtx(container));
    explainMock.mockResolvedValue('A long way.');
    button(container, 'Simpler').click();
    await settle();
    expect(explainMock.mock.calls[1]![1].level).toBe('simpler');
    expect(container.querySelector('p')!.textContent).toBe('A long way.');
    button(container, 'More detail').click();
    await settle();
    expect(explainMock.mock.calls[2]![1].level).toBe('detail');
  });

  it('shows a failure and keeps the buttons usable for another try', async () => {
    explainMock.mockRejectedValue(new Error('bad key'));
    const container = document.createElement('div');
    await explainProvider.lookup('mile', makeCtx(container));
    expect(container.querySelector('p')!.textContent).toBe('Explain failed: bad key');
    expect(button(container, 'Simpler').disabled).toBe(false);
  });
});
