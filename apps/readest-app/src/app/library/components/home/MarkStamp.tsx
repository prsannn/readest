import clsx from 'clsx';
import React from 'react';
import type { MarkId } from '@/services/goals/marks';

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 3 };
const at = (count: number, draw: (i: number) => React.ReactNode) =>
  Array.from({ length: count }, (_, i) => draw(i));

/** Each mark's paper, ink and picture, drawn on 60 by 72. */
const ART: Record<MarkId, { paper: string; ink: string; picture: React.ReactNode }> = {
  'first-stamp': {
    paper: '#e6dcc4',
    ink: '#4034a8',
    picture: (
      <g transform='rotate(-9 30 36)' {...line}>
        <circle cx='24' cy='36' r='14' />
        <circle cx='24' cy='36' r='5' fill='currentColor' />
        {[27, 33, 39, 45].map((y) => (
          <path key={y} d={`M40 ${y}q3.5-3 7 0t7 0`} strokeWidth='2.5' />
        ))}
      </g>
    ),
  },
  week: {
    paper: '#e2603f',
    ink: '#2b0f08',
    picture: at(7, (i) => (
      <rect key={i} x={9 + i * 6.2} y={50 - i * 5.5} width='4' height={8 + i * 5.5} />
    )),
  },
  month: {
    paper: '#20402f',
    ink: '#ebc77a',
    picture: at(30, (i) => (
      <circle key={i} cx={13 + (i % 5) * 8.5} cy={16 + Math.floor(i / 5) * 8} r='2.7' />
    )),
  },
  hundred: {
    paper: '#0f2b46',
    ink: '#f2eee4',
    picture: at(5, (i) => <circle key={i} cx='30' cy='36' r={3 + i * 5} {...line} />),
  },
  'first-book': {
    paper: '#e7b7b0',
    ink: '#4a1420',
    picture: (
      <>
        <rect x='16' y='16' width='28' height='40' rx='1.5' />
        <path d='M33 16h6v18l-3-3-3 3z' fill='#e7b7b0' />
      </>
    ),
  },
  'five-books': {
    paper: '#f2f0ea',
    ink: '#2f4bd8',
    picture: (
      <>
        {[38, 32, 41, 35].map((height, i) => (
          <rect key={i} x={10 + i * 8} y={57 - height} width='6.5' height={height} />
        ))}
        <rect x='43' y='21' width='6.5' height='37' transform='rotate(-11 46 57)' />
      </>
    ),
  },
  'long-sitting': {
    paper: '#d9a441',
    ink: '#20160a',
    picture: <path d='M14 14h32L30 36zM30 36l16 22H14z' />,
  },
  'ten-hours': {
    paper: '#111827',
    ink: '#f2b84b',
    picture: (
      <>
        <circle cx='30' cy='36' r='20' {...line} />
        <path d='M30 36V16a20 20 0 1 1-17.3 30z' />
      </>
    ),
  },
  'fifty-hours': {
    paper: '#b3261e',
    ink: '#f7e9d4',
    picture: (
      <>
        <circle cx='30' cy='36' r='9' />
        {at(12, (i) => (
          <path key={i} d='M30 14v9' {...line} transform={`rotate(${i * 30} 30 36)`} />
        ))}
      </>
    ),
  },
  'fifty-highlights': {
    paper: '#c9d3c0',
    ink: '#1e2b1e',
    picture: (
      <>
        <rect x='10' y='31' width='40' height='10' fill='#e8c33a' />
        <path d='M12 24h36M12 36h32M12 48h24' {...line} />
      </>
    ),
  },
  night: {
    paper: '#3b2a4a',
    ink: '#d7f26b',
    picture: (
      <>
        <path d='M38 17a20 20 0 1 0 9 31 16 16 0 0 1-9-31z' />
        <circle cx='46' cy='22' r='2' />
      </>
    ),
  },
  early: {
    paper: '#ef7f45',
    ink: '#1c1210',
    picture: (
      <>
        <path d='M15 43a15 15 0 0 1 30 0z' />
        <path d='M9 48h42M14 54h32' {...line} />
      </>
    ),
  },
};

/** A mark as a postage stamp; one not earned yet is an empty place for it. */
const MarkStamp: React.FC<{ id: MarkId; earned: boolean; className?: string }> = ({
  id,
  earned,
  className,
}) => {
  const { paper, ink, picture } = ART[id];
  return (
    <span
      aria-hidden='true'
      className={clsx(
        'block aspect-5/6',
        earned ? 'postage' : 'border-base-content/30 rounded-xs border border-dashed',
        className,
      )}
      style={earned ? { background: paper, color: ink } : undefined}
    >
      <svg
        viewBox='0 0 60 72'
        fill='currentColor'
        className={clsx('h-full w-full', !earned && 'opacity-15 grayscale')}
      >
        {picture}
      </svg>
    </span>
  );
};

export default MarkStamp;
