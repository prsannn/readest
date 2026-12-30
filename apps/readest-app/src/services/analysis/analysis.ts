/**
 * Book analysis: a guide through a whole book that argues or teaches. It takes
 * the book apart into a few ideas, each with its proof, what speaks against it,
 * the author's own pages on it and a question, so the book can be had in an
 * hour or two instead of eight.
 *
 * Nothing the AI says about the text is taken on trust. The text is sent with
 * numbered marks, and it points at a mark rather than a page; one that doesn't
 * exist is dropped. A quotation is looked up and shown in the book's own words,
 * a figure is drawn only with numbers the book prints, a second request holds
 * each idea against its pages and chooses the ones to read, those are moved
 * when the proof stands elsewhere, and reading times are worked out from the
 * text.
 */
import type { BookDoc } from '@/libs/document';
import {
  generateChatText,
  loadSDK,
  stripReasoning,
} from '@/services/translators/custom/openaiCompatible';
import { loadSection, readPassages } from '@/services/xray/bookText';
import type { Book } from '@/types/book';
import type { AppService } from '@/types/system';
import { AnswerError } from '@/services/translators/custom/aiErrors';
import type { CustomTranslator } from '@/types/translation';
import { getDir } from '@/utils/book';
import { stubTranslation as _ } from '@/utils/misc';
import { BookIndex } from './bookIndex';
import { Evidence, type Stretch } from './evidence';
import { type GuideTry, GuideWriter } from './guideModels';
import { Plainness, TOO_HEAVY } from './plain';

// How late a timer fires after Android froze the app (see xray/extract.ts).
const FROZEN_MS = 10_000;
/** How far apart the marks are, about a page and a half. */
const MARK_CHARS = 2_500;
/** A section shorter than this, as a page of a PDF can be, shares a mark. */
const MIN_MARK_CHARS = 500;
/** About 170,000 tokens: Gemini's free plan takes 250,000 a minute. */
const PART_CHARS = 700_000;
/** Between the parts of a very long book, for the limit per minute. */
const PART_PAUSE_MS = 65_000;
/** About 230 words a minute. */
const CHARS_PER_MINUTE = 1_300;
/** Reading a guide's own screens: slower, as each word carries more. */
const GUIDE_WORDS_PER_MINUTE = 180;
/** Recalling the answer to an idea's question. */
const QUESTION_MINUTES = 1;
/** The author's own pages in a guide: at most this share of the book, and this long. */
const PASSAGES_SHARE = 0.22;
const MAX_PASSAGES_MINUTES = 110;
/** The marks of one idea's pages, about a quarter of an hour. */
const MAX_MARKS_AN_IDEA = 8;
/** What an idea's pages should come to at most, about seven minutes. */
const MAX_PASSAGE_CHARS = 9_000;
/** Pages shorter than this share of what they should be are too thin to follow. */
const MIN_PASSAGE_SHARE = 0.6;
/**
 * Pages are moved when they hold less than this share of the proof that the best
 * place of their length holds; ones chosen by the check, which read them, less
 * readily. Tried on guides to two books whose right pages were known.
 */
const MIN_SHARE = 0.65;
const MIN_SHARE_SEEN = 0.45;
/** Another place is as good as the best when it holds this share of what that holds. */
const GOOD_SHARE = 0.8;
/** Below this the words are too different to tell, as in another language. */
const MIN_EVIDENCE = 0.2;
/** About a page, which is as much as answers a question. */
const SPOT_CHARS = 2_000;
/** A spot outside the pages that answers it this much better is taken in. */
const CLEARLY_BETTER = 1.15;
/** Below this share of its words in any idea, a claim is missing from the guide. */
const MIN_COVERED = 0.2;
/** A line this short that doesn't end as a sentence is a heading. */
const HEADING_CHARS = 90;
/** What a passage's position leaves for the characters of a section. */
const SECTION_CHARS = 100_000_000;

/** A place in the book the AI can point to. */
export interface BookMark {
  cfi: string;
  /** Where it starts, in characters from the start of the book. */
  start: number;
  section: number;
}

/** Marks from one through another, counted from 1. */
interface Span {
  from: number;
  to: number;
  /** The words it starts and ends with. */
  first?: string;
  last?: string;
}

export const BOOK_TYPES = [
  'argument',
  'explanation',
  'practical',
  'narrative',
  'reflective',
  'fiction',
] as const;
const SUPPORTS = ['strong', 'mixed', 'weak'] as const;
const RATINGS = ['must', 'worth', 'skim', 'skip'] as const;
export type BookType = (typeof BOOK_TYPES)[number];
export type Support = (typeof SUPPORTS)[number];
export type Rating = (typeof RATINGS)[number];

/** A stretch of the book, in characters from its start. */
export interface Passage {
  /** Its first sentence, to show where to start. */
  cfi: string;
  endCfi: string;
  start: number;
  end: number;
  /** Its first and last words. */
  opens?: string;
  closes?: string;
}

/** The picture of an idea. */
export type Figure =
  | { kind: 'bars'; bars: { label: string; value: number; shown: string; isMain?: boolean }[] }
  | { kind: 'chain'; steps: string[] }
  | { kind: 'versus'; sides: { title: string; points: string[] }[] };

/** One of the claims, ideas, rules or turning points a book is made of. */
export interface MapItem {
  title: string;
  detail: string;
  support?: Support;
  at?: number;
  /** What the diagram shows; reports made before it had one lack these. */
  label?: string;
  /** By type: the main evidence, the idea in short, when to apply it, or what it led to. */
  note?: string;
  /** When a turning point happened. */
  when?: string;
  /** What could have been done at a turning point. */
  options?: { text: string; chosen: boolean }[];
  /** From here on what a guide has, and older reports lack. */
  figure?: Figure;
  /** What the proof is. */
  proof?: string;
  /** A sentence of the book that says it, as printed there. */
  quote?: { cfi: string; text: string };
  against?: string;
  /** The author's own pages on it. */
  read?: Passage;
  question?: string;
  answer?: string;
}

/** `at`, `from` and `to` are the numbers of marks, counted from 1. */
export interface AnalysisResult {
  type: BookType;
  typeReason: string;
  core: string;
  /** The question the book sets out to answer. */
  asks?: string;
  map: MapItem[];
  /** How the ideas of an explanation connect, by their place in `map`. */
  links?: { from: number; to: number; label: string }[];
  /** `item` is the place in `map` of the item it is about. */
  weakest?: { text: string; at?: number; item?: number };
  chapters: { title: string; at?: number; point: string; rating: Rating; reason: string }[];
  mustRead: { from: number; to: number; why: string }[];
  objections: string[];
  questions: { question: string; answer: string }[];
  /** What a reader of the guide alone misses most. */
  skipped?: (Passage & { title: string; why: string })[];
}

/** An analysis as the AI gave it: its quotations and passages are not looked up yet. */
export interface DraftAnalysis extends Omit<AnalysisResult, 'map' | 'skipped'> {
  /** What runs through the book, from which the ideas were chosen. */
  threads?: string[];
  map: (Omit<MapItem, 'quote' | 'read'> & {
    said?: string;
    span?: Span;
    /** The pages the check chose, which it had in front of it. */
    seen?: Stretch;
  })[];
  left: (Span & { title: string; why: string })[];
}

export interface SavedAnalysis {
  result: AnalysisResult;
  marks: BookMark[];
  /** The length of the book's text. */
  chars: number;
  createdAt: number;
  /** What wrote it, and whether that was the small model, for want of a better one. */
  model?: string;
  isLight?: boolean;
  /** How it came about, for whoever judges it from the copy. */
  passedOver?: GuideTry[];
  dropped?: string[];
  /** What the check put right, with its note on what was wrong. */
  fixed?: string[];
  unchecked?: string;
  /** How long each request took, and what else there is to say of it. */
  times?: string[];
  notes?: string[];
}

/** Whether a book is one this kind of map would spoil. */
export const isUnsuited = ({ map }: AnalysisResult) => !map.length;

/** Whether a report can be gone through idea by idea; one made before guides can't. */
export const isGuide = ({ map }: AnalysisResult) => map.some((idea) => idea.question);

export const buildAnalysisPrompt = (
  targetLang: string,
  { marks, chars }: { marks: number; chars: number },
) => `You turn a book into a guide for one reader. They have an hour or two, not eight. Afterwards they must be able to explain the book's case to a friend, defend it, and say where it is weak. They find ordinary summaries too thin, and do not want to trust the author blindly.
You are given the whole book, or dense notes on all of it. Numbers in double brackets, such as [[12]], mark places in it. Point to a place by the number of the mark at or just before it. There are ${marks} marks, each about two minutes of reading.
First decide what kind of book it is: "argument" (it defends a thesis), "explanation" (it explains how something works), "practical" (it gives rules or steps to apply), "narrative" (history, biography or a true story), "reflective" (meditations on living) or "fiction". Choose the one that carries its main claim.
If it is "fiction", reply with only {"type": "fiction", "typeReason": ...}, the reason in one sentence.
Otherwise read all of it and reply with one JSON object with these fields:
- "type" and "typeReason": the reason in one sentence.
- "asks": the one question the book sets out to answer, in at most 14 words, as a curious person would ask it aloud, in everyday words.
- "core": its answer, in one sentence of at most 25 everyday words that the author would sign.
- "threads": before you choose the ideas, 6 to 12 claims that run through the book: what the author builds on, comes back to in several chapters, or takes sides on. One string each: the claim in at most 10 words, and the marks of its places, such as "Owners paid less than they had promised [12, 40, 77]".
- "ideas": 4 to 8 ideas, chosen from the threads, that together make up the book's case, in the order that makes each easier to follow after the one before. Take what the case would fall without, wherever in the book it is, and never two ideas that say the same, nor one that only explains a word or sets the scene. A book that goes from one case to the next, such as a history of many countries, faiths or companies, has its ideas in what runs through the cases and in what the author comes back to, not in one case each. Give the longest and most closely argued chapters the most ideas: what the book works out step by step, such as its central number or finding, is an idea of its own, and so is the claim you name in "weakest". Look at the last third of the book as hard as at the first. Each idea has:
  - "title": the idea itself as ${TITLE}.
  - "explain": 40 to 60 words: what the idea means, why it is so, and the best case the book gives for it, with its names and numbers. Someone else writes it up from the pages of the book, so get it right rather than fine.
  - "label": a name of at most 5 words. "note": at most 14 words: for argument, the main evidence given; for explanation, the idea in short; for practical, the situation in which the rule applies, written to follow the word "if"; for narrative, what it led to.
  - "figure": ${FIGURE}
  - "support": how well the book itself proves the title as it is worded: "strong" only when sourced data, research or documents it prints show that very thing, "mixed", or "weak" for anecdote or assertion. A forecast, a person's motives, or the word of one side in a quarrel is "mixed" at most. ${ON_BELIEFS} "proof": what proof the book gives, and what is missing, in at most 22 words, with nothing in it that you only know from elsewhere.
  - "quote": the sentence of the book that says it best, 8 to 30 words, copied exactly, letter by letter. It is looked up in the book, and dropped if a word differs.
  - "against": ${AGAINST}
  - "from" and "to": the first and last mark of the passage to read in full, at most ${MAX_MARKS_AN_IDEA} marks: the pages your "explain" and "proof" are drawn from, with the numbers, documents or examples themselves, from which a reader can answer "question". The opening of a chapter is seldom that: it announces what is to come. An idea may be proved far from where it is first stated. All passages together take ${Math.round(maxPassageMarks(chars) / 2)} to ${maxPassageMarks(chars)} marks. null for both when the idea needs none.
  - "first" and "last": the first and the last 6 to 10 words of that passage, copied exactly, where reading should start and may stop: at the start of the paragraph that opens this case, not in the middle of the one before.
  - "question": one that can only be answered by someone who understood the idea, in at most 20 words. It asks why, how, or what would happen if, and it goes to the heart of the idea, not to a detail. It is never answered by the title, a name, a date or a list ("What three factors ..."). "answer": a good one in at most 45 words, in words a person would say aloud.
  - for narrative only: "when", the date or period as the book gives it, and, only where the book says what else could have been done, "options", 2 or 3 of {"text", "chosen"}, each at most 8 words, with "chosen" true for what was done.
- "links": only for explanation, how the ideas connect: up to 10 of {"from", "to", "label"}, where "from" and "to" are the numbers of two ideas, counted from 1, and "label" says in at most 5 words what the first does to the second.
- "weakest": {"text", "item", "at"}: the one claim the book itself makes and most depends on that is least supported, and why, in at most 35 words. Not one it only reports, or leaves to the reader to decide. "item" is its number, "at" the mark where the book argues it.
- "chapters": every chapter in order, one entry for each and never several in one, each {"title", "at", "point", "rating", "reason"}. "point" is its main point in at most 25 words. "rating" is "must", "worth", "skim" or "skip" for a reader who has this guide: "must" for at most one chapter in four, where an idea above has its proof. "skip" is no insult. And "reason" says why in at most 12 words.
- "skipped": 1 to 3 of {"title", "why", "from", "to", "first", "last"}: the best parts of the book that this guide leaves out, such as a portrait or a story, which someone may want to read for themselves, with "first" and "last" as above. "title" says what it is in at most 7 words, "why" what is good about it in at most 16.
Be blunt about weak evidence and padding. Never invent a claim, a chapter or a place, and never add to the book's case what you only know from elsewhere.
Write the text in ${targetLang}, except each "quote", which stays in the book's language, the field names and the fixed values. Plain text in every field: no markdown, no em dashes.`;

// Said to the one who plans the guide and to the one who writes it.
const TITLE =
  'a full sentence of at most 14 words, which could be true or false. Not a topic: "Trade" and "The role of trade" are wrong, "Rich countries cannot profit from conquering their customers" is right. Say who does what: "Institutional incentives shape scientific practice" is wrong, "Scientists publish what gets them hired, not what is true" is right. One claim, not two joined by "while" or "and"';
const FIGURE = `a picture that shows the idea faster than words, or null. One of:
{"kind": "bars", "bars": [{"label", "value", "shown", "main"}]}: 2 to 4 amounts of the same thing that differ tellingly; ships beside treaties are no picture. Their difference must be the idea itself: for "The bill is far too high", the bill beside what could be paid, not the size of the population. "main" is true for the one bar the idea is about. Use only numbers the book prints, "value" as a plain number, all in the same unit, and "shown" the way it should be read, such as "$40bn".
{"kind": "chain", "steps": [...]}: 3 or 4 steps, each at most 7 words, in which each brings about the next.
{"kind": "versus", "sides": [{"title", "points"}, {"title", "points"}]}: two things the idea sets against each other, each with 2 or 3 points of at most 6 words. One thing a side, never two joined by a slash.
Vary them. null is better than a picture that adds nothing.`;
const AGAINST =
  'the strongest thing an informed critic would say, in at most 28 words: what exactly may be false, and the fact, other cause or opposite case that speaks for that. Say it outright. It speaks against what the book says, not against the beliefs of people it describes, and is nothing the book says itself. Never begin with "Critics" or "Some argue", and never only say that things might turn out otherwise. Use general knowledge, but give no figures, never invent a source, study or critic, and name none you are not certain of.';
/** For a book about what others believe. */
const ON_BELIEFS =
  'When the book tells what people believe, grade whether they do believe it, as the book says, and not whether the belief is true. A story it only retells as it was handed down does not show that it happened, and is "mixed" at most.';

const maxPassageMarks = (chars: number) =>
  Math.max(
    4,
    Math.round(
      Math.min(chars * PASSAGES_SHARE, MAX_PASSAGES_MINUTES * CHARS_PER_MINUTE) / MARK_CHARS,
    ),
  );

const ON_VIEWS =
  'Where the author says what many would now reject, as of a people, a race, a class or women, make plain whose view it is, by name: "Smith thought", never as a plain fact.';

/** A draft and what it should become, as an AI follows an example better than a rule. */
const EXAMPLE = `DRAFT: Spatial mortality analysis undermined prevailing miasmatic theory and established waterborne transmission.
Epidemiological investigation of the 1854 Soho outbreak demonstrated the correlation between water consumption and mortality, transforming the scientific understanding of disease causation and establishing the foundations of modern public health.
FINISHED:
"title": "Cholera came out of a pump, not out of the air"
"explain": "In 1854 some 500 people around Broad Street in London died of cholera within ten days. Doctors blamed bad air. John Snow knocked on doors and asked where the dead had fetched their water. Nearly all had used the same pump. The men in the brewery next to it breathed the same air, but they drank beer, and they lived. Bad air would have killed them too."
"proof": "Snow counted the dead house by house and asked about their water. What in it killed them he could not show."
"against": "The deaths were already falling when the pump was shut, as most people had fled, so shutting it proves little."
"question": "Why did the brewers who lived matter as much to Snow as the neighbours who died?"
"answer": "They breathed the same air but did not drink the water. If the air carried cholera, they should have died as well."
"core": "What keeps cholera away is clean water, not clean air."
"weakest": {"text": "The water itself made people ill. Snow saw who drank it and who died, but never found what was in it."}`;

const buildWritingPrompt = (
  targetLang: string,
  passageChars: number,
) => `You write the finished guide to a book, idea by idea, from the book's own pages. Someone has read the whole book and left a draft of each idea. The draft knows what matters in the book, but it is stiff, and wrong here and there. What counts is the pages: stretches of the book that may prove the idea, parted by […]. Look at every number, name, date and "because" of the draft, as a careful editor who has been wrong before.
Your reader is clever, knows nothing of the subject, and stops at the first dull sentence. Afterwards they should be able to tell each idea to a friend at dinner, with the case that proves it. So write as a good talker talks: short, common words, short sentences, and people who do things. Your words are no longer and no rarer than the author's own. The words listed as TOO HEAVY are the draft's and not the author's: say what they mean instead.
Write about the subject, never about the draft, the guide or "these pages": there is one field, "wrong", for that, which the reader never sees.
This is how a draft should change:
${EXAMPLE}
Reply with one JSON object {"ideas": [...], "weakest": {...}, "asks": "...", "core": "..."}. "ideas" has one entry for each idea, each with these fields, in this order:
- "idea": its number.
- "wrong": what is wrong with the draft, in at most 25 words; null when nothing is but its style.
- "holds": "yes" when the pages bear the draft out; "partly" when they say something narrower, weaker or different in a way that matters, or when the draft uses a name or number listed as NOT IN THE BOOK; "no" when they say something else.
- "read": {"first", "last"}, the part of these pages that someone should read in the author's own words: where the proof itself is laid out, with its numbers, documents or examples. About ${Math.round(passageChars / 6)} words, within one stretch. Fewer when the proof is short: stop where the book goes on to something else. "first" and "last" are its first and its last 6 to 10 words, copied exactly. Start with a paragraph, and not with one that only announces what is to come. null when these pages do not prove the idea.
- "quote": the sentence in "read" that says best what the idea claims, not one that is merely witty or near it: whole, from its first word to its last, 8 to 30 words, copied exactly, letter by letter. When no sentence there says it, look again whether "read" is the right part.
- "title": ${TITLE}. It says what the draft's title is after, as far as the pages bear it out.
- "explain": 50 to 85 words, told from "read". Start with the case itself: who did what, where and when. End with what it shows. One case, not a tour of several. Explain any term. Leave out what is listed as NOT IN THE BOOK.
- "basis": what the proof in "read" consists of: "counted" (figures, measurements or research), "document" (records, letters or laws of the time that show this very thing), "story" (one case or a few, or a tale handed down, as in scripture) or "word" (the author's own reasoning or say-so).
- "support": how well the book proves the title as it is worded: "strong" only when sourced data, research or documents show that very thing; "mixed"; or "weak" for anecdote or assertion. A forecast, a person's motives, or the word of one side in a quarrel is "mixed" at most. ${ON_BELIEFS}
- "proof": what proof these pages give for the title, and what is missing, in at most 22 words, with nothing in it that you only know from elsewhere. Start with the thing that proves it, not with a verb: "Two trials, of a thinker and a priest, show…", and never "Mentions two trials" or "The author describes".
- "against": ${AGAINST}
- "figure": ${FIGURE}
- "question" and "answer": a question that "read" answers. It goes to the heart of the idea, not to an exception or a detail, asks why, how, or what would happen if, in at most 20 words, and cannot be answered from the title, or by a name, a date or a list. The answer in at most 45 words a person would say aloud.
When the pages are merely about something else, and the idea may stand elsewhere in the book, "holds" is "yes" and every other field but "idea" is null.
"weakest" is about the claim under WEAKEST LINK, which the draft calls the one the book most depends on and proves least. Its fields: "wrong", what is wrong with it, as a note to the editor, or null; "holds", "yes" when the book itself makes that claim and rests on it, or "no", as when the author sets out several views and leaves the choice to the reader; and "text", the claim itself as a full sentence, and then what proof it lacks, together at most 35 words, as in the example. When it does not hold, take the claim that the book does rest on and proves least, going by all the pages here; null when there is none.
An entry marked TO WRITE is not an idea yet, but a claim the book's case depends on and the draft forgot. Write the idea from its pages, with all the fields above. When its pages do not argue it, or another idea already says it, "holds" is "no" and "title" is null.
"asks" and "core" stand at the top of the guide, and are the first thing its reader sees: the question under THE BOOK ASKS and the answer under IT ANSWERS, said again in everyday words, in at most 15 and 25 words.
${ON_VIEWS}
Write in ${targetLang}, except each "quote", "first" and "last", which stay in the book's language, the field names and the fixed values. Plain text in every field: no markdown, no em dashes.`;

const buildMendingPrompt = (
  targetLang: string,
) => `You mend ideas in a guide to a book. Each comes with what is WRONG with it, and with the pages of the book that the guide sends its reader to. Its reader is clever, knows nothing of the subject, and stops at the first dull sentence, so write as a good talker talks: short, common words, short sentences, and people who do things.
TOO HEAVY names words that are not the author's: say what they mean instead, and use no others like them.
THE QUOTE IS NOT FROM THESE PAGES means that the idea and its pages have come apart: tell the idea from these pages.
THESE PAGES DO NOT ANSWER THE QUESTION means that the reader could not know: ask one they answer.
This is how a draft should change:
${EXAMPLE}
Reply with one JSON object {"ideas": [...]}, one entry for each, with these fields, in this order:
- "idea": its number.
- "quote": the sentence of these pages that says best what the idea claims: whole, 8 to 30 words, copied exactly, letter by letter, in the book's language.
- "title": the same claim, as far as these pages bear it out, as a full sentence of at most 14 words that says who does what.
- "explain": 50 to 85 words, with nothing in them that is neither in the idea nor on these pages. Start with the case itself: who did what, where and when. End with what it shows.
- "question" and "answer": a question that someone who has read these pages can answer, and that goes to the heart of the idea: why, how, or what would happen if, in at most 20 words, not answered by the title. The answer in at most 45 words a person would say aloud.
${ON_VIEWS}
Never speak of the guide, the draft or "these pages". Write in ${targetLang}. No markdown, no em dashes.`;

const buildNotesPrompt =
  () => `You take notes on one part of a long book, for someone who will study the whole book from your notes. Numbers in double brackets, such as [[12]], mark places in it.
Go through every chapter in this part in order. For each, give its title, its main point, the claims it makes, the evidence for each and how strong that is, the key decisions or definitions, and which passages are tightly reasoned and which are padding. For each claim, copy exactly the one sentence that says it best. After every note, copy the mark of the place it comes from. Keep the numbers as printed.
Write at most 3,500 words of plain text. Do not judge the book as a whole, and add nothing that is not in the text.`;

/** What was sent of a book, and the way back from its text to a place in it. */
interface CollectedBook {
  parts: string[];
  marks: BookMark[];
  chars: number;
  /** The text without the marks. */
  text: string;
  /** Where its paragraphs and headings start. */
  blocks: number[];
  /** Where its files start, which are mostly chapters. */
  sections: number[];
  cfiAt: (at: number, end?: number) => Promise<string>;
}

/** A stretch of the text, with each paragraph on a line of its own. */
const withLines = ({ text, blocks }: CollectedBook, { start, end }: Stretch) => {
  const places = [start, ...blocks.filter((at) => at > start && at < end), end];
  return places
    .slice(1)
    .map((to, i) => text.slice(places[i], to).trim())
    .join('\n');
};

/** The text of the whole book with its marks, split where it is too long to send at once. */
export const collectBook = async (
  bookDoc: BookDoc,
  signal: AbortSignal,
): Promise<CollectedBook> => {
  const parts: string[] = [];
  const marks: BookMark[] = [];
  const texts: string[] = [];
  const blocks: number[] = [];
  const sections: number[] = [];
  const places: { start: number; section: number; offset: number }[] = [];
  let pieces: string[] = [];
  let partStart = 0;
  let chars = 0;
  const passages = readPassages(bookDoc, 0, undefined, true);
  for await (const { position, text, blocks: starts = [], cfiAt } of passages) {
    signal.throwIfAborted();
    const section = Math.floor((position - 1) / SECTION_CHARS);
    const last = marks.at(-1);
    const since = last ? chars - last.start : Infinity;
    if (since >= (section === last?.section ? MARK_CHARS : MIN_MARK_CHARS)) {
      if (chars - partStart >= PART_CHARS) {
        parts.push(pieces.join(''));
        pieces = [];
        partStart = chars;
      }
      marks.push({ cfi: cfiAt(0), start: chars, section });
      pieces.push(`\n[[${marks.length}]] `);
    }
    if (section !== places.at(-1)?.section) sections.push(chars);
    places.push({
      start: chars,
      section,
      offset: position - section * SECTION_CHARS - text.length,
    });
    pieces.push(text);
    texts.push(text);
    for (const at of starts) blocks.push(chars + at);
    chars += text.length;
  }
  if (pieces.length) parts.push(pieces.join(''));
  const cfiAt = async (at: number, end?: number) => {
    const { start, section, offset } = places.findLast((place) => place.start <= at)!;
    const from = offset + at - start;
    return (await loadSection(bookDoc, section)).cfiAt(
      from,
      end === undefined ? undefined : from + end - at,
    );
  };
  return { parts, marks, chars, text: texts.join(''), blocks, sections, cfiAt };
};

const text = (value: unknown) =>
  typeof value === 'string' ? value.trim().replace(/(?<=\p{L})'(?=\p{L})/gu, '’') : '';
const list = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'object' && item !== null) : [];
const texts = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const objectOf = (value: unknown) =>
  (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  values.find((v) => v === text(value).toLowerCase());

/** The mark a reply points to, written as 12, "[[12]]" or [12]; none when there is no such mark. */
const place = (value: unknown, count: number): number | undefined => {
  const number = Number(/\d+/.exec(String(Array.isArray(value) ? value[0] : value))?.[0]);
  return number >= 1 && number <= count ? number : undefined;
};

/** Whether amounts are of the same thing: "8m lives" and "1 judgment" are not. */
const isOneKind = (bars: { shown: string }[]) => {
  const units = bars
    .map(({ shown }) => shown.toLowerCase().match(/\p{L}+/gu) ?? [])
    .map((words) => words.filter((word) => !SCALES.has(word)).map((word) => word.slice(0, 3)))
    .filter((words) => words.length);
  return units.every((words) => words.some((word) => units[0]!.includes(word)));
};
const SCALES = new Set(['bn', 'billion', 'm', 'mn', 'million', 'k', 'thousand', 'tn', 'trillion']);

/** A picture that is whole, or none. */
/** How good a proof is by what it consists of. */
const BASES = new Map<string, Support>([
  ['counted', 'strong'],
  ['document', 'strong'],
  ['story', 'mixed'],
  ['word', 'weak'],
]);

const toFigure = (value: unknown): Figure | undefined => {
  const raw = objectOf(value);
  if (raw['kind'] === 'bars') {
    const bars = list(raw['bars'])
      .map((bar) => ({
        label: text(bar['label']),
        value: Number(bar['value']),
        shown: text(bar['shown']) || String(bar['value']),
        isMain: bar['main'] === true || undefined,
      }))
      // "Many paths" is no amount, whatever number it is given.
      .filter(
        ({ label, value, shown }) =>
          label && value > 0 && Number.isFinite(value) && /\d/.test(shown),
      );
    return bars.length > 1 && isOneKind(bars)
      ? { kind: 'bars', bars: bars.slice(0, 4) }
      : undefined;
  }
  if (raw['kind'] === 'chain') {
    const steps = texts(raw['steps']);
    return steps.length > 1 ? { kind: 'chain', steps: steps.slice(0, 5) } : undefined;
  }
  if (raw['kind'] === 'versus') {
    const sides = list(raw['sides'])
      .map((side) => ({ title: text(side['title']), points: texts(side['points']).slice(0, 3) }))
      .filter(({ title, points }) => title && points.length);
    return sides.length === 2 ? { kind: 'versus', sides } : undefined;
  }
  return undefined;
};

/** Reports made before there were answers hold the questions alone. */
const toQuestions = (value: unknown): AnalysisResult['questions'] =>
  (Array.isArray(value) ? value : [])
    .map((item) =>
      typeof item === 'string'
        ? { question: item.trim(), answer: '' }
        : { question: text(item?.question), answer: text(item?.answer) },
    )
    .filter(({ question }) => question);

const readJson = async (reply: string): Promise<Record<string, unknown> | null> => {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  const [{ parsePartialJson }] = await loadSDK();
  const { value } = await parsePartialJson(reply.slice(start, end + 1));
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
};

const toSpan = (item: Record<string, unknown>, count: number): Span | undefined => {
  const from = place(item['from'], count);
  if (!from) return undefined;
  const to = place(item['to'], count) ?? from;
  return {
    from: Math.min(from, to),
    to: Math.max(from, to),
    first: text(item['first']) || undefined,
    last: text(item['last']) || undefined,
  };
};

/** One idea of a guide. */
const toIdea = (item: Record<string, unknown>, count: number): DraftAnalysis['map'][number] => {
  const options = list(item['options'])
    .map((option) => ({ text: text(option['text']), chosen: option['chosen'] === true }))
    .filter((option) => option.text);
  return {
    title: text(item['title']),
    detail: text(item['explain'] ?? item['detail']),
    support: oneOf(SUPPORTS, item['support']),
    at: place(item['at'] ?? item['from'], count),
    figure: toFigure(item['figure']),
    proof: text(item['proof']) || undefined,
    said: text(item['quote']) || undefined,
    against: text(item['against']) || undefined,
    span: toSpan(item, count),
    question: text(item['question']) || undefined,
    answer: text(item['answer']) || undefined,
    label: text(item['label']) || undefined,
    note: text(item['note']) || undefined,
    when: text(item['when']) || undefined,
    // One way open is no choice, and one not known to be taken tells nothing.
    options: options.length > 1 && options.some((option) => option.chosen) ? options : undefined,
  };
};

/**
 * Reads the AI's reply, given how many marks there were; null when it holds no
 * usable analysis. Quotations and passages still have to be looked up.
 */
export const parseAnalysis = async (
  reply: string,
  count: number,
): Promise<DraftAnalysis | null> => {
  const raw = await readJson(reply);
  if (!raw) return null;
  // Items are pointed to by the number the AI gave them, before any is dropped.
  const items = list(raw['ideas'] ?? raw['map']);
  const type = oneOf(BOOK_TYPES, raw['type']) ?? (items.length ? 'argument' : undefined);
  if (!type) return null;
  const kept = items.filter((item) => text(item['title']));
  const itemAt = (value: unknown) => {
    const number = place(value, items.length);
    const index = number ? kept.indexOf(items[number - 1]!) : -1;
    return index >= 0 ? index : undefined;
  };

  const weakest = (raw['weakest'] ?? {}) as Record<string, unknown>;
  const result: DraftAnalysis = {
    type,
    typeReason: text(raw['typeReason']),
    core: text(raw['core']),
    threads: texts(raw['threads']),
    asks: text(raw['asks']) || undefined,
    map: kept.map((item) => toIdea(item, count)),
    links: list(raw['links']).flatMap((link) => {
      const from = itemAt(link['from']);
      const to = itemAt(link['to']);
      return from === undefined || to === undefined || from === to
        ? []
        : [{ from, to, label: text(link['label']) }];
    }),
    weakest: text(weakest['text'])
      ? {
          text: text(weakest['text']),
          at: place(weakest['at'], count),
          item: itemAt(weakest['item']),
        }
      : undefined,
    chapters: list(raw['chapters'])
      .map((item) => ({
        title: text(item['title']),
        at: place(item['at'], count),
        point: text(item['point']),
        rating: oneOf(RATINGS, item['rating']) ?? ('skim' as const),
        reason: text(item['reason']),
      }))
      .filter((item) => item.title),
    mustRead: list(raw['mustRead']).flatMap((item) => {
      const found = toSpan(item, count);
      return found ? [{ from: found.from, to: found.to, why: text(item['why']) }] : [];
    }),
    objections: texts(raw['objections']),
    questions: toQuestions(raw['questions']),
    left: list(raw['skipped']).flatMap((item) => {
      const found = toSpan(item, count);
      const title = text(item['title']);
      return found && title ? [{ ...found, title, why: text(item['why']) }] : [];
    }),
  };
  if (type === 'fiction') return { ...result, map: [] };
  return result.core && result.map.length ? result : null;
};

const endOf = (marks: BookMark[], chars: number, mark: number) => marks[mark]?.start ?? chars;

/** How long a text of this many characters takes to read. */
export const bookMinutes = (chars: number) => Math.max(1, Math.round(chars / CHARS_PER_MINUTE));

/** How long a passage takes to read. */
export const passageMinutes = ({ start, end }: Pick<Passage, 'start' | 'end'>) =>
  bookMinutes(end - start);

/** How long an idea takes: its own screen, the author's pages, and its question. */
export const ideaMinutes = ({ detail, proof, against, quote, read }: MapItem) => {
  const words = [detail, proof, against, quote?.text].join(' ').split(/\s+/).length;
  return (
    Math.max(1, Math.round(words / GUIDE_WORDS_PER_MINUTE)) +
    QUESTION_MINUTES +
    (read ? passageMinutes(read) : 0)
  );
};

/** How long the text from one mark through another takes to read. */
export const minutesFor = (marks: BookMark[], chars: number, from: number, to: number) =>
  bookMinutes(endOf(marks, chars, to) - (marks[from - 1]?.start ?? 0));

export const percentAt = (marks: BookMark[], chars: number, mark: number) =>
  Math.round(((marks[mark - 1]?.start ?? 0) / Math.max(1, chars)) * 100);

/** The report as plain text, to copy. */
const figureToText = (figure: Figure): string => {
  if (figure.kind === 'bars') {
    return figure.bars.map(({ label, shown }) => `${label}: ${shown}`).join(' | ');
  }
  if (figure.kind === 'chain') return figure.steps.join(' > ');
  return figure.sides.map(({ title, points }) => `${title}: ${points.join(', ')}`).join(' | ');
};

const pagesToText = ({ opens, closes, ...pages }: Passage, chars: number) => {
  const percent = (at: number) => Math.round((at / chars) * 100);
  const words = opens && closes ? `. “${opens}…” to “…${closes}”` : '';
  return `Pages: ${percent(pages.start)}% to ${percent(pages.end)}%, ${passageMinutes(pages)} min${words}`;
};

export const analysisToText = (saved: SavedAnalysis): string => {
  const { result, marks, chars, model, passedOver, dropped, fixed, unchecked, times, notes } =
    saved;
  const asked = passedOver?.map((other) => `${other.model} (${other.reason})`).join(', ');
  const where = (mark?: number) => (mark ? ` (${percentAt(marks, chars, mark)}%)` : '');
  const block = (title: string, lines: string[]) =>
    lines.length ? `${title}\n${lines.join('\n')}` : '';
  return [
    [
      model && `Made by ${model}`,
      asked && `Asked before: ${asked}`,
      unchecked && `Not checked: ${unchecked}`,
      dropped?.length && `Dropped by the check: ${dropped.join('; ')}`,
      fixed?.length && `Put right by the check: ${fixed.join('; ')}`,
      times?.length && `Time: ${times.join('; ')}`,
      ...(notes ?? []),
    ]
      .filter(Boolean)
      .join('\n'),
    `${result.type}: ${result.typeReason}`,
    [result.asks, result.core].filter(Boolean).join('\n'),
    block(
      'IDEAS',
      result.map.map((m, i) =>
        [
          `${i + 1}. ${m.title}${m.support ? ` [${m.support}]` : ''}${where(m.at)}\n   ${m.detail}`,
          m.figure && `Figure: ${figureToText(m.figure)}`,
          m.quote ? `Quote: “${m.quote.text}”` : m.question && 'Quote: none found',
          m.proof && `Proof: ${m.proof}`,
          m.against && `Against: ${m.against}`,
          m.read && pagesToText(m.read, chars),
          m.question && `Question: ${m.question}\n   Answer: ${m.answer ?? ''}`,
        ]
          .filter(Boolean)
          .join('\n   '),
      ),
    ),
    result.weakest ? `WEAKEST LINK\n${result.weakest.text}${where(result.weakest.at)}` : '',
    block(
      'READ IN FULL',
      result.mustRead.map(
        (m) =>
          `- ${percentAt(marks, chars, m.from)}% (${minutesFor(marks, chars, m.from, m.to)} min): ${m.why}`,
      ),
    ),
    block(
      'CHAPTERS',
      result.chapters.map((c) => `- ${c.title}${where(c.at)} [${c.rating}]: ${c.point}`),
    ),
    block(
      'LEFT OUT',
      (result.skipped ?? []).map((s) => `- ${s.title} (${passageMinutes(s)} min): ${s.why}`),
    ),
    block(
      'OBJECTIONS',
      result.objections.map((o) => `- ${o}`),
    ),
    block(
      'QUESTIONS',
      result.questions.map(
        ({ question, answer }, i) => `${i + 1}. ${question}${answer ? `\n   ${answer}` : ''}`,
      ),
    ),
  ]
    .filter(Boolean)
    .join('\n\n');
};

const getAnalysisFilename = (book: Book) => `${getDir(book)}/analysis.json`;

/** The saved analysis of a book; null when there is none, or it can't be read. */
export const loadAnalysis = async (
  appService: AppService,
  book: Book,
): Promise<SavedAnalysis | null> => {
  const path = getAnalysisFilename(book);
  try {
    if (!(await appService.exists(path, 'Books'))) return null;
    const saved = JSON.parse((await appService.readFile(path, 'Books', 'text')) as string);
    const { result } = saved as SavedAnalysis;
    return { ...saved, result: { ...result, questions: toQuestions(result.questions) } };
  } catch (err) {
    console.warn('Unreadable book analysis', err);
    return null;
  }
};

const cancelled = () => new DOMException('Cancelled', 'AbortError');

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(cancelled());
    const abort = () => {
      clearTimeout(timer);
      reject(cancelled());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });

/** How long the pages of one idea should be, going by the length of the book and its ideas. */
const passageLength = (chars: number, ideas: number) =>
  Math.min(((maxPassageMarks(chars) * MARK_CHARS) / ideas) * 0.8, MAX_PASSAGE_CHARS);

/** The amounts a text names: "$10 billion" is 10,000,000,000. */
const amountsIn = (said: string) =>
  [...said.matchAll(/(\d[\d,]*(?:\.\d+)?)(?:\s*(billion|million|thousand|bn|m)\b)?/gi)].map(
    ([, number, unit = '']) =>
      Number(number!.replace(/,/g, '')) *
      (/^b/i.test(unit) ? 1e9 : /^m/i.test(unit) ? 1e6 : /^t/i.test(unit) ? 1e3 : 1),
  );

/** The words of an idea by which its proof is known. */
/** The names and numbers an idea tells of that the book has nowhere. */
const strangersOf = (
  { detail, proof, answer }: Pick<DraftAnalysis['map'][number], 'detail' | 'proof' | 'answer'>,
  index: BookIndex,
) => index.strangersIn([detail, proof, answer].join('\n'));

const evidenceFor = (idea: DraftAnalysis['map'][number], evidence: Evidence) =>
  evidence.of(
    [idea.title, idea.detail, idea.proof, idea.question, idea.answer].join(' '),
    idea.figure?.kind === 'bars' ? idea.figure.bars.map(({ value }) => value) : [],
  );

/** About as far as a paragraph goes. */
const PARAGRAPH_CHARS = 1_500;
const SENTENCE_END = /[.!?]["”’)]*\s/g;

/** Turns what the AI pointed to into places in the book, and drops what the book doesn't bear out. */
/** The spot in a stretch of the book that holds most of what is said. */
const spotFor = (said: string, evidence: Evidence, whole: string, from: number, to: number) => {
  let best = { share: 0, start: from, end: from };
  for (let start = from; start < to; start += SPOT_CHARS / 4) {
    const end = Math.min(to, start + SPOT_CHARS);
    const share = evidence.covers(said, whole.slice(start, end));
    if (share > best.share) best = { share, start, end };
    if (end === to) break;
  }
  return best;
};

const settle = async (
  draft: DraftAnalysis,
  book: CollectedBook,
  index: BookIndex,
  evidence: Evidence,
  /** Has the ideas put right that don't fit the pages they are now given. */
  mend: (passages: (Stretch | null)[]) => Promise<DraftAnalysis['map']>,
): Promise<AnalysisResult> => {
  const { marks, chars, blocks, sections, text: whole, cfiAt } = book;
  const passageOf = ({ from, to, first, last }: Span, most = Infinity) => {
    const start = marks[from - 1]!.start;
    const end = Math.min(endOf(marks, chars, to), start + most);
    // The words copied are surer than the mark, which can be miscounted.
    const opening = first && (index.find(first, start - MARK_CHARS, end) ?? index.find(first));
    const opensAt = opening ? opening.start : openingAt(start);
    const longest = opensAt + Math.min(most, end - start + 2 * MARK_CHARS);
    const closing = last && index.find(last, opensAt, longest);
    return { start: opensAt, end: closing ? closing.end : closingAt(opensAt + end - start) };
  };
  /** Back to the start of the paragraph, or else of the sentence. */
  const openingAt = (at: number) => {
    const block = blocks.findLast((start) => start <= at);
    if (block !== undefined && at - block <= PARAGRAPH_CHARS) return block;
    const from = Math.max(0, at - PARAGRAPH_CHARS);
    const stop = [...whole.slice(from, at).matchAll(SENTENCE_END)].at(-1);
    return stop ? from + stop.index + stop[0].length : at;
  };
  /** On to the end of the paragraph, or else of the sentence. */
  const closingAt = (at: number) => {
    const block = blocks.find((start) => start >= at) ?? chars;
    const end = block - at <= PARAGRAPH_CHARS ? block : at;
    if (end > at) return whole.slice(0, end).trimEnd().length;
    const stop = [...whole.slice(at, at + PARAGRAPH_CHARS).matchAll(SENTENCE_END)][0];
    return stop ? at + stop.index + stop[0].trimEnd().length : at;
  };
  /** Past the headings, to the first paragraph under them. */
  const pastHeadings = ({ start, end }: Stretch) => {
    let from = start;
    for (let i = blocks.indexOf(start); i >= 0 && i < blocks.length - 1; i++) {
      const line = whole.slice(from, blocks[i + 1]).trim();
      if (line.length > HEADING_CHARS || /[.!?:;,]["”’)]*$/.test(line) || blocks[i + 1]! >= end) {
        break;
      }
      from = blocks[i + 1]!;
    }
    return { start: from, end };
  };

  const target = passageLength(chars, draft.map.length);
  const passages: (Stretch | null)[] = draft.map.map(({ span, seen }) => {
    if (seen) return { ...seen };
    if (!span) return null;
    const passage = passageOf(span, MAX_MARKS_AN_IDEA * MARK_CHARS);
    const least = Math.min(chars, passage.start + target * MIN_PASSAGE_SHARE);
    return least > passage.end ? { ...passage, end: closingAt(least) } : passage;
  });
  // To where the proof is, when the pages hold much less of it than others do.
  for (const [i, idea] of draft.map.entries()) {
    const own = passages[i];
    if (!own) continue;
    const proof = evidenceFor(idea, evidence);
    const alike = proof.best(own.end - own.start, 1)[0]!;
    const most = proof.share(alike.start, alike.end);
    const isTrusted = idea.seen ? MIN_SHARE_SEEN : MIN_SHARE;
    if (most < MIN_EVIDENCE || proof.share(own.start, own.end) >= most * isTrusted) continue;
    // Rather one that is not another idea's already, but only if it is about as good.
    const places = proof.best(target, 3);
    const isFree = (at: Stretch) =>
      passages.every((p, k) => {
        const shared = p ? Math.min(p.end, at.end) - Math.max(p.start, at.start) : 0;
        return k === i || shared < (at.end - at.start) / 3;
      });
    const good = proof.share(places[0]!.start, places[0]!.end) * GOOD_SHARE;
    const better =
      places.find((at) => proof.share(at.start, at.end) >= good && isFree(at)) ?? places[0]!;
    passages[i] = { start: openingAt(better.start), end: closingAt(better.end) };
  }
  // On to where the question is answered, when that is just outside them.
  for (const [i, { question, answer }] of draft.map.entries()) {
    const own = passages[i];
    if (!own || !question) continue;
    const answered = `${question} ${answer ?? ''}`;
    const spotIn = (from: number, to: number) => spotFor(answered, evidence, whole, from, to);
    const within = spotIn(own.start, own.end).share;
    const near = [
      spotIn(Math.max(0, own.start - target / 2), own.start),
      spotIn(own.end, Math.min(chars, own.end + target / 2)),
    ].reduce((a, b) => (b.share > a.share ? b : a));
    if (near.share < MIN_EVIDENCE || near.share < within * CLEARLY_BETTER) continue;
    if (near.start < own.start) own.start = openingAt(near.start);
    else own.end = closingAt(near.end);
  }
  // Not a little way into another chapter, at either end.
  for (const own of passages) {
    if (!own) continue;
    const small = (own.end - own.start) / 3;
    for (const at of sections) {
      if (at <= own.start || at >= own.end) continue;
      if (own.end - at < small) own.end = whole.slice(0, at).trimEnd().length;
      else if (at - own.start < small) own.start = at;
    }
  }
  // The longest give way first when there are too many pages.
  const lengthOf = (passage: Stretch | null) => (passage ? passage.end - passage.start : 0);
  const most = maxPassageMarks(chars) * MARK_CHARS * 1.15;
  while (passages.reduce((sum, passage) => sum + lengthOf(passage), 0) > most) {
    const longest = passages.reduce((a, b) => (lengthOf(b) > lengthOf(a) ? b : a));
    if (!longest || lengthOf(longest) < 2 * MARK_CHARS) break;
    const cut = longest.end - MARK_CHARS;
    const stop = /[.!?]["”’)]*\s/.exec(whole.slice(cut, longest.end));
    longest.end = stop ? cut + stop.index + stop[0].length : cut;
  }
  /** To the end of the sentence, when it stops within one. */
  const wholeTo = (at: number) => {
    if (/[.!?…:]["”’)\]]*\d{0,3}\s*$/.test(whole.slice(Math.max(0, at - 12), at))) return at;
    const stop = /[.!?]["”’)]*(?=\d{0,3}\s|$)/.exec(whole.slice(at, at + SENTENCE_CHARS));
    return stop ? at + stop.index + stop[0].length : at;
  };
  const passage = async (stretch: Stretch): Promise<Passage> => {
    const { start, end: stop } = pastHeadings(stretch);
    const end = wholeTo(stop);
    const sentence = /^[\s\S]*?[.!?]["”’)]*(?=\s)/.exec(
      book.text.slice(start, start + SENTENCE_CHARS),
    );
    return {
      start,
      end,
      cfi: await cfiAt(start, start + (sentence?.[0].length ?? SENTENCE_CHARS / 4)),
      endCfi: await cfiAt(end - 1),
      opens: whole.slice(start, end).split(/\s+/, WORDS_SHOWN).join(' '),
      closes: whole.slice(start, end).trim().split(/\s+/).slice(-WORDS_SHOWN).join(' '),
    };
  };
  /** A quotation as the book has it: from the start of its sentence when that is near. */
  const quote = async ({ start, end }: Stretch) => {
    const before = whole.slice(Math.max(0, start - LEAD_CHARS), start);
    const stop = [...before.matchAll(SENTENCE_START)].at(-1);
    const isWhole = !!stop || start <= LEAD_CHARS || blocks.includes(start);
    const from = stop ? start - before.length + stop.index + stop[0].length : start;
    const said = whole.slice(from, end);
    const isDone = /[.!?…]["”’)]*$/.test(said) || /^["”’)]*[.!?]/.test(whole.slice(end));
    return {
      text: `${isWhole ? '' : '…'}${said}${isDone ? '' : '…'}`,
      cfi: await cfiAt(from, end),
    };
  };
  const { left, map: _map, ...rest } = draft;
  const map = await mend(passages);
  return {
    ...rest,
    map: await Promise.all(
      map.map(async ({ said, span: _span, seen: _seen, ...idea }, i) => {
        const pages = passages[i];
        const found = said ? index.find(said) : undefined;
        const { figure } = idea;
        const isSound =
          figure?.kind !== 'bars' || figure.bars.every((b) => index.hasNumber(b.value));
        return {
          ...idea,
          figure: isSound ? figure : undefined,
          quote: found && (await quote(found)),
          // The chapter shown with the idea goes by it.
          at: pages ? marks.findLastIndex(({ start }) => start <= pages.start) + 1 : idea.at,
          read: pages ? await passage(pages) : undefined,
        };
      }),
    ),
    skipped: await Promise.all(
      left.map(async ({ title, why, ...span }) => ({
        title,
        why,
        ...(await passage(passageOf(span))),
      })),
    ),
  };
};

const SENTENCE_CHARS = 400;
/** The end of the sentence before, with the number of a note stuck to it. */
const SENTENCE_START = /[.!?]["”’)]*\d{0,3}\s+/g;
/** How far back a quotation may be taken to the start of its sentence. */
const LEAD_CHARS = 80;
/** Of a passage at either end, to say in words where it is. */
const WORDS_SHOWN = 10;

/** Around a quotation, for the check: about a page on either side. */
const CHECK_CHARS = 1_800;
/** Of the pages the AI gave, for the check. */
const CHECK_PASSAGE_CHARS = 5_000;
/** The other places that may prove an idea, for the check. */
const CHECK_PLACES = 3;

/**
 * Holds each idea against the pages that may prove it, in a request of its own:
 * an idea the pages say otherwise is put right, one they don't say is dropped,
 * and the pages worth reading, the question and the quotation are chosen from
 * them. What the book's case depends on and no idea says is written here.
 */
const check = async (
  draft: DraftAnalysis,
  book: CollectedBook,
  index: BookIndex,
  evidence: Evidence,
  plainness: Plainness,
  request: (prompt: string) => Promise<string>,
): Promise<{ draft: DraftAnalysis; dropped: string[]; fixed: string[] }> => {
  const { marks, chars } = book;
  const { map, weakest, links } = draft;
  /** What the case depends on, when no idea says it. */
  const forgotten =
    weakest &&
    map.every(
      ({ title, detail, question, answer }) =>
        evidence.covers(weakest.text, [title, detail, question, answer].join(' ')) < MIN_COVERED,
    )
      ? weakest
      : undefined;
  /** The likeliest places, each once and in order. */
  const together = (stretches: Stretch[]) => {
    const apart: Stretch[] = [];
    for (const { start, end } of stretches.sort((a, b) => a.start - b.start)) {
      const last = apart.at(-1);
      if (last && start <= last.end) last.end = Math.max(last.end, Math.min(chars, end));
      else apart.push({ start: Math.max(0, start), end: Math.min(chars, end) });
    }
    return apart;
  };
  const shown = map.map((idea) => {
    const found = idea.said ? index.find(idea.said) : undefined;
    const from = idea.span && marks[idea.span.from - 1]!.start;
    const stretches = evidenceFor(idea, evidence).best(CHECK_PASSAGE_CHARS, CHECK_PLACES);
    if (found) stretches.push({ start: found.start - CHECK_CHARS, end: found.end + CHECK_CHARS });
    if (from !== undefined) {
      const end = endOf(marks, chars, idea.span!.to);
      stretches.push({ start: from, end: Math.min(end, from + CHECK_PASSAGE_CHARS) });
    }
    return together(stretches);
  });
  const pagesOf = (stretches: Stretch[]) =>
    `PAGES:\n${stretches.map((stretch) => withLines(book, stretch)).join('\n[…]\n')}`;
  const { asks = '', core } = draft;
  const heavyTop = plainness.heavyWords(`${asks}\n${core}`);
  const top = [
    `THE BOOK ASKS: ${asks}\nIT ANSWERS: ${core}`,
    ...(heavyTop.length ? [`TOO HEAVY: ${heavyTop.join(', ')}`] : []),
  ].join('\n');
  const entries = map.map((idea, i) => {
    const strangers = strangersOf(idea, index);
    const heavy = plainness.heavyWords(`${idea.title}\n${idea.detail}`);
    return [
      `IDEA ${i + 1}: ${idea.title}\n${idea.detail}`,
      `PROOF: ${idea.proof ?? ''}\nAGAINST: ${idea.against ?? ''}`,
      idea.figure && `PICTURE: ${figureToText(idea.figure)}`,
      `QUESTION: ${idea.question ?? ''}\nQUOTE: ${idea.said ?? ''}`,
      strangers.length && `NOT IN THE BOOK: ${strangers.join(', ')}`,
      heavy.length && `TOO HEAVY: ${heavy.join(', ')}`,
      `\n${pagesOf(shown[i]!)}`,
    ]
      .filter(Boolean)
      .join('\n');
  });
  if (weakest) {
    const stretches = evidence
      .of(weakest.text, amountsIn(weakest.text))
      .best(CHECK_PASSAGE_CHARS, CHECK_PLACES);
    if (weakest.at) {
      const { start } = marks[weakest.at - 1]!;
      stretches.push({ start, end: start + CHECK_PASSAGE_CHARS });
    }
    shown.push(together(stretches));
    entries.push(
      [
        `WEAKEST LINK: ${weakest.text}`,
        forgotten && `IDEA ${map.length + 1}, TO WRITE: ${weakest.text}`,
        `\n${pagesOf(shown.at(-1)!)}`,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }
  const raw = await readJson(await request([top, ...entries].join('\n\n=====\n\n')));
  const verdicts = new Map(list(raw?.['ideas']).map((v) => [Number(v['idea']), v]));
  /** The pages it chose, when they are among the ones it was shown. */
  const seenIn = (stretches: Stretch[], read: Record<string, unknown>): Stretch | undefined => {
    for (const { start, end } of stretches) {
      const first = index.find(text(read['first']), start, end);
      const last = first && index.find(text(read['last']), first.start, end);
      if (last && last.end - first.start <= MAX_MARKS_AN_IDEA * MARK_CHARS) {
        return { start: first.start, end: last.end };
      }
    }
    return undefined;
  };
  type Entry = { number: number; isWrong: boolean; idea: DraftAnalysis['map'][number] };
  const fixed: string[] = [];
  const checked = map.map((idea, i): Entry => {
    const verdict = verdicts.get(i + 1) ?? {};
    const isOff = verdict['holds'] === 'partly' || verdict['holds'] === 'no';
    const [title, detail] = [toReader(verdict['title']), toReader(verdict['explain'])];
    const grades = [oneOf(SUPPORTS, verdict['support']), BASES.get(text(verdict['basis']))];
    // The poorer one: an AI that is asked how good a proof is says "strong".
    const support = SUPPORTS.findLast((grade) => grades.includes(grade));
    const proof = toReader(verdict['proof']);
    const [question, answer] = [toReader(verdict['question']), toReader(verdict['answer'])];
    if (isOff && title) {
      const wrong = text(verdict['wrong']);
      fixed.push(wrong ? `${idea.title} (${wrong})` : idea.title);
    }
    // Its choice was made with the pages in front of it.
    const quotes = [text(verdict['quote']), idea.said ?? ''].filter(Boolean);
    return {
      number: i,
      // One that was put right is worth more than none.
      isWrong: verdict['holds'] === 'no' && !(title && detail),
      idea: {
        ...idea,
        // Written from the pages, the two of them together.
        ...(title && detail ? { title, detail } : {}),
        // The grade that goes with the proof; else the lower of the two, as the
        // first comes from the one who made the case.
        support:
          support &&
          (proof || SUPPORTS.indexOf(support) > SUPPORTS.indexOf(idea.support ?? support))
            ? support
            : (idea.support ?? support),
        proof: proof || idea.proof,
        against: toReader(verdict['against']) || idea.against,
        // All null when it could make nothing of the pages.
        figure:
          'figure' in verdict && verdict['title'] !== null
            ? toFigure(verdict['figure'])
            : idea.figure,
        ...(question && answer ? { question, answer } : {}),
        seen: seenIn(shown[i]!, objectOf(verdict['read'])),
        said: quotes.find((quote) => index.find(quote)) ?? quotes[0],
      },
    };
  });
  const sound = checked.filter(({ isWrong }) => !isWrong);
  // A guide with too little left says more about the check than about the ideas.
  const kept = sound.length < 3 ? checked : sound;
  const startOf = ({ seen, span }: DraftAnalysis['map'][number]) =>
    seen?.start ?? (span ? marks[span.from - 1]!.start : 0);

  const written = forgotten && verdicts.get(map.length + 1);
  if (written && written['holds'] !== 'no') {
    const seen = seenIn(shown.at(-1)!, objectOf(written['read']));
    const idea = { ...toIdea(written, marks.length), seen };
    const isBorneOut = !!seen || (!!idea.said && !!index.find(idea.said));
    // The same pages prove the same idea.
    const isThere = kept.some(({ idea: { seen: other } }) => {
      const shared =
        seen && other ? Math.min(seen.end, other.end) - Math.max(seen.start, other.start) : 0;
      return seen && shared > (seen.end - seen.start) / 2;
    });
    if (idea.title && idea.detail && idea.question && isBorneOut && !isThere) {
      // Before the ideas that all come later in the book.
      let place = kept.length;
      while (place > 0 && startOf(kept[place - 1]!.idea) > startOf(idea)) place--;
      kept.splice(place, 0, { number: map.length, isWrong: false, idea });
    }
  }
  const placeNow = (number: number) => {
    const place = kept.findIndex((entry) => entry.number === number);
    return place < 0 ? undefined : place;
  };
  const added = placeNow(map.length);
  const item = added ?? (weakest?.item === undefined ? undefined : placeNow(weakest.item));
  /** The top of the guide in plainer words, when they say no more than it did. */
  const plainer = (was: string, said: unknown) => {
    const now = toReader(said);
    const isPlainer = (plainness.weigh(now) ?? 0) <= (plainness.weigh(was) ?? 0);
    return now && isPlainer && !index.strangersIn(now).length ? now : was;
  };
  const link = objectOf(raw?.['weakest']);
  const isFalse = link['holds'] === 'no' && added === undefined;
  /** What it says instead is of the whole book, so of no one idea or place. */
  const instead = toReader(link['text']);
  return {
    draft: {
      ...draft,
      asks: plainer(asks, raw?.['asks']) || undefined,
      core: plainer(core, raw?.['core']),
      map: kept.map(({ idea }) => idea),
      weakest: isFalse
        ? instead
          ? { text: instead }
          : undefined
        : weakest && (weakest.item === undefined || item !== undefined)
          ? { ...weakest, item, ...(instead && { text: instead }) }
          : undefined,
      links: links?.flatMap(({ from, to, label }) => {
        const [a, b] = [placeNow(from), placeNow(to)];
        return a === undefined || b === undefined ? [] : [{ from: a, to: b, label }];
      }),
    },
    dropped: map.filter((_idea, i) => placeNow(i) === undefined).map(({ title }) => title),
    fixed,
  };
};

/** A question is answered on its pages when they hold this share of what the best place does. */
const MIN_ANSWERED = 0.7;
const NUMBERS = /\d+(?:[.,]\d+)*/g;
type Flaw = 'words' | 'quote' | 'question';

/**
 * Has the ideas put right in which something can be told to be wrong: words
 * heavier than the book's, a quotation from elsewhere, or a question that the
 * pages leave open. Whatever comes back is held to the same.
 */
const mendIdeas = async (
  map: DraftAnalysis['map'],
  passages: (Stretch | null)[],
  book: CollectedBook,
  { index, evidence, plainness }: { index: BookIndex; evidence: Evidence; plainness: Plainness },
  request: (prompt: string) => Promise<string>,
): Promise<{ map: DraftAnalysis['map']; flaws: Flaw[][] }> => {
  const { text: whole, chars } = book;
  const told = ({ title, detail }: { title: string; detail: string }) => `${title}\n${detail}`;
  const weightOf = (idea: { title: string; detail: string }) => plainness.weigh(told(idea)) ?? 0;
  const isWithin = (said: string, pages: Stretch) => !!index.find(said, pages.start, pages.end);
  const isAnswered = (asked: string, pages: Stretch) => {
    const best = spotFor(asked, evidence, whole, 0, chars).share;
    const here = spotFor(asked, evidence, whole, pages.start, pages.end).share;
    // Nowhere in the book, as in another language, it says nothing.
    return best < MIN_EVIDENCE || here >= best * MIN_ANSWERED;
  };
  const flaws = map.map((idea, i): Flaw[] => {
    const pages = passages[i];
    const found: Flaw[] = weightOf(idea) > TOO_HEAVY ? ['words'] : [];
    if (!pages) return found;
    const { said, question, answer = '' } = idea;
    if (said && index.find(said) && !isWithin(said, pages)) found.push('quote');
    if (question && !isAnswered(`${question} ${answer}`, pages)) found.push('question');
    return found;
  });
  if (!flaws.some((found) => found.length)) return { map, flaws };
  const entries = map.flatMap((idea, i) => {
    const pages = passages[i];
    const found = flaws[i]!;
    if (!found.length) return [];
    const wrong = {
      words: `TOO HEAVY: ${plainness.heavyWords(told(idea)).join(', ')}`,
      quote: 'THE QUOTE IS NOT FROM THESE PAGES',
      question: 'THESE PAGES DO NOT ANSWER THE QUESTION',
    };
    return [
      [
        `IDEA ${i + 1}: ${told(idea)}`,
        `QUOTE: ${idea.said ?? ''}`,
        `QUESTION: ${idea.question ?? ''}\nANSWER: ${idea.answer ?? ''}`,
        `WRONG: ${found.map((flaw) => wrong[flaw]).join('; ')}`,
        ...(pages ? [`\nPAGES:\n${withLines(book, pages)}`] : []),
      ].join('\n'),
    ];
  });
  const raw = await readJson(await request(entries.join('\n\n=====\n\n')));
  const mended = map.map((idea, i) => {
    const said = list(raw?.['ideas']).find((entry) => Number(entry['idea']) === i + 1);
    const found = flaws[i]!;
    if (!said || !found.length) return idea;
    const pages = passages[i];
    const now = { ...idea };
    const quote = text(said['quote']);
    const isQuoted = found.includes('quote') && !!pages && isWithin(quote, pages);
    if (isQuoted) now.said = quote;
    const [question, answer] = [toReader(said['question']), toReader(said['answer'])];
    if (found.includes('question') && pages && question && answer) {
      if (isAnswered(`${question} ${answer}`, pages)) Object.assign(now, { question, answer });
    }
    const plain = { title: toReader(said['title']), detail: toReader(said['explain']) };
    if ((found.includes('words') || isQuoted) && plain.title && plain.detail) {
      const isPlain = weightOf(plain) < Math.max(weightOf(idea), TOO_HEAVY);
      // Nothing that is neither in the idea nor on its pages.
      const known = `${told(idea)}\n${pages ? whole.slice(pages.start, pages.end) : ''}`;
      const had = new Set([...(known.match(NUMBERS) ?? []), ...strangersOf(idea, index)]);
      const isKnown = [
        ...(told(plain).match(NUMBERS) ?? []),
        ...strangersOf({ detail: told(plain) }, index),
      ].every((fact) => had.has(fact));
      if (isPlain && isKnown) Object.assign(now, plain);
    }
    return now;
  });
  return { map: mended, flaws };
};

/** Words by which the check speaks of its own work, however often it is told not to. */
const OWN_WORK =
  /\b(?:the|this) (?:guide|draft|summary)\b|\b(?:these|the (?:given|provided)) (?:pages|passages|text|excerpts?)\b|\bthe author (?:does not|doesn['’]t|only|merely)\b|\bleans? (?:most(?:ly)? )?on\b/i;
/** What the check wrote, without the sentences that are not for the reader. */
const toReader = (value: unknown) =>
  text(value)
    .split(/(?<=[.!?]["”’)]*)\s+/)
    .filter((sentence) => !OWN_WORK.test(sentence))
    .join(' ');

/** Asks one model for a JSON object, and waits for it no longer than `timeoutMs`. */
export const askForJson = async (
  translator: CustomTranslator,
  system: string,
  prompt: string,
  signal: AbortSignal,
  timeoutMs: number,
) => {
  signal.throwIfAborted();
  // Our own controller, as in explainInContext, so a finished request's signal
  // never fires into tauriFetch.
  const controller = new AbortController();
  const abort = () => controller.abort();
  let timer: ReturnType<typeof setTimeout>;
  // A reader who switches apps during a long request freezes this one; the
  // reply may be waiting when the timer fires late, so it waits again.
  const wait = () => {
    const due = Date.now() + timeoutMs;
    timer = setTimeout(() => {
      if (Date.now() - due > FROZEN_MS) wait();
      else abort();
    }, timeoutMs);
  };
  wait();
  signal.addEventListener('abort', abort, { once: true });
  try {
    const reply = await generateChatText(translator, {
      system,
      prompt,
      maxRetries: 1,
      abortSignal: controller.signal,
      json: true,
      // Nobody asked for it, so nobody is to be told that another model answered.
      backup: false,
    });
    return await readJson(stripReasoning(reply));
  } catch (err) {
    if (signal.aborted) throw cancelled();
    if (controller.signal.aborted) throw new Error(_('The AI took too long to answer.'));
    throw err;
  } finally {
    clearTimeout(timer!);
    signal.removeEventListener('abort', abort);
  }
};

/** The titles so far, as a reply writes them anew, each with the number of its idea. */
const retitled = (titles: string[], reply: string) => {
  const now = [...titles];
  let number = 0;
  const parts = /"idea"\s*:\s*(\d+)|"title"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"explain"/g;
  for (const [, idea, title] of reply.matchAll(parts)) {
    if (idea) number = Number(idea);
    else if (now[number - 1]) now[number - 1] = JSON.parse(title!) as string;
  }
  return now;
};

/** How the making of a guide is getting on. */
export interface GuideProgress {
  step: 'reading' | 'checking';
  /** The models at work, the last one asked last; none while all are busy. */
  models: string[];
  /** The ideas found so far. */
  titles: string[];
}

/** The titles of the ideas in a reply that is still being written. */
const titlesIn = (reply: string) =>
  [...reply.matchAll(/"title"\s*:\s*("(?:[^"\\]|\\.)*")\s*,\s*"explain"/g)].map(
    ([, title]) => JSON.parse(title!) as string,
  );

interface AnalyseInput {
  appService: AppService;
  translator: CustomTranslator;
  book: Book;
  bookDoc: BookDoc;
  targetLang: string;
  /** Written by the small model, whose limit is seldom reached. */
  isLight?: boolean;
  onProgress?: (progress: GuideProgress) => void;
}

const analyse = async (input: AnalyseInput, signal: AbortSignal): Promise<SavedAnalysis> => {
  const { appService, translator, book, bookDoc, targetLang, isLight, onProgress } = input;
  const writer = new GuideWriter(translator, isLight);
  const startedAt = Date.now();
  const since = (at: number) => `${Math.round((Date.now() - at) / 1000)} s`;
  const times: string[] = [];
  let progress: GuideProgress = { step: 'reading', models: [], titles: [] };
  const show = (change: Partial<GuideProgress>) => {
    progress = { ...progress, ...change };
    onProgress?.(progress);
  };
  /** With `read`, an answer it makes nothing of is passed over for the next model's. */
  const write = <T = string>(
    step: string,
    system: string,
    prompt: string,
    {
      json = true,
      effort = 'medium' as 'low' | 'medium',
      read = async (reply: string) => reply as T | null,
    } = {},
  ) =>
    writer.write({
      request: async (model, { signal, onText }) => {
        const askedAt = Date.now();
        let first = '';
        const reply = await generateChatText(model, {
          system,
          prompt,
          // The next model is asked rather than the same one twice.
          maxRetries: 0,
          backup: false,
          abortSignal: signal,
          json,
          isWhole: true,
          effort,
          onText: (text) => {
            onText();
            first ||= ` (first words after ${since(askedAt)})`;
            const { titles: shown } = progress;
            // The one that has begun is the one that will be done.
            if (progress.models.length > 1) show({ models: [model.model ?? ''] });
            const titles = progress.step === 'reading' ? titlesIn(text) : retitled(shown, text);
            // Never fewer than were shown, when another model begins anew.
            if (titles.length < shown.length || titles.join('\n') === shown.join('\n')) return;
            show({ titles });
          },
        }).catch((err) => {
          times.push(
            `${step}: ${model.model} ${signal.aborted ? 'given up' : 'failed'} after ${since(askedAt)}`,
          );
          throw err;
        });
        times.push(`${step}: ${model.model} ${since(askedAt)}${first}`);
        const answer = await read(stripReasoning(reply));
        if (!answer) throw new AnswerError(_('The answer could not be read.'));
        return answer;
      },
      signal,
      pause: (ms) => pause(ms, signal),
      onAsked: (models) => show({ models }),
    });
  const collected = await collectBook(bookDoc, signal);
  const { parts, marks, chars, text: whole } = collected;
  if (!chars) throw new Error(_('This book has no text to read. It may be a scan.'));
  let prompt = parts[0]!;
  if (parts.length > 1) {
    const notes: string[] = [];
    for (const part of parts) {
      notes.push(await write('notes', buildNotesPrompt(), part, { json: false }));
      await pause(PART_PAUSE_MS, signal);
    }
    prompt = notes.join('\n\n');
  }
  const system = buildAnalysisPrompt(targetLang, { marks: marks.length, chars });
  const draft = await write('reading', system, prompt, {
    read: (reply) => parseAnalysis(reply, marks.length),
  });
  const index = new BookIndex(whole);
  const evidence = new Evidence(whole);
  const plainness = new Plainness(whole);
  /** The one that wrote most of what is read. */
  let { model } = writer;
  const weights: string[] = [];
  const weigh = ({ map }: DraftAnalysis) => {
    const weight = plainness.weigh(
      map.map(({ title, detail }) => `${title}\n${detail}`).join('\n'),
    );
    if (weight !== undefined) weights.push(`${weight > 0 ? '+' : ''}${weight.toFixed(1)}`);
  };
  weigh(draft);
  let checked = draft;
  let dropped: string[] | undefined;
  let fixed: string[] | undefined;
  let unchecked: string | undefined;
  if (draft.map.length) {
    show({ step: 'checking', titles: draft.map.map(({ title }) => title) });
    try {
      const system = buildWritingPrompt(targetLang, passageLength(chars, draft.map.length));
      ({
        draft: checked,
        dropped,
        fixed,
      } = await check(draft, collected, index, evidence, plainness, (pages) =>
        write('writing', system, pages),
      ));
      model = writer.model;
      weigh(checked);
    } catch (err) {
      signal.throwIfAborted();
      // The guide stands on its own; what can be looked up still is.
      console.warn('The analysis was not checked', err);
      unchecked = err instanceof Error ? err.message : String(err);
    }
  }
  let sentBack = '';
  const mend = async (passages: (Stretch | null)[]) => {
    if (unchecked || !checked.map.length) return checked.map;
    try {
      const { map, flaws } = await mendIdeas(
        checked.map,
        passages,
        collected,
        { index, evidence, plainness },
        (ideas) => write('mending', buildMendingPrompt(targetLang), ideas, { effort: 'low' }),
      );
      sentBack = flaws
        .flatMap((found, i) => (found.length ? [`${i + 1} (${found.join(', ')})`] : []))
        .join('; ');
      checked = { ...checked, map };
      if (sentBack) weigh(checked);
    } catch (err) {
      signal.throwIfAborted();
      console.warn('The guide was not mended', err);
    }
    return checked.map;
  };
  const result = await settle(checked, collected, index, evidence, mend);
  signal.throwIfAborted();
  const { passedOver } = writer;
  const strangers = [...new Set(checked.map.flatMap((idea) => strangersOf(idea, index)))];
  const saved: SavedAnalysis = {
    result,
    marks,
    chars,
    createdAt: Date.now(),
    model,
    isLight,
    passedOver,
    dropped,
    fixed,
    unchecked,
    times: [`${since(startedAt)} in all`, ...times],
    notes: [
      weights.length ? `Words against the book’s: ${weights.join(', then ')}` : '',
      sentBack && `Sent back: ${sentBack}`,
      strangers.length ? `Not in the book: ${strangers.join(', ')}` : '',
      draft.threads?.length ? `Runs through the book: ${draft.threads.join('; ')}` : '',
    ].filter(Boolean),
  };
  await appService.writeFile(getAnalysisFilename(book), 'Books', JSON.stringify(saved));
  return saved;
};

interface Running {
  promise: Promise<SavedAnalysis>;
  cancel: () => void;
}
const running = new Map<string, Running>();

/** The analysis of a book in progress, which goes on when its dialog closes. */
export const runningAnalysis = (bookHash: string) => running.get(bookHash);

/** Analyses a book and saves the result, or joins the run already in progress. */
export const analyseBook = (input: AnalyseInput): Promise<SavedAnalysis> => {
  const { hash } = input.book;
  const current = running.get(hash);
  if (current) return current.promise;
  const controller = new AbortController();
  const promise = analyse(input, controller.signal).finally(() => running.delete(hash));
  running.set(hash, { promise, cancel: () => controller.abort() });
  return promise;
};
