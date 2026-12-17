import clsx from 'clsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import { getAITranslator } from '@/services/dictionaries/providers/contextProvider';
import { ASK_CONTEXT_CHARS, askAboutPassage, type AskTurn } from '@/services/ask/ask';
import { collectStoryText } from '@/services/recap/recap';
import { useBookDataStore } from '@/store/bookDataStore';
import { getBookProgress } from '@/store/readerProgressStore';

const DIALOG_ID = 'ask_window';
const PASSAGE_PREVIEW_CHARS = 240;

export interface AskTarget {
  bookKey: string;
  /** What the reader selected. */
  text: string;
  targetLang?: string;
}

export const setAskDialogVisible = (visible: boolean, target?: AskTarget) => {
  document
    .getElementById(DIALOG_ID)
    ?.dispatchEvent(new CustomEvent('setDialogVisibility', { detail: { visible, target } }));
};

type Status = 'idle' | 'loading' | 'noAI' | 'error';

/** Answers a reader's questions about a passage, from only the text up to the current page. */
export const AskDialog: React.FC = () => {
  const _ = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [target, setTarget] = useState<AskTarget | null>(null);
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [asking, setAsking] = useState('');
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const el = document.getElementById(DIALOG_ID);
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ visible: boolean; target?: AskTarget }>).detail;
      controllerRef.current?.abort();
      if (detail.visible && detail.target) {
        setTarget(detail.target);
        setTurns([]);
        setDraft('');
        setAsking('');
        setStatus('idle');
      }
      setIsOpen(detail.visible);
    };
    el?.addEventListener('setDialogVisibility', handle);
    return () => el?.removeEventListener('setDialogVisibility', handle);
  }, []);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const ask = useCallback(
    async (question: string) => {
      const asked = question.trim();
      if (!asked || !target || status === 'loading') return;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setAsking(asked);
      setStatus('loading');
      try {
        const translator = await getAITranslator('dictionary');
        if (!translator) {
          setStatus('noAI');
          return;
        }
        const location = getBookProgress(target.bookKey)?.location;
        const { bookDoc } = useBookDataStore.getState().getBookData(target.bookKey) ?? {};
        const earlier =
          location && bookDoc
            ? (await collectStoryText(bookDoc, location, ASK_CONTEXT_CHARS)).text
            : '';
        if (controller.signal.aborted) return;
        const answer = await askAboutPassage(
          translator,
          {
            passage: target.text,
            earlier,
            history: turns,
            question: asked,
            targetLang: target.targetLang || 'en',
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setTurns((previous) => [...previous, { question: asked, answer }]);
        setDraft('');
        setStatus('idle');
      } catch (err) {
        if (controller.signal.aborted) return;
        setMessage(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    },
    [target, turns, status],
  );

  const passage = target?.text ?? '';
  const preview =
    passage.length > PASSAGE_PREVIEW_CHARS
      ? `${passage.slice(0, PASSAGE_PREVIEW_CHARS).trimEnd()}…`
      : passage;
  const starters = [_('What does this mean?'), _('Who is this?'), _('Why does this matter?')];

  return (
    <Dialog
      id={DIALOG_ID}
      isOpen={isOpen}
      title={_('Ask')}
      onClose={() => {
        controllerRef.current?.abort();
        setIsOpen(false);
      }}
      aboveKeyboard
      boxClassName='sm:h-[70%]! sm:w-[560px]! sm:max-w-[90vw]!'
      contentClassName='px-4! sm:px-6! flex flex-col min-h-0'
    >
      {isOpen && (
        <div className='flex flex-col gap-4 pb-6'>
          <blockquote className='border-base-content/30 border-l-2 pl-3 text-sm italic opacity-80'>
            {preview}
          </blockquote>
          {turns.map((turn, index) => (
            <div key={index} className='flex flex-col gap-1'>
              <p className='text-sm font-medium'>{turn.question}</p>
              <p className='whitespace-pre-line'>{turn.answer}</p>
            </div>
          ))}
          {status === 'loading' && (
            <div className='flex flex-col gap-1'>
              <p className='text-sm font-medium'>{asking}</p>
              <p className='flex items-center gap-2 text-sm opacity-75'>
                <span className='loading loading-spinner loading-sm' aria-hidden='true' />
                {_('Reading the book so far…')}
              </p>
            </div>
          )}
          {status === 'noAI' && (
            <p>{_('Set up an AI in Settings, Language, Custom Translators, to use Ask.')}</p>
          )}
          {status === 'error' && (
            <p className='text-error text-sm'>
              {_('Ask failed: {{message}}', { message: _(message) })}
            </p>
          )}
          {turns.length === 0 && status !== 'loading' && (
            <div className='flex flex-wrap gap-2'>
              {starters.map((starter) => (
                <button
                  key={starter}
                  type='button'
                  className='btn btn-sm btn-ghost eink-bordered'
                  onClick={() => void ask(starter)}
                >
                  {starter}
                </button>
              ))}
            </div>
          )}
          <form
            className='flex gap-2'
            onSubmit={(event) => {
              event.preventDefault();
              void ask(draft);
            }}
          >
            <input
              type='text'
              className={clsx('input input-sm input-bordered min-w-0 flex-1', 'eink-bordered')}
              placeholder={_('Ask about this passage')}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button
              type='submit'
              className='btn btn-sm btn-contrast'
              disabled={status === 'loading'}
            >
              {_('Send')}
            </button>
          </form>
          <p className='text-xs opacity-60'>
            {_('Answers use only what you have read, up to this page.')}
          </p>
        </div>
      )}
    </Dialog>
  );
};

export default AskDialog;
