import { beforeEach, describe, expect, it } from 'vitest';
import { takeMoments, type MomentInput } from '@/services/goals/moments';
import type { Book } from '@/types/book';

const today = '2026-12-10';
const input = (extra: Partial<MomentInput> = {}): MomentInput => ({
  today,
  stamped: false,
  marks: [],
  finished: [],
  ...extra,
});
const book = (hash: string) => ({ hash, title: hash }) as Book;

beforeEach(() => localStorage.clear());

describe('takeMoments', () => {
  it('stays quiet about what was earned before it first ran', () => {
    expect(takeMoments(input({ marks: ['week'], finished: [book('a')] }))).toEqual([]);
    expect(takeMoments(input({ marks: ['week'], finished: [book('a')] }))).toEqual([]);
  });

  it("shows today's stamp once, also on the first run", () => {
    expect(takeMoments(input({ stamped: true }))).toEqual([{ kind: 'stamp' }]);
    expect(takeMoments(input({ stamped: true }))).toEqual([]);
    expect(takeMoments(input({ stamped: true, today: '2026-12-11' }))).toEqual([{ kind: 'stamp' }]);
  });

  it('shows a finished book first, then the stamp, then new marks', () => {
    takeMoments(input());
    const a = book('a');
    expect(takeMoments(input({ stamped: true, marks: ['first-stamp'], finished: [a] }))).toEqual([
      { kind: 'finished', book: a },
      { kind: 'stamp' },
      { kind: 'mark', id: 'first-stamp' },
    ]);
    expect(takeMoments(input({ stamped: true, marks: ['first-stamp'], finished: [a] }))).toEqual(
      [],
    );
  });

  it('shows a book finished twice once', () => {
    takeMoments(input());
    expect(takeMoments(input({ finished: [book('a')] }))).toHaveLength(1);
    takeMoments(input());
    expect(takeMoments(input({ finished: [book('a')] }))).toEqual([]);
  });

  it('shows nothing when it cannot remember what it showed', () => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new Error('denied');
    };
    try {
      expect(takeMoments(input({ stamped: true }))).toEqual([]);
    } finally {
      Storage.prototype.getItem = get;
    }
  });
});
