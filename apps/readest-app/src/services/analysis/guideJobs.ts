/**
 * What goes on by itself around a guide: judging a book just added, and making
 * the guide when it can be skimmed. It outlives the screen that asked for it.
 */
import i18n from '@/i18n/i18n';
import { saveSysSettings } from '@/helpers/settings';
import { DocumentLoader, type BookDoc } from '@/libs/document';
import type { EnvConfigType } from '@/services/environment';
import { getAITranslator } from '@/services/dictionaries/providers/contextProvider';
import { resolveTargetLang } from '@/services/translators/utils';
import { useGuideStore } from '@/store/guideStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';
import { isAudiobook } from '@/utils/audiobook';
import { eventDispatcher } from '@/utils/event';
import { getTargetLang } from '@/utils/misc';
import { analyseBook, ideaMinutes, isGuide, runningAnalysis, type SavedAnalysis } from './analysis';
import type { GuideFailure } from './guideModels';
import type { BookGuide } from './guides';
import { judgeBook, type Verdict } from './verdict';

export const guideOf = (hash: string): BookGuide | undefined =>
  useSettingsStore.getState().settings.guides?.[hash];

export const updateGuide = (
  envConfig: EnvConfigType,
  hash: string,
  change: (guide: BookGuide) => BookGuide,
) => {
  const guides = useSettingsStore.getState().settings.guides ?? {};
  return saveSysSettings(envConfig, 'guides', { ...guides, [hash]: change(guides[hash] ?? {}) });
};

interface Input {
  envConfig: EnvConfigType;
  book: Book;
  /** The open book, when there is one. */
  bookDoc?: BookDoc;
}

const loadDoc = async ({ envConfig, book, bookDoc }: Input): Promise<BookDoc> => {
  if (bookDoc) return bookDoc;
  const appService = await envConfig.getAppService();
  const [{ file }, nativeFilePath] = await Promise.all([
    appService.loadBookContent(book),
    appService.resolveNativeBookFilePath(book),
  ]);
  const loader = new DocumentLoader(file, { nativeFilePath: nativeFilePath ?? undefined });
  return (await loader.open()).book;
};

const targetLangFor = (book: Book) => {
  const { globalViewSettings } = useSettingsStore.getState().settings;
  return resolveTargetLang(globalViewSettings?.translateTargetLang, book) || getTargetLang();
};

const checks = new Map<string, Promise<Verdict | null>>();

/**
 * Judges how a book is best read, once. Null when there is nothing to say of it
 * or no AI. Rejects when it can't tell now, to be asked again the next time the
 * book is opened.
 */
export const checkBook = (input: Input): Promise<Verdict | null> => {
  const { envConfig, book } = input;
  const { hash } = book;
  const known = guideOf(hash);
  if (known?.verdict || known?.isSkipped || isAudiobook(book)) {
    return Promise.resolve(known?.verdict ?? null);
  }
  const current = checks.get(hash);
  if (current) return current;
  const { setJob } = useGuideStore.getState();
  const check = (async () => {
    const translator = await getAITranslator('dictionary');
    if (!translator) return null;
    setJob(hash, { step: 'checking' });
    try {
      const { signal } = new AbortController();
      const judged = await judgeBook(translator, await loadDoc(input), targetLangFor(book), signal);
      await updateGuide(envConfig, hash, (guide) =>
        judged === 'nothing' ? { ...guide, isSkipped: true } : { ...guide, verdict: judged },
      );
      return judged === 'nothing' ? null : judged;
    } finally {
      setJob(hash, null);
      checks.delete(hash);
    }
  })();
  checks.set(hash, check);
  return check;
};

/** Notes how long each idea takes, and that answers to another guide no longer count. */
const keepMinutes = (envConfig: EnvConfigType, hash: string, { result }: SavedAnalysis) =>
  isGuide(result)
    ? updateGuide(envConfig, hash, ({ answers: _answers, review: _review, ...guide }) => ({
        ...guide,
        minutes: result.map.map(ideaMinutes),
      }))
    : Promise.resolve();

// One at a time: each takes most of what a free plan allows in a minute.
let queue: Promise<unknown> = Promise.resolve();

/** Makes the guide to a book, or joins the making of it. Null when it can't be made. */
export const makeGuide = async (
  input: Input & { isLight?: boolean },
): Promise<SavedAnalysis | null> => {
  const { envConfig, book, isLight } = input;
  const { hash } = book;
  const { setJob } = useGuideStore.getState();
  const running = runningAnalysis(hash);
  if (running) return running.promise.catch(() => null);
  if (
    useGuideStore.getState().jobs[hash]?.step === 'making' &&
    !useGuideStore.getState().jobs[hash]?.error
  ) {
    return null;
  }
  setJob(hash, { step: 'making' });
  const make = async () => {
    // Given up on while it waited.
    if (!useGuideStore.getState().jobs[hash]) return null;
    try {
      const translator = await getAITranslator('dictionary');
      if (!translator) throw new Error(NO_AI);
      const [appService, bookDoc] = await Promise.all([envConfig.getAppService(), loadDoc(input)]);
      const targetLang = targetLangFor(book);
      const saved = await analyseBook({
        appService,
        translator,
        book,
        bookDoc,
        targetLang,
        isLight,
        onProgress: (progress) => {
          if (useGuideStore.getState().jobs[hash]) setJob(hash, { step: 'making', progress });
        },
      });
      await keepMinutes(envConfig, hash, saved);
      setJob(hash, null);
      if (saved.result.map.length && useGuideStore.getState().open?.hash !== hash) {
        void eventDispatcher.dispatch('toast', {
          type: 'success',
          message: i18n.t('The guide to {{title}} is ready.', {
            defaultValue: 'The guide to {{title}} is ready.',
            title: book.title,
          }),
        });
      }
      return saved;
    } catch (err) {
      const isCancelled = (err as Error | undefined)?.name === 'AbortError';
      const error = err instanceof Error ? err.message : String(err);
      const { limit, tries, canBeLight } = err as GuideFailure;
      setJob(
        hash,
        isCancelled
          ? null
          : {
              step: 'making',
              error,
              ...(limit && { limit }),
              ...(tries && { tries }),
              ...(canBeLight && { canBeLight }),
            },
      );
      return null;
    }
  };
  const made = queue.then(make);
  queue = made;
  return made;
};

/** What a job says when no AI is set up. */
export const NO_AI = 'no-ai';

export const stopGuide = (hash: string) => {
  runningAnalysis(hash)?.cancel();
  useGuideStore.getState().setJob(hash, null);
};

/** A book just added: judged at once, and its guide made when it can be skimmed. */
export const welcomeBook = async (input: Input): Promise<Verdict | null> => {
  const verdict = await checkBook(input);
  // The reader may have chosen while it was judged.
  const { way, minutes } = guideOf(input.book.hash) ?? {};
  if (verdict?.way === 'skim' && way !== 'read' && !minutes) void makeGuide(input);
  return verdict;
};
