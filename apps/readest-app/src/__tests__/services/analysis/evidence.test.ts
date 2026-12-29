import { describe, expect, it } from 'vitest';
import { Evidence } from '@/services/analysis/evidence';

const filler = (from: number) =>
  Array.from({ length: 700 }, (_, i) => `the plain word${from + i} was there`).join(' ');
const proof =
  'In 1870 the population of Germany was 40,000,000 and by 1914 it had grown to 68,000,000, fed by imported grain and by coal from the Ruhr mines. ';
const text = `${filler(0)} An opening that names Germany alone. ${filler(1000)} ${proof}${filler(2000)}`;
const at = text.indexOf(proof);
const evidence = new Evidence(text);
const idea =
  'Germany fed a growing population with imported grain, paid for with coal from its mines.';

describe('Evidence', () => {
  it('finds where the words and numbers of an idea stand together', () => {
    const found = evidence.of(idea, [40, 68]);
    const [best] = found.best(3000, 1);
    expect(best!.start).toBeLessThanOrEqual(at);
    expect(best!.end).toBeGreaterThanOrEqual(at + proof.length);
    // Around it, not up to it.
    expect(best!.end - at - proof.length).toBeGreaterThan(500);
    expect(at - best!.start).toBeGreaterThan(500);
    const opening = text.indexOf('An opening');
    expect(found.share(at, at + proof.length)).toBeGreaterThan(0.6);
    expect(found.share(opening, opening + 500)).toBeLessThan(0.3);
  });

  it('gives places that do not overlap, the best first', () => {
    const places = evidence.of(idea, []).best(3000, 3);
    expect(places).toHaveLength(3);
    for (const [i, a] of places.entries()) {
      for (const b of places.slice(i + 1)) {
        expect(a.end <= b.start || b.end <= a.start).toBe(true);
      }
    }
  });

  it('says little of an idea in words the book does not have, as in another language', () => {
    const [best] = evidence
      .of('Die Bevölkerung wuchs dank eingeführtem Getreide', [])
      .best(3000, 1);
    expect(evidence.of('Die Bevölkerung wuchs', []).share(best!.start, best!.end)).toBe(0);
  });

  it('tells whether a claim is made in another text, by its rarer words', () => {
    const claim = 'Germany could feed its population only with imported grain.';
    expect(evidence.covers(claim, idea)).toBeGreaterThan(0.5);
    expect(evidence.covers(claim, 'The word was there, and plain.')).toBeLessThan(0.2);
    expect(evidence.covers('So.', 'Nothing to go by.')).toBe(1);
  });

  it('copes with a text shorter than what is looked for', () => {
    expect(new Evidence('Coal fed them.').of('coal', []).best(3000, 2)).toEqual([
      { start: 0, end: 14 },
    ]);
  });
});
