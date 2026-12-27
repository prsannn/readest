import clsx from 'clsx';
import React, { useEffect, useMemo, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import {
  filterNotes,
  kindOf,
  listNotes,
  loadAllNotes,
  notesToText,
  type NoteItem,
  type NoteKind,
} from '@/services/notes/allNotes';
import {
  cardsFromNotes,
  cardsFromWords,
  loadCardEdits,
  saveCardEdits,
  type CardEdit,
  type CardEdits,
  type StudyCard,
} from '@/services/study/study';
import { useBookDataStore } from '@/store/bookDataStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useVocabularyStore } from '@/store/vocabularyStore';
import type { Book } from '@/types/book';
import { getHighlightColorHex } from '@/app/reader/utils/annotatorUtil';
import StudyView from './StudyView';

const DIALOG_ID = 'notes_window';
// A long list is drawn a part at a time.
const SHOWN_AT_ONCE = 100;

/** Shows the notes of every book, or of the open one given its key. */
export const setNotesDialogVisible = (visible: boolean, bookKey?: string) => {
  document
    .getElementById(DIALOG_ID)
    ?.dispatchEvent(new CustomEvent('setDialogVisibility', { detail: { visible, bookKey } }));
};

interface NotesDialogProps {
  /** Goes to a note. */
  onOpen: (book: Book, cfi: string) => void;
}

/** Notes, highlights and bookmarks in one list, and study cards made from them. */
export const NotesDialog: React.FC<NotesDialogProps> = ({ onOpen }) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const [isOpen, setIsOpen] = useState(false);
  const [bookKey, setBookKey] = useState<string | undefined>();
  const [items, setItems] = useState<NoteItem[] | null>(null);
  const [edits, setEdits] = useState<CardEdits>({});
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<NoteKind | 'all'>('all');
  const [newestFirst, setNewestFirst] = useState(false);
  const [shown, setShown] = useState(SHOWN_AT_ONCE);
  const [deck, setDeck] = useState<StudyCard[] | null>(null);
  const [copied, setCopied] = useState(false);
  const words = useVocabularyStore((s) => s.entries);

  useEffect(() => {
    const el = document.getElementById(DIALOG_ID);
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ visible: boolean; bookKey?: string }>).detail;
      if (detail.visible) {
        setBookKey(detail.bookKey);
        setItems(null);
        setDeck(null);
        setQuery('');
        setKind('all');
        setShown(SHOWN_AT_ONCE);
        setCopied(false);
      }
      setIsOpen(detail.visible);
    };
    el?.addEventListener('setDialogVisibility', handle);
    return () => el?.removeEventListener('setDialogVisibility', handle);
  }, []);

  useEffect(() => {
    if (!isOpen || !appService) return;
    let cancelled = false;
    const load = async () => {
      void useVocabularyStore.getState().load(appService);
      const loadedEdits = await loadCardEdits(appService);
      let loaded: NoteItem[];
      if (bookKey) {
        // The open book's notes are ahead of its file.
        const { getBookData, getConfig } = useBookDataStore.getState();
        const book = getBookData(bookKey)?.book;
        loaded = book
          ? listNotes(getConfig(bookKey)?.booknotes).map((note) => ({ book, note }))
          : [];
      } else {
        loaded = await loadAllNotes(
          appService,
          useLibraryStore.getState().library,
          useSettingsStore.getState().settings,
        );
      }
      if (cancelled) return;
      setEdits(loadedEdits);
      setItems(loaded);
    };
    load().catch((err) => {
      console.error('Failed to load notes:', err);
      if (!cancelled) setItems([]);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, appService, bookKey]);

  const found = useMemo(
    () => filterNotes(items ?? [], { query, kind, newestFirst }),
    [items, query, kind, newestFirst],
  );
  const bookHash = bookKey?.split('-')[0];
  const noteCards = useMemo(() => cardsFromNotes(found, edits), [found, edits]);
  const wordCards = useMemo(
    () => cardsFromWords(Object.values(words), edits, bookHash),
    [words, edits, bookHash],
  );

  const edit = (id: string, change: CardEdit) => {
    const next = { ...edits, [id]: { ...edits[id], ...change } };
    setEdits(next);
    if (appService) {
      saveCardEdits(appService, next).catch((err) => console.warn('Card edit not saved', err));
    }
  };

  const copy = () => {
    void navigator.clipboard?.writeText(notesToText(found));
    setCopied(true);
  };

  const kinds: { value: NoteKind | 'all'; label: string }[] = [
    { value: 'all', label: _('All') },
    { value: 'highlight', label: _('Highlights') },
    { value: 'note', label: _('Notes') },
    { value: 'bookmark', label: _('Bookmarks') },
  ];
  const names: Record<NoteKind, string> = {
    highlight: _('Highlight'),
    note: _('Note'),
    bookmark: _('Bookmark'),
  };
  const pill = 'btn btn-sm btn-ghost eink-bordered';

  const list = () => {
    if (!items) {
      return (
        <p className='flex items-center gap-2 text-sm opacity-75'>
          <span className='loading loading-spinner loading-sm' aria-hidden='true' />
          {_('Loading notes…')}
        </p>
      );
    }
    const { settings } = useSettingsStore.getState();
    const colorOf = (color: string | undefined) =>
      (color && settings.globalReadSettings && getHighlightColorHex(settings, color)) || undefined;
    return (
      <>
        <div className='flex flex-wrap gap-2'>
          <button
            type='button'
            className='btn btn-sm btn-contrast'
            disabled={!noteCards.length}
            onClick={() => setDeck(noteCards)}
          >
            {_('Study highlights ({{number}})', { number: noteCards.length })}
          </button>
          <button
            type='button'
            className={pill}
            disabled={!wordCards.length}
            onClick={() => setDeck(wordCards)}
          >
            {_('Study words ({{number}})', { number: wordCards.length })}
          </button>
        </div>
        <input
          type='search'
          className='input input-sm input-bordered eink-bordered w-full'
          placeholder={_('Search notes')}
          aria-label={_('Search notes')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setShown(SHOWN_AT_ONCE);
          }}
        />
        <div className='flex flex-wrap gap-2'>
          {kinds.map(({ value, label }) => (
            <button
              key={value}
              type='button'
              aria-pressed={kind === value}
              className={kind === value ? 'btn btn-sm btn-contrast' : pill}
              onClick={() => {
                setKind(value);
                setShown(SHOWN_AT_ONCE);
              }}
            >
              {label}
            </button>
          ))}
          <button type='button' className={pill} onClick={() => setNewestFirst(!newestFirst)}>
            {newestFirst ? _('Newest first') : _('Book order')}
          </button>
          {found.length > 0 && (
            <button type='button' className={pill} onClick={copy}>
              {copied ? _('Copied') : _('Copy')}
            </button>
          )}
        </div>
        {found.length === 0 && (
          <p className='py-6 text-center opacity-75'>
            {items.length ? _('No notes match.') : _('No notes yet. Highlight something first.')}
          </p>
        )}
        <ul className='flex flex-col gap-4'>
          {found.slice(0, shown).map(({ book, note }, index) => (
            <React.Fragment key={`${book.hash}:${note.id}`}>
              {!bookKey && (newestFirst || found[index - 1]?.book.hash !== book.hash) && (
                <li className={clsx('font-semibold', newestFirst && 'text-sm')}>{book.title}</li>
              )}
              <li>
                <button
                  type='button'
                  className='flex w-full flex-col gap-1 border-s-4 ps-3 text-start'
                  style={{ borderColor: colorOf(note.color) }}
                  onClick={() => {
                    setIsOpen(false);
                    onOpen(book, note.cfi);
                  }}
                >
                  {note.text && <span className='line-clamp-6'>{note.text}</span>}
                  {note.note.trim() && (
                    <span className='line-clamp-6 whitespace-pre-line text-sm italic'>
                      {note.note}
                    </span>
                  )}
                  <span className='text-xs opacity-60'>
                    {[
                      names[kindOf(note)],
                      note.page ? _('Page {{number}}', { number: note.page }) : '',
                      new Date(note.createdAt).toLocaleDateString(),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            </React.Fragment>
          ))}
        </ul>
        {found.length > shown && (
          <div className='flex justify-center'>
            <button type='button' className={pill} onClick={() => setShown(shown + SHOWN_AT_ONCE)}>
              {_('Show more')}
            </button>
          </div>
        )}
      </>
    );
  };

  return (
    <Dialog
      id={DIALOG_ID}
      isOpen={isOpen}
      title={bookKey ? _('Notes in this book') : _('All notes')}
      onClose={() => setIsOpen(false)}
      boxClassName='sm:h-[85%]! sm:w-[640px]! sm:max-w-[90vw]!'
      contentClassName='px-4! sm:px-6! flex flex-col min-h-0'
    >
      {isOpen && (
        <div className='flex flex-col gap-4 pb-6'>
          {deck ? <StudyView cards={deck} onEdit={edit} onDone={() => setDeck(null)} /> : list()}
        </div>
      )}
    </Dialog>
  );
};

export default NotesDialog;
