/**
 * Where in a book the proof of an idea stands, going by the idea's own words:
 * rare ones and numbers count most, and each counts once in a stretch. An AI
 * asked for the pages of an idea often names the opening of a chapter, which
 * only announces what is to come.
 */
const BLOCK = 500;
/** How far apart words are counted as rare or common. */
const CHUNK = 5_000;
/** Words in more of the book than this say nothing of a place. */
const COMMON = 0.6;
const MIN_CHUNKS = 5;
/** Enough of a word to match its other forms. */
const STEM = 7;
const NUMBER_WEIGHT = 3;
const NUMBER = /\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?/g;

const stemsOf = (text: string) =>
  new Set(
    (text.toLowerCase().match(/\p{L}+/gu) ?? [])
      .filter((word) => word.length > 2)
      .map((word) => word.slice(0, STEM)),
  );
const numbersOf = (text: string) =>
  (text.match(NUMBER) ?? []).map((number) => `#${Number(number.replace(/,/g, ''))}`);

export interface Stretch {
  start: number;
  end: number;
}

export class Evidence {
  /** The blocks each word and number stands in, in order. */
  private readonly blocks = new Map<string, number[]>();
  private readonly chunks = new Map<string, number>();
  private readonly chunkCount: number;
  private readonly blockCount: number;

  constructor(private readonly text: string) {
    this.blockCount = Math.ceil(text.length / BLOCK);
    this.chunkCount = Math.ceil(text.length / CHUNK);
    for (let i = 0; i < this.blockCount; i++) {
      const block = text.slice(i * BLOCK, (i + 1) * BLOCK);
      for (const key of new Set([...stemsOf(block), ...numbersOf(block)])) {
        const at = this.blocks.get(key);
        if (at) at.push(i);
        else this.blocks.set(key, [i]);
      }
    }
    for (const [key, at] of this.blocks) {
      this.chunks.set(key, new Set(at.map((i) => Math.floor((i * BLOCK) / CHUNK))).size);
    }
  }

  /** What a word is worth: little when it is common, nothing when it is everywhere. */
  private weightOf(stem: string) {
    const count = this.chunks.get(stem) ?? 0;
    if (this.chunkCount >= MIN_CHUNKS && count / this.chunkCount > COMMON) return 0;
    return Math.log(1 + this.chunkCount / Math.max(1, count));
  }

  /** How much of what a claim says another text says too, from 0 to 1; 1 when it says nothing. */
  covers(claim: string, text: string): number {
    const said = stemsOf(text);
    let total = 0;
    let shared = 0;
    for (const stem of stemsOf(claim)) {
      const weight = this.weightOf(stem);
      total += weight;
      if (said.has(stem)) shared += weight;
    }
    return total ? shared / total : 1;
  }

  of(words: string, numbers: number[]) {
    /** What each word is worth, and the blocks it is in. */
    const signs: { weight: number; at: number[] }[] = [];
    for (const stem of stemsOf(words)) {
      const weight = this.weightOf(stem);
      if (weight) signs.push({ weight, at: this.blocks.get(stem) ?? [] });
    }
    for (const number of numbers) {
      const at = [1, 1e3, 1e6, 1e9].flatMap(
        (unit) => this.blocks.get(`#${Number((number * unit).toPrecision(12))}`) ?? [],
      );
      signs.push({ weight: NUMBER_WEIGHT, at: at.sort((a, b) => a - b) });
    }
    const total = signs.reduce((sum, { weight }) => sum + weight, 0) || 1;

    /** How much of it stands between two places, from 0 to 1. */
    const share = (start: number, end: number) => {
      const from = Math.floor(start / BLOCK);
      const to = Math.floor(Math.max(start, end - 1) / BLOCK);
      return (
        signs.reduce(
          (sum, { weight, at }) => sum + (at.some((i) => i >= from && i <= to) ? weight : 0),
          0,
        ) / total
      );
    };

    /** The stretches of this length that hold most of it, best first, apart from each other. */
    const best = (length: number, count: number): Stretch[] => {
      const size = Math.min(this.blockCount, Math.max(1, Math.round(length / BLOCK)));
      const scores = new Float64Array(this.blockCount - size + 1);
      for (const { weight, at } of signs) {
        let next = 0;
        for (const i of at) {
          const last = Math.min(i, scores.length - 1);
          for (next = Math.max(next, i - size + 1); next <= last; next++) scores[next]! += weight;
        }
      }
      const order = [...scores.keys()].sort((a, b) => scores[b]! - scores[a]! || a - b);
      const found: number[] = [];
      for (const i of order) {
        if (found.length === count) break;
        // Of a run that holds the same, the middle one has it in its middle.
        let last = i;
        while (scores[last + 1] === scores[i]) last++;
        const middle = (i + last) >> 1;
        if (found.every((other) => Math.abs(other - middle) >= size)) found.push(middle);
      }
      return found.map((i) => ({
        start: i * BLOCK,
        end: Math.min(this.text.length, (i + size) * BLOCK),
      }));
    };
    return { share, best };
  }
}
