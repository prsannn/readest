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

const ICON = 'touch-target flex size-9 items-center justify-center rounded-full p-0';

/** A small line on the start side, the library's actions on the other. */
const TopBar: React.FC<TopBarProps & { label: string }> = ({
  label,
  onSearch,
  onImport,
  onPullLibrary,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const { systemUIVisible, statusBarHeight, safeAreaInsets: insets } = useThemeStore();
  return (
    <header
      className='relative z-10 flex h-13 shrink-0 items-center justify-between ps-5 pe-3'
      style={{
        marginTop: appService?.hasSafeAreaInset
          ? `max(${insets?.top ?? 0}px, ${systemUIVisible ? statusBarHeight : 0}px)`
          : 0,
      }}
    >
      <span className='text-label text-base-content/80'>{label}</span>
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
    </header>
  );
};

export default TopBar;
