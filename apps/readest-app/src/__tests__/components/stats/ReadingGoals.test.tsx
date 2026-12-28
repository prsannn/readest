// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const { saveMock, settings, booksMock, bridgeMock, service } = vi.hoisted(() => ({
  bridgeMock: vi.fn(),
  service: { isAndroidApp: false } as Record<string, unknown>,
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
  const value = { envConfig: {}, appService: service };
  return { useEnv: () => value };
});
vi.mock('@/utils/bridge', () => ({ setReadingReminder: bridgeMock }));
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
    service['isAndroidApp'] = false;
    service['loadLibraryBooks'] = booksMock;
    delete settings['readingReminder'];
    bridgeMock.mockResolvedValue({ allowed: true });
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

  it('offers the reminder only on Android', () => {
    render(<ReadingGoals daily={today(4)} />);
    expect(screen.queryByText('Daily Reminder')).toBeNull();
  });

  it('turns the reminder on, asking for permission, and changes its time', async () => {
    service['isAndroidApp'] = true;
    render(<ReadingGoals daily={today(4)} />);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(bridgeMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, hour: 20, minute: 0, metOn: '', ask: true }),
    );
    fireEvent.change(await screen.findByLabelText('Reminder Time'), { target: { value: '07:30' } });
    expect(bridgeMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, hour: 7, minute: 30, ask: false }),
    );
    expect(saveMock).toHaveBeenLastCalledWith({}, 'readingReminder', {
      enabled: true,
      hour: 7,
      minute: 30,
    });
  });

  it('says so when notifications are not allowed', async () => {
    service['isAndroidApp'] = true;
    bridgeMock.mockResolvedValue({ allowed: false });
    render(<ReadingGoals daily={today(4)} />);
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => screen.getByText(/Notifications are off for this app/));
  });

  it('keeps the reminder in step with a changed goal', () => {
    service['isAndroidApp'] = true;
    settings['readingReminder'] = { enabled: true, hour: 20, minute: 0 };
    render(<ReadingGoals daily={today(12)} />);
    fireEvent.change(screen.getByLabelText('Daily Goal'), { target: { value: '5' } });
    expect(bridgeMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: 'Your goal today is 5 minutes.',
        metOn: toDateKey(new Date()),
      }),
    );
    fireEvent.change(screen.getByLabelText('Daily Goal'), { target: { value: '30' } });
    expect(bridgeMock).toHaveBeenLastCalledWith(expect.objectContaining({ metOn: '' }));
  });
});
