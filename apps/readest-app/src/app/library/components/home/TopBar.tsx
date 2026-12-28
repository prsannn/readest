import React from 'react';
import { PiList, PiMagnifyingGlass, PiPlus } from 'react-icons/pi';
import Dropdown from '@/components/Dropdown';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useThemeStore } from '@/store/themeStore';
import SettingsMenu from '../SettingsMenu';

export interface TopBarProps {
  onSearch: () => void;
  onImport: (anchor: HTMLElement) => void;
  onPullLibrary: (fullRefresh?: boolean, verbose?: boolean) => void;
}

const ICON = 'press touch-target flex size-9 items-center justify-center rounded-full p-0';

/**
 * A small line on the start side, the library's actions on the other. It stays
 * at the top of its scrolling page, where the page's title takes the line's place.
 */
const TopBar: React.FC<TopBarProps & { label: string; title: string }> = ({
  label,
  title,
  onSearch,
  onImport,
  onPullLibrary,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const { systemUIVisible, statusBarHeight, safeAreaInsets: insets } = useThemeStore();
  return (
    <header
      className='sticky top-0 z-20 shrink-0'
      style={{
        paddingTop: appService?.hasSafeAreaInset
          ? `max(${insets?.top ?? 0}px, ${systemUIVisible ? statusBarHeight : 0}px)`
          : 0,
      }}
    >
      <div
        aria-hidden='true'
        className='bar-back bg-base-200 absolute inset-0 shadow-[0_1px_0_color-mix(in_srgb,var(--color-base-content)_10%,transparent)]'
      />
      <div className='relative flex h-13 items-center justify-between ps-5 pe-3'>
        <div className='relative'>
          <span className='bar-label text-label text-base-content/80 block'>{label}</span>
          <span
            aria-hidden='true'
            className='bar-title text-display absolute inset-y-0 start-0 flex items-center text-xl whitespace-nowrap'
          >
            {title}
          </span>
        </div>
        <div className='flex items-center gap-1'>
          <button type='button' className={ICON} aria-label={_('Search Books')} onClick={onSearch}>
            <PiMagnifyingGlass className='size-5.5' aria-hidden='true' />
          </button>
          <button
            type='button'
            className={ICON}
            aria-label={_('Import Books')}
            onClick={(event) => onImport(event.currentTarget)}
          >
            <PiPlus className='size-5.5' aria-hidden='true' />
          </button>
          <Dropdown
            label={_('Settings Menu')}
            className='dropdown-bottom dropdown-end'
            buttonClassName={`${ICON} bg-transparent!`}
            toggleButton={<PiList className='size-5.5' role='none' />}
          >
            <SettingsMenu onPullLibrary={onPullLibrary} />
          </Dropdown>
        </div>
      </div>
    </header>
  );
};

export default TopBar;
