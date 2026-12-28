import clsx from 'clsx';
import React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { passageMinutes, type MapItem } from '@/services/analysis/analysis';
import IdeaFigure from './IdeaFigure';
import { useProofNames } from './proof';

interface IdeaPageProps {
  idea: MapItem;
  /** Where in the book it stands, such as a chapter. */
  place?: string;
  onReadPages: () => void;
  onAsk: () => void;
  onShowQuote: () => void;
}

const Row: React.FC<{ label: string; isAccent?: boolean; children: React.ReactNode }> = ({
  label,
  isAccent,
  children,
}) => (
  <div className='border-base-content/15 eink:border-base-content grid grid-cols-[5.75rem_minmax(0,1fr)] gap-3 border-b py-4'>
    <dt className={clsx('text-label', isAccent ? 'guide-accent' : 'text-base-content/75')}>
      {label}
    </dt>
    <dd className='text-[0.9375rem] leading-normal' dir='auto'>
      {children}
    </dd>
  </div>
);

/** One idea: what it says, a picture of it, how it is proved, and what speaks against it. */
const IdeaPage: React.FC<IdeaPageProps> = ({ idea, place, onReadPages, onAsk, onShowQuote }) => {
  const _ = useTranslation();
  const proofs = useProofNames();
  const { title, detail, figure, support, proof, against, quote, read, when, options } = idea;
  return (
    <div className='mx-auto flex min-h-full max-w-xl flex-col px-6 pb-6'>
      <p className='text-label text-base-content/75 pt-3'>{when || place || ' '}</p>
      <h1 className='text-display mt-3 text-[2.25rem]' dir='auto'>
        {title}
      </h1>
      {figure && (
        <div className='mt-8'>
          <IdeaFigure figure={figure} />
        </div>
      )}
      <p className='mt-7 text-[1.0625rem] leading-relaxed' dir='auto'>
        {detail}
      </p>
      {options && (
        <ul className='mt-6 flex flex-col gap-2 text-[0.9375rem]'>
          {options.map((option) => (
            <li
              key={option.text}
              className={clsx(
                'rounded-xl border px-4 py-3',
                option.chosen ? 'guide-accent-border font-medium' : 'border-base-content/20',
              )}
              dir='auto'
            >
              {option.chosen ? _('Chosen: {{option}}', { option: option.text }) : option.text}
            </li>
          ))}
        </ul>
      )}
      {quote && (
        <button type='button' className='press mt-8 block text-start' onClick={onShowQuote}>
          <span className='text-display block text-[1.5625rem] leading-[1.22]!' dir='auto'>
            “{quote.text.replace(/^[“"‘']+|[”"’']+$/g, '')}”
          </span>
          <span className='text-label text-base-content/75 mt-2.5 block underline underline-offset-4'>
            {_('See it in the book')}
          </span>
        </button>
      )}
      <dl className='border-base-content/15 eink:border-base-content mt-7 border-t'>
        {support && (
          <Row label={proofs[support]} isAccent>
            {proof}
          </Row>
        )}
        {against && <Row label={_('Against')}>{against}</Row>}
      </dl>
      <div className='mt-auto flex flex-col gap-1.5 pt-7'>
        {read && (
          <button
            type='button'
            className='press btn btn-contrast text-label h-13.5 w-full justify-between rounded-full px-6 text-[0.8125rem] font-medium'
            onClick={onReadPages}
          >
            <span>{_('Read the author’s pages')}</span>
            <span>{_('{{minutes}} min', { minutes: passageMinutes(read) })}</span>
          </button>
        )}
        <button
          type='button'
          className={clsx(
            'press text-label h-12 w-full rounded-full text-[0.8125rem]',
            !read && 'btn btn-contrast h-13.5 font-medium',
          )}
          onClick={onAsk}
        >
          {read ? _('Skip to the question') : _('To the question')}
        </button>
      </div>
    </div>
  );
};

export default IdeaPage;
