import clsx from 'clsx';
import React, { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';

interface QuestionCardProps {
  /** What the question is about, and where one stands. */
  label: string;
  aside: string;
  question: string;
  answer: string;
  /** What a missed one leads to. */
  missedHint: string;
  onAnswer: (knew: boolean) => void;
}

const BUTTON =
  'press text-label flex h-13.5 items-center justify-center rounded-full text-[0.8125rem]';

/** A question to answer in one's head, then the answer, then whether one had it. */
const QuestionCard: React.FC<QuestionCardProps> = ({
  label,
  aside,
  question,
  answer,
  missedHint,
  onAnswer,
}) => {
  const _ = useTranslation();
  const [isShown, setIsShown] = useState(false);
  return (
    <div className='guide-panel flex min-h-0 grow flex-col px-6 pb-6 pt-7'>
      <p className='text-label flex justify-between gap-3 text-xs'>
        <span className='truncate'>{label}</span>
        <span className='shrink-0'>{aside}</span>
      </p>
      <div className='min-h-0 grow overflow-y-auto pt-[12vh]'>
        <h1 className='text-display text-[2.375rem]' dir='auto'>
          {question}
        </h1>
        <div aria-live='polite'>
          {isShown && (
            <p
              className='guide-in mt-7 border-t border-(--guide-rule) pt-6 text-lg leading-relaxed'
              dir='auto'
            >
              {answer}
            </p>
          )}
        </div>
      </div>
      <div className='shrink-0 pt-4'>
        {isShown ? (
          <div className='grid grid-cols-2 gap-2.5'>
            <button
              type='button'
              className={clsx(BUTTON, 'border border-current')}
              onClick={() => onAnswer(false)}
            >
              {_('Not quite')}
            </button>
            <button
              type='button'
              className={clsx(BUTTON, 'guide-paper eink-contrast font-medium')}
              onClick={() => onAnswer(true)}
            >
              {_('I had it')}
            </button>
          </div>
        ) : (
          <button
            type='button'
            className={clsx(BUTTON, 'guide-paper eink-contrast w-full font-medium')}
            onClick={() => setIsShown(true)}
          >
            {_('Show the answer')}
          </button>
        )}
        <p className='mt-4 text-center text-sm text-balance'>
          {isShown ? missedHint : _('Think of your answer first. That is the part that sticks.')}
        </p>
      </div>
    </div>
  );
};

export default QuestionCard;
