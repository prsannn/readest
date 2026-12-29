import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {} }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, number | string>) =>
    key.replace(/{{(\w+)}}/g, (_match, name) => String(options?.[name])),
}));
vi.mock('@/utils/access', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isCustomTranslatorAllowed: () => true,
}));
vi.mock('@/components/Dialog', () => ({
  default: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div role='dialog'>{children}</div> : null,
}));

import AIMeter from '@/app/library/components/home/AIMeter';
import { noteResponse, useAIUsageStore } from '@/store/aiUsageStore';
import { useCustomTranslatorStore } from '@/store/customTranslatorStore';
import type { CustomTranslator } from '@/types/translation';

const translator = {
  id: 't',
  type: 'openai-compatible',
  name: 'Gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  apiKey: 'k',
  model: 'gemini-3.8-flash',
  addedAt: 0,
  updatedAt: 0,
} as CustomTranslator;
const save = vi.fn(async () => {});

beforeEach(() => {
  save.mockClear();
  useAIUsageStore.setState({ usage: { day: '', used: {}, limits: {}, trouble: {} } });
  useCustomTranslatorStore.setState({
    loaded: true,
    translators: [translator],
    saveCustomTranslators: save,
  });
});
afterEach(cleanup);

describe('AIMeter', () => {
  const meter = () => screen.getByRole('button', { name: /^AI/ });

  it('shows what is left today', async () => {
    for (let i = 0; i < 6; i++) await noteResponse(translator, new Response('{}'));
    render(<AIMeter />);
    expect(meter().textContent).toBe('3.8 Flash14 left');
    expect(meter().querySelectorAll('[data-left]')).toHaveLength(14);
  });

  it('changes the model from its sheet', () => {
    render(<AIMeter />);
    fireEvent.click(meter());
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect(screen.getByRole('radio', { checked: true }).textContent).toContain('3.8 Flash');
    fireEvent.click(screen.getByRole('radio', { name: /^3\.5 Flash-Lite/ }));
    expect(useCustomTranslatorStore.getState().translators[0]!.model).toBe('gemini-3.5-flash-lite');
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('radio', { checked: true }).textContent).toContain('3.5 Flash-Lite');
  });

  it('says when a model was busy, as it has requests left all the same', async () => {
    await noteResponse(translator, new Response('', { status: 503 }));
    render(<AIMeter />);
    fireEvent.click(meter());
    const [first, second] = screen.getAllByRole('radio');
    expect(first!.textContent).toContain('20 of 20 left');
    expect(first!.textContent).toMatch(/Busy when last asked, at \d/);
    expect(second!.textContent).not.toContain('Busy');
  });

  it('keeps a chosen model that is not among the known ones', () => {
    useCustomTranslatorStore.setState({ translators: [{ ...translator, model: 'gemini-9-pro' }] });
    render(<AIMeter />);
    expect(meter().textContent).toBe('9 Pro');
    fireEvent.click(meter());
    expect(screen.getAllByRole('radio')).toHaveLength(5);
  });

  it('is not there without Gemini', () => {
    useCustomTranslatorStore.setState({ translators: [{ ...translator, baseUrl: 'http://x/v1' }] });
    expect(render(<AIMeter />).container.innerHTML).toBe('');
    cleanup();
    useCustomTranslatorStore.setState({ translators: [] });
    expect(render(<AIMeter />).container.innerHTML).toBe('');
  });
});
