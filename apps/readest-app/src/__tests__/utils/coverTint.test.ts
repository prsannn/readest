import { describe, expect, it, vi } from 'vitest';
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({}) }));
import { tintFrom, tintStyle } from '@/utils/coverTint';

const cover = (...areas: [number, [number, number, number]][]) =>
  areas.flatMap(([count, rgb]) => Array.from({ length: count }, () => [...rgb, 255]).flat());

describe('tintFrom', () => {
  it('takes the main colour, and another set against it', () => {
    const { panel, accent } = tintFrom(cover([80, [31, 74, 67]], [15, [224, 171, 69]]));
    expect(panel).toBeCloseTo(172.5);
    expect(accent).toBeCloseTo(37.5);
  });
  it('stays with one colour when there is no other, and with none on a grey cover', () => {
    const one = tintFrom(cover([100, [30, 60, 160]]));
    expect(one.accent).toBe(one.panel);
    expect(tintFrom(cover([50, [20, 20, 20]], [50, [240, 240, 238]]))).toEqual({
      panel: null,
      accent: null,
    });
  });
});

describe('tintStyle', () => {
  it('has a dark panel for any cover', () => {
    const style = tintStyle({ panel: 60, accent: null }) as Record<string, string>;
    expect(style['--guide-panel']).toBe('hsl(60 40% 20%)');
    expect(style['--guide-accent-dark']).toBe('hsl(40 17% 68%)');
  });
});
