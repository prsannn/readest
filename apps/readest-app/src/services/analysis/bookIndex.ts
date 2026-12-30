/**
 * The text of a book, to look up what an AI says is in it: a sentence it says
 * it copied, or a number it puts in a figure.
 */
const PART = /[\p{L}\p{N}]/u;
/** The number of a note, stuck to the end of a sentence. */
const NOTE = /(?<=\p{L}[.,;:!?”’"')\]]{1,2})\d{1,3}(?=\s|$)/gu;
/** After thousands in groups, a point starts the number of a note, not decimals. */
const NUMBER = /\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?/g;
const WORDS_AT_ENDS = 4;
/** What a quotation may leave out of the passage it is taken from. */
const LEFT_OUT = 60;

/** English numbers in words, as older books print them: "nine million", "twenty-five". */
const NUMBER_WORDS = new Map(
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
    .split(' ')
    .map((word, i) => [word, i + 1] as const),
);
for (const [i, word] of 'twenty thirty forty fifty sixty seventy eighty ninety'
  .split(' ')
  .entries()) {
  NUMBER_WORDS.set(word, (i + 2) * 10);
}
const IN_WORDS = new RegExp(
  `\\b(?:(?:${[...NUMBER_WORDS.keys()].slice(19).join('|')})(?:-(?:${[...NUMBER_WORDS.keys()].slice(0, 9).join('|')}))?|${[...NUMBER_WORDS.keys()].slice(0, 19).join('|')})\\b`,
  'gi',
);
const readWords = (words: string) =>
  words
    .toLowerCase()
    .split('-')
    .reduce((sum, word) => sum + (NUMBER_WORDS.get(word) ?? 0), 0);

/** Below this share of a text's words in the book, it is in another language. */
const SAME_LANGUAGE = 0.7;
/** Names, which don't open a sentence, and numbers. */
const NAME_OR_NUMBER = new RegExp(
  `(?<![.!?:]["”’)]*\\s|^)\\b\\p{Lu}\\p{L}+|${NUMBER.source}`,
  'gu',
);

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const toNumber = (text: string) => Number(text.replace(/,/g, ''));

export class BookIndex {
  /** Letters and digits alone, and where each stands in the text. */
  private readonly letters: string;
  private readonly at: Uint32Array;
  private readonly numbers: Set<number>;
  private readonly words: Set<string>;

  constructor(readonly text: string) {
    const at = new Uint32Array(text.length + 1);
    const letters: string[] = [];
    // Blanked, so every other character keeps its place.
    const source = text.replace(NOTE, (note) => ' '.repeat(note.length));
    let count = 0;
    for (let i = 0; i < source.length; i++) {
      if (!PART.test(source[i]!)) continue;
      const lower = source[i]!.toLowerCase();
      letters.push(lower);
      for (let k = 0; k < lower.length; k++) at[count++] = i;
    }
    this.letters = letters.join('');
    this.at = at.subarray(0, count);
    this.words = new Set(wordsOf(text));
    this.numbers = new Set([
      ...(text.match(NUMBER) ?? []).map(toNumber),
      ...(text.match(IN_WORDS) ?? []).map(readWords),
    ]);
  }

  private place(start: number, end: number) {
    let from = this.at[start]!;
    while (/[$£€¥“‘"'(]/.test(this.text[from - 1] ?? '')) from--;
    let to = this.at[end - 1]! + 1;
    // The mark that ends the sentence belongs to it.
    while (/[.!?”’"')]/.test(this.text[to] ?? '')) to++;
    return { start: from, end: to };
  }

  /** The first letter at or after a place in the text. */
  private letterAt(place: number): number {
    let low = 0;
    let high = this.at.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.at[middle]! < place) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /**
   * Where a sentence stands in the book, or between two places in it, give or
   * take its punctuation or a few words left out.
   */
  find(
    quote: string,
    after = 0,
    before = this.text.length,
  ): { start: number; end: number } | undefined {
    const words = wordsOf(quote);
    if (words.length < 3) return undefined;
    const first = this.letterAt(after);
    const last = this.letterAt(before);
    const whole = words.join('');
    const exact = this.letters.indexOf(whole, first);
    if (exact >= 0 && exact < last) return this.place(exact, exact + whole.length);
    if (words.length < WORDS_AT_ENDS * 2) return undefined;
    const head = words.slice(0, WORDS_AT_ENDS).join('');
    const tail = words.slice(-WORDS_AT_ENDS).join('');
    let from = this.letters.indexOf(head, first);
    for (; from >= 0 && from < last; from = this.letters.indexOf(head, from + 1)) {
      const end = this.letters.indexOf(tail, from + head.length);
      if (end >= 0 && end + tail.length - from <= whole.length + LEFT_OUT) {
        return this.place(from, end + tail.length);
      }
    }
    return undefined;
  }

  /** The names and numbers in a text about the book that the book has nowhere. */
  strangersIn(said: string): string[] {
    const words = wordsOf(said);
    if (words.filter((word) => this.words.has(word)).length < words.length * SAME_LANGUAGE) {
      return [];
    }
    const found = said.match(NAME_OR_NUMBER) ?? [];
    return [...new Set(found)].filter((name) =>
      /^\d/.test(name) ? !this.hasNumber(toNumber(name)) : !this.words.has(name.toLowerCase()),
    );
  }

  /** Whether the book prints a number, in units or in thousands, millions or billions. */
  hasNumber(value: number): boolean {
    return [1, 1e3, 1e6, 1e9].some(
      (unit) =>
        this.numbers.has(Number((value * unit).toPrecision(12))) ||
        this.numbers.has(Number((value / unit).toPrecision(12))),
    );
  }
}
