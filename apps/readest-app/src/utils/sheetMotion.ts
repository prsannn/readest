/**
 * Many sheets are removed the moment they close, so there is nothing left to
 * slide away. A still copy takes the sheet's place for that.
 */
const DROP_MS = 340;

export const dropSheet = (dialog: HTMLElement) => {
  if (
    window.innerWidth >= 640 ||
    document.documentElement.getAttribute('data-eink') === 'true' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return;
  }
  const copy = dialog.cloneNode(true) as HTMLElement;
  const box = copy.querySelector<HTMLElement>('.modal-box');
  if (!box || typeof box.animate !== 'function') return;
  // A sheet let go half way down leaves from there.
  const dragged = dialog.querySelector<HTMLElement>('.modal-box')!;
  const { transform } = getComputedStyle(dragged);
  Object.assign(box.style, { transition: 'none', transform });
  const overlay = copy.querySelector<HTMLElement>('.dialog-overlay');
  const dim = getComputedStyle(dialog.querySelector('.dialog-overlay') ?? dragged).opacity || '1';
  if (overlay) overlay.style.transition = 'none';
  copy.removeAttribute('id');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  // It is there already: no entrance of its own.
  Object.assign(copy.style, { pointerEvents: 'none', transition: 'none' });
  document.body.append(copy);
  // A copy starts scrolled to the top.
  const scrolled = dialog.querySelectorAll('*');
  copy.querySelectorAll('*').forEach((el, i) => {
    const { scrollTop = 0, scrollLeft = 0 } = scrolled[i] ?? {};
    if (scrollTop) el.scrollTop = scrollTop;
    if (scrollLeft) el.scrollLeft = scrollLeft;
  });
  const glide = {
    duration: DROP_MS,
    easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
    fill: 'both',
  } as const;
  overlay?.animate([{ opacity: dim }, { opacity: 0 }], glide);
  box
    .animate([{ translate: '0 0' }, { translate: '0 100%' }], glide)
    .finished.catch(() => {})
    .finally(() => copy.remove());
};
