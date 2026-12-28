/** Menus grow out of the button that opened them, and shrink back into it. */

const SPRING =
  'linear(0, 0.04082, 0.1399, 0.2689, 0.4073, 0.5411, 0.6619, 0.7651, 0.8492, 0.9147, 0.9631, 0.9971, 1.019, 1.032, 1.037, 1.038, 1.036, 1.032, 1.026, 1.021, 1.016, 1.012, 1.008, 1.005, 1.003, 1.001, 1)';

export const canMove = (el: HTMLElement) =>
  typeof el.animate === 'function' &&
  document.documentElement.getAttribute('data-eink') !== 'true' &&
  !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The corner of the menu nearest to its button. */
const originFor = (menu: DOMRect, button: DOMRect) => {
  const x = Math.min(menu.width, Math.max(0, button.left + button.width / 2 - menu.left));
  return `${x}px ${button.top + button.height / 2 < menu.top + menu.height / 2 ? 0 : 100}%`;
};

export const growMenu = (menu: HTMLElement, button: Element | null): Animation | null => {
  if (!canMove(menu)) return null;
  if (button) {
    menu.style.transformOrigin = originFor(
      menu.getBoundingClientRect(),
      button.getBoundingClientRect(),
    );
  }
  menu.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
  return menu.animate([{ scale: 0.72 }, { scale: 1 }], { duration: 380, easing: SPRING });
};

/**
 * React has already dropped the menu, so a still copy of it leaves the screen,
 * from where the menu was measured last.
 */
export const shrinkMenu = (menu: HTMLElement, { left, top, width, height }: DOMRect) => {
  if (!canMove(menu)) return;
  if (!width || !height) return;
  const copy = menu.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  Object.assign(copy.style, {
    position: 'fixed',
    inset: 'auto',
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
    maxWidth: 'none',
    margin: '0',
    transform: 'none',
    transformOrigin: menu.style.transformOrigin,
    zIndex: '60',
    pointerEvents: 'none',
  });
  document.body.append(copy);
  copy
    .animate(
      [
        { opacity: 1, scale: 1 },
        { opacity: 0, scale: 0.86 },
      ],
      { duration: 150, easing: 'ease-in', fill: 'both' },
    )
    .finished.catch(() => {})
    .finally(() => copy.remove());
};
