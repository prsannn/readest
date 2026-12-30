import * as CFI from 'foliate-js/epubcfi.js';
import type { BookDoc, SectionItem } from '@/libs/document';
import { XCFI } from '@/utils/xcfi';

const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'rt', 'rp', 'head']);
// Text on either side of these is not one word.
const INLINE = new Set(
  'a abbr b bdi bdo big cite code data del dfn em font i ins kbd mark q rb rtc ruby s samp small span strike strong sub sup time tt u var wbr'.split(
    ' ',
  ),
);

interface TextNode {
  node: Text;
  /** Where its text starts in the section's. */
  start: number;
  /** Its leading white space was dropped, as the text before it ends in some. */
  trimmed: boolean;
}

/** A section's text with its white space collapsed, and the way back into its document. */
class SectionText {
  readonly text: string;
  /** Where its paragraphs and headings start. */
  readonly blocks: number[] = [];
  private readonly nodes: TextNode[] = [];

  constructor(
    private readonly doc: Document,
    private readonly baseCfi: string,
  ) {
    const parts: string[] = [];
    let length = 0;
    // Whether the text so far ends in white space, so more of it adds none.
    let space = true;
    let isNewBlock = true;
    const breakWord = () => {
      if (space) return;
      parts.push(' ');
      length++;
      space = true;
    };
    const walk = (parent: Node) => {
      for (let node = parent.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
          const { data } = node as Text;
          let text = data.replace(/\s+/g, ' ');
          const trimmed = space && text[0] === ' ';
          if (trimmed) text = text.slice(1);
          if (!text) continue;
          this.nodes.push({ node: node as Text, start: length, trimmed });
          if (isNewBlock && text !== ' ') {
            this.blocks.push(length);
            isNewBlock = false;
          }
          parts.push(text);
          length += text.length;
          space = text[text.length - 1] === ' ';
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          const { localName, classList } = node as Element;
          if (SKIPPED.has(localName) || classList.contains('cfi-inert')) continue;
          const inline = INLINE.has(localName);
          if (!inline) breakWord();
          isNewBlock ||= !inline && localName !== 'br';
          walk(node);
          if (!inline) breakWord();
          isNewBlock ||= !inline && localName !== 'br';
        }
      }
    };
    walk(doc.body ?? doc.documentElement);
    this.text = parts.join('');
  }

  private nodeAt(offset: number): TextNode {
    let low = 0;
    let high = this.nodes.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.nodes[middle]!.start <= offset) low = middle;
      else high = middle - 1;
    }
    return this.nodes[low]!;
  }

  /** Its node, and where in the node's own text, of the character at `offset`. */
  private pointAt(offset: number): [Text, number] {
    const { node, start, trimmed } = this.nodeAt(offset);
    const { data } = node;
    // Walk the node's own white space back in.
    let raw = trimmed ? data.search(/\S|$/) : 0;
    for (let left = offset - start; left > 0 && raw < data.length; left--) {
      if (/\s/.test(data[raw]!)) while (/\s/.test(data[raw + 1] ?? '')) raw++;
      raw++;
    }
    return [node, raw];
  }

  /** The CFI of the character at `offset`, or of the text from there to `end`. */
  cfiAt(offset: number, end?: number): string {
    const range = this.doc.createRange();
    range.setStart(...this.pointAt(offset));
    if (end !== undefined && end > offset) {
      const [node, raw] = this.pointAt(Math.min(end, this.text.length) - 1);
      range.setEnd(node, Math.min(raw + 1, node.length));
    }
    return CFI.joinIndir(this.baseCfi, CFI.fromRange(range));
  }

  /** Where the page at `location`, in this section, starts in its text. */
  offsetOf(location: string): number {
    const parts = CFI.parse(location);
    (parts.parent ?? parts).shift();
    const page = CFI.toRange(this.doc, parts);
    if (!page) return 0;
    let low = 0;
    let high = this.nodes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const { node } = this.nodes[middle]!;
      const before = page.comparePoint(node, node.length) < 0;
      if (before) low = middle + 1;
      else high = middle;
    }
    const found = this.nodes[low];
    if (!found) return this.text.length;
    if (found.node !== page.startContainer) return found.start;
    const read = found.node.data.slice(0, page.startOffset).replace(/\s+/g, ' ');
    return found.start + Math.max(0, read.length - (found.trimmed ? 1 : 0));
  }
}

/** Whether a section is read: in reading order, and with text, which a comic's pages lack. */
const hasText = ({ linear, createDocument }: SectionItem) => linear !== 'no' && !!createDocument;

interface Landmarks {
  landmarks?: readonly { href?: string; type?: readonly string[] }[] | null;
  resolveHref?(href: string): { index: number } | null | Promise<{ index: number } | null>;
}
// Landmarks of what isn't the story, and of where it starts (EPUB 3 and EPUB 2).
const ASIDES = new Set([
  'cover',
  'titlepage',
  'title-page',
  'toc',
  'copyright-page',
  'colophon',
  'endnotes',
  'footnotes',
  'notes',
  'rearnotes',
  'bibliography',
  'index',
]);
const BODY = new Set(['bodymatter', 'text']);

const storyOf = new WeakMap<BookDoc, Promise<(index: number) => boolean>>();

/**
 * Whether a section is part of the story: a title page would be a name's first
 * mention, and a table of contents tells what is to come.
 */
export const readsStory = (bookDoc: BookDoc): Promise<(index: number) => boolean> => {
  let story = storyOf.get(bookDoc);
  if (!story) {
    story = (async () => {
      const { landmarks, resolveHref } = bookDoc as BookDoc & Landmarks;
      const asides = new Set<number>();
      // Where the story starts, which a title page may share.
      const bodies = new Set<number>();
      let body: number | undefined;
      for (const { href, type = [] } of landmarks ?? []) {
        const isBody = type.some((t) => BODY.has(t));
        if (!href || !(isBody || type.some((t) => ASIDES.has(t)))) continue;
        // A malformed href throws at once (decodeURI).
        const index = await Promise.resolve()
          .then(() => resolveHref?.call(bookDoc, href))
          .then((found) => found?.index)
          .catch(() => undefined);
        if (index === undefined || index < 0) continue;
        if (!isBody) asides.add(index);
        else {
          bodies.add(index);
          if (body === undefined || index < body) body = index;
        }
      }
      const start = body ?? 0;
      const isStory = (index: number) =>
        index >= start &&
        (bodies.has(index) || !asides.has(index)) &&
        hasText(bookDoc.sections[index]!);
      // A book in one file may have no landmark of where its story starts.
      if (!bookDoc.sections.some((_, index) => isStory(index))) {
        return (index) => hasText(bookDoc.sections[index]!);
      }
      return isStory;
    })();
    storyOf.set(bookDoc, story);
  }
  return story;
};

// The section being read is asked for again on every page turn.
let last: { bookDoc: BookDoc; index: number; section: SectionText } | null = null;

export const loadSection = async (bookDoc: BookDoc, index: number): Promise<SectionText> => {
  if (last?.bookDoc === bookDoc && last.index === index) return last.section;
  const { cfi, createDocument } = bookDoc.sections[index]!;
  const section = new SectionText(
    await createDocument.call(bookDoc.sections[index]),
    cfi ?? CFI.fake.fromIndex(index),
  );
  last = { bookDoc, index, section };
  return section;
};

/** An introduction is at least this long, in paragraphs; a list of contents is in short lines. */
const MIN_FRONT_CHARS = 3_000;
const MIN_FRONT_BLOCK_CHARS = 120;
const isProse = ({ text, blocks }: SectionText) =>
  text.length >= MIN_FRONT_CHARS && text.length / blocks.length >= MIN_FRONT_BLOCK_CHARS;

/** What stands after the last chapter; few books declare it. */
const AFTER_TITLE =
  /^(?:(?:select(?:ed)? |general )?(?:bibliography|index)|references|works cited|further reading|sources|(?:end ?)?notes)$/i;
/** An index is in many lines that end without a full stop, in any language. */
const MIN_LIST_LINES = 40;
const MAX_LIST_SENTENCES = 0.1;
/** Whether a section is an index, notes or the like: they name everything, and tell nothing. */
const isAfter = ({ text, blocks }: SectionText) => {
  const lines = blocks.map((start, i) => text.slice(start, blocks[i + 1]).trim());
  if (AFTER_TITLE.test(lines[0] ?? '')) return true;
  const sentences = lines.filter((line) => /[.!?…。！？]["”’»)\]]*$/.test(line));
  return lines.length >= MIN_LIST_LINES && sentences.length < lines.length * MAX_LIST_SENTENCES;
};

/**
 * The sections up to the page at `location`, and where in the last one it
 * starts; without one, to the end of the book. With `withFront`, an
 * introduction before the first chapter too: of a book that argues it is part.
 * An index or notes at the end are then left out.
 */
async function* readSections(
  bookDoc: BookDoc,
  location: string | undefined,
  from = 0,
  withFront = false,
): AsyncGenerator<{ index: number; end: number; section: SectionText }> {
  const last = bookDoc.sections.length - 1;
  const current = location ? Math.min(XCFI.extractSpineIndex(location), last) : last;
  const isStory = await readsStory(bookDoc);
  const first = bookDoc.sections.findIndex((_, index) => isStory(index));
  for (let index = from; index <= current; index++) {
    const isFront = withFront && index < first && hasText(bookDoc.sections[index]!);
    if (!isStory(index) && !isFront) continue;
    const section = await loadSection(bookDoc, index);
    if (isFront && !isProse(section)) continue;
    if (withFront && isAfter(section)) continue;
    const end = location && index === current ? section.offsetOf(location) : section.text.length;
    yield { index, end, section };
  }
}

/** A passage of about a page. */
export interface XRayPassage {
  /** Reading order across the book; leaves room for a section's characters. */
  position: number;
  text: string;
  /** Where in it paragraphs and headings start. */
  blocks?: number[];
  cfiAt(offset: number): string;
}

const PASSAGE_CHARS = 1000;
const SECTION_CHARS = 100_000_000;

const passageEnd = (text: string, start: number, end: number): number => {
  const full = start + PASSAGE_CHARS;
  if (full >= end) return end;
  // Back to the last sentence end in the final fifth, else to a space.
  const tail = text.slice(full - PASSAGE_CHARS / 5, full);
  const cut = Math.max(...['. ', '? ', '! ', '” '].map((mark) => tail.lastIndexOf(mark) + 1));
  const back = cut > 0 ? cut : Math.max(...['。', '！', '？', ' '].map((m) => tail.lastIndexOf(m)));
  return back > 0 ? full - tail.length + back + 1 : full;
};

/** The passages after `position`, up to the page at `location`, or to the end without one. */
export async function* readPassages(
  bookDoc: BookDoc,
  position: number,
  location?: string,
  withFront = false,
): AsyncGenerator<XRayPassage> {
  const from = Math.max(0, Math.floor(position / SECTION_CHARS));
  for await (const { index, end, section } of readSections(bookDoc, location, from, withFront)) {
    let start = index === from ? Math.max(0, position % SECTION_CHARS) : 0;
    while (start < end) {
      const stop = passageEnd(section.text, start, end);
      const at = start;
      const text = section.text.slice(at, stop);
      start = stop;
      if (!text.trim()) continue;
      yield {
        position: index * SECTION_CHARS + stop,
        text,
        blocks: section.blocks.filter((i) => i >= at && i < stop).map((i) => i - at),
        cfiAt: (offset) => section.cfiAt(at + offset),
      };
    }
  }
}
