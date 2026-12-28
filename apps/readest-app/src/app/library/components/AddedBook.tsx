import React, { useEffect } from 'react';
import VerdictSheet from '@/components/guide/VerdictSheet';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { stopGuide, updateGuide, welcomeBook } from '@/services/analysis/guideJobs';
import { useGuideStore } from '@/store/guideStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { Book } from '@/types/book';

/** Says how a book just added is best read, as soon as it has been looked at. */
const AddedBook: React.FC<{ onOpen: (book: Book) => void }> = ({ onOpen }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { added, setAdded } = useGuideStore();
  const book = useLibraryStore((s) => s.library.find(({ hash }) => hash === added)) ?? null;
  const verdict = useSettingsStore((s) =>
    added ? s.settings.guides?.[added]?.verdict : undefined,
  );

  useEffect(() => {
    if (!book) return;
    void welcomeBook({ envConfig, book }).then((found) => {
      // Too short to matter, or there was no answer.
      if (!found && useGuideStore.getState().added === book.hash) setAdded(null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.hash]);

  const choose = (way: 'skim' | 'read') => {
    if (!book) return;
    if (way === 'read') stopGuide(book.hash);
    void updateGuide(envConfig, book.hash, (guide) => ({ ...guide, way }));
    setAdded(null);
    onOpen(book);
  };

  return (
    <VerdictSheet
      book={book}
      verdict={verdict}
      title={_('Just added')}
      onSkim={() => choose('skim')}
      onRead={() => choose('read')}
      onClose={() => setAdded(null)}
    />
  );
};

export default AddedBook;
