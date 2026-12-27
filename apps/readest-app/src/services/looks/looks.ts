/**
 * Saved looks: the font, size, spacing, margins, layout and theme color of the
 * page under a name, to go back to in one tap.
 */
import type { ViewSettings } from '@/types/book';

const LOOK_KEYS = [
  'defaultFont',
  'serifFont',
  'sansSerifFont',
  'monospaceFont',
  'defaultCJKFont',
  'overrideFont',
  'defaultFontSize',
  'minimumFontSize',
  'fontWeight',
  'lineHeight',
  'paragraphMargin',
  'textIndent',
  'wordSpacing',
  'letterSpacing',
  'fullJustification',
  'hyphenation',
  'overrideLayout',
  'useBookLayout',
  'marginTopPx',
  'marginBottomPx',
  'marginLeftPx',
  'marginRightPx',
  'compactMarginTopPx',
  'compactMarginBottomPx',
  'compactMarginLeftPx',
  'compactMarginRightPx',
  'gapPercent',
  'columnGapPx',
  'maxColumnCount',
  'maxInlineSize',
  'maxBlockSize',
  'scrolled',
] as const satisfies readonly (keyof ViewSettings)[];

export type LookKey = (typeof LOOK_KEYS)[number];
export type LookValues = Partial<Pick<ViewSettings, LookKey>>;

export interface SavedLook {
  id: string;
  name: string;
  values: LookValues;
  themeColor: string;
}

export const MAX_LOOKS = 10;
export const MAX_LOOK_NAME = 30;

export const captureLook = (viewSettings: ViewSettings): LookValues =>
  Object.fromEntries(
    LOOK_KEYS.filter((key) => viewSettings[key] !== undefined).map((key) => [
      key,
      viewSettings[key],
    ]),
  );

/**
 * Saves a look under a name. One of the same name, ignoring case, is
 * overwritten; null when the name is empty or there are too many looks.
 */
export const saveLook = (
  looks: SavedLook[],
  look: Omit<SavedLook, 'id'>,
  newId: () => string,
): SavedLook[] | null => {
  const name = look.name.trim().slice(0, MAX_LOOK_NAME);
  if (!name) return null;
  const same = looks.find((l) => l.name.toLowerCase() === name.toLowerCase());
  if (same) return looks.map((l) => (l === same ? { ...look, name, id: l.id } : l));
  return looks.length >= MAX_LOOKS ? null : [...looks, { ...look, name, id: newId() }];
};

/** What applying a look changes. */
export const lookChanges = (look: SavedLook, current: ViewSettings) =>
  LOOK_KEYS.filter((key) => key in look.values && look.values[key] !== current[key]).map(
    (key) => [key, look.values[key]] as [LookKey, ViewSettings[LookKey]],
  );
