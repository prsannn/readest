import { useTranslation } from '@/hooks/useTranslation';
import type { Support } from '@/services/analysis/analysis';

/** What the grades of an idea's proof are called. */
export const useProofNames = (): Record<Support, string> => {
  const _ = useTranslation();
  return { strong: _('Strong proof'), mixed: _('Some proof'), weak: _('Thin proof') };
};
