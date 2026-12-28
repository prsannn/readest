import React from 'react';
import ImportMenu, { ImportMenuProps } from './ImportMenu';
import PopupMenu from './PopupMenu';

interface ImportMenuPopupProps
  extends Omit<ImportMenuProps, 'menuClassName' | 'setIsDropdownOpen'> {
  anchor: HTMLElement;
  onClose: () => void;
}

const ImportMenuPopup: React.FC<ImportMenuPopupProps> = ({ anchor, onClose, ...menuProps }) => (
  <PopupMenu anchor={anchor} onClose={onClose}>
    <ImportMenu
      menuClassName='no-triangle mt-0!'
      setIsDropdownOpen={(open) => !open && onClose()}
      {...menuProps}
    />
  </PopupMenu>
);

export default ImportMenuPopup;
