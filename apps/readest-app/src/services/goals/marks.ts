/** Marks to collect on the reader's card, and the rank that rises with the hours read. */
import { stubTranslation as _ } from '@/utils/misc';
import { goalOn, goalStreaks, type ReadingGoals } from './goals';

export type MarkId =
  | 'first-stamp'
  | 'week'
  | 'month'
  | 'hundred'
  | 'first-book'
  | 'five-books'
  | 'long-sitting'
  | 'ten-hours'
  | 'fifty-hours'
  | 'fifty-highlights'
  | 'night'
  | 'early';

export interface Mark {
  id: MarkId;
  /** Translation keys: the caller translates them. */
  name: string;
  how: string;
  have: number;
  need: number;
  earned: boolean;
}

export interface MarkInput {
  daily: Map<string, number>;
  goals: ReadingGoals;
  /** Books ever finished. */
  finished: number;
  highlights: number;
  readAtNight: boolean;
  readEarly: boolean;
}

const HOUR = 3600;

export const listMarks = (input: MarkInput, today = new Date()): Mark[] => {
  const { daily, goals, finished, highlights } = input;
  const { longest } = goalStreaks(daily, goals, today);
  const stamps = [...daily].filter(([key, seconds]) => seconds >= goalOn(goals, key) * 60).length;
  const hours = [...daily.values()].reduce((sum, seconds) => sum + seconds, 0) / HOUR;
  const longestDay = Math.max(0, ...daily.values()) / 60;
  const mark = (id: MarkId, name: string, how: string, have: number, need: number): Mark => ({
    id,
    name,
    how,
    have: Math.min(need, Math.floor(have)),
    need,
    earned: have >= need,
  });
  return [
    mark('first-stamp', _('First stamp'), _('Meet your goal once'), stamps, 1),
    mark('week', _('One week'), _('A run of 7 days'), longest, 7),
    mark('month', _('One month'), _('A run of 30 days'), longest, 30),
    mark('hundred', _('Hundred'), _('A run of 100 days'), longest, 100),
    mark('first-book', _('The end'), _('Finish a book'), finished, 1),
    mark('five-books', _('Five spines'), _('Finish 5 books'), finished, 5),
    mark('long-sitting', _('Long sitting'), _('Read an hour in a day'), longestDay, 60),
    mark('ten-hours', _('Ten hours'), _('Read 10 hours in all'), hours, 10),
    mark('fifty-hours', _('Fifty hours'), _('Read 50 hours in all'), hours, 50),
    mark('fifty-highlights', _('Underliner'), _('Make 50 highlights'), highlights, 50),
    mark('night', _('Night shift'), _('Read after midnight'), input.readAtNight ? 1 : 0, 1),
    mark('early', _('First light'), _('Read before 7 in the morning'), input.readEarly ? 1 : 0, 1),
  ];
};

/** Rank names, as translation keys, with the hours each one starts at. */
export const RANKS = [
  { name: _('Browser'), hours: 0 },
  { name: _('Borrower'), hours: 2 },
  { name: _('Regular'), hours: 10 },
  { name: _('Bookworm'), hours: 25 },
  { name: _('Scholar'), hours: 60 },
  { name: _('Archivist'), hours: 120 },
  { name: _('Librarian'), hours: 250 },
];

export const rankOf = (seconds: number) => {
  const rank = RANKS.findLastIndex(({ hours }) => seconds >= hours * HOUR);
  const from = RANKS[rank]!.hours * HOUR;
  const to = RANKS[rank + 1] ? RANKS[rank + 1]!.hours * HOUR : null;
  return {
    rank,
    next: to === null ? null : rank + 1,
    secondsToNext: to === null ? 0 : to - seconds,
    share: to === null ? 1 : (seconds - from) / (to - from),
  };
};
