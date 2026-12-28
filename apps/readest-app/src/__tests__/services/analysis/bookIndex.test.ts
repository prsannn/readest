import { describe, expect, it } from 'vitest';
import { BookIndex } from '@/services/analysis/bookIndex';

const text =
  'He was late. The total claim is $40,000,000,000.108 I believe it is “fully” high enough;12 and a safe maximum figure of Germany’s capacity to pay is $10,000,000,000. It grew from 30 million tons.';
const index = new BookIndex(text);
const found = (quote: string) => {
  const place = index.find(quote);
  return place && text.slice(place.start, place.end);
};

describe('BookIndex.find', () => {
  it('finds a sentence whatever its quotation marks, case or a note number in it', () => {
    expect(found('I believe it is "fully" high enough')).toBe(
      'I believe it is “fully” high enough',
    );
    expect(found('$40,000,000,000. I believe it is')).toBe('$40,000,000,000.108 I believe it is');
    expect(found('fully high enough and a safe maximum figure')).toBe(
      '“fully” high enough;12 and a safe maximum figure',
    );
  });

  it('gives the words of the book for a quotation that leaves some out', () => {
    expect(found('a safe maximum figure ... capacity to pay is $10,000,000,000')).toBe(
      'a safe maximum figure of Germany’s capacity to pay is $10,000,000,000.',
    );
  });

  it('looks only between two places when told to', () => {
    const twice = new BookIndex('He went home at last. Then he went home at last again.');
    expect(twice.find('he went home')).toEqual({ start: 0, end: 12 });
    expect(twice.find('he went home', 5)?.start).toBe(27);
    expect(twice.find('he went home', 5, 20)).toBeUndefined();
  });

  it('does not find what the book does not say, or a scrap of it', () => {
    expect(index.find('a safe minimum figure of Germany’s capacity to pay')).toBeUndefined();
    expect(index.find('He was happy to pay for everything they had asked')).toBeUndefined();
    expect(index.find('was late')).toBeUndefined();
  });
});

describe('BookIndex.hasNumber', () => {
  it('knows a number by its value, in units, millions or billions', () => {
    expect(index.hasNumber(40_000_000_000)).toBe(true);
    expect(index.hasNumber(40)).toBe(true);
    expect(index.hasNumber(30_000_000)).toBe(true);
    expect(index.hasNumber(8000)).toBe(false);
    const old = new BookIndex('He died worth twenty-five million, she worth Nine hundred.');
    expect(old.hasNumber(25)).toBe(true);
    expect(old.hasNumber(9)).toBe(true);
    expect(old.hasNumber(20)).toBe(false);
  });
});
