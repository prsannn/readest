import React, { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import {
  answerCard,
  dropCard,
  startSession,
  type CardEdit,
  type StudyCard,
} from '@/services/study/study';

interface StudyViewProps {
  cards: StudyCard[];
  onEdit: (id: string, edit: CardEdit) => void;
  onDone: () => void;
}

/** One card at a time: turn it over, then say whether you knew it. */
const StudyView: React.FC<StudyViewProps> = ({ cards, onEdit, onDone }) => {
  const _ = useTranslation();
  const [shuffle, setShuffle] = useState(true);
  const [session, setSession] = useState(() => startSession(cards, true));
  const [turned, setTurned] = useState(false);
  const [draft, setDraft] = useState<{ front: string; back: string } | null>(null);
  const card = session.queue[0];

  const next = (change: typeof session) => {
    setSession(change);
    setTurned(false);
    setDraft(null);
  };
  const restart = (shuffled: boolean) => {
    setShuffle(shuffled);
    next(startSession(cards, shuffled));
  };
  const button = 'btn btn-sm btn-ghost eink-bordered';

  if (!card) {
    return (
      <div className='flex flex-col items-center gap-4 py-10 text-center'>
        <p>
          {session.total > 0
            ? _('Done. You knew all {{number}} cards.', { number: session.total })
            : _('No cards left.')}
        </p>
        <div className='flex gap-2'>
          {cards.length > 0 && (
            <button type='button' className={button} onClick={() => restart(shuffle)}>
              {_('Study again')}
            </button>
          )}
          <button type='button' className='btn btn-sm btn-contrast' onClick={onDone}>
            {_('Back to notes')}
          </button>
        </div>
      </div>
    );
  }

  const saveDraft = () => {
    if (!draft) return;
    const edit = { front: draft.front.trim() || card.front, back: draft.back.trim() || card.back };
    onEdit(card.id, edit);
    setSession({ ...session, queue: [{ ...card, ...edit }, ...session.queue.slice(1)] });
    setDraft(null);
  };

  return (
    <div className='flex flex-col gap-4'>
      <div className='flex items-center justify-between gap-2 text-sm'>
        <span className='tabular-nums'>
          {_('{{number}} of {{total}} known', { number: session.known, total: session.total })}
        </span>
        <label className='flex cursor-pointer items-center gap-2'>
          {_('Shuffle')}
          <input
            type='checkbox'
            className='toggle toggle-sm'
            checked={shuffle}
            onChange={(event) => restart(event.target.checked)}
          />
        </label>
      </div>
      {draft ? (
        <div className='flex flex-col gap-2'>
          {(['front', 'back'] as const).map((side) => (
            <label key={side} className='flex flex-col gap-1 text-sm'>
              {side === 'front' ? _('Front') : _('Back')}
              <textarea
                className='textarea textarea-bordered eink-bordered min-h-24 w-full text-base'
                value={draft[side]}
                onChange={(event) => setDraft({ ...draft, [side]: event.target.value })}
              />
            </label>
          ))}
          <div className='flex justify-end gap-2'>
            <button type='button' className={button} onClick={() => setDraft(null)}>
              {_('Cancel')}
            </button>
            <button type='button' className='btn btn-sm btn-contrast' onClick={saveDraft}>
              {_('Save')}
            </button>
          </div>
        </div>
      ) : (
        <button
          type='button'
          className='border-base-content/30 eink-bordered flex min-h-56 w-full flex-col justify-center gap-3 rounded-lg border p-5 text-start'
          onClick={() => setTurned(!turned)}
        >
          <span className='whitespace-pre-line text-lg'>{turned ? card.back : card.front}</span>
          <span className='text-xs opacity-60'>{turned ? card.source : _('Tap to turn over')}</span>
        </button>
      )}
      {!draft && (
        <>
          <div className='grid grid-cols-2 gap-2'>
            <button
              type='button'
              className='btn btn-ghost eink-bordered border-base-content/30 border'
              onClick={() => next(answerCard(session, false))}
            >
              {_("Don't know")}
            </button>
            <button
              type='button'
              className='btn btn-contrast'
              onClick={() => next(answerCard(session, true))}
            >
              {_('Know it')}
            </button>
          </div>
          <div className='flex justify-between gap-2'>
            <button
              type='button'
              className={button}
              onClick={() => setDraft({ front: card.front, back: card.back })}
            >
              {_('Edit card')}
            </button>
            <button
              type='button'
              className={button}
              onClick={() => {
                onEdit(card.id, { hidden: true });
                next(dropCard(session));
              }}
            >
              {_('Leave out this card')}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export default StudyView;
