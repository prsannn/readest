/**
 * A cover opening into its book, and closing back to its place on the shelf.
 *
 * It is drawn over the page on its own, outside React: it starts on the frame
 * after the tap, while the reader is still to be mounted and the book to be
 * parsed, and hides both. Everything moves by transform and opacity alone, which
 * the compositor goes on drawing while that work holds up the main thread.
 */
import { useThemeStore } from '@/store/themeStore';
import { resolveThemeIsDarkMode } from '@/utils/ambientLight';
import type { ThemeScope } from '@/styles/themes';

/** A sheet of paper settling: fast at once, then a long soft stop. */
const GLIDE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const OPEN_MS = 560;
const CLOSE_MS = 480;
const FADE_MS = 220;
const POLL_MS = 32;
// A book that takes longer shows its own loading screen or error.
const MAX_WAIT_FOR_BOOK_MS = 12_000;
const MAX_WAIT_FOR_LIBRARY_MS = 1500;
// Its covers are there with it, unless this one is out of sight.
const MAX_WAIT_FOR_COVER_MS = 160;
/** Turned past the edge, the cover's back is hidden. */
const OPENED = -104;

interface FlyingBook {
  hash: string;
  title: string;
  author: string;
}
type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

let flying = false;
let landed: Promise<void> = Promise.resolve();
let isDrawn = false;
let isLibraryShown = false;
/** The cover the open book came from, to close it with. */
let opened: { hash: string; cover: HTMLElement; box: Box; book: FlyingBook } | null = null;

/** Its route change needs no transition of its own. */
export const isBookFlying = () => flying;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const waitUntil = async (ready: () => boolean, ms: number) => {
  for (let left = ms; left > 0 && !ready(); left -= POLL_MS) await wait(POLL_MS);
  return ready();
};

const canFly = () =>
  !flying &&
  typeof document !== 'undefined' &&
  typeof document.body.animate === 'function' &&
  document.documentElement.getAttribute('data-eink') !== 'true' &&
  !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const moveTo = (from: Box, left: number, top: number, scale: number) =>
  `translate(${left - from.left}px, ${top - from.top}px) scale(${scale})`;

/** From its place to the whole screen, its spine on the screen's left edge. */
export const coverToFill = (from: Box, width: number, height: number): string => {
  // A little over, so its rounded corners stay outside.
  const scale = 1.02 * Math.max(width / from.width, height / from.height);
  return moveTo(from, -0.01 * width, (height - from.height * scale) / 2, scale);
};

/** From its place to the middle of the screen, where a closed book can wait. */
export const coverToRest = (from: Box, width: number, height: number): string => {
  const scale = Math.min((width * 0.6) / from.width, (height * 0.5) / from.height);
  return moveTo(from, (width - from.width * scale) / 2, (height - from.height * scale) / 2, scale);
};

/** The largest cover of a book that can be seen. */
export const findCover = (hash: string): HTMLElement | null => {
  let best: HTMLElement | null = null;
  let bestArea = 0;
  for (const el of document.querySelectorAll<HTMLElement>('[data-cover]')) {
    if (el.dataset['cover'] !== hash || el.closest('.book-flight, [data-closed]')) continue;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })) continue;
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const inSight =
      right > width / 2 &&
      left < window.innerWidth - width / 2 &&
      bottom > height / 2 &&
      top < window.innerHeight - height / 2;
    if (inSight && width * height > bestArea) {
      best = el;
      bestArea = width * height;
    }
  }
  return best;
};

export const themeNameOf = (scope: ThemeScope) => {
  const { getScopedTheme, systemIsDarkMode, ambientIsDarkMode } = useThemeStore.getState();
  const { themeMode, themeColor } = getScopedTheme(scope);
  const isDark = resolveThemeIsDarkMode(themeMode, systemIsDarkMode, ambientIsDarkMode);
  return `${themeColor}-${isDark ? 'dark' : 'light'}`;
};

const add = (parent: HTMLElement, className: string, style: Partial<CSSStyleDeclaration> = {}) => {
  const el = document.createElement('div');
  el.className = className;
  Object.assign(el.style, style);
  parent.append(el);
  return el;
};

/** The book over the page, laid out where its cover is so the first frame matches. */
const build = (cover: HTMLElement, box: Box, { title, author }: FlyingBook) => {
  const stage = add(document.body, 'book-flight');
  stage.setAttribute('aria-hidden', 'true');
  const shelf = add(stage, 'book-flight-shelf bg-base-200', { opacity: '0' });
  shelf.dataset['theme'] = themeNameOf('library');
  const book = add(stage, 'book-flight-book', {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  });
  const page = add(book, 'book-flight-page bg-base-100 text-base-content');
  page.dataset['theme'] = themeNameOf('reader');

  // The title page: laid out for the screen, then shrunk with the book.
  const { innerWidth: width, innerHeight: height } = window;
  const scale = 1.02 * Math.max(width / box.width, height / box.height);
  const titlePage = add(page, 'book-flight-title', {
    width: `${width}px`,
    height: `${height}px`,
    top: `${(box.height - height / scale) / 2}px`,
    transform: `scale(${1 / scale})`,
    opacity: '0',
  });
  add(titlePage, 'text-display').textContent = title;
  add(titlePage, 'text-label').textContent = author;

  const shade = add(page, 'book-flight-shade');
  const front = add(book, 'book-flight-cover');
  front.append(cover);
  return { stage, shelf, book, page, titlePage, shade, front, width, height };
};

const swing = (degrees: number, box: Box) =>
  `perspective(${box.width * 4}px) rotateY(${degrees}deg)`;
const hold = { fill: 'both' } as const;

/** Starts at a tap; false when there is nothing to show, and the caller just navigates. */
export const openBookFlight = (book: FlyingBook): boolean => {
  if (!canFly()) return false;
  const source = findCover(book.hash);
  if (!source) return false;
  // Where it is now, also while it still gives way to the finger.
  const box = source.getBoundingClientRect();
  if (!box.width || !box.height) return false;
  const cover = source.cloneNode(true) as HTMLElement;
  cover.removeAttribute('data-cover');
  cover.removeAttribute('style');
  opened = { hash: book.hash, cover, box, book };
  isDrawn = false;
  flying = true;

  const { stage, book: el, titlePage, shade, front, width, height } = build(cover, box, book);
  source.style.visibility = 'hidden';
  const filled = el.animate(
    [{ transform: 'translate(0px, 0px) scale(1)' }, { transform: coverToFill(box, width, height) }],
    { duration: OPEN_MS, easing: GLIDE, ...hold },
  );
  front.animate([{ transform: swing(0, box) }, { transform: swing(OPENED, box) }], {
    duration: OPEN_MS - 60,
    delay: 60,
    easing: 'cubic-bezier(0.4, 0, 0.1, 1)',
    ...hold,
  });
  shade.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: OPEN_MS,
    easing: 'ease-in',
    ...hold,
  });
  // Only a book that takes its time shows its title page.
  titlePage.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: OPEN_MS, ...hold });

  const finish = async () => {
    try {
      await filled.finished;
      const wasOpening = () => window.location.pathname.startsWith('/reader');
      const began = Date.now();
      await waitUntil(
        // Back in the library: the book could not be opened.
        () => isDrawn || (Date.now() - began > 2000 && !wasOpening()),
        MAX_WAIT_FOR_BOOK_MS,
      );
      await stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, ...hold })
        .finished;
    } finally {
      stage.remove();
      source.style.visibility = '';
      flying = false;
    }
  };
  landed = finish().catch((err) => console.warn('Opening animation failed:', err));
  return true;
};

/** Closes the open book over the page; false when it wasn't opened from a cover. */
export const closeBookFlight = (hash: string): boolean => {
  if (!canFly() || opened?.hash !== hash) return false;
  const { cover, box, book } = opened;
  isLibraryShown = false;
  flying = true;

  const { stage, shelf, book: el, page, shade, front, width, height } = build(cover, box, book);
  page.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 110, ...hold });
  shade.animate([{ opacity: 0 }, { opacity: 1 }], { duration: CLOSE_MS, ...hold });
  shelf.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 90, ...hold });
  front.animate([{ transform: swing(OPENED, box) }, { transform: swing(0, box) }], {
    duration: CLOSE_MS,
    easing: 'cubic-bezier(0.3, 0, 0.1, 1)',
    ...hold,
  });
  const resting = el.animate(
    [
      { transform: coverToFill(box, width, height) },
      { transform: coverToRest(box, width, height) },
    ],
    { duration: CLOSE_MS + 160, easing: GLIDE, ...hold },
  );

  const finish = async () => {
    let target = null as HTMLElement | null;
    try {
      // Nearly shut before it heads for the shelf, however fast the library is.
      await wait(CLOSE_MS * 0.55);
      await waitUntil(() => isLibraryShown, MAX_WAIT_FOR_LIBRARY_MS);
      await waitUntil(() => !!(target = findCover(hash)), MAX_WAIT_FOR_COVER_MS);
      // From where it is now, so it never stops on the way.
      const from = getComputedStyle(el).transform;
      const end: Keyframe[] = [{ transform: from }];
      if (target) {
        target.style.visibility = 'hidden';
        const to = target.getBoundingClientRect();
        end.push({ transform: moveTo(box, to.left, to.top, to.width / box.width) });
      } else {
        end.push({ transform: `${from} scale(0.8)`, opacity: 0 });
      }
      resting.cancel();
      shelf.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, ...hold });
      await el.animate(end, { duration: 460, easing: GLIDE, ...hold }).finished;
    } finally {
      if (target) target.style.visibility = '';
      stage.remove();
      flying = false;
    }
  };
  landed = finish().catch((err) => console.warn('Closing animation failed:', err));
  return true;
};

/** Settles once no book is on its way. */
export const whenBookLanded = Object.assign(() => landed, {
  /** The reader has drawn the book's text. */
  drawn: () => {
    isDrawn = true;
  },
  /** The library is mounted and its covers placed. */
  libraryShown: () => {
    isLibraryShown = true;
  },
});
