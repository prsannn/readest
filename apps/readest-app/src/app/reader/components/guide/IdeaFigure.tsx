import clsx from 'clsx';
import React from 'react';
import type { Figure } from '@/services/analysis/analysis';

/** Amounts side by side: the one it is about in the cover's colour, the rest in the text's. */
const Bars: React.FC<{ bars: Extract<Figure, { kind: 'bars' }>['bars'] }> = ({ bars }) => {
  const most = Math.max(...bars.map(({ value }) => value));
  const named = bars.findIndex(({ isMain }) => isMain);
  const main = named >= 0 ? named : bars.findIndex(({ value }) => value === most);
  return (
    <dl className='flex flex-col gap-4.5'>
      {bars.map(({ label, value, shown }, i) => (
        <div key={`${i}-${label}`}>
          <div className='flex items-baseline justify-between gap-4'>
            <dt className='text-[0.9375rem]' dir='auto'>
              {label}
            </dt>
            <dd className='text-display shrink-0 text-[1.5625rem]'>{shown}</dd>
          </div>
          <div aria-hidden='true' className='mt-1.5 h-6.5'>
            <div
              className={clsx(
                'guide-bar h-full',
                i === main ? 'guide-accent-bg' : 'bg-base-content',
              )}
              style={{ width: `${Math.max(1.5, (value / most) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </dl>
  );
};

/** What brings about what, from top to bottom. */
const Chain: React.FC<{ steps: string[] }> = ({ steps }) => (
  <ol>
    {steps.map((step, i) => (
      <li key={`${i}-${step}`} className='relative flex gap-4 pb-5 last:pb-0'>
        {i < steps.length - 1 && (
          <span
            aria-hidden='true'
            className='bg-base-content/35 absolute start-[13px] top-7 bottom-0 w-px'
          />
        )}
        <span
          aria-hidden='true'
          className={clsx(
            'text-label mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full',
            i === steps.length - 1
              ? 'guide-accent-bg text-base-200 eink:text-base-100'
              : 'border-base-content/45 border',
          )}
        >
          {i + 1}
        </span>
        <span className='text-display pt-1 text-[1.375rem] leading-[1.15]' dir='auto'>
          {step}
        </span>
      </li>
    ))}
  </ol>
);

/** Two things set against each other. */
const Versus: React.FC<{ sides: Extract<Figure, { kind: 'versus' }>['sides'] }> = ({ sides }) => (
  <div className='grid grid-cols-2 gap-4'>
    {sides.map(({ title, points }, i) => (
      <div
        key={title}
        className={clsx('border-t-3 pt-3', i ? 'border-base-content' : 'guide-accent-border')}
      >
        <h3 className='text-display text-[1.3125rem]' dir='auto'>
          {title}
        </h3>
        <ul className='mt-2.5 flex flex-col gap-2 text-[0.9375rem] leading-snug'>
          {points.map((point) => (
            <li key={point} dir='auto'>
              {point}
            </li>
          ))}
        </ul>
      </div>
    ))}
  </div>
);

const IdeaFigure: React.FC<{ figure: Figure }> = ({ figure }) => {
  if (figure.kind === 'bars') return <Bars bars={figure.bars} />;
  if (figure.kind === 'chain') return <Chain steps={figure.steps} />;
  return <Versus sides={figure.sides} />;
};

export default IdeaFigure;
