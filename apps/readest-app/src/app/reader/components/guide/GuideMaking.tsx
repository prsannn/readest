import clsx from 'clsx';
import React from 'react';
import BoundBook from '@/app/library/components/home/BoundBook';
import { useTranslation } from '@/hooks/useTranslation';
import { NO_AI } from '@/services/analysis/guideJobs';
import { nextGeminiReset } from '@/services/analysis/guideModels';
import type { GuideJob } from '@/store/guideStore';
import type { Book } from '@/types/book';

interface GuideMakingProps {
  book: Book;
  job: GuideJob | undefined;
  /** Why there is no guide to a book that was gone through, such as a novel. */
  refusal?: string;
  /** Its report was made before there were guides. */
  isOld: boolean;
  /** There is one, which is being made again. */
  hasGuide: boolean;
  onMake: () => void;
  onMakeLight: () => void;
  onWait: () => void;
  onStop: () => void;
  onRead: () => void;
}

/** In place of a guide that isn't there yet: an offer to make it, or how it is getting on. */
const GuideMaking: React.FC<GuideMakingProps> = ({
  book,
  job,
  refusal,
  isOld,
  hasGuide,
  onMake,
  onMakeLight,
  onWait,
  onStop,
  onRead,
}) => {
  const _ = useTranslation();
  const isMaking = !!job && !job.error;
  const texts = (): [string, string] => {
    if (isMaking) {
      return [
        _('Reading the whole book for you'),
        _('It takes a few minutes. You can start reading meanwhile, but keep the app open.'),
      ];
    }
    if (job?.error === NO_AI) {
      return [
        _('It needs an AI'),
        _('Set up an AI in Settings, Language, Custom Translators, to use this.'),
      ];
    }
    if (job?.limit) {
      const time = nextGeminiReset().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      const [title, why] =
        job.limit === 'day'
          ? [
              _('Your AI is done for today'),
              _('Its free requests are used up until {{time}}.', { time }),
            ]
          : [_('Your AI is busy'), _('It turned the book away for now.')];
      const choice = hasGuide
        ? _('A smaller AI can make a guide now, but it will be rougher.')
        : _(
            'A smaller AI can make a guide now, but it will be rougher. If you wait, open the book again later and the better one is made.',
          );
      return [title, `${why} ${choice}`];
    }
    if (job?.error) return [_('That didn’t work'), _(job.error)];
    if (refusal) return [_('Just read this one'), refusal];
    return [
      isOld ? _('There is a better guide now') : _('Skim this book with a guide'),
      _(
        'It takes the book apart into a few ideas, each with its proof, the pages worth reading, and a question. It covers the whole book, so it gives away what comes later.',
      ),
    ];
  };
  const [title, text] = texts();
  const buttons = (): [string, () => void][] => {
    if (isMaking)
      return [
        [_('Read while you wait'), onRead],
        [_('Stop'), onStop],
      ];
    if (job?.limit) {
      return [
        [hasGuide ? _('Keep the one I have') : _('Wait for the better one'), onWait],
        [_('Make a rougher one now'), onMakeLight],
      ];
    }
    if (refusal) return [[_('Read the book'), onRead]];
    return [
      [job?.error ? _('Try again') : _('Make the guide'), onMake],
      hasGuide ? [_('Keep the one I have'), onWait] : [_('Read the whole book instead'), onRead],
    ];
  };
  return (
    <div className='mx-auto flex min-h-0 w-full max-w-xl grow flex-col overflow-y-auto px-6 pb-6 pt-7'>
      <div className='flex justify-center pb-9 pt-10'>
        <BoundBook book={book} className={isMaking ? 'guide-breath w-39' : 'w-39'} />
      </div>
      <h1 className='text-display text-[2.625rem]'>{title}</h1>
      <p className='text-base-content/85 mt-3.5 leading-normal' role='status'>
        {text}
      </p>
      <div className='mt-auto flex flex-col gap-1.5 pt-8'>
        {buttons().map(([label, onClick], i) => (
          <button
            key={label}
            type='button'
            className={clsx(
              'press text-label w-full rounded-full text-[0.8125rem]',
              i ? 'h-12' : 'btn btn-contrast h-13.5 font-medium',
            )}
            onClick={onClick}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default GuideMaking;
