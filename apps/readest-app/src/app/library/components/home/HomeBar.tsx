import clsx from 'clsx';
import React from 'react';
import {
  PiBooks,
  PiBooksFill,
  PiBookOpen,
  PiBookOpenFill,
  PiHighlighter,
  PiHighlighterFill,
  PiIdentificationCard,
  PiIdentificationCardFill,
} from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import type { LibraryTab } from '@/store/libraryTabStore';
import { useThemeStore } from '@/store/themeStore';

interface HomeBarProps {
  tab: LibraryTab;
  onChange: (tab: LibraryTab) => void;
}

/** The library's four screens. */
const HomeBar: React.FC<HomeBarProps> = ({ tab, onChange }) => {
  const _ = useTranslation();
  const insets = useThemeStore((s) => s.safeAreaInsets);
  const tabs = [
    { id: 'today' as const, label: _('Today'), Icon: PiBookOpen, Open: PiBookOpenFill },
    { id: 'library' as const, label: _('Library'), Icon: PiBooks, Open: PiBooksFill },
    { id: 'notes' as const, label: _('Notes'), Icon: PiHighlighter, Open: PiHighlighterFill },
    {
      id: 'card' as const,
      label: _('Card'),
      Icon: PiIdentificationCard,
      Open: PiIdentificationCardFill,
    },
  ];
  return (
    <nav
      aria-label={_('Library screens')}
      className={clsx(
        'bg-base-200 eink:bg-base-100 eink:border-t eink:border-base-content relative z-30 shrink-0',
        // Pages fade out above it, over less than the space under a button.
        'not-eink:before:absolute not-eink:before:inset-x-0 not-eink:before:bottom-full not-eink:before:h-3',
        'not-eink:before:pointer-events-none not-eink:before:bg-linear-to-t',
        'not-eink:before:from-base-200 not-eink:before:to-transparent',
      )}
      style={{ paddingBottom: (insets?.bottom ?? 0) / 2 }}
    >
      <ul className='mx-auto flex max-w-md'>
        {tabs.map(({ id, label, Icon, Open }) => {
          const isOpen = id === tab;
          const Shown = isOpen ? Open : Icon;
          return (
            <li key={id} className='flex-1'>
              <button
                type='button'
                aria-current={isOpen ? 'page' : undefined}
                className={clsx(
                  'press flex h-15 w-full flex-col items-center justify-center gap-1',
                  !isOpen && 'opacity-60',
                )}
                onClick={() => onChange(id)}
              >
                <Shown className={clsx('size-6', isOpen && 'icon-pop')} aria-hidden='true' />
                <span className='text-[0.6875rem] font-medium leading-none'>{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

export default HomeBar;
