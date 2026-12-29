import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import type { Tag } from './view.js';

/** Packages whose elements are Framer Motion's, given to Vue. */
const MOTION = new Set(['motion-v']);

export const isMotionPackage = (from: string): boolean => MOTION.has(from);

/** Types of packages that nearly every component around them extends, and that say all there is in two lines. */
const TYPES: Record<string, string> = { PrimitiveProps: '{ asChild?: boolean; as?: string | object }' };
const PARTS = new Set(['reka-ui', 'radix-vue']);

export function typeOfPackage(from: string, imported: string): t.TSTypeLiteral | null {
  const written = PARTS.has(from) ? TYPES[imported] : undefined;
  const node = written === undefined ? null : parseExpression(`0 as ${written}`, { plugins: ['typescript'] });
  return t.isTSAsExpression(node) && t.isTSTypeLiteral(node.typeAnnotation) ? node.typeAnnotation : null;
}

/** What a tag that comes from a package stands for. `path` is how it is written: `['motion', 'div']`. */
export function packageTag(from: string, imported: string, path: string[]): Tag {
  const name = path.join('.');
  if (MOTION.has(from)) {
    if ((imported === 'motion' || imported === 'm') && path.length === 2) return { is: 'motion', tag: path[1]! };
    if (imported === 'AnimatePresence') return { is: 'presence' };
  }
  return { is: 'component', name, file: null, from, imported };
}
