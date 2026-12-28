import { beforeEach, describe, expect, it } from 'vitest';
import { recordFrom, savedRecord, saveRecord } from '@/services/goals/record';

const quarterAt = (hour: number) => new Date(2026, 11, 10, hour, 0).getTime() / 900_000;

beforeEach(() => localStorage.clear());

describe('recordFrom', () => {
  it('adds up the day, and notes reading at night and early', () => {
    const record = recordFrom([
      { quarter: quarterAt(1), seconds: 60 },
      { quarter: quarterAt(20), seconds: 300 },
    ]);
    expect(record.daily.get('2026-12-10')).toBe(360);
    expect(record).toMatchObject({ readAtNight: true, readEarly: false });
    expect(recordFrom([{ quarter: quarterAt(6), seconds: 60 }]).readEarly).toBe(true);
    expect(recordFrom([{ quarter: quarterAt(7), seconds: 60 }]).readEarly).toBe(false);
  });
});

describe('savedRecord', () => {
  it('gives back what was saved, and an empty one before that', () => {
    expect(savedRecord().daily.size).toBe(0);
    const record = recordFrom([{ quarter: quarterAt(20), seconds: 300 }]);
    saveRecord(record);
    expect(savedRecord()).toEqual(record);
  });
});
