import { useEffect, useState } from 'react';
import { useEnv } from '@/context/EnvContext';
import type { Book } from '@/types/book';
import { getCoverFilename } from './book';

/** Hues in degrees, or none for a cover without colour. */
export interface CoverTint {
  panel: number | null;
  accent: number | null;
}

const WIDTH = 24;
const HEIGHT = 36;
const HUES = 24;
/** The accent stands this many steps of the colour wheel apart from the panel. */
const APART = 4;
/** Less colour than this, over all of the cover, is none. */
const MIN_COLOUR = 0.04;

/** The two colours a cover is known by: the one that covers most of it, and one set against it. */
export const tintFrom = (pixels: ArrayLike<number>): CoverTint => {
  const weight = new Array<number>(HUES).fill(0);
  const count = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = [pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255];
    const max = Math.max(r, g, b);
    const chroma = max - Math.min(r, g, b);
    if (chroma < 0.08) continue;
    const sector =
      max === r
        ? ((g - b) / chroma + 6) % 6
        : max === g
          ? (b - r) / chroma + 2
          : (r - g) / chroma + 4;
    weight[Math.floor((sector / 6) * HUES) % HUES]! += chroma / count;
  }
  if (weight.reduce((sum, w) => sum + w, 0) < MIN_COLOUR) return { panel: null, accent: null };
  const strongest = (from: number[]) => from.reduce((a, b) => (weight[b]! > weight[a]! ? b : a));
  const all = weight.map((_, hue) => hue);
  const panel = strongest(all);
  const others = all.filter((hue) => {
    const distance = Math.abs(hue - panel);
    return Math.min(distance, HUES - distance) >= APART;
  });
  const accent = strongest(others);
  const degrees = (hue: number) => (hue + 0.5) * (360 / HUES);
  return {
    panel: degrees(panel),
    accent: degrees(weight[accent]! > weight[panel]! * 0.12 ? accent : panel),
  };
};

/** The colours as the guide's custom properties; light and dark share the panel. */
export const tintStyle = ({ panel, accent }: CoverTint): React.CSSProperties => {
  const p = panel ?? 40;
  const a = accent ?? 40;
  const [grey, dull] = [panel === null ? 0.12 : 1, accent === null ? 0.35 : 1];
  return {
    '--guide-panel': `hsl(${p} ${Math.round(40 * grey)}% 20%)`,
    '--guide-paper': `hsl(${p} ${Math.round(48 * grey)}% 91%)`,
    '--guide-rule': `hsl(${p} ${Math.round(18 * grey)}% 48%)`,
    // Muted: a cover may be neon, a figure on a page may not.
    '--guide-accent-dark': `hsl(${a} ${Math.round(48 * dull)}% 68%)`,
    '--guide-accent-light': `hsl(${a} ${Math.round(58 * dull)}% 33%)`,
  } as React.CSSProperties;
};

const known = new Map<string, CoverTint>();

const readTint = async (cover: ArrayBuffer): Promise<CoverTint> => {
  const image = await createImageBitmap(new Blob([cover]));
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, WIDTH, HEIGHT);
  image.close();
  return tintFrom(context.getImageData(0, 0, WIDTH, HEIGHT).data);
};

/** Read from the cover's file: an image on the page may not be read back. */
export const useCoverTint = (book: Book | undefined): React.CSSProperties => {
  const { appService } = useEnv();
  const [tint, setTint] = useState<CoverTint>(
    () => known.get(book?.hash ?? '') ?? { panel: null, accent: null },
  );
  const hash = book?.hash;
  useEffect(() => {
    if (!appService || !book || !hash) return;
    const seen = known.get(hash);
    if (seen) {
      setTint(seen);
      return;
    }
    let isGone = false;
    void (async () => {
      const path = getCoverFilename(book);
      if (!(await appService.exists(path, 'Books'))) return;
      const cover = await appService.readFile(path, 'Books', 'binary');
      if (typeof cover === 'string') return;
      const found = await readTint(cover);
      known.set(hash, found);
      if (!isGone) setTint(found);
    })().catch((err) => console.warn('The colours of the cover could not be read', err));
    return () => {
      isGone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService, hash]);
  return tintStyle(tint);
};
