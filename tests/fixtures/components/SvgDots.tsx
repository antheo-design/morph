'use client';

import { useState } from 'react';
import { motion } from 'motion/react';

interface DotProps {
  cx: number;
  cy: number;
  r: number;
  big: boolean;
}

/**
 * One dot of the grid: a component of its own rendered inside the parent's <svg> (in Angular its host is an SVG <g>).
 * Every other dot rests scaled up by Framer Motion, from its first frame (`initial={false}`).
 */
function Dot({ cx, cy, r, big }: DotProps) {
  const [tone] = useState(() => (big ? '#7c3aed' : '#a1a1aa'));
  return <motion.circle cx={cx} cy={cy} r={r} fill={tone} initial={false} animate={{ scale: big ? 2 : 1, opacity: big ? 0.6 : 1 }} />;
}

export interface SvgDotsProps {
  columns?: number;
  rows?: number;
  gap?: number;
  radius?: number;
}

/** A dot pattern drawn by a child component inside <svg>, at a fixed size. */
export function SvgDots({ columns = 12, rows = 8, gap = 20, radius = 3 }: SvgDotsProps) {
  const dots = Array.from({ length: columns * rows }, (_, i) => ({ x: (i % columns) * gap + gap / 2, y: Math.floor(i / columns) * gap + gap / 2, big: i % 2 === 0 }));
  return (
    <svg width={columns * gap} height={rows * gap} aria-hidden="true" style={{ display: 'block', background: '#fafafa' }}>
      <rect x={0.5} y={0.5} width={columns * gap - 1} height={rows * gap - 1} fill="none" stroke="#e4e4e7" />
      {dots.map((dot) => (
        <Dot key={`${dot.x}-${dot.y}`} cx={dot.x} cy={dot.y} r={radius} big={dot.big} />
      ))}
    </svg>
  );
}
