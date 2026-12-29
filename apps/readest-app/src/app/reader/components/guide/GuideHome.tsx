import clsx from 'clsx';
import React, { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import {
  analysisToText,
  passageMinutes,
  type Rating,
  type SavedAnalysis,
  type Support,
} from '@/services/analysis/analysis';
import {
  answeredCount,
  isGuideDone,
  minutesLeft,
  nextIdea,
  type BookGuide,
} from '@/services/analysis/guides';
import { formatMinutes } from '@/utils/time';
import AnalysisDiagram, { hasDiagram } from '../AnalysisDiagram';
import { useProofNames } from './proof';

interface GuideHomeProps {
  saved: SavedAnalysis;
  guide: BookGuide;
  label: string;
  onIdea: (idea: number) => void;
  onEnd: () => void;
  onOpenBook: () => void;
  onGo: (cfi: string) => void;
  onMakeAgain: () => void;
}

const TICKS: Record<Support, number> = { weak: 1, mixed: 2, strong: 3 };

const Heading: React.FC<{ children: React.ReactNode; aside?: string }> = ({ children, aside }) => (
  <div className='flex items-baseline justify-between gap-3'>
    <h2 className='text-display text-[1.6875rem]'>{children}</h2>
    {aside && <p className='text-label text-base-content/75 shrink-0'>{aside}</p>}
  </div>
);

/** How much of each chapter the guide's pages take, by the chapter's length. */
const useChapterShares = ({ result, marks, chars }: SavedAnalysis) => {
  const starts = result.chapters
    .map(({ at, title }) => ({ title, start: at ? (marks[at - 1]?.start ?? -1) : -1 }))
    .filter(({ start }) => start >= 0);
  return starts.flatMap(({ title, start }, i) => {
    const end = starts[i + 1]?.start ?? chars;
    if (end <= start) return [];
    const read = result.map.reduce(
      (sum, idea) =>
        sum +
        (idea.read
          ? Math.max(0, Math.min(end, idea.read.end) - Math.max(start, idea.read.start))
          : 0),
      0,
    );
    return [{ title, size: end - start, share: Math.min(1, read / (end - start)) }];
  });
};

/** The whole guide at a glance: the big idea, the ideas to go through, and what else there is. */
const GuideHome: React.FC<GuideHomeProps> = ({
  saved,
  guide,
  label,
  onIdea,
  onEnd,
  onOpenBook,
  onGo,
  onMakeAgain,
}) => {
  const _ = useTranslation();
  const proofs = useProofNames();
  const [isCopied, setIsCopied] = useState(false);
  const { result, marks } = saved;
  const { map: ideas, weakest, chapters } = result;
  const chapterShares = useChapterShares(saved);
  const next = nextIdea(guide);
  const isDone = isGuideDone(guide);
  const left = formatMinutes(minutesLeft(guide), _);
  const goToMark = (at: number) => {
    const mark = marks[at - 1];
    if (mark) onGo(mark.cfi);
  };
  const ratings: Record<Rating, string> = {
    must: _('Must read'),
    worth: _('Worth reading'),
    skim: _('Skim'),
    skip: _('Skip'),
  };

  return (
    <div className='min-h-0 grow overflow-y-auto'>
      <div className='mx-auto max-w-xl pb-10'>
        <div className='flex min-h-11 items-center justify-between gap-4 px-6 pt-3'>
          <p className='text-label text-base-content/75 truncate'>{label}</p>
          <button
            type='button'
            className='press text-label min-h-11 shrink-0 underline underline-offset-4'
            onClick={onOpenBook}
          >
            {_('Open the book')}
          </button>
        </div>
        <div className='guide-panel mx-3 mt-2 rounded-[22px] px-5 pb-5.5 pt-6.5'>
          <p className='text-label'>{result.asks || _('The big idea')}</p>
          <h1 className='text-display mt-3.5 text-[1.9375rem]' dir='auto'>
            {result.core}
          </h1>
          <button
            type='button'
            className='press guide-paper eink-contrast text-label mt-6 flex h-13 w-full items-center justify-between rounded-full px-5 text-[0.8125rem] font-medium'
            onClick={() => (isDone ? onEnd() : onIdea(next))}
          >
            <span>
              {isDone
                ? _('You have been through it')
                : answeredCount(guide)
                  ? _('Continue at idea {{number}}', { number: next + 1 })
                  : _('Start with idea 1')}
            </span>
            {!isDone && <span>{_('{{time}} left', { time: left })}</span>}
          </button>
        </div>

        <section className='px-6 pt-8.5'>
          <Heading aside={_('Tap any one')}>
            {_('{{count}} ideas', { count: ideas.length })}
          </Heading>
          <ul className='mt-2.5'>
            {ideas.map((idea, i) => {
              const answer = guide.answers?.[i];
              return (
                <li
                  key={`${i}-${idea.title}`}
                  className='border-base-content/15 eink:border-base-content border-b'
                >
                  <button
                    type='button'
                    className='press grid w-full grid-cols-[1.6rem_minmax(0,1fr)_auto] items-start gap-x-2.5 py-4 text-start'
                    onClick={() => onIdea(i)}
                  >
                    <span
                      className={clsx(
                        'text-display text-[1.5625rem]',
                        !isDone && i === next && 'guide-accent',
                        answer && 'opacity-60 eink:opacity-100',
                      )}
                    >
                      {i + 1}
                    </span>
                    <span className={clsx('block', answer && 'opacity-70 eink:opacity-100')}>
                      <span className='text-display block text-xl leading-[1.18]!' dir='auto'>
                        {idea.title}
                      </span>
                      {idea.support && (
                        <span className='text-label mt-2 flex items-center gap-2 opacity-80'>
                          <span aria-hidden='true' className='flex gap-0.75'>
                            {[1, 2, 3].map((tick) => (
                              <span
                                key={tick}
                                className={clsx(
                                  'h-1.5 w-3.5',
                                  tick <= TICKS[idea.support!]
                                    ? 'guide-accent-bg'
                                    : 'not-eink:bg-base-content/20 eink:border eink:border-base-content',
                                )}
                              />
                            ))}
                          </span>
                          {proofs[idea.support]}
                        </span>
                      )}
                    </span>
                    <span className='text-label pt-1.5'>
                      {answer
                        ? answer.knew
                          ? _('Done')
                          : _('Once more')
                        : _('{{minutes}} min', { minutes: guide.minutes?.[i] ?? 0 })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {weakest && (
          <section className='bg-base-100 eink-bordered mx-3 mt-7.5 rounded-[22px] px-5 py-5.5'>
            <h2 className='text-label guide-accent'>{_('Where it could be wrong')}</h2>
            <p className='text-display mt-3 text-[1.3125rem] leading-[1.28]!' dir='auto'>
              {weakest.text}
            </p>
          </section>
        )}

        {hasDiagram(result) && (
          <details className='mt-7.5 px-6'>
            <summary className='press flex min-h-11 cursor-pointer list-none items-baseline justify-between'>
              <span className='text-display text-[1.6875rem]'>{_('How it fits together')}</span>
              <span className='text-label underline underline-offset-4'>{_('Show')}</span>
            </summary>
            <div className='mt-4'>
              <AnalysisDiagram result={result} supports={proofs} onGo={goToMark} />
            </div>
          </details>
        )}

        {chapterShares.length > 1 && (
          <details className='mt-7.5 px-6'>
            <summary className='press block cursor-pointer list-none'>
              <span className='flex items-baseline justify-between gap-3'>
                <span className='text-display text-[1.6875rem]'>{_('How much you read')}</span>
                <span className='text-label underline underline-offset-4'>{_('Chapters')}</span>
              </span>
              <span aria-hidden='true' className='mt-4 flex h-10.5 gap-0.75'>
                {chapterShares.map(({ title, size, share }, i) => (
                  <span
                    key={`${i}-${title}`}
                    className='not-eink:bg-base-content/15 eink:border-base-content flex items-end eink:border'
                    style={{ flex: `${size} 1 0` }}
                  >
                    <span
                      className='guide-accent-bg block w-full'
                      style={{ height: `${share * 100}%` }}
                    />
                  </span>
                ))}
              </span>
            </summary>
            <ul className='mt-4'>
              {chapters.map((chapter, i) => (
                <li
                  key={`${i}-${chapter.title}`}
                  className='border-base-content/15 eink:border-base-content border-b py-3.5'
                >
                  <button
                    type='button'
                    disabled={!chapter.at}
                    className='press block w-full text-start'
                    onClick={() => chapter.at && goToMark(chapter.at)}
                  >
                    <span className='flex items-baseline justify-between gap-4'>
                      <span className='text-display text-lg' dir='auto'>
                        {chapter.title}
                      </span>
                      <span className='text-label shrink-0'>{ratings[chapter.rating]}</span>
                    </span>
                    <span
                      className='text-base-content/80 mt-1 block text-[0.9375rem] leading-normal'
                      dir='auto'
                    >
                      {chapter.point}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}

        {!!result.skipped?.length && (
          <section className='mt-9 px-6'>
            <Heading>{_('Left out of the guide')}</Heading>
            <ul className='mt-2'>
              {result.skipped.map((part) => (
                <li
                  key={part.cfi}
                  className='border-base-content/15 eink:border-base-content border-b'
                >
                  <button
                    type='button'
                    className='press grid w-full grid-cols-[minmax(0,1fr)_auto] gap-3 py-4 text-start'
                    onClick={() => onGo(part.cfi)}
                  >
                    <span>
                      <span className='text-display block text-xl' dir='auto'>
                        {part.title}
                      </span>
                      <span
                        className='text-base-content/80 mt-1.5 block text-[0.9375rem] leading-normal'
                        dir='auto'
                      >
                        {part.why}
                      </span>
                    </span>
                    <span className='text-label guide-accent pt-1'>
                      {_('{{minutes}} min', { minutes: passageMinutes(part) })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className='mt-9 px-6'>
          {saved.isLight && (
            <p className='mb-3 text-sm leading-normal'>
              {_(
                'A smaller AI made this guide, as yours was over its limit. Make it again later for a better one.',
              )}
            </p>
          )}
          <p className='text-base-content/75 text-sm leading-normal'>
            {_(
              'Made by an AI from the text of the book. Its quotes, numbers and pages were looked up in the book. The objections come from general knowledge and were not checked.',
            )}
          </p>
          <div className='mt-2 flex gap-6'>
            <button
              type='button'
              className='press text-label min-h-11 underline underline-offset-4'
              onClick={() => {
                void navigator.clipboard?.writeText(analysisToText(saved));
                setIsCopied(true);
              }}
            >
              {isCopied ? _('Copied') : _('Copy it all')}
            </button>
            <button
              type='button'
              className='press text-label min-h-11 underline underline-offset-4'
              onClick={onMakeAgain}
            >
              {_('Make it again')}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};

export default GuideHome;
