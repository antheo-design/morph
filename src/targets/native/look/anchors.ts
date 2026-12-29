import * as t from '@babel/types';
import { isBeside, partOf } from '../libraries/drawn.js';
import type { Part } from './css/value.js';
import type { Look } from './engine.js';
import type { LookElement } from './read/tree.js';

/**
 * What a library tells the content that hangs on something, as variables of CSS: how large that is, how much room is
 * left beside it and where it is (`--radix-popover-trigger-width`, `--button-width` of Headless UI, `--anchor-width` of
 * Base UI). The helpers know it too: such a value is written as a number that stands for it (native-runtime/lib-place).
 */
const TOLD: readonly (readonly [RegExp, string])[] = [
  [/^--(?:radix-[\w-]+-(?:trigger|anchor)|button|input|anchor)-width$/, 'ANCHOR_WIDTH'],
  [/^--(?:radix-[\w-]+-(?:trigger|anchor)|anchor)-height$/, 'ANCHOR_HEIGHT'],
  [/^--(?:radix-[\w-]+-content-)?available-width$/, 'AVAILABLE_WIDTH'],
  [/^--(?:radix-[\w-]+-content-)?available-height$/, 'AVAILABLE_HEIGHT'],
  [/^--(?:radix-[\w-]+-content-)?transform-origin$/, 'ANCHOR_ORIGIN'],
];

export class Anchors {
  /** elements that ask for such a value where no helper can say it */
  readonly unheard = new Map<LookElement, Set<string>>();

  constructor(private readonly look: Look) {}

  /** The value a library sets on an element itself; null for a variable no library sets. */
  value(element: LookElement, name: string): readonly Part[] | null {
    const told = TOLD.find(([is]) => is.test(name))?.[1];
    if (told === undefined || !element.source || !element.file) return null;
    if (!this.hangs(element)) {
      if (this.isInside(element)) this.unheard.set(element, (this.unheard.get(element) ?? new Set()).add(name));
      return null;
    }
    const code = t.identifier(element.file.ctx.helper('lib-place', told));
    return [{ type: 'code', code, ...(told === 'ANCHOR_ORIGIN' ? { whole: true } : { number: 'always' }) }];
  }

  private readonly known = new Map<LookElement, boolean>();

  /** Whether an element is content that hangs on something, or a component that gives its classes to one. */
  private hangs(element: LookElement): boolean {
    const found = this.known.get(element);
    if (found !== undefined) return found;
    // a component that stands in itself says nothing new
    this.known.set(element, false);
    const does = this.isContent(element);
    this.known.set(element, does);
    return does;
  }

  private isContent({ source, file, tag }: LookElement): boolean {
    if (!source || !file || tag !== null) return false;
    const part = partOf(file.view, source);
    if (part) return isBeside(part, source.node);
    const fn = this.look.componentOf(file.view, source);
    const takers = fn ? this.look.writtenIn(fn).filter(takesClasses) : [];
    return takers.length > 0 && takers.every((one) => this.hangs(one));
  }

  private isInside(element: LookElement): boolean {
    for (let at = element.parent; at?.source; at = at.parent) if (this.hangs(at)) return true;
    return false;
  }
}

/** Whether an element is given the classes its component is given. */
const takesClasses = ({ source }: LookElement): boolean =>
  !!source?.node.openingElement.attributes.some((one) => t.isJSXSpreadAttribute(one) || (t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'className' }) && !!one.value && mentions(one.value)));

function mentions(node: t.Node): boolean {
  let does = false;
  t.traverseFast(node, (one) => {
    if (t.isIdentifier(one, { name: 'className' })) does = true;
  });
  return does;
}
