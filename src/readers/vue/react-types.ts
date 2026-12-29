import { attributesOf, type ReactType } from '../../form/live/react-types.js';

/** Types of Vue that stand for something React has a type for. */
const SAME: Record<string, string> = {
  CSSProperties: 'CSSProperties',
  StyleValue: 'CSSProperties',
  VNode: 'ReactNode',
  VNodeChild: 'ReactNode',
  Component: 'ElementType',
  ConcreteComponent: 'ElementType',
  FunctionalComponent: 'ElementType',
};

/** What a type of Vue is called in React; null for one that only Vue has. */
export function reactTypeOf(name: string): ReactType | null {
  if (Object.hasOwn(SAME, name)) return { name: SAME[name]!, of: null };
  if (name === 'SVGAttributes') return { name, of: 'SVGElement' };
  const what = /^(\w*)HTMLAttributes$/.exec(name)?.[1];
  return what === undefined ? null : attributesOf(what);
}
