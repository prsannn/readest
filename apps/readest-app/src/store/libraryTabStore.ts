import { create } from 'zustand';
import type { ShelfFilter } from '@/app/library/utils/shelves';

export type LibraryTab = 'today' | 'library' | 'notes' | 'card';

interface LibraryTabState {
  tab: LibraryTab;
  filter: ShelfFilter;
  setTab: (tab: LibraryTab) => void;
  setFilter: (filter: ShelfFilter) => void;
}

/** The library's open screen. Kept while a book is open, so closing it goes back there. */
export const useLibraryTabStore = create<LibraryTabState>((set) => ({
  tab: 'today',
  filter: 'all',
  setTab: (tab) => set({ tab }),
  setFilter: (filter) => set({ filter }),
}));
