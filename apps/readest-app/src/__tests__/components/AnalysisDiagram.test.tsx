// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation:
    () =>
    (key: string, options: Record<string, string | number> = {}) =>
      key.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name] ?? '')),
}));

import AnalysisDiagram, {
  edgeOf,
  hasDiagram,
  linkPath,
  placeNodes,
} from '@/app/reader/components/AnalysisDiagram';
import type { AnalysisResult, MapItem } from '@/services/analysis/analysis';

const supports = { strong: 'Strong evidence', mixed: 'Mixed evidence', weak: 'Weak evidence' };
const onGo = vi.fn();
const result = (type: AnalysisResult['type'], map: Partial<MapItem>[], extra = {}) =>
  ({
    type,
    typeReason: '',
    core: 'The thesis.',
    map: map.map((item, i) => ({ title: `Item ${i}`, detail: '', ...item })),
    chapters: [],
    mustRead: [],
    objections: [],
    questions: [],
    ...extra,
  }) as AnalysisResult;
const draw = (value: AnalysisResult) =>
  render(<AnalysisDiagram result={value} supports={supports} onGo={onGo} />);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AnalysisDiagram', () => {
  it('hangs the claims from the thesis and marks the weakest', () => {
    draw(
      result(
        'argument',
        [
          { label: 'Graves', note: 'Tools found', support: 'weak', at: 7 },
          { label: 'Art', note: 'Cave paint', support: 'strong' },
        ],
        { weakest: { text: 'w', item: 0 } },
      ),
    );
    expect(screen.getByText('The thesis.')).toBeTruthy();
    expect(screen.getAllByText('Weakest link')).toHaveLength(1);
    expect(screen.getByText(/Resting on weak evidence: 1 of 2/)).toBeTruthy();
    fireEvent.click(screen.getByText('Graves'));
    expect(onGo).toHaveBeenCalledWith(7);
    // Without a known place there is nothing to tap.
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('connects ideas with an arrow each and spells the links out', () => {
    const { container } = draw(
      result('explanation', [{ label: 'Heat' }, { label: 'Motion' }, { label: 'Work' }], {
        links: [
          { from: 0, to: 1, label: 'causes' },
          { from: 1, to: 2, label: 'does' },
        ],
      }),
    );
    expect(container.querySelectorAll('path[marker-end]')).toHaveLength(2);
    expect(screen.getByText(/Most connected: Motion, with 2 links/)).toBeTruthy();
    expect(container.textContent).toContain('Heat → causes → Motion');
  });

  it('pairs each rule with its situation', () => {
    draw(result('practical', [{ label: 'Wait a day', note: 'you are angry' }]));
    expect(screen.getByText('you are angry')).toBeTruthy();
    expect(screen.getByText('Wait a day')).toBeTruthy();
  });

  it('sets turning points in order with the choice made', () => {
    draw(
      result('narrative', [
        {
          label: 'Luther protests',
          note: 'the Church splits',
          when: '1517',
          options: [
            { text: 'stay silent', chosen: false },
            { text: 'publish', chosen: true },
          ],
        },
      ]),
    );
    expect(screen.getByText('1517')).toBeTruthy();
    expect(screen.getByText('Chosen: publish')).toBeTruthy();
    expect(screen.getByText('stay silent')).toBeTruthy();
  });

  it('knows when a report has nothing to draw', () => {
    expect(hasDiagram(result('argument', [{}]))).toBe(false);
    expect(hasDiagram(result('argument', [{ note: 'n' }]))).toBe(true);
    expect(hasDiagram(result('explanation', [{ note: 'n' }]))).toBe(false);
  });
});

describe('concept map layout', () => {
  it.each([3, 4, 5, 6, 7, 8])('keeps %i ideas inside the picture and apart', (count) => {
    const { height, nodes } = placeNodes(count);
    for (const [i, a] of nodes.entries()) {
      expect(a.x - 52).toBeGreaterThanOrEqual(0);
      expect(a.x + 52).toBeLessThanOrEqual(360);
      expect(a.y - 23).toBeGreaterThanOrEqual(0);
      expect(a.y + 23).toBeLessThanOrEqual(height);
      for (const b of nodes.slice(i + 1)) {
        expect(Math.abs(a.x - b.x) >= 104 || Math.abs(a.y - b.y) >= 46).toBe(true);
      }
    }
  });

  it.each([3, 4, 5, 6, 7, 8])('draws no arrow through another of %i ideas', (count) => {
    const { height, nodes } = placeNodes(count);
    for (const [i, from] of nodes.entries()) {
      for (const [j, to] of nodes.entries()) {
        if (i === j) continue;
        const [x0, y0, x1, y1, x2, y2] = linkPath(from, to, height)
          .match(/-?[\d.]+/g)!
          .map(Number) as [number, number, number, number, number, number];
        for (let t = 0; t <= 1; t += 0.02) {
          const x = (1 - t) ** 2 * x0 + 2 * t * (1 - t) * x1 + t * t * x2;
          const y = (1 - t) ** 2 * y0 + 2 * t * (1 - t) * y1 + t * t * y2;
          for (const [k, node] of nodes.entries()) {
            const inside = Math.abs(node.x - x) < 52 && Math.abs(node.y - y) < 23;
            expect(inside && k !== i && k !== j, `${i}→${j} crosses ${k}`).toBe(false);
          }
        }
      }
    }
  });

  it('starts an arrow at the edge of the box, on the way to the other', () => {
    expect(edgeOf({ x: 0, y: 0 }, { x: 200, y: 0 }).x).toBeCloseTo(58);
    expect(edgeOf({ x: 0, y: 0 }, { x: 0, y: 200 }).y).toBeCloseTo(29);
  });
});
