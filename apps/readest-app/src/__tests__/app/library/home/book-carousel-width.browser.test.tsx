import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import '@/styles/globals.css';

vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ envConfig: {}, appService: null }) }));
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (key: string) => key }));
vi.mock('@/hooks/useMedianPageDurationSecs', () => ({ useMedianPageDurationSecs: () => null }));
vi.mock('@/app/library/components/home/BoundBook', () => ({ default: () => <span>cover</span> }));
vi.mock('@/app/library/components/home/CoverGlow', () => ({ default: () => null }));

import BookCarousel from '@/app/library/components/home/BookCarousel';
import type { Book } from '@/types/book';

beforeEach(() => page.viewport(360, 792));
afterEach(cleanup);

it('keeps the options of a book on the screen beside one with a very long author line', () => {
  const book = (hash: string, author: string) =>
    ({ hash, title: hash, author, progress: [11, 100] }) as unknown as Book;
  const noop = vi.fn();
  render(
    <BookCarousel
      books={[
        book('Supremacy', 'P. Olson'),
        book('Essays', 'Someone With A Long Name, '.repeat(9)),
      ]}
      onOpen={noop}
      onDetails={noop}
      onTakeOff={noop}
      onWay={noop}
    />,
  );
  const [button] = screen.getAllByRole('button', { name: 'Book options' });
  expect(button!.getBoundingClientRect().right).toBeLessThanOrEqual(360 - 16);
});
