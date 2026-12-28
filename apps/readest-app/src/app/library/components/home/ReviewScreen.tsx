import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import QuestionCard from '@/components/guide/QuestionCard';
import { useEnv } from '@/context/EnvContext';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { useTranslation } from '@/hooks/useTranslation';
import { loadAnalysis } from '@/services/analysis/analysis';
import { updateGuide } from '@/services/analysis/guideJobs';
import { answerReview, type DueReview } from '@/services/analysis/guides';
import { useThemeStore } from '@/store/themeStore';
import type { Book } from '@/types/book';
import { useCoverTint } from '@/utils/coverTint';

interface ReviewScreenProps {
  book: Book;
  review: DueReview;
  onClose: () => void;
}

/** A few questions about a book gone through some days ago. Closed early, it stays due. */
const ReviewScreen: React.FC<ReviewScreenProps> = ({ book, review, onClose }) => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const insets = useThemeStore((s) => s.safeAreaInsets);
  const tint = useCoverTint(book);
  // As they were when it opened: answering changes what is due.
  const [ideas] = useState(review.ideas);
  const [cards, setCards] = useState<{ question: string; answer: string }[] | null>(null);
  const [results, setResults] = useState<Record<number, boolean>>({});
  const at = Object.keys(results).length;

  useKeyDownActions({ onCancel: onClose });

  useEffect(() => {
    if (!appService) return;
    void loadAnalysis(appService, book).then((saved) => {
      const found = ideas.map((idea) => saved?.result.map[idea]);
      if (found.every((idea) => idea?.question)) {
        setCards(found.map((idea) => ({ question: idea!.question!, answer: idea!.answer ?? '' })));
        return;
      }
      // Its guide is gone, and its questions with it.
      void updateGuide(envConfig, book.hash, ({ review: _review, ...guide }) => guide);
      onClose();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService, book.hash]);

  const answer = (knew: boolean) => {
    const next = { ...results, [ideas[at]!]: knew };
    setResults(next);
    if (at + 1 < ideas.length) return;
    void updateGuide(envConfig, book.hash, (guide) => answerReview(guide, next, Date.now()));
    onClose();
  };

  const card = cards?.[at];
  return createPortal(
    <div
      role='dialog'
      aria-modal='true'
      aria-label={_('Still remember?')}
      className='guide guide-panel guide-full guide-in fixed inset-0 z-50 flex flex-col select-none'
      style={{ ...tint, paddingTop: insets?.top ?? 0, paddingBottom: (insets?.bottom ?? 0) / 2 }}
    >
      <button
        type='button'
        className='press text-label flex min-h-11 items-center self-end px-6 pt-3 underline underline-offset-4'
        onClick={onClose}
      >
        {_('Later')}
      </button>
      {card && (
        <QuestionCard
          key={at}
          label={book.title}
          aside={_('{{number}} of {{total}}', { number: at + 1, total: ideas.length })}
          question={card.question}
          answer={card.answer}
          missedHint={_('If you missed it, it comes back first in your next review.')}
          onAnswer={answer}
        />
      )}
    </div>,
    document.body,
  );
};

export default ReviewScreen;
