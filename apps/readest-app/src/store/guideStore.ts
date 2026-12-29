import { create } from 'zustand';
import type { GuideProgress } from '@/services/analysis/analysis';
import type { GuideFailure } from '@/services/analysis/guideModels';

export type GuideStep = 'checking' | 'making';

/** Work on a book's guide; an error stays until it is tried again. */
export interface GuideJob extends GuideFailure {
  step: GuideStep;
  progress?: GuideProgress;
  error?: string;
}

/** Its list of ideas, an idea or the question about it, or the end. */
export type GuideView = 'home' | 'end' | { idea: number; isAsking?: boolean };

interface GuideState {
  jobs: Record<string, GuideJob>;
  /** The book just added, whose verdict is shown or on its way. */
  added: string | null;
  /** The book whose guide covers the reader. Back from it goes where it was opened from. */
  open: { hash: string; from: 'library' | 'reader'; view: GuideView } | null;
  /** The idea whose pages are being read. */
  reading: { hash: string; from: 'library' | 'reader'; idea: number } | null;
  setJob: (hash: string, job: GuideJob | null) => void;
  setAdded: (hash: string | null) => void;
  setOpen: (open: GuideState['open']) => void;
  setView: (view: GuideView) => void;
  setReading: (reading: GuideState['reading']) => void;
}

export const useGuideStore = create<GuideState>((set) => ({
  jobs: {},
  added: null,
  open: null,
  reading: null,
  setJob: (hash, job) =>
    set(({ jobs: { [hash]: _done, ...jobs } }) => ({
      jobs: job ? { ...jobs, [hash]: job } : jobs,
    })),
  setAdded: (added) => set({ added }),
  // The guide and its pages are never up at once.
  setOpen: (open) => set(open ? { open, reading: null } : { open }),
  setView: (view) => set(({ open }) => (open ? { open: { ...open, view } } : {})),
  setReading: (reading) => set(reading ? { reading, open: null } : { reading }),
}));
