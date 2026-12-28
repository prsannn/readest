import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropSheet } from '@/utils/sheetMotion';

const animate = Element.prototype.animate;
let finish: () => void;

beforeEach(() => {
  vi.stubGlobal('innerWidth', 412);
  document.body.innerHTML =
    '<dialog id="sheet" open><div class="dialog-overlay"></div><div class="modal-box"><p>Text</p></div></dialog>';
  Element.prototype.animate = vi.fn(
    () =>
      ({ finished: new Promise<void>((resolve) => (finish = resolve)) }) as unknown as Animation,
  );
});
afterEach(() => {
  Element.prototype.animate = animate;
  document.documentElement.removeAttribute('data-eink');
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const sheet = () => document.getElementById('sheet')!;

describe('dropSheet', () => {
  it('slides a copy away that nothing can reach, and removes it', async () => {
    dropSheet(sheet());
    const copy = document.body.lastElementChild as HTMLElement;
    expect(copy).not.toBe(sheet());
    expect(copy.textContent).toBe('Text');
    expect([copy.id, copy.getAttribute('aria-hidden'), copy.inert]).toEqual(['', 'true', true]);
    finish();
    await vi.waitFor(() => expect(copy.isConnected).toBe(false));
  });

  it('leaves nothing behind on a wide window or e-ink', () => {
    vi.stubGlobal('innerWidth', 900);
    dropSheet(sheet());
    vi.stubGlobal('innerWidth', 412);
    document.documentElement.setAttribute('data-eink', 'true');
    dropSheet(sheet());
    expect(document.querySelectorAll('dialog')).toHaveLength(1);
  });
});
