import { describe, expect, it } from 'vitest';
import {
  answerIdea,
  answerReview,
  dueReviews,
  guessGuideMinutes,
  isGuideDone,
  minutesLeft,
  nextIdea,
  wayOf,
  type BookGuide,
} from '@/services/analysis/guides';

const at = (day: number, hour = 9) => new Date(2027, 0, day, hour).getTime();
const verdict = (way: 'skim' | 'read' | 'unsure') =>
  ({ way, type: 'argument', reason: 'r', chars: 1 }) as BookGuide['verdict'];
const guide = (extra: Partial<BookGuide> = {}): BookGuide => ({ minutes: [5, 10, 20], ...extra });

describe('wayOf', () => {
  it('goes by the reader first, then by the verdict, and reads in full when unsure', () => {
    expect(wayOf({ verdict: verdict('skim') })).toBe('skim');
    expect(wayOf({ verdict: verdict('skim'), way: 'read' })).toBe('read');
    expect(wayOf({ verdict: verdict('unsure') })).toBe('read');
    expect(wayOf(undefined)).toBe('read');
  });
});

describe('going through the ideas', () => {
  it('knows the next one, what is left, and when it is done, in any order', () => {
    let state = guide();
    expect([nextIdea(state), minutesLeft(state)]).toEqual([0, 35]);
    state = answerIdea(state, 1, true, at(1));
    expect([nextIdea(state), minutesLeft(state), isGuideDone(state)]).toEqual([2, 25, false]);
    state = answerIdea(state, 2, true, at(1));
    // Back to the one jumped over.
    expect(nextIdea(state)).toBe(0);
    state = answerIdea(state, 0, false, at(1));
    expect([nextIdea(state), minutesLeft(state), isGuideDone(state)]).toEqual([0, 0, true]);
  });
});

describe('reviews', () => {
  const answered = [0, 1, 2].reduce(
    (state, i) => answerIdea(state, i, i !== 1, at(1, 20)),
    guide(),
  );

  it('come the next day, however late the last answer was, then after 4 days and 2 weeks', () => {
    const due = (state: BookGuide, now: number) => dueReviews({ h: state }, now).length > 0;
    expect(due(answered, at(1, 23))).toBe(false);
    expect(due(answered, at(2, 6))).toBe(true);
    const once = answerReview(answered, { 0: true }, at(2));
    expect(due(once, at(5))).toBe(false);
    expect(due(once, at(6, 5))).toBe(true);
    const twice = answerReview(once, { 0: true }, at(6));
    expect(due(twice, at(19))).toBe(false);
    expect(due(twice, at(20))).toBe(true);
    expect(due(answerReview(twice, { 0: true }, at(20)), at(400))).toBe(false);
  });

  it('ask what was missed first, then what was asked longest ago, three at most', () => {
    const many = [0, 1, 2, 3, 4].reduce(
      (state, i) => answerIdea(state, i, i !== 3, at(1, 10 + i)),
      guide({ minutes: [1, 1, 1, 1, 1] }),
    );
    expect(dueReviews({ h: many }, at(2))).toEqual([{ hash: 'h', ideas: [3, 0, 1] }]);
    const next = answerReview(many, { 3: true, 0: false, 1: true }, at(2));
    expect(dueReviews({ h: next }, at(6))[0]!.ideas).toEqual([0, 2, 4]);
  });

  it('are not asked of a book the reader reads in full, or of an idea not reached', () => {
    expect(dueReviews({ h: { ...answered, way: 'read' } }, at(2))).toEqual([]);
    const one = answerIdea(guide(), 1, true, at(1));
    expect(dueReviews({ h: one }, at(2))).toEqual([{ hash: 'h', ideas: [1] }]);
  });
});

describe('guessGuideMinutes', () => {
  it('is about a fifth of the book, to five minutes, and never over three hours', () => {
    // 4.5 hours, and 40.
    expect(guessGuideMinutes(354_000)).toBe(55);
    expect(guessGuideMinutes(3_120_000)).toBeLessThanOrEqual(180);
  });
});
