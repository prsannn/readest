import clsx from 'clsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import {
  analyseBook,
  analysisToText,
  isUnsuited,
  loadAnalysis,
  minutesFor,
  percentAt,
  runningAnalysis,
  type BookType,
  type Rating,
  type SavedAnalysis,
  type Support,
} from '@/services/analysis/analysis';
import { getAITranslator } from '@/services/dictionaries/providers/contextProvider';
import AnalysisDiagram, { hasDiagram } from './AnalysisDiagram';
import { resolveTargetLang } from '@/services/translators/utils';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { eventDispatcher } from '@/utils/event';
import { getTargetLang } from '@/utils/misc';

const DIALOG_ID = 'analysis_window';

export const setAnalysisDialogVisible = (visible: boolean, bookKey?: string) => {
  document
    .getElementById(DIALOG_ID)
    ?.dispatchEvent(new CustomEvent('setDialogVisibility', { detail: { visible, bookKey } }));
};

type Status = 'idle' | 'running' | 'done' | 'noAI' | 'error';

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className='flex flex-col gap-3'>
    <h3 className='text-base font-semibold'>{title}</h3>
    {children}
  </section>
);

const Tag: React.FC<{ strong?: boolean; children: React.ReactNode }> = ({ strong, children }) => (
  <span
    className={clsx(
      'border-base-content/30 rounded border px-1.5 py-0.5 text-xs',
      strong && 'border-base-content font-semibold',
    )}
  >
    {children}
  </span>
);

/** A study map of the whole book, made once and kept with it. */
export const AnalysisDialog: React.FC = () => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const [isOpen, setIsOpen] = useState(false);
  const [bookKey, setBookKey] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [saved, setSaved] = useState<SavedAnalysis | null>(null);
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  // The book whose report is on show: a run may finish after another is opened.
  const shownRef = useRef('');
  const openRef = useRef(false);

  const show = useCallback((visible: boolean) => {
    openRef.current = visible;
    setIsOpen(visible);
  }, []);

  const follow = useCallback(
    async (key: string, promise: Promise<SavedAnalysis>) => {
      setStatus('running');
      try {
        const result = await promise;
        if (!openRef.current || shownRef.current !== key) {
          eventDispatcher.dispatch('toast', {
            type: 'success',
            message: _('Your book analysis is ready.'),
          });
        }
        if (shownRef.current !== key) return;
        setSaved(result);
        setStatus('done');
      } catch (err) {
        if (shownRef.current !== key) return;
        if ((err as Error | undefined)?.name === 'AbortError') {
          setStatus('idle');
          return;
        }
        setMessage(err instanceof Error ? err.message : String(err));
        setStatus('error');
      }
    },
    [_],
  );

  const open = useCallback(
    async (key: string) => {
      const book = useBookDataStore.getState().getBookData(key)?.book;
      // A run started here is being followed already.
      const following = shownRef.current === key && !!book && !!runningAnalysis(book.hash);
      shownRef.current = key;
      setBookKey(key);
      setCopied(false);
      show(true);
      if (!appService || !book || following) return;
      setSaved(null);
      setStatus('idle');
      const run = runningAnalysis(book.hash);
      if (run) {
        void follow(key, run.promise);
        return;
      }
      const existing = await loadAnalysis(appService, book);
      if (existing && shownRef.current === key) {
        setSaved(existing);
        setStatus((current) => (current === 'idle' ? 'done' : current));
      }
    },
    [appService, follow, show],
  );

  useEffect(() => {
    const el = document.getElementById(DIALOG_ID);
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ visible: boolean; bookKey?: string }>).detail;
      if (detail.visible && detail.bookKey) void open(detail.bookKey);
      else show(false);
    };
    el?.addEventListener('setDialogVisibility', handle);
    return () => el?.removeEventListener('setDialogVisibility', handle);
  }, [open, show]);

  const start = async () => {
    const { book, bookDoc } = useBookDataStore.getState().getBookData(bookKey) ?? {};
    if (!appService || !book || !bookDoc) return;
    setStatus('running');
    const translator = await getAITranslator('dictionary');
    if (!translator) {
      setStatus('noAI');
      return;
    }
    const { translateTargetLang } = useReaderStore.getState().getViewSettings(bookKey) ?? {};
    const targetLang = resolveTargetLang(translateTargetLang, book) || getTargetLang();
    void follow(bookKey, analyseBook({ appService, translator, book, bookDoc, targetLang }));
  };

  const cancel = () => {
    const book = useBookDataStore.getState().getBookData(bookKey)?.book;
    if (book) runningAnalysis(book.hash)?.cancel();
  };

  const copy = () => {
    if (!saved) return;
    void navigator.clipboard?.writeText(analysisToText(saved));
    setCopied(true);
  };

  const isPDF = useBookDataStore.getState().getBookData(bookKey)?.book?.format === 'PDF';
  const goTo = (at: number) => {
    const mark = saved?.marks[at - 1];
    if (!mark) return;
    show(false);
    void useReaderStore.getState().getView(bookKey)?.goTo(mark.cfi);
  };
  const place = (at?: number) => {
    const mark = at && saved?.marks[at - 1];
    if (!mark) return null;
    return (
      <button
        type='button'
        className='btn btn-xs btn-ghost eink-bordered border-base-content/30 border'
        onClick={() => goTo(at)}
      >
        {isPDF
          ? _('Go to page {{page}}', { page: mark.section + 1 })
          : _('Go to {{percent}}%', { percent: percentAt(saved.marks, saved.chars, at) })}
      </button>
    );
  };

  const types: Record<BookType, string> = {
    argument: _('An argument'),
    explanation: _('An explanation'),
    practical: _('A practical guide'),
    narrative: _('A true story or history'),
    reflective: _('A reflective book'),
    fiction: _('Fiction'),
  };
  const maps: Record<BookType, string> = {
    argument: _('What the argument rests on'),
    explanation: _('The main ideas'),
    practical: _('The rules, and when they apply'),
    narrative: _('The turning points'),
    reflective: '',
    fiction: '',
  };
  const supports: Record<Support, string> = {
    strong: _('Strong evidence'),
    mixed: _('Mixed evidence'),
    weak: _('Weak evidence'),
  };
  const ratings: Record<Rating, string> = {
    must: _('Must read'),
    worth: _('Worth reading'),
    skim: _('Skim'),
    skip: _('Skip'),
  };

  const button = (label: string, onClick: () => void) => (
    <button type='button' className='btn btn-sm btn-ghost eink-bordered' onClick={onClick}>
      {label}
    </button>
  );

  const report = () => {
    if (!saved) return null;
    const { result, marks, chars } = saved;
    if (isUnsuited(result)) {
      return (
        <>
          <Section title={types[result.type]}>
            <p>{result.typeReason}</p>
            <p>
              {_(
                'Breaking a book like this into points would spoil it, so there is no map. Just read it.',
              )}
            </p>
          </Section>
          <div>{button(_('Analyse again'), () => void start())}</div>
        </>
      );
    }
    const total = minutesFor(marks, chars, 1, marks.length);
    const must = result.mustRead.reduce(
      (sum, { from, to }) => sum + minutesFor(marks, chars, from, to),
      0,
    );
    return (
      <>
        <Section title={types[result.type]}>
          <p className='text-sm opacity-75'>{result.typeReason}</p>
          {/* The claim tree starts with it. */}
          {(result.type !== 'argument' || !hasDiagram(result)) && <p>{result.core}</p>}
        </Section>
        {hasDiagram(result) ? (
          <Section title={_('At a glance')}>
            <AnalysisDiagram result={result} supports={supports} onGo={goTo} />
          </Section>
        ) : (
          <p className='text-sm opacity-75'>
            {_('This report was made before diagrams. Analyse again to get one.')}
          </p>
        )}
        <Section title={maps[result.type]}>
          {result.map.map((item) => (
            <div key={item.title} className='flex flex-col gap-1'>
              <p className='font-medium'>{item.title}</p>
              <p className='text-sm'>{item.detail}</p>
              <div className='flex flex-wrap items-center gap-2'>
                {item.support && (
                  <Tag strong={item.support === 'weak'}>{supports[item.support]}</Tag>
                )}
                {place(item.at)}
              </div>
            </div>
          ))}
        </Section>
        {result.weakest && (
          <Section title={_('Weakest link')}>
            <p>{result.weakest.text}</p>
            <div>{place(result.weakest.at)}</div>
          </Section>
        )}
        {result.mustRead.length > 0 && (
          <Section title={_('Read these in full')}>
            <p className='text-sm opacity-75'>
              {_('About {{must}} minutes, against {{total}} for the whole book.', { must, total })}
            </p>
            {result.mustRead.map((item) => (
              <div key={`${item.from}-${item.to}`} className='flex flex-col gap-1'>
                <p>{item.why}</p>
                <div className='flex flex-wrap items-center gap-2'>
                  <Tag>
                    {_('{{minutes}} min', {
                      minutes: minutesFor(marks, chars, item.from, item.to),
                    })}
                  </Tag>
                  {place(item.from)}
                </div>
              </div>
            ))}
          </Section>
        )}
        {result.chapters.length > 0 && (
          <Section title={_('Chapter by chapter')}>
            {result.chapters.map((chapter, i) => (
              <div key={`${i}-${chapter.title}`} className='flex flex-col gap-1'>
                <p className='font-medium'>{chapter.title}</p>
                <p className='text-sm'>{chapter.point}</p>
                <div className='flex flex-wrap items-center gap-2'>
                  <Tag strong={chapter.rating === 'must'}>{ratings[chapter.rating]}</Tag>
                  <span className='text-xs opacity-75'>{chapter.reason}</span>
                  {place(chapter.at)}
                </div>
              </div>
            ))}
          </Section>
        )}
        {result.objections.length > 0 && (
          <Section title={_('What a critic would say')}>
            <ul className='list-disc space-y-2 ps-5'>
              {result.objections.map((objection) => (
                <li key={objection}>{objection}</li>
              ))}
            </ul>
          </Section>
        )}
        {result.questions.length > 0 && (
          <Section title={_('Test yourself')}>
            <ol className='list-decimal space-y-2 ps-5'>
              {result.questions.map(({ question, answer }) => (
                <li key={question}>
                  {question}
                  {answer && (
                    <details className='mt-1'>
                      <summary className='cursor-pointer text-sm underline'>
                        {_('Show an answer')}
                      </summary>
                      <p className='mt-1 text-sm opacity-75'>{answer}</p>
                    </details>
                  )}
                </li>
              ))}
            </ol>
          </Section>
        )}
        <div className='flex flex-wrap gap-2'>
          {button(copied ? _('Copied') : _('Copy'), copy)}
          {button(_('Analyse again'), () => void start())}
        </div>
        <p className='text-xs opacity-60'>
          {_(
            'Made by an AI from the text of the book. Nothing was checked against outside sources.',
          )}
        </p>
      </>
    );
  };

  return (
    <Dialog
      id={DIALOG_ID}
      isOpen={isOpen}
      title={_('Book analysis')}
      onClose={() => show(false)}
      boxClassName='sm:h-[80%]! sm:w-[640px]! sm:max-w-[90vw]!'
      contentClassName='px-4! sm:px-6! flex flex-col min-h-0'
    >
      {isOpen && (
        <div className='flex flex-col gap-6 pb-6'>
          {status === 'idle' && (
            <>
              <p>
                {_(
                  'Reads the whole book and makes a study map: what it claims, how strong the evidence is, and which passages are worth reading in full.',
                )}
              </p>
              <p>{_('It covers the whole book, so it gives away what comes later.')}</p>
              <div>
                <button
                  type='button'
                  className='btn btn-sm btn-contrast'
                  onClick={() => void start()}
                >
                  {_('Analyse this book')}
                </button>
              </div>
            </>
          )}
          {status === 'running' && (
            <>
              <p className='flex items-center gap-2'>
                <span className='loading loading-spinner loading-sm' aria-hidden='true' />
                {_('Reading the whole book…')}
              </p>
              <p className='text-sm opacity-75'>
                {_(
                  'This can take a few minutes. You can close this and keep reading, but keep the app open.',
                )}
              </p>
              <div>{button(_('Cancel'), cancel)}</div>
            </>
          )}
          {status === 'noAI' && (
            <p>{_('Set up an AI in Settings, Language, Custom Translators, to use this.')}</p>
          )}
          {status === 'error' && (
            <>
              <p className='text-error text-sm'>
                {_('Analysis failed: {{message}}', { message: _(message) })}
              </p>
              <div>{button(_('Try again'), () => void start())}</div>
            </>
          )}
          {status === 'done' && report()}
        </div>
      )}
    </Dialog>
  );
};

export default AnalysisDialog;
