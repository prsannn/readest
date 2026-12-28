import clsx from 'clsx';
import React, { useId } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { AnalysisResult, MapItem, Support } from '@/services/analysis/analysis';

/** Whether a report holds what its diagram needs. */
export const hasDiagram = ({ type, map, links }: AnalysisResult) =>
  type === 'explanation' ? !!links?.length : map.some((item) => item.note);

interface DiagramProps {
  result: AnalysisResult;
  supports: Record<Support, string>;
  /** Goes to a mark in the book. */
  onGo: (at: number) => void;
}

const nameOf = (item: MapItem) => item.label || item.title;

// The line tells the grade as well as the color, for e-ink and color blindness.
const EDGE: Record<Support, string> = {
  strong: 'border-solid border-success',
  mixed: 'border-dashed border-warning',
  weak: 'border-dotted border-error',
};

interface BoxProps {
  item: MapItem;
  onGo: (at: number) => void;
  /** Colors the edge by how well the item is supported. */
  graded?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** A box of a diagram, which leads to its place in the book where that is known. */
const Box: React.FC<BoxProps> = ({ item, onGo, graded, className, children }) => {
  const look = clsx(
    'bg-base-100 flex w-full flex-col gap-0.5 rounded-lg border-2 px-3 py-2 text-start',
    graded && item.support ? EDGE[item.support] : 'border-base-content/40',
    className,
  );
  const { at } = item;
  return at ? (
    <button type='button' className={look} onClick={() => onGo(at)}>
      {children}
    </button>
  ) : (
    <div className={look}>{children}</div>
  );
};

/** The thesis, with the claims it rests on hanging from it and the evidence in each. */
const ClaimTree: React.FC<DiagramProps> = ({ result, supports, onGo }) => {
  const _ = useTranslation();
  return (
    <div>
      <div className='bg-base-content text-base-100 rounded-lg px-3 py-2 font-medium'>
        {result.core}
      </div>
      <ul className='ms-4'>
        {result.map.map((item, i) => (
          <li key={`${i}-${item.title}`} className='relative ps-6 pt-3'>
            <span
              aria-hidden='true'
              className={clsx(
                'border-base-content/50 absolute start-0 top-0 border-s-2',
                i === result.map.length - 1 ? 'h-9' : 'h-full',
              )}
            />
            <span
              aria-hidden='true'
              className='border-base-content/50 absolute start-0 top-9 w-6 border-t-2'
            />
            <Box item={item} onGo={onGo} graded className='relative'>
              <span className='font-medium'>{nameOf(item)}</span>
              {item.note && <span className='text-sm opacity-75'>{item.note}</span>}
              <span className='flex flex-wrap gap-x-2 text-xs'>
                {item.support && <span>{supports[item.support]}</span>}
                {result.weakest?.item === i && (
                  <span className='font-bold'>{_('Weakest link')}</span>
                )}
              </span>
            </Box>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** For each rule, the situation it is for. */
const DecisionChart: React.FC<DiagramProps> = ({ result, supports, onGo }) => {
  const _ = useTranslation();
  return (
    <ol className='flex flex-col gap-3'>
      {result.map.map((item, i) => (
        <li
          key={`${i}-${item.title}`}
          className='grid grid-cols-[1fr_auto_1fr] items-stretch gap-1'
        >
          <div className='bg-base-200 eink-bordered flex flex-col justify-center rounded-lg px-3 py-2 text-sm'>
            <span className='text-xs font-bold'>{_('If')}</span>
            {item.note || item.title}
          </div>
          <span aria-hidden='true' className='self-center text-lg rtl:rotate-180'>
            →
          </span>
          <Box item={item} onGo={onGo} graded className='justify-center'>
            <span className='text-sm font-medium'>{nameOf(item)}</span>
            {item.support && <span className='text-xs'>{supports[item.support]}</span>}
          </Box>
        </li>
      ))}
    </ol>
  );
};

/** What happened in order, with the ways open where the book tells of a choice. */
const Timeline: React.FC<DiagramProps> = ({ result, onGo }) => {
  const _ = useTranslation();
  return (
    <ol className='ms-2'>
      {result.map.map((item, i) => (
        <li
          key={`${i}-${item.title}`}
          className={clsx(
            'relative ps-6',
            i < result.map.length - 1 && 'border-base-content/50 border-s-2 pb-5',
            i === result.map.length - 1 && 'border-s-2 border-transparent',
          )}
        >
          <span
            aria-hidden='true'
            className='bg-base-content absolute -start-[9px] top-1 h-4 w-4 rounded-full'
          />
          {item.when && <p className='mb-1 text-sm font-bold'>{item.when}</p>}
          <Box item={item} onGo={onGo}>
            <span className='font-medium'>{nameOf(item)}</span>
            {item.note && (
              <span className='text-sm opacity-75'>
                <span aria-hidden='true'>→ </span>
                {item.note}
              </span>
            )}
          </Box>
          {item.options && (
            <ul className='border-base-content/40 ms-3 mt-2 flex flex-col gap-1 border-s ps-3 text-sm'>
              {item.options.map((option) => (
                <li key={option.text} className={option.chosen ? 'font-medium' : 'opacity-60'}>
                  {option.chosen ? _('Chosen: {{option}}', { option: option.text }) : option.text}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
};

const MAP_WIDTH = 360;
const NODE_WIDTH = 104;
const NODE_HEIGHT = 46;
const NODE_GAP = 6;

/** Where the ideas stand, around an ellipse that starts at the top. */
export const placeNodes = (count: number) => {
  const height = count > 6 ? 520 : count > 4 ? 420 : 320;
  const nodes = Array.from({ length: count }, (_value, i) => {
    const angle = (2 * Math.PI * i) / count - Math.PI / 2;
    return {
      x: MAP_WIDTH / 2 + Math.cos(angle) * ((MAP_WIDTH - NODE_WIDTH) / 2 - 2),
      y: height / 2 + Math.sin(angle) * ((height - NODE_HEIGHT) / 2 - 2),
    };
  });
  return { height, nodes };
};

type Point = { x: number; y: number };

/** Where the line from one node to another leaves the box of the first. */
export const edgeOf = (from: Point, to: Point): Point => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const scale = Math.min(
    dx ? (NODE_WIDTH / 2 + NODE_GAP) / Math.abs(dx) : Infinity,
    dy ? (NODE_HEIGHT / 2 + NODE_GAP) / Math.abs(dy) : Infinity,
  );
  return { x: from.x + dx * scale, y: from.y + dy * scale };
};

/** The arrow between two ideas, bent inward so that it passes no idea in between. */
export const linkPath = (from: Point, to: Point, height: number): string => {
  const bend = {
    x: ((from.x + to.x) / 2 + MAP_WIDTH / 2) / 2,
    y: ((from.y + to.y) / 2 + height / 2) / 2,
  };
  const [start, end] = [edgeOf(from, bend), edgeOf(to, bend)];
  return `M${[start, bend, end].map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')}`.replace(
    ' ',
    ' Q',
  );
};

/** The ideas around a ring with an arrow for each link, spelled out below. */
const ConceptMap: React.FC<DiagramProps> = ({ result, onGo }) => {
  const arrow = useId();
  const { height, nodes } = placeNodes(result.map.length);
  const links = result.links ?? [];
  return (
    <div className='flex flex-col gap-3'>
      <div className='mx-auto w-full max-w-[420px]' dir='ltr'>
        <svg viewBox={`0 0 ${MAP_WIDTH} ${height}`} className='w-full'>
          <defs>
            <marker
              id={arrow}
              viewBox='0 0 8 8'
              refX='7'
              refY='4'
              markerWidth='7'
              markerHeight='7'
              orient='auto-start-reverse'
            >
              <path d='M0,0 L8,4 L0,8 z' className='fill-base-content' />
            </marker>
          </defs>
          {links.map(({ from, to }) => (
            <path
              key={`${from}-${to}`}
              d={linkPath(nodes[from]!, nodes[to]!, height)}
              fill='none'
              strokeWidth='1.5'
              className='stroke-base-content'
              markerEnd={`url(#${arrow})`}
            />
          ))}
          {result.map.map((item, i) => (
            <foreignObject
              key={`${i}-${item.title}`}
              x={nodes[i]!.x - NODE_WIDTH / 2}
              y={nodes[i]!.y - NODE_HEIGHT / 2}
              width={NODE_WIDTH}
              height={NODE_HEIGHT}
            >
              <button
                type='button'
                className='bg-base-100 border-base-content/60 flex h-full w-full items-center justify-center overflow-hidden rounded-lg border-2 px-1 text-center text-[11px] font-medium leading-tight'
                disabled={!item.at}
                onClick={() => item.at && onGo(item.at)}
              >
                <span className='line-clamp-3'>{nameOf(item)}</span>
              </button>
            </foreignObject>
          ))}
        </svg>
      </div>
      <ul className='flex flex-col gap-1 text-sm'>
        {links.map(({ from, to, label }) => (
          <li key={`${from}-${to}`}>
            <span className='font-medium'>{nameOf(result.map[from]!)}</span>
            {` → ${label ? `${label} → ` : ''}`}
            <span className='font-medium'>{nameOf(result.map[to]!)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** The shape of a book in one picture, by its type, and what to notice in it. */
const AnalysisDiagram: React.FC<DiagramProps> = (props) => {
  const _ = useTranslation();
  const { type, map, links = [] } = props.result;

  const caption = () => {
    if (type === 'explanation') {
      const counts = map.map(
        (_item, i) => links.filter(({ from, to }) => from === i || to === i).length,
      );
      const most = Math.max(...counts);
      return _('Most connected: {{idea}}, with {{number}} links.', {
        idea: nameOf(map[counts.indexOf(most)]!),
        number: most,
      });
    }
    const weak = map.filter(({ support }) => support === 'weak').length;
    return weak
      ? _('Resting on weak evidence: {{number}} of {{total}}.', { number: weak, total: map.length })
      : _('None of these rests on weak evidence alone.');
  };

  return (
    <figure className='flex flex-col gap-3'>
      {type === 'argument' && <ClaimTree {...props} />}
      {type === 'explanation' && <ConceptMap {...props} />}
      {type === 'practical' && <DecisionChart {...props} />}
      {type === 'narrative' && <Timeline {...props} />}
      <figcaption className='text-sm opacity-75'>
        {caption()} {_('Tap a box to go to its place in the book.')}
      </figcaption>
    </figure>
  );
};

export default AnalysisDiagram;
