import clsx from 'clsx';
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { MapItem } from '@/services/analysis/analysis';
import IdeaPage from './IdeaPage';

interface IdeaPagerProps {
  ideas: MapItem[];
  at: number;
  isAnswered: (idea: number) => boolean;
  placeOf: (idea: MapItem) => string | undefined;
  onIdea: (idea: number) => void;
  onHome: () => void;
  onReadPages: (idea: number) => void;
  onAsk: (idea: number) => void;
  onShowQuote: (idea: number) => void;
}

/** The ideas side by side: a swipe goes to the next. */
const IdeaPager: React.FC<IdeaPagerProps> = ({
  ideas,
  at,
  isAnswered,
  placeOf,
  onIdea,
  onHome,
  onReadPages,
  onAsk,
  onShowQuote,
}) => {
  const _ = useTranslation();
  const pager = useRef<HTMLDivElement>(null);
  // Where the finger brought it, which needs no scrolling to.
  const shown = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = pager.current;
    if (!el || shown.current === at) return;
    el.children[at]?.scrollIntoView({
      inline: 'start',
      block: 'nearest',
      behavior: shown.current === null ? 'instant' : 'smooth',
    });
    shown.current = at;
  }, [at]);

  const onIdeaRef = useRef(onIdea);
  onIdeaRef.current = onIdea;
  useEffect(() => {
    const el = pager.current;
    if (!el) return;
    const settle = () => {
      const now = Math.round(Math.abs(el.scrollLeft) / Math.max(1, el.clientWidth));
      if (now === shown.current || !el.children[now]) return;
      shown.current = now;
      onIdeaRef.current(now);
    };
    el.addEventListener('scrollend', settle);
    return () => el.removeEventListener('scrollend', settle);
  }, []);

  return (
    <div className='flex min-h-0 grow flex-col'>
      <div className='mx-auto w-full max-w-xl px-6 pt-4'>
        <div
          role='img'
          aria-label={_('Idea {{number}} of {{total}}', { number: at + 1, total: ideas.length })}
          className='flex h-1.25 items-center gap-1.5'
        >
          {ideas.map((idea, i) => (
            <span
              key={`${i}-${idea.title}`}
              className={clsx(
                'flex-1',
                // Without colours, by their height.
                i === at
                  ? 'guide-accent-bg h-1.25'
                  : isAnswered(i)
                    ? 'bg-base-content h-1.25 eink:h-0.75'
                    : 'bg-base-content/20 eink:bg-base-content h-1.25 eink:h-px',
              )}
            />
          ))}
        </div>
        <button
          type='button'
          className='press text-label mt-1 flex min-h-11 items-center underline underline-offset-4'
          onClick={onHome}
        >
          {_('All ideas')}
        </button>
      </div>
      <div
        ref={pager}
        className='no-scrollbar flex min-h-0 grow snap-x snap-mandatory overflow-x-auto overscroll-x-contain'
      >
        {ideas.map((idea, i) => (
          <section
            key={`${i}-${idea.title}`}
            aria-hidden={i !== at}
            inert={i !== at}
            className='h-full w-full shrink-0 snap-start snap-always overflow-y-auto'
          >
            <IdeaPage
              idea={idea}
              place={placeOf(idea)}
              onReadPages={() => onReadPages(i)}
              onAsk={() => onAsk(i)}
              onShowQuote={() => onShowQuote(i)}
            />
          </section>
        ))}
      </div>
    </div>
  );
};

export default IdeaPager;
