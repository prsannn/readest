import React, { useEffect, useRef } from 'react';
import { useLibraryStore } from '@/store/libraryStore';
import type { Book } from '@/types/book';
import { getFallbackCoverColor } from '@/utils/cover';

const WIDTH = 48;
const HEIGHT = 56;

/**
 * A cover's colours, spread over the space it is given. The blur is drawn once,
 * at a size of a few dozen pixels, and stretched: a CSS blur this wide is
 * computed again on every frame that touches it.
 */
const CoverGlow: React.FC<{ book: Book; className?: string; style?: React.CSSProperties }> = ({
  book,
  className,
  style,
}) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const thumbnail = useLibraryStore((s) => s.coverThumbnails.get(book.hash)?.url);
  const cover = thumbnail ?? book.metadata?.coverImageUrl ?? book.coverImageUrl;

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.fillStyle = getFallbackCoverColor(book.hash);
    context.fillRect(0, 0, WIDTH, HEIGHT);
    if (!cover) return;
    const image = new Image();
    image.onload = () => {
      context.filter = 'blur(7px) saturate(1.5)';
      // Past the edges, where the blur would let the ground through.
      context.drawImage(image, -10, -10, WIDTH + 20, HEIGHT + 20);
    };
    image.src = cover;
    return () => {
      image.onload = null;
    };
  }, [book.hash, cover]);

  return (
    <canvas
      ref={canvas}
      width={WIDTH}
      height={HEIGHT}
      aria-hidden='true'
      className={className}
      style={style}
    />
  );
};

export default CoverGlow;
