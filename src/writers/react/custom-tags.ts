import type { FormUnit } from '../../form/types.js';
import { walkUnit } from '../../form/walk.js';
import { reactAttribute } from './react-names.js';

/** What React's own type of every element's attributes has under the name a custom element's attributes are written with. */
const ON_EVERY = new Set('className style id title hidden slot lang dir role draggable translate nonce inert key ref children'.split(' '));

/**
 * React's types know the tags of HTML and SVG. A tag of a custom element (`<app-tally>`, an Angular component's own element)
 * has to be declared, or the file does not pass a type check. With it go the attributes and properties the file gives it that
 * other elements do not have. A name with a dash needs no type in JSX.
 */
export function customTags(unit: FormUnit): string {
  const tags = new Map<string, Set<string>>();
  walkUnit(unit, {
    node(n) {
      if (n.kind !== 'element' || !n.tag.includes('-')) return;
      const own = tags.get(n.tag) ?? new Set();
      tags.set(n.tag, own);
      for (const { name } of n.attrs) if (name !== '...' && !name.includes('-') && !ON_EVERY.has(reactAttribute(name, n.tag))) own.add(name);
    },
  });
  if (!tags.size) return '';
  const element = 'DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>';
  const types = [...tags].map(([tag, own]) => `${JSON.stringify(tag)}: ${element}${own.size ? ` & { ${[...own].map((name) => `${JSON.stringify(name)}?: unknown`).join('; ')} }` : ''};`);
  return `declare module 'react' {\nnamespace JSX {\ninterface IntrinsicElements {\n${types.join('\n')}\n}\n}\n}`;
}
