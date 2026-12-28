import React, { useEffect, useState } from 'react';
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

  const [error, setError] = useState('');

  useEffect(() => {
    if (!book) return;
    setError('');
    const isShown = () => useGuideStore.getState().added === book.hash;
    welcomeBook({ envConfig, book }).then(
      // Too short to matter.
      (found) => {
        if (!found && isShown()) setAdded(null);
      },
      (err) => {
        if (isShown()) setError(_(err instanceof Error ? err.message : String(err)));
      },
    );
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
      error={error}
      title={_('Just added')}
      onSkim={() => choose('skim')}
      onRead={() => choose('read')}
      onClose={() => setAdded(null)}
    />
  );
};

export default AddedBook;
