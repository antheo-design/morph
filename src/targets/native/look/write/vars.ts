import * as t from '@babel/types';
import type { NativeContext } from '../../plan.js';
import { hasPartStates } from '../cascade/match.js';
import type { Applied } from '../cascade/cascade.js';
import { mentions, onlyWord, type Part } from '../css/value.js';
import type { Look, StyleTree } from '../engine.js';
import { codeValue } from '../native/values.js';
import type { InlineItem } from '../read/inline.js';
import type { LookElement, LookFile } from '../read/tree.js';
import { varyStyle } from '../there.js';
import { leavesOf, type World } from '../world.js';
import { holderOf, type Asking } from './asking.js';
import { keyNode, type Site, type StyleBook } from './sheet.js';
import { guarded } from './when.js';

/**
 * A variable of CSS that is set on one element and asked for in another component. On the web it reaches everything inside
 * by itself; here the element that sets it puts a scope around what is in it, and who asks reads it from there when the
 * app runs (native-runtime/look-vars).
 */

/** The variables of one element that somebody asks for, as the entries of a style, each in the place where it wins. */
function entriesOf(look: Look, book: StyleBook, element: LookElement, site: Site, names: readonly string[]): t.Expression[] {
  const { cascade } = look;
  const value = (list: readonly Applied[], name: string): t.ObjectProperty | null => {
    const tree = varyStyle((world) => valueOf(look, element, list, world));
    return leavesOf(tree).some((one) => one !== undefined) ? t.objectProperty(keyNode(name), book.choice(tree, name, site)) : null;
  };
  const entry = (pick: (one: Applied) => boolean): t.Expression[] => {
    const all = names.flatMap((name) => value(cascade.applied(element, name).filter(pick), name) ?? []);
    return all.length ? [t.objectExpression(all)] : [];
  };
  if (!element.inline.some((item) => item.kind === 'open')) return entry(() => true);
  const own = (item: Extract<InlineItem, { kind: 'set' }>) => (one: Applied): boolean => one.rule === null && one.name === item.name && one.value === item.value && one.when === item.when;
  return [
    ...entry((one) => one.rule !== null && !one.important),
    ...element.inline.flatMap((item): t.Expression[] => (item.kind === 'open' ? [guarded(item.when, t.cloneNode(item.code), site)] : names.includes(item.name) ? entry(own(item)) : [])),
    ...entry((one) => one.important),
  ];
}

/** What the first of some declarations that holds comes to, as the text or the number a style reads it from. */
function valueOf(look: Look, element: LookElement, list: readonly Applied[], world: World): ReturnType<typeof codeValue> | undefined {
  const won = list.find((one) => world.holds(one.when));
  const key = won ? onlyWord(won.value) : 'unset';
  if (!won || /^(?:inherit|unset|initial|revert|revert-layer)$/.test(key ?? '')) return undefined;
  const value = look.cascade.whole(won, element, world);
  return value ? codeValue(look.read(element, world).text(value)) : undefined;
}

/** What a value means only where it is used: on the web the text of the one that asks counts, and here nobody could tell. */
const isMeantThere = (value: readonly Part[]): boolean => mentions(value, 'currentcolor') || value.some(usesText);
const usesText = (part: Part): boolean => (part.type === 'number' ? /^(?:em|ch|ex|lh)$/.test(part.unit) : part.type === 'call' && part.args.some(usesText));

function names(code: t.Expression, name: string): boolean {
  let does = false;
  t.traverseFast(code, (node) => void (does ||= t.isIdentifier(node) && node.name === name));
  return does;
}

/** The scopes of one file. */
export class VarScopes {
  private readonly sets = new Map<LookElement, { names: number; entries: t.Expression[] }>();
  private readonly said = new Set<string>();

  constructor(
    private readonly ctx: NativeContext,
    private readonly look: Look,
    private readonly file: LookFile,
    private readonly asking: Asking,
    private readonly book: StyleBook,
  ) {}

  /** Works out what each element hands down. What it sets may ask for variables itself, so this runs until nobody asks for more. */
  settle(): void {
    const { fromAround: around, cascade } = this.look;
    for (const element of this.file.elements) {
      if (!element.source || /^(?:html|body)$/.test(element.tag ?? '')) continue;
      // a component of the project is given its style, and puts it on an element of its own
      if (element.tag === null && this.look.componentOf(this.file.view, element.source)) continue;
      const names = [...around.asked].filter((name) => cascade.declares(element, name) || around.opens(element, name));
      if (!names.length || this.sets.get(element)?.names === names.length) continue;
      for (const name of names) for (const one of cascade.applied(element, name)) if (isMeantThere(one.value)) this.say(element, one, name);
      this.sets.set(element, { names: names.length, entries: entriesOf(this.look, this.book, element, this.asking.site(element, 'inside'), names) });
    }
  }

  private say(element: LookElement, { written }: Applied, name: string): void {
    const message = `${written === name ? name : `${written} (${name})`}: it is measured in the text of this element here, and on the web in that of the one that asks for it, in another component: write it in px or rem, or as a colour of its own.`;
    if (this.said.has(message)) return;
    this.said.add(message);
    this.ctx.report('native-style', 'warning', message, element.source?.node.openingElement ?? null);
  }

  /** Puts the scopes in, or around, their elements. Only what does the same for groups is written to an element after this. */
  write(): void {
    const { scopes } = this.asking;
    for (const element of this.file.elements) {
      const { source, start } = element;
      if (!source) continue;
      const { node } = source;
      const { entries } = this.sets.get(element) ?? { entries: [] };
      const isRead = scopes.has(`around:${start}`);
      const [only] = entries;
      const all = only && (entries.length > 1 ? t.arrayExpression(entries) : only);
      const taken = t.identifier(this.asking.nameOf('vars'));
      // what it sets may ask for what it sets itself
      const set = all && [t.jsxAttribute(t.jsxIdentifier('set'), t.jsxExpressionContainer(isRead && names(all, taken.name) ? t.arrowFunctionExpression([t.cloneNode(taken)], all) : all))];
      const scope = (attributes: readonly t.JSXAttribute[], children: t.JSXElement['children']): t.JSXElement => {
        const name = (): t.JSXIdentifier => t.jsxIdentifier(this.ctx.helper('look-vars', 'VarScope'));
        return t.jsxElement(t.jsxOpeningElement(name(), [...attributes]), t.jsxClosingElement(name()), children);
      };
      const reads = (shown: t.Expression): t.JSXExpressionContainer => t.jsxExpressionContainer(t.arrowFunctionExpression([t.cloneNode(taken)], shown));
      if (scopes.has(`in:${start}`)) {
        const children = node.children.filter((c) => !t.isJSXText(c) || c.value.trim());
        const [child] = children;
        const words = (): t.JSXIdentifier => t.jsxIdentifier(this.ctx.helper('text-content', 'Content'));
        // the component puts bare words in a Text by itself, but cannot see these any more
        const shown = children.length === 1 && t.isJSXElement(child) ? child
          : children.every((c) => t.isJSXElement(c)) ? t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), node.children)
          : t.jsxElement(t.jsxOpeningElement(words(), []), t.jsxClosingElement(words()), node.children);
        node.children = [scope([], [reads(shown)])];
      }
      if (!isRead && !set) continue;
      if (!isRead && !this.isOutside(element)) {
        node.children = [scope(set ?? [], node.children)];
        continue;
      }
      // the element moves into a node of its own, so that whoever holds this one holds the outermost
      const outer = holderOf(node, this.ctx.elements.get(start));
      const inner = t.jsxElement(outer.openingElement, outer.closingElement, outer.children);
      const key = inner.openingElement.attributes.find((a) => t.isJSXAttribute(a) && a.name.name === 'key');
      if (key) inner.openingElement.attributes = inner.openingElement.attributes.filter((a) => a !== key);
      const around = scope([...(key && t.isJSXAttribute(key) ? [key] : []), ...(set ?? [])], [isRead ? reads(inner) : inner]);
      Object.assign(outer, { openingElement: around.openingElement, closingElement: around.closingElement, children: around.children });
    }
  }

  /** Whether a scope has to stand around an element: one that counts its children, that holds bare words, or whose children cannot be seen. */
  private isOutside(element: LookElement): boolean {
    const plan = this.ctx.elements.get(element.start);
    const children = element.source?.node.children ?? [];
    const isShown = (c: (typeof children)[number]): boolean => !t.isJSXText(c) || c.value.trim() !== '';
    // what puts bare words in a Text by itself has to see them
    const wraps = hasPartStates(element) || !!plan?.host?.from.startsWith('helper:');
    return !!plan?.isText || plan?.host?.name === 'Grid' || (wraps && !children.every((c) => t.isJSXElement(c) || !isShown(c))) || !children.some(isShown);
  }
}

/** The variables of a style that is handed to a component, by name, for those somebody asks for. */
export function handedVars(look: Look, element: LookElement, items: readonly InlineItem[]): Map<string, StyleTree> {
  const names = new Set(items.flatMap((item) => (item.kind === 'set' && item.name.startsWith('--') && look.fromAround.isRead(item.name) ? [item.name] : [])));
  const only: LookElement = { ...element, classes: new Map(), open: [], inline: items.filter((item) => item.kind === 'set') };
  return new Map([...names].map((name): [string, StyleTree] => [name, varyStyle((world) => valueOf(look, only, look.cascade.applied(only, name).filter((one) => one.rule === null), world))]));
}
