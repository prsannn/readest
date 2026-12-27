import clsx from 'clsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import {
  ARGCHECK_CONTEXT_CHARS,
  checkArgument,
  parseArgCheck,
  type ArgCheckKey,
} from '@/services/argcheck/argcheck';
import { getAITranslator } from '@/services/dictionaries/providers/contextProvider';
import { collectStoryText } from '@/services/recap/recap';
import { useBookDataStore } from '@/store/bookDataStore';
import { getBookProgress } from '@/store/readerProgressStore';

const DIALOG_ID = 'argcheck_window';
const PASSAGE_PREVIEW_CHARS = 240;

export interface ArgCheckTarget {
  bookKey: string;
  /** What the reader selected. */
  text: string;
  targetLang?: string;
}

export const setArgCheckDialogVisible = (visible: boolean, target?: ArgCheckTarget) => {
  document
    .getElementById(DIALOG_ID)
    ?.dispatchEvent(new CustomEvent('setDialogVisibility', { detail: { visible, target } }));
};

type Status = 'loading' | 'done' | 'noAI' | 'error';

/** Tests the reasoning in a selected passage, using only the text up to the current page. */
export const ArgCheckDialog: React.FC = () => {
  const _ = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [target, setTarget] = useState<ArgCheckTarget | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [reply, setReply] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const el = document.getElementById(DIALOG_ID);
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ visible: boolean; target?: ArgCheckTarget }>).detail;
      controllerRef.current?.abort();
      if (detail.visible && detail.target) setTarget(detail.target);
      setIsOpen(detail.visible);
    };
    el?.addEventListener('setDialogVisibility', handle);
    return () => el?.removeEventListener('setDialogVisibility', handle);
  }, []);

  const run = useCallback(async (current: ArgCheckTarget) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('loading');
    setCopied(false);
    try {
      const translator = await getAITranslator('dictionary');
      if (!translator) {
        setStatus('noAI');
        return;
      }
      const location = getBookProgress(current.bookKey)?.location;
      const { bookDoc } = useBookDataStore.getState().getBookData(current.bookKey) ?? {};
      const earlier =
        location && bookDoc
          ? (await collectStoryText(bookDoc, location, ARGCHECK_CONTEXT_CHARS)).text
          : '';
      if (controller.signal.aborted) return;
      const result = await checkArgument(
        translator,
        { passage: current.text, earlier, targetLang: current.targetLang || 'en' },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setReply(result);
      setStatus('done');
    } catch (err) {
      if (controller.signal.aborted) return;
      setMessage(err instanceof Error ? err.message : String(err));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !target) return;
    void run(target);
    return () => controllerRef.current?.abort();
  }, [isOpen, target, run]);

  const copy = () => {
    void navigator.clipboard?.writeText(reply);
    setCopied(true);
  };

  const headings: Record<ArgCheckKey, string> = {
    claim: _('What it claims'),
    weak: _('Weak points'),
    for: _('Strongest case for'),
    against: _('Strongest case against'),
  };

  const passage = target?.text ?? '';
  const preview =
    passage.length > PASSAGE_PREVIEW_CHARS
      ? `${passage.slice(0, PASSAGE_PREVIEW_CHARS).trimEnd()}…`
      : passage;
  const sections = status === 'done' ? parseArgCheck(reply) : null;

  return (
    <Dialog
      id={DIALOG_ID}
      isOpen={isOpen}
      title={_('Argument check')}
      onClose={() => {
        controllerRef.current?.abort();
        setIsOpen(false);
      }}
      boxClassName='sm:h-[70%]! sm:w-[560px]! sm:max-w-[90vw]!'
      contentClassName='px-4! sm:px-6! flex flex-col min-h-0'
    >
      {isOpen && (
        <div className='flex flex-col gap-4 pb-6'>
          <blockquote className='border-base-content/30 border-l-2 pl-3 text-sm italic opacity-80'>
            {preview}
          </blockquote>
          {status === 'loading' && (
            <p className='flex items-center gap-2 text-sm opacity-75'>
              <span className='loading loading-spinner loading-sm' aria-hidden='true' />
              {_('Reading the book so far…')}
            </p>
          )}
          {status === 'noAI' && (
            <p>{_('Set up an AI in Settings, Language, Custom Translators, to use this.')}</p>
          )}
          {status === 'error' && (
            <>
              <p className='text-error text-sm'>
                {_('Check failed: {{message}}', { message: _(message) })}
              </p>
              <div>
                <button
                  type='button'
                  className='btn btn-sm btn-ghost eink-bordered'
                  onClick={() => target && void run(target)}
                >
                  {_('Try again')}
                </button>
              </div>
            </>
          )}
          {status === 'done' && (
            <>
              {sections?.length === 0 ? (
                <p>{_('This passage makes no argument. Select one that claims something.')}</p>
              ) : sections ? (
                sections.map((section) => (
                  <div key={section.key} className='flex flex-col gap-1'>
                    <h3 className={clsx('text-sm font-semibold')}>{headings[section.key]}</h3>
                    <p className='whitespace-pre-line'>{section.body}</p>
                  </div>
                ))
              ) : (
                <p className='whitespace-pre-line'>{reply}</p>
              )}
              {sections?.length !== 0 && (
                <div>
                  <button
                    type='button'
                    className='btn btn-sm btn-ghost eink-bordered'
                    onClick={copy}
                  >
                    {copied ? _('Copied') : _('Copy')}
                  </button>
                </div>
              )}
              <p className='text-xs opacity-60'>
                {_('An AI check of the reasoning, not a verdict. It uses only what you have read.')}
              </p>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default ArgCheckDialog;
