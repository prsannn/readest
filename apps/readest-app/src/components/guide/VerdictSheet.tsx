import React from 'react';
import BoundBook from '@/app/library/components/home/BoundBook';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import { bookMinutes } from '@/services/analysis/analysis';
import { guessGuideMinutes } from '@/services/analysis/guides';
import type { Verdict } from '@/services/analysis/verdict';
import type { Book } from '@/types/book';
import { useCoverTint } from '@/utils/coverTint';
import { formatMinutes } from '@/utils/time';

interface VerdictSheetProps {
  book: Book | null;
  /** Undefined while the book is still looked at. */
  verdict: Verdict | undefined;
  /** Why there is no verdict: the choice is the reader's alone. */
  error?: string;
  title: string;
  onSkim: () => void;
  onRead: () => void;
  onClose: () => void;
}

const MAIN =
  'press btn btn-contrast text-label h-13.5 w-full rounded-full text-[0.8125rem] font-medium';
const OTHER = 'press text-label h-12 w-full rounded-full text-[0.8125rem]';

const Time: React.FC<{ label: string; time: string; isMain?: boolean }> = ({
  label,
  time,
  isMain,
}) => (
  <div>
    <p className={`text-display text-[2rem] ${isMain ? 'guide-accent' : 'opacity-65'}`}>{time}</p>
    <p className='text-label text-base-content/75 mt-1'>{label}</p>
  </div>
);

/** How a book is best read, with the last word to the reader. */
const VerdictSheet: React.FC<VerdictSheetProps> = ({
  book,
  verdict,
  error,
  title,
  onSkim,
  onRead,
  onClose,
}) => {
  const _ = useTranslation();
  const tint = useCoverTint(book ?? undefined);
  const theme = typeof document === 'undefined' ? '' : document.documentElement.dataset['theme'];
  const headline = {
    skim: _('You can skim this one'),
    read: _('Read this one in full'),
    unsure: _('I’d read this one in full'),
  };
  const full = verdict && formatMinutes(Math.round(bookMinutes(verdict.chars) / 5) * 5, _);
  const guided = verdict && formatMinutes(guessGuideMinutes(verdict.chars), _);
  const canSkim = verdict?.type !== 'fiction';
  return (
    <Dialog
      isOpen={!!book}
      title={title}
      onClose={onClose}
      boxClassName='sm:h-auto! sm:w-[440px]!'
      contentClassName='px-6! flex flex-col min-h-0'
    >
      {book && (
        <div
          data-theme={theme}
          className='guide flex grow flex-col bg-transparent pb-6'
          style={tint}
        >
          <div className='flex justify-center pb-6 pt-2'>
            <BoundBook book={book} className={verdict || error ? 'w-29' : 'guide-breath w-29'} />
          </div>
          {!verdict && !error && (
            <p className='text-display text-center text-[1.75rem]' role='status'>
              {_('Taking a first look…')}
            </p>
          )}
          {(verdict || error) && (
            <div className='guide-in flex grow flex-col'>
              <h1 className='text-display text-[2.375rem]'>
                {verdict ? headline[verdict.way] : _('I couldn’t check this one')}
              </h1>
              <p className='text-base-content/85 mb-6 mt-3.5 leading-normal' dir='auto'>
                {verdict ? verdict.reason : error}
              </p>
              {verdict && (
                <div className='border-base-content/15 eink:border-base-content mb-6 flex gap-8 border-t pt-4'>
                  {verdict.way === 'skim' ? (
                    <>
                      <Time label={_('With the guide')} time={guided!} isMain />
                      <Time label={_('Cover to cover')} time={full!} />
                    </>
                  ) : (
                    <>
                      <Time label={_('Cover to cover')} time={full!} isMain />
                      {verdict.way === 'unsure' && (
                        <Time label={_('With a guide')} time={guided!} />
                      )}
                    </>
                  )}
                </div>
              )}
              <div className='mt-auto flex flex-col gap-1.5'>
                {verdict?.way === 'skim' ? (
                  <>
                    <button type='button' className={MAIN} onClick={onSkim}>
                      {_('Open the guide')}
                    </button>
                    <button type='button' className={OTHER} onClick={onRead}>
                      {_('Read the whole book instead')}
                    </button>
                  </>
                ) : (
                  <>
                    <button type='button' className={MAIN} onClick={onRead}>
                      {_('Read it in full')}
                    </button>
                    {canSkim && (
                      <button type='button' className={OTHER} onClick={onSkim}>
                        {_('Skim it with a guide')}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default VerdictSheet;
