import type { ElementNode } from './model.js';

/**
 * The line of the React source a finding about an element points at: its opening tag's, or, for an element a pass made,
 * the first of its attributes that came from the source.
 */
export function lineOf(el: ElementNode): number | undefined {
  if (el.line) return el.line;
  for (const a of el.attrs) {
    const e = a.kind === 'event' ? a.handler : 'expr' in a ? a.expr : null;
    if (e?.loc) return e.loc.start.line;
    if (a.kind !== 'slotProp') continue;
    for (const c of a.children) {
      const inner = c.type === 'element' ? lineOf(c) : undefined;
      if (inner) return inner;
    }
  }
  return undefined;
}
