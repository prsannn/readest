import clsx from 'clsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import { getAITranslator } from '@/services/dictionaries/providers/contextProvider';
import { collectStoryText, RECAP_CHARS, recapStory, type RecapScope } from '@/services/recap/recap';
import { resolveTargetLang } from '@/services/translators/utils';
import { useBookDataStore } from '@/store/bookDataStore';
import { getBookProgress } from '@/store/readerProgressStore';
import { useReaderStore } from '@/store/readerStore';
import { getTargetLang } from '@/utils/misc';

const DIALOG_ID = 'recap_window';

export const setRecapDialogVisible = (visible: boolean, bookKey?: string) => {
  document
    .getElementById(DIALOG_ID)
    ?.dispatchEvent(new CustomEvent('setDialogVisibility', { detail: { visible, bookKey } }));
};

type Status = 'loading' | 'done' | 'empty' | 'noAI' | 'error';

/** Catches the reader up on the book so far, from only the text up to the current page. */
export const RecapDialog: React.FC = () => {
  const _ = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [bookKey, setBookKey] = useState('');
  const [scope, setScope] = useState<RecapScope>('recent');
  const [status, setStatus] = useState<Status>('loading');
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const el = document.getElementById(DIALOG_ID);
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ visible: boolean; bookKey?: string }>).detail;
      if (detail.visible) {
        setBookKey(detail.bookKey ?? '');
        setScope('recent');
      }
      setIsOpen(detail.visible);
    };
    el?.addEventListener('setDialogVisibility', handle);
    return () => el?.removeEventListener('setDialogVisibility', handle);
  }, []);

  const run = useCallback(async (key: string, wanted: RecapScope) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setStatus('loading');
    setText('');
    setCopied(false);
    try {
      const translator = await getAITranslator('dictionary');
      if (!translator) {
        setStatus('noAI');
        return;
      }
      const location = getBookProgress(key)?.location;
      const { book, bookDoc } = useBookDataStore.getState().getBookData(key) ?? {};
      if (!location || !book || !bookDoc) {
        setStatus('empty');
        return;
      }
      const story = await collectStoryText(bookDoc, location, RECAP_CHARS[wanted]);
      if (controller.signal.aborted) return;
      if (!story.text.trim()) {
        setStatus('empty');
        return;
      }
      const { translateTargetLang } = useReaderStore.getState().getViewSettings(key) ?? {};
      const targetLang = resolveTargetLang(translateTargetLang, book) || getTargetLang();
      const recap = await recapStory(
        translator,
        { text: story.text, targetLang, scope: wanted, startsMidway: story.startsMidway },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setText(recap);
      setStatus('done');
    } catch (err) {
      if (controller.signal.aborted) return;
      setMessage(err instanceof Error ? err.message : String(err));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !bookKey) return;
    void run(bookKey, scope);
    return () => controllerRef.current?.abort();
  }, [isOpen, bookKey, scope, run]);

  const copy = () => {
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    setCopied(true);
  };

  const scopes: { value: RecapScope; label: string }[] = [
    { value: 'recent', label: _('Last bit') },
    { value: 'story', label: _('Story so far') },
  ];

  return (
    <Dialog
      id={DIALOG_ID}
      isOpen={isOpen}
      title={_('Recap')}
      onClose={() => setIsOpen(false)}
      boxClassName='sm:h-[60%]! sm:w-[560px]! sm:max-w-[90vw]!'
      contentClassName='px-4! sm:px-6! flex flex-col min-h-0'
    >
      {isOpen && (
        <div className='flex flex-col gap-4 pb-6'>
          <div className='flex gap-2'>
            {scopes.map(({ value, label }) => (
              <button
                key={value}
                type='button'
                className={clsx(
                  'btn btn-sm',
                  scope === value ? 'btn-contrast' : 'btn-ghost eink-bordered',
                )}
                onClick={() => setScope(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {status === 'loading' && (
            <p className='flex items-center gap-2 text-sm opacity-75'>
              <span className='loading loading-spinner loading-sm' aria-hidden='true' />
              {_('Reading the book so far…')}
            </p>
          )}
          {status === 'done' && (
            <>
              <p className='whitespace-pre-line'>{text}</p>
              <div>
                <button type='button' className='btn btn-sm btn-ghost eink-bordered' onClick={copy}>
                  {copied ? _('Copied') : _('Copy')}
                </button>
              </div>
            </>
          )}
          {status === 'empty' && <p>{_('Nothing to recap yet. Read a little further.')}</p>}
          {status === 'noAI' && (
            <p>{_('Set up an AI in Settings, Language, Custom Translators, to use Recap.')}</p>
          )}
          {status === 'error' && (
            <p className='text-error text-sm'>
              {_('Recap failed: {{message}}', { message: _(message) })}
            </p>
          )}
          <p className='text-xs opacity-60'>
            {_('Recap uses only what you have read, up to this page.')}
          </p>
        </div>
      )}
    </Dialog>
  );
};

export default RecapDialog;
