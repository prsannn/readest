/**
 * How plain a text about a book is, held against the book. An AI told to write
 * plainly still writes in longer and rarer words than the author did; those can
 * be counted, and named to it.
 */
const MIN_LETTERS = 4;
/** A heavy word is this long, and used less often in the whole book. */
const HEAVY_LETTERS = 9;
const HEAVY_USES = 3;
/** Below this share of a text's words in the book, it is in another language. */
const SAME_LANGUAGE = 0.7;
/** This many letters a word above the book's own, on average, is too heavy. */
export const TOO_HEAVY = 0.2;

const wordsOf = (text: string) => text.toLowerCase().match(/\p{L}+/gu) ?? [];
const averageOf = (words: string[]) =>
  words.reduce((sum, word) => sum + word.length, 0) / (words.length || 1);
/** Not the little words, of which every text has as many. */
const isTelling = (word: string) => word.length >= MIN_LETTERS;

export class Plainness {
  private readonly uses = new Map<string, number>();
  private readonly average: number;

  constructor(book: string) {
    const words = wordsOf(book);
    for (const word of words) this.uses.set(word, (this.uses.get(word) ?? 0) + 1);
    this.average = averageOf(words.filter(isTelling));
  }

  /** How many letters longer its words are than the book's; none in another language. */
  weigh(text: string): number | undefined {
    const words = wordsOf(text);
    const known = words.filter((word) => this.uses.has(word));
    if (!words.length || known.length < words.length * SAME_LANGUAGE) return undefined;
    return averageOf(words.filter(isTelling)) - this.average;
  }

  /** The long words in it that are not the author's. */
  heavyWords(text: string): string[] {
    if (this.weigh(text) === undefined) return [];
    return [...new Set(wordsOf(text))].filter(
      (word) => word.length >= HEAVY_LETTERS && (this.uses.get(word) ?? 0) < HEAVY_USES,
    );
  }
}
