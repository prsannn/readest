import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import IdeaFigure from '@/app/reader/components/guide/IdeaFigure';

afterEach(cleanup);

describe('IdeaFigure', () => {
  const coloured = (isMain?: boolean) => {
    const bars = [
      { label: 'Germany', value: 68, shown: '68m', isMain },
      { label: 'Russia', value: 150, shown: '150m' },
    ];
    const { container } = render(<IdeaFigure figure={{ kind: 'bars', bars }} />);
    return [...container.querySelectorAll('.guide-bar')].map((bar) =>
      bar.classList.contains('guide-accent-bg'),
    );
  };

  it('colours the bar the idea is about, or else the longest', () => {
    expect(coloured(true)).toEqual([true, false]);
    cleanup();
    expect(coloured()).toEqual([false, true]);
  });
});
