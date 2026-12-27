// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { saveMock, settings, booksMock } = vi.hoisted(() => ({
  saveMock: vi.fn(),
  settings: {} as Record<string, unknown>,
  booksMock: vi.fn(),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation:
    () =>
    (key: string, options: Record<string, string | number> = {}) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name] ?? '')),
}));
vi.mock('@/context/EnvContext', () => {
  const value = { envConfig: {}, appService: { loadLibraryBooks: booksMock } };
  return { useEnv: () => value };
});
vi.mock('@/helpers/settings', () => ({ saveSysSettings: saveMock }));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: { getState: () => ({ settings }) },
}));
vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: { getState: () => ({ library: [] }) },
}));

import ReadingGoals from '@/components/stats/ReadingGoals';
import { toDateKey } from '@/services/statistics/readingStats';

const today = (minutes: number) => new Map([[toDateKey(new Date()), minutes * 60]]);

describe('ReadingGoals', () => {
  beforeEach(() => {
    booksMock.mockResolvedValue([
      { hash: 'x', readingStatus: 'finished', readingStatusUpdatedAt: Date.now() },
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows what is left today, the streak and the books finished', async () => {
    render(<ReadingGoals daily={today(4)} />);
    expect(screen.getByText('6 min to go today.')).toBeTruthy();
    expect(screen.getByText('0 days, best 0 days')).toBeTruthy();
    await waitFor(() => screen.getByText('1 of 12'));
  });

  it('says when the goal is met', () => {
    render(<ReadingGoals daily={today(12)} />);
    expect(screen.getByText("Today's goal is met.")).toBeTruthy();
    expect(screen.getByText('1 days, best 1 days')).toBeTruthy();
  });

  it('changes and saves the goals', () => {
    render(<ReadingGoals daily={today(12)} />);
    fireEvent.change(screen.getByLabelText('Daily Goal'), { target: { value: '30' } });
    expect(screen.getByText('18 min to go today.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Yearly Goal'), { target: { value: '24' } });
    expect(saveMock).toHaveBeenLastCalledWith(
      {},
      'readingGoals',
      expect.objectContaining({ yearlyBooks: 24 }),
    );
  });

  it('still shows the goals when the library cannot be read', async () => {
    booksMock.mockRejectedValue(new Error('no'));
    render(<ReadingGoals daily={today(4)} />);
    expect(screen.getByText('0 of 12')).toBeTruthy();
  });
});
