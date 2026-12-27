import { describe, expect, it } from 'vitest';
import {
  captureLook,
  lookChanges,
  MAX_LOOKS,
  saveLook,
  type SavedLook,
} from '@/services/looks/looks';
import type { ViewSettings } from '@/types/book';

const view = {
  defaultFontSize: 18,
  lineHeight: 1.6,
  scrolled: false,
  userStylesheet: 'x',
  isEink: true,
} as ViewSettings;
let next = 0;
const id = () => `id-${next++}`;
const look = (name: string): Omit<SavedLook, 'id'> => ({
  name,
  values: captureLook(view),
  themeColor: 'sepia',
});

describe('looks', () => {
  it('keeps the look of the page, and nothing else', () => {
    expect(captureLook(view)).toEqual({ defaultFontSize: 18, lineHeight: 1.6, scrolled: false });
  });

  it('saves under a trimmed name, and overwrites the same name', () => {
    const one = saveLook([], look('  Night '), id)!;
    expect(one[0]!.name).toBe('Night');
    const two = saveLook(one, { ...look('night'), themeColor: 'blue' }, id)!;
    expect(two).toHaveLength(1);
    expect(two[0]).toMatchObject({ id: one[0]!.id, themeColor: 'blue' });
  });

  it('refuses an empty name and more than the most looks', () => {
    expect(saveLook([], look(' '), id)).toBeNull();
    const full = Array.from({ length: MAX_LOOKS }, (_, i) => ({ ...look(`L${i}`), id: id() }));
    expect(saveLook(full, look('one more'), id)).toBeNull();
    expect(saveLook(full, look('L1'), id)).toHaveLength(MAX_LOOKS);
  });

  it('applies only what differs', () => {
    const saved = { ...look('a'), id: 'a' };
    expect(lookChanges(saved, { ...view, lineHeight: 2, scrolled: true })).toEqual([
      ['lineHeight', 1.6],
      ['scrolled', false],
    ]);
    expect(lookChanges(saved, view)).toEqual([]);
  });
});
