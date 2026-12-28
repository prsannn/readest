import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  closeBookFlight,
  coverToFill,
  coverToRest,
  findCover,
  isBookFlying,
  openBookFlight,
  whenBookLanded,
} from '@/utils/bookFlight';

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
const at = (transform: string, from: DOMRect, x: number, y: number) => {
  const [, tx, ty, scale] = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(transform)!;
  return [
    from.left + Number(tx) + x * Number(scale),
    from.top + Number(ty) + y * Number(scale),
  ] as const;
};

describe('coverToFill', () => {
  it('covers the whole screen, hinged on its left edge, without distorting the cover', () => {
    for (const [width, height] of [
      [412, 915],
      [1200, 700],
    ] as const) {
      const from = rect(20, 150, 180, 270);
      const transform = coverToFill(from, width, height);
      const [left, top] = at(transform, from, 0, 0);
      const [right, bottom] = at(transform, from, 180, 270);
      expect(left).toBeLessThanOrEqual(0);
      expect(left).toBeGreaterThan(-20);
      expect(top).toBeLessThanOrEqual(0);
      expect(right).toBeGreaterThanOrEqual(width);
      expect(bottom).toBeGreaterThanOrEqual(height);
    }
  });
});

describe('coverToRest', () => {
  it('stands in the middle of the screen', () => {
    const from = rect(20, 150, 180, 270);
    const transform = coverToRest(from, 412, 915);
    const [left, top] = at(transform, from, 0, 0);
    const [right, bottom] = at(transform, from, 180, 270);
    expect(left + right).toBeCloseTo(412);
    expect(top + bottom).toBeCloseTo(915);
  });
});

describe('findCover', () => {
  const add = (hash: string, box: DOMRect, shown = true) => {
    const el = document.createElement('div');
    el.dataset['cover'] = hash;
    el.getBoundingClientRect = () => box;
    el.checkVisibility = () => shown;
    document.body.append(el);
    return el;
  };
  afterEach(() => document.body.replaceChildren());

  it('takes the largest cover of the book in sight', () => {
    add('a', rect(0, 0, 50, 75));
    const large = add('a', rect(0, 100, 180, 270));
    add('a', rect(0, 100, 300, 450), false);
    add('a', rect(0, 5000, 300, 450));
    add('b', rect(0, 100, 300, 450));
    expect(findCover('a')).toBe(large);
    expect(findCover('gone')).toBeNull();
  });
});

describe('a flight', () => {
  const animate = Element.prototype.animate;
  beforeEach(() => {
    document.body.innerHTML = '<div data-cover="a"></div>';
    const cover = document.querySelector<HTMLElement>('[data-cover]')!;
    cover.getBoundingClientRect = () => rect(20, 150, 180, 270);
    cover.checkVisibility = () => true;
    Element.prototype.animate = vi.fn(
      () => ({ finished: Promise.resolve(), cancel: () => {} }) as unknown as Animation,
    );
  });
  afterEach(() => {
    Element.prototype.animate = animate;
    document.documentElement.removeAttribute('data-eink');
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it('does not start on e-ink, or without a cover to start from', () => {
    document.documentElement.setAttribute('data-eink', 'true');
    expect(openBookFlight({ hash: 'a', title: 'A', author: '' })).toBe(false);
    document.documentElement.removeAttribute('data-eink');
    expect(openBookFlight({ hash: 'gone', title: 'A', author: '' })).toBe(false);
    expect(closeBookFlight('never-opened')).toBe(false);
    expect(isBookFlying()).toBe(false);
  });

  it('holds the screen until the book is drawn, then gives it back', async () => {
    vi.useFakeTimers();
    expect(openBookFlight({ hash: 'a', title: 'A', author: '' })).toBe(true);
    expect(isBookFlying()).toBe(true);
    expect(document.querySelector('.book-flight')).toBeTruthy();
    const view = document.createElement('foliate-view');
    document.body.append(view);
    await vi.advanceTimersByTimeAsync(300);
    // Drawn only once the reader says so.
    expect(isBookFlying()).toBe(true);
    whenBookLanded.drawn();
    await vi.advanceTimersByTimeAsync(300);
    expect(isBookFlying()).toBe(false);
    expect(document.querySelector('.book-flight')).toBeNull();
  });

  it('gives the screen back when the book never comes', async () => {
    vi.useFakeTimers();
    openBookFlight({ hash: 'a', title: 'A', author: '' });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(isBookFlying()).toBe(false);
  });

  it('closes a book that was opened, and lands it on its cover', async () => {
    vi.useFakeTimers();
    openBookFlight({ hash: 'a', title: 'A', author: '' });
    whenBookLanded.drawn();
    await vi.advanceTimersByTimeAsync(500);
    const landed = vi.fn();
    expect(closeBookFlight('a')).toBe(true);
    void whenBookLanded().then(landed);
    await vi.advanceTimersByTimeAsync(100);
    expect(landed).not.toHaveBeenCalled();
    whenBookLanded.libraryShown();
    await vi.advanceTimersByTimeAsync(1000);
    expect(landed).toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>('[data-cover]')!.style.visibility).toBe('');
    expect(document.querySelector('.book-flight')).toBeNull();
  });
});
