import React, { useState } from 'react';
import { MdDeleteOutline } from 'react-icons/md';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { saveSysSettings, saveViewSettings } from '@/helpers/settings';
import {
  captureLook,
  lookChanges,
  MAX_LOOK_NAME,
  MAX_LOOKS,
  saveLook,
  type SavedLook,
} from '@/services/looks/looks';
import { useReaderStore } from '@/store/readerStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useThemeStore } from '@/store/themeStore';
import { eventDispatcher } from '@/utils/event';
import { uniqueId } from '@/utils/misc';
import { BoxedList, SettingsRow } from '../primitives';

/** Names the current font, spacing, margins and theme, to go back to in one tap. */
const SavedLooks: React.FC<{ bookKey: string }> = ({ bookKey }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const [looks, setLooks] = useState<SavedLook[]>(
    () => useSettingsStore.getState().settings.savedLooks ?? [],
  );
  const [name, setName] = useState('');
  const [applying, setApplying] = useState(false);

  const current = () =>
    useReaderStore.getState().getViewSettings(bookKey) ??
    useSettingsStore.getState().settings.globalViewSettings;

  const store = (next: SavedLook[]) => {
    setLooks(next);
    void saveSysSettings(envConfig, 'savedLooks', next);
  };

  const save = () => {
    const { themeColor } = useThemeStore.getState();
    const next = saveLook(looks, { name, values: captureLook(current()), themeColor }, uniqueId);
    if (!next) {
      if (name.trim()) {
        eventDispatcher.dispatch('toast', {
          type: 'info',
          message: _('You can save up to {{number}} looks.', { number: MAX_LOOKS }),
        });
      }
      return;
    }
    store(next);
    setName('');
  };

  const apply = async (look: SavedLook) => {
    if (applying) return;
    setApplying(true);
    try {
      // One at a time: each save starts from the settings the last one wrote.
      for (const [key, value] of lookChanges(look, current())) {
        await saveViewSettings(envConfig, bookKey, key, value, false, false);
      }
      const { themeColor, setThemeColor } = useThemeStore.getState();
      if (themeColor !== look.themeColor) setThemeColor(look.themeColor);
      const { bookKeys, recreateViewer } = useReaderStore.getState();
      for (const key of bookKeys) recreateViewer(envConfig, key);
      // The open settings pages show what they were opened with.
      useSettingsStore.getState().setSettingsDialogOpen(false);
    } finally {
      setApplying(false);
    }
  };

  return (
    <BoxedList
      title={_('Saved Looks')}
      description={_('Keeps your font, size, spacing, margins and theme under a name.')}
      data-setting-id='settings.theme.savedLooks'
    >
      {looks.map((look) => (
        <SettingsRow key={look.id} label={look.name}>
          <span className='flex items-center gap-1'>
            <button
              type='button'
              className='btn btn-sm btn-ghost eink-bordered'
              disabled={applying}
              onClick={() => void apply(look)}
            >
              {_('Use')}
            </button>
            <button
              type='button'
              className='btn btn-sm btn-ghost btn-square'
              aria-label={_('Delete {{name}}', { name: look.name })}
              onClick={() => store(looks.filter((l) => l.id !== look.id))}
            >
              <MdDeleteOutline className='h-5 w-5' aria-hidden='true' />
            </button>
          </span>
        </SettingsRow>
      ))}
      <form
        className='flex min-h-14 items-center gap-2 py-2 pe-4'
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input
          type='text'
          className='input input-sm input-bordered eink-bordered min-w-0 flex-1'
          placeholder={_('Name for the current look')}
          aria-label={_('Name for the current look')}
          maxLength={MAX_LOOK_NAME}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
        />
        <button type='submit' className='btn btn-sm btn-contrast' disabled={!name.trim()}>
          {_('Save')}
        </button>
      </form>
    </BoxedList>
  );
};

export default SavedLooks;
