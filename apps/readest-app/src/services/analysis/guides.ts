/** Where the reader stands in the guides to their books, and what comes back to be remembered. */
import { bookMinutes } from './analysis';
import type { Verdict } from './verdict';

/** Kept in the settings, by book hash. */
export interface BookGuide {
  verdict?: Verdict;
  /** Judged, with nothing to say: a short text, a comic, a scan. */
  isSkipped?: boolean;
  /** The reader's own choice, which beats the verdict. */
  way?: 'skim' | 'read';
  /** How long each idea takes, once the guide is made. */
  minutes?: number[];
  /** Whether the answer to an idea's question was known, and when it was last asked. */
  answers?: Record<number, { knew: boolean; at: number }>;
  /** Reviews done so far, and when the next is due. */
  review?: { round: number; due: number };
}
export type BookGuides = Record<string, BookGuide>;

/** Days until the first review, and after each. */
const REVIEW_DAYS = [1, 4, 14];
const QUESTIONS_A_REVIEW = 3;
/** A review is there from the morning of its day. */
const MORNING_HOUR = 4;

export const wayOf = (guide?: BookGuide): 'skim' | 'read' =>
  guide?.way ?? (guide?.verdict?.way === 'skim' ? 'skim' : 'read');

const indexes = ({ minutes = [] }: BookGuide) => minutes.map((_, i) => i);
const isAnswered = ({ answers }: BookGuide, idea: number) => !!answers?.[idea];

export const answeredCount = (guide: BookGuide) =>
  indexes(guide).filter((i) => isAnswered(guide, i)).length;

export const isGuideDone = (guide: BookGuide) =>
  !!guide.minutes?.length && answeredCount(guide) === guide.minutes.length;

/** The idea to go on with: the one after the last answered, or one jumped over. */
export const nextIdea = (guide: BookGuide): number => {
  const all = indexes(guide);
  const last = all.findLast((i) => isAnswered(guide, i)) ?? -1;
  const open = all.filter((i) => !isAnswered(guide, i));
  return open.find((i) => i > last) ?? open[0] ?? 0;
};

export const minutesLeft = (guide: BookGuide): number =>
  (guide.minutes ?? []).reduce((sum, m, i) => sum + (isAnswered(guide, i) ? 0 : m), 0);

const inDays = (now: number, days: number) => {
  const date = new Date(now);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    MORNING_HOUR,
  ).getTime();
};

export const answerIdea = (
  guide: BookGuide,
  idea: number,
  knew: boolean,
  now: number,
): BookGuide => ({
  ...guide,
  answers: { ...guide.answers, [idea]: { knew, at: now } },
  // Ideas gone back to later don't start the reviews again.
  review: guide.review?.round ? guide.review : { round: 0, due: inDays(now, REVIEW_DAYS[0]!) },
});

export const answerReview = (
  guide: BookGuide,
  results: Record<number, boolean>,
  now: number,
): BookGuide => {
  const round = (guide.review?.round ?? 0) + 1;
  const days = REVIEW_DAYS[round];
  return {
    ...guide,
    answers: {
      ...guide.answers,
      ...Object.fromEntries(
        Object.entries(results).map(([idea, knew]) => [idea, { knew, at: now }]),
      ),
    },
    review: { round, due: days ? inDays(now, days) : Infinity },
  };
};

export interface DueReview {
  hash: string;
  ideas: number[];
}

/** The books with a review due, the longest due first, and the ideas to ask about. */
export const dueReviews = (guides: BookGuides, now: number): DueReview[] =>
  Object.entries(guides)
    // Infinity is saved as null.
    .filter(([, guide]) => guide.review?.due && guide.review.due <= now)
    .filter(([, guide]) => guide.way !== 'read')
    .sort(([, a], [, b]) => a.review!.due - b.review!.due)
    .map(([hash, guide]) => ({
      hash,
      ideas: indexes(guide)
        .filter((i) => isAnswered(guide, i))
        .sort((a, b) => {
          const [one, other] = [guide.answers![a]!, guide.answers![b]!];
          return Number(one.knew) - Number(other.knew) || one.at - other.at;
        })
        .slice(0, QUESTIONS_A_REVIEW),
    }))
    .filter(({ ideas }) => ideas.length);

/** How long a guide will take, before there is one. */
export const guessGuideMinutes = (chars: number): number =>
  Math.min(180, Math.max(10, Math.round((bookMinutes(chars) * 0.17 + 10) / 5) * 5));
