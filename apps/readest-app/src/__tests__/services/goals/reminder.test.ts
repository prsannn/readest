import { beforeEach, describe, expect, it, vi } from 'vitest';

const { bridgeMock, state } = vi.hoisted(() => ({
  bridgeMock: vi.fn(),
  state: { settings: {} as Record<string, unknown> },
}));
vi.mock('@/utils/bridge', () => ({ setReadingReminder: bridgeMock }));
vi.mock('@/store/settingsStore', () => ({ useSettingsStore: { getState: () => state } }));

import { parseTime, refreshReminder, timeOf } from '@/services/goals/reminder';

const _ = (key: string, options: Record<string, number | string> = {}) =>
  key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name]));

describe('reminder time', () => {
  it('reads and writes the value of a time field', () => {
    expect(timeOf({ enabled: true, hour: 7, minute: 5 })).toBe('07:05');
    expect(parseTime('07:05')).toEqual({ hour: 7, minute: 5 });
    expect(parseTime('23:59:00')).toEqual({ hour: 23, minute: 59 });
    for (const bad of ['', '7', '24:00', '10:75']) expect(parseTime(bad)).toBeNull();
  });
});

describe('refreshReminder', () => {
  beforeEach(() => {
    bridgeMock.mockReset();
    bridgeMock.mockResolvedValue({ allowed: true });
  });

  it('does nothing while the reminder is off', () => {
    state.settings = {};
    refreshReminder(_);
    state.settings = { readingReminder: { enabled: false, hour: 1, minute: 1 } };
    refreshReminder(_);
    expect(bridgeMock).not.toHaveBeenCalled();
  });

  it('sets it again with the goal of today, never asking, and keeps the day met', () => {
    state.settings = {
      readingReminder: { enabled: true, hour: 21, minute: 15 },
      readingGoals: { daily: [{ from: '', minutes: 25 }], yearlyBooks: 1 },
    };
    refreshReminder(_);
    expect(bridgeMock).toHaveBeenCalledWith({
      enabled: true,
      hour: 21,
      minute: 15,
      title: 'Time to read',
      body: 'Your goal today is 25 minutes.',
      channelName: 'Reading reminder',
      metOn: undefined,
      ask: false,
    });
    refreshReminder(_, '2026-12-27');
    expect(bridgeMock).toHaveBeenLastCalledWith(expect.objectContaining({ metOn: '2026-12-27' }));
  });

  it('survives a phone that refuses', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    bridgeMock.mockRejectedValue(new Error('no'));
    refreshReminder(_);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });
});
