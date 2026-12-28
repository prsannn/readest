import React, { useEffect, useState } from 'react';
import Dialog from '@/components/Dialog';
import { useTranslation } from '@/hooks/useTranslation';
import type { Book } from '@/types/book';
import NotesView from './NotesView';

const DIALOG_ID = 'notes_window';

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

/** `NotesView` in a window. */
export const NotesDialog: React.FC<NotesDialogProps> = ({ onOpen }) => {
  const _ = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [bookKey, setBookKey] = useState<string | undefined>();

  useEffect(() => {
    const el = document.getElementById(DIALOG_ID);
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ visible: boolean; bookKey?: string }>).detail;
      if (detail.visible) setBookKey(detail.bookKey);
      setIsOpen(detail.visible);
    };
    el?.addEventListener('setDialogVisibility', handle);
    return () => el?.removeEventListener('setDialogVisibility', handle);
  }, []);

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
        <NotesView
          bookKey={bookKey}
          onOpen={(book, cfi) => {
            setIsOpen(false);
            onOpen(book, cfi);
          }}
        />
      )}
    </Dialog>
  );
};

export default NotesDialog;
