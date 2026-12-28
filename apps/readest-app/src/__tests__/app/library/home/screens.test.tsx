import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CardScreen, { monthDays } from '@/app/library/components/home/CardScreen';
import HomeBar from '@/app/library/components/home/HomeBar';
import LibraryHeading from '@/app/library/components/home/LibraryHeading';
import Moments from '@/app/library/components/home/Moments';
import TodayScreen from '@/app/library/components/home/TodayScreen';
import { DEFAULT_GOALS, goalStreaks } from '@/services/goals/goals';
import { listMarks } from '@/services/goals/marks';
import { toDateKey } from '@/services/statistics/readingStats';
import type { Book } from '@/types/book';

const appService = vi.hoisted(() => ({}));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService }) }));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, number | string>) =>
    key.replace(/{{(\w+)}}/g, (_match, name) => String(options?.[name])),
}));
vi.mock('@/hooks/useMedianPageDurationSecs', () => ({ useMedianPageDurationSecs: () => 60 }));
vi.mock('@/components/BookCover', () => ({ default: () => null }));
vi.mock('@/app/library/components/SettingsMenu', () => ({ default: () => null }));
vi.mock('@/components/stats/ReadingStatsDialog', () => ({ setReadingStatsDialogVisible: vi.fn() }));

const book = (hash: string, extra: Partial<Book> = {}) =>
  ({ hash, title: `Title ${hash}`, author: 'A', format: 'EPUB', updatedAt: 1, ...extra }) as Book;
const reading = book('r', { progress: [30, 90], updatedAt: 5 });
const unread = book('u');
const daily = new Map([[toDateKey(new Date()), 4 * 60]]);
const streaks = goalStreaks(daily, DEFAULT_GOALS);
const noop = () => {};
const top = { onSearch: noop, onImport: noop, onPullLibrary: noop };

beforeEach(() =>
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
    run();
    return 1;
  }),
);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('TodayScreen', () => {
  const handlers = {
    onOpenBook: vi.fn(),
    onShowDetails: vi.fn(),
    onOpenPocket: vi.fn(),
    onOpenCard: vi.fn(),
    onTakeOff: vi.fn(),
    onWay: vi.fn(),
    onReview: vi.fn(),
  };
  const show = (
    note: React.ComponentProps<typeof TodayScreen>['note'] = null,
    offToday: Record<string, number> = {},
    guides: React.ComponentProps<typeof TodayScreen>['guides'] = {},
    review?: React.ComponentProps<typeof TodayScreen>['review'],
  ) =>
    render(
      <TodayScreen
        {...top}
        {...handlers}
        books={[unread, reading]}
        daily={daily}
        goals={DEFAULT_GOALS}
        streaks={streaks}
        note={note}
        offToday={offToday}
        guides={guides}
        review={review}
      />,
    );

  it('names what today still asks for, and reads on in the last book', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      '6 minutes to today’s stamp',
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Title r');
    expect(screen.getByText('33% read')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(handlers.onOpenBook).toHaveBeenCalledWith(reading);
  });

  it('takes a book off the list, or shows its details, from its menu', async () => {
    show();
    const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Book options' }));
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /^Book Details/ }));
    expect(handlers.onShowDetails).toHaveBeenCalledWith(reading);
    expect(screen.queryByRole('menuitem')).toBeNull();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /^Remove from Today/ }));
    expect(screen.queryByRole('menuitem')).toBeNull();
    await waitFor(() => expect(handlers.onTakeOff).toHaveBeenCalledWith(reading));
  });

  it('shows a skimmed book by its ideas, and lets the reader change their mind', () => {
    show(
      null,
      {},
      { r: { way: 'skim', minutes: [5, 70, 20], answers: { 0: { knew: true, at: 1 } } } },
    );
    expect(screen.getByText('Idea 2 of 3')).toBeTruthy();
    expect(screen.getByText('1h 30m left')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Book options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Read it in full' }));
    expect(handlers.onWay).toHaveBeenCalledWith(reading, 'read');
  });

  it('asks about a book gone through some days ago', () => {
    show(null, {}, {}, { hash: 'x', ideas: [1, 0], title: 'On Trade' });
    fireEvent.click(
      screen.getByRole('button', { name: /Still remember\?.*2 questions.*On Trade/ }),
    );
    expect(handlers.onReview).toHaveBeenCalledTimes(1);
  });

  it('leaves out a book taken off', () => {
    show(null, { r: 30 });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Title u');
  });

  it('opens a shelf from its pocket', () => {
    show();
    fireEvent.click(within(screen.getByRole('region', { name: 'Shelves' })).getByText('Unread'));
    expect(handlers.onOpenPocket).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'unread', books: [unread] }),
    );
  });

  it('goes to the old highlight, unless its book is gone', () => {
    const note = { day: '', hash: 'r', cfi: 'cfi', title: 'Title r', text: 'An old line' };
    show(note);
    fireEvent.click(screen.getByText('An old line'));
    expect(handlers.onOpenBook).toHaveBeenCalledWith(reading, 'cfi');
    cleanup();
    show({ ...note, hash: 'gone' });
    expect(screen.queryByText('An old line')).toBeNull();
  });
});

describe('HomeBar', () => {
  it('marks the open screen and changes to another', () => {
    const onChange = vi.fn();
    render(<HomeBar tab='library' onChange={onChange} />);
    expect(screen.getByRole('button', { current: 'page' }).textContent).toBe('Library');
    fireEvent.click(screen.getByRole('button', { name: 'Card' }));
    expect(onChange).toHaveBeenCalledWith('card');
  });
});

describe('LibraryHeading', () => {
  it('offers only the shelves with books, and counts the open one', () => {
    const onFilter = vi.fn();
    render(<LibraryHeading books={[unread, reading]} filter='reading' onFilter={onFilter} />);
    expect(screen.getByText('1 book')).toBeTruthy();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'All',
      'Reading',
      'Unread',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Unread' }));
    expect(onFilter).toHaveBeenCalledWith('unread');
  });
});

describe('monthDays', () => {
  it('starts the month on its weekday, in whole weeks from Monday', () => {
    const december = monthDays(2026, 11);
    expect(december.findIndex(Boolean)).toBe(1);
    expect(december.filter(Boolean)).toHaveLength(31);
    expect(december.length % 7).toBe(0);
    // A month that starts on a Sunday, and one that starts on a Monday.
    expect(monthDays(2026, 10).findIndex(Boolean)).toBe(6);
    expect(monthDays(2026, 5).findIndex(Boolean)).toBe(0);
  });
});

const marks = listMarks({
  daily,
  goals: DEFAULT_GOALS,
  finished: 1,
  highlights: 0,
  readAtNight: false,
  readEarly: false,
});

describe('CardScreen', () => {
  it('shows the rank, the marks and the books of the year, and turns back a month', () => {
    const onShowDetails = vi.fn();
    render(
      <CardScreen
        {...top}
        daily={daily}
        goals={DEFAULT_GOALS}
        streaks={streaks}
        marks={marks}
        finished={[reading]}
        onShowDetails={onShowDetails}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Browser');
    expect(screen.getByText('1 of 12 collected')).toBeTruthy();
    expect(screen.getByText('1 of 12')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Title r' }));
    expect(onShowDetails).toHaveBeenCalledWith(reading);
    const next = screen.getByRole('button', { name: 'Next month' });
    expect(next).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(next).toHaveProperty('disabled', false);
  });
});

describe('Moments', () => {
  it('goes from one thing earned to the next, then ends', () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    render(
      <Moments
        moments={[{ kind: 'finished', book: reading }, { kind: 'stamp' }]}
        marks={marks}
        streak={5}
        finishedThisYear={3}
        yearlyGoal={12}
        card={null}
        onDone={onDone}
      />,
    );
    expect(screen.getByText('Book 3 of 12 this year')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('2 to go for a run of 7')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    // It fades first.
    vi.advanceTimersByTime(300);
    expect(onDone).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
