import clsx from 'clsx';
import React, { useEffect, useRef, useState } from 'react';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import { useEnv } from '@/context/EnvContext';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { useTranslation } from '@/hooks/useTranslation';
import type { Mark } from '@/services/goals/marks';
import type { Moment } from '@/services/goals/moments';
import BoundBook from './BoundBook';
import MarkStamp from './MarkStamp';

/** When the stamp meets the card, see `stamp-down` in globals.css. */
const STAMP_LANDS_MS = 730;
const RUNS = [7, 30, 100];
/** As long as `veil` takes to fade, see globals.css. */
const LEAVE_MS = 260;

interface MomentsProps {
  moments: Moment[];
  marks: Mark[];
  streak: number;
  finishedThisYear: number;
  yearlyGoal: number;
  /** The reader's card, with today being stamped. */
  card: React.ReactNode;
  onDone: () => void;
}

/** What was just earned, one after the other. */
const Moments: React.FC<MomentsProps> = ({
  moments,
  marks,
  streak,
  finishedThisYear,
  yearlyGoal,
  card,
  onDone,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const [index, setIndex] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const moment = moments[index];
  const [isLeaving, setIsLeaving] = useState(false);
  const next = () => {
    if (index + 1 < moments.length) return setIndex(index + 1);
    setIsLeaving(true);
    setTimeout(onDone, LEAVE_MS);
  };
  useKeyDownActions({ onCancel: next });

  useEffect(() => {
    button.current?.focus({ preventScroll: true });
    if (!appService?.hasHaptics) return;
    const timer = setTimeout(
      () => void impactFeedback('heavy'),
      moment?.kind === 'stamp' ? STAMP_LANDS_MS : 0,
    );
    return () => clearTimeout(timer);
  }, [index, moment, appService]);

  if (!moment) return null;
  const mark = moment.kind === 'mark' ? marks.find(({ id }) => id === moment.id) : undefined;
  const goingFor = RUNS.find((days) => days > streak);
  const [title, line] =
    moment.kind === 'finished'
      ? [
          _('Finished'),
          _('Book {{number}} of {{goal}} this year', {
            number: finishedThisYear,
            goal: yearlyGoal,
          }),
        ]
      : moment.kind === 'stamp'
        ? [
            _('Day {{number}}', { number: streak }),
            goingFor
              ? _('{{number}} to go for a run of {{days}}', {
                  number: goingFor - streak,
                  days: goingFor,
                })
              : _('Today is stamped'),
          ]
        : [mark ? _(mark.name) : '', mark ? _(mark.how) : ''];

  return (
    <div
      role='dialog'
      aria-modal='true'
      aria-label={title}
      className={clsx(
        'veil bg-base-200/95 eink:bg-base-100 fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 px-6',
        isLeaving && 'pointer-events-none opacity-0',
      )}
      onClick={next}
    >
      <div key={index} className='info-in flex w-full max-w-sm flex-col items-center gap-8'>
        {moment.kind === 'finished' && <BoundBook book={moment.book} className='w-44' />}
        {moment.kind === 'stamp' && <div className='w-full'>{card}</div>}
        {moment.kind === 'mark' && (
          <MarkStamp id={moment.id} earned className='stamp-down w-36 [--tilt:-4deg]' />
        )}
        <div className='text-center'>
          <h2 className='text-display text-5xl'>{title}</h2>
          <p className='text-label text-base-content/75 mt-3 text-xs'>{line}</p>
        </div>
      </div>
      <button
        ref={button}
        type='button'
        className='press btn btn-contrast text-label h-13 w-full max-w-sm rounded-full text-[0.8125rem] font-medium'
        onClick={(event) => {
          event.stopPropagation();
          next();
        }}
      >
        {index + 1 < moments.length ? _('Next') : _('Done')}
      </button>
    </div>
  );
};

export default Moments;
