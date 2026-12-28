import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { passageMinutes, type AnalysisResult } from '@/services/analysis/analysis';
import type { BookGuide } from '@/services/analysis/guides';
import { formatMinutes } from '@/utils/time';

interface GuideEndProps {
  result: AnalysisResult;
  guide: BookGuide;
  onHome: () => void;
  onGo: (cfi: string) => void;
  onDone: () => void;
}

/** What the reader has now, what they haven't read, and when it comes back. */
const GuideEnd: React.FC<GuideEndProps> = ({ result, guide, onHome, onGo, onDone }) => {
  const _ = useTranslation();
  const answers = Object.values(guide.answers ?? {});
  const knew = answers.filter((answer) => answer.knew).length;
  const time = formatMinutes(
    (guide.minutes ?? []).reduce((sum, minutes) => sum + minutes, 0),
    _,
  );
  const reviews = [_('Tomorrow'), _('4 days later'), _('2 weeks later')];
  return (
    <div className='min-h-0 grow overflow-y-auto'>
      <div className='mx-auto flex min-h-full max-w-xl flex-col px-6 pb-6 pt-7'>
        <p className='text-label text-base-content/75'>{_('Guide finished')}</p>
        <h1 className='text-display mt-4.5 text-[2.625rem]'>
          {_('You have the whole case, in about {{time}}', { time })}
        </h1>
        <p className='text-base-content/85 mt-4 leading-normal'>
          {_('{{count}} ideas, and {{knew}} of {{total}} questions right.', {
            count: result.map.length,
            knew,
            total: answers.length,
          })}
        </p>
        {!!result.skipped?.length && (
          <section className='mt-9'>
            <h2 className='text-display text-[1.6875rem]'>{_('What you skipped')}</h2>
            <p className='text-base-content/85 mt-2 text-[0.9375rem]'>
              {_('So you know what you haven’t read.')}
            </p>
            <ul className='border-base-content/15 eink:border-base-content mt-3 border-t'>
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
                        className='text-base-content/85 mt-1.5 block text-[0.9375rem] leading-normal'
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
        <section className='guide-panel -mx-3 mt-8 rounded-[22px] px-5 py-5.5'>
          <p className='text-label'>{_('To keep it')}</p>
          <h2 className='text-display mt-2.5 text-[1.4375rem]'>
            {_('Three short reviews, on Today')}
          </h2>
          <ol className='mt-5 grid grid-cols-3 gap-2'>
            {reviews.map((when, i) => (
              <li
                key={when}
                className={`border-t-3 pt-2.5 text-[0.9375rem] ${i ? 'border-(--guide-rule)' : 'guide-tick'}`}
              >
                {when}
              </li>
            ))}
          </ol>
        </section>
        <div className='mt-auto flex flex-col gap-1.5 pt-7'>
          <button
            type='button'
            className='press btn btn-contrast text-label h-13.5 w-full rounded-full text-[0.8125rem] font-medium'
            onClick={onDone}
          >
            {_('Done with this book')}
          </button>
          <button
            type='button'
            className='press text-label h-12 w-full rounded-full text-[0.8125rem]'
            onClick={onHome}
          >
            {_('Back to all ideas')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default GuideEnd;
