import * as t from '@babel/types';
import { attributeOf, valueOfAttribute } from '../../elements/file.js';
import { ownerOf } from '../write/asking.js';
import { SOURCES } from '../native/text.js';
import { kebabCase } from '../../../../ir/style.js';
import { onlyWord } from '../css/value.js';
import { readStyle, type InlineItem } from './inline.js';
import { leavesOf, type Leaf } from './leaves.js';
import { keyOf, placeOf, type Place } from './place.js';
import { propOf } from './handed.js';
import type { LookElement, LookFile } from './tree.js';

const NONE: ReadonlySet<string> = new Set();

/** What is wanted to know of an entry of a style, by its CSS name. */
export type Names = (css: string) => string[];

/** Whether an entry with this value counts, as it is written or as its words were read. */
export type Counts = (value: string) => boolean;

/** `color: 'inherit'`: the entry says that the box around says it. */
export const isTaken: Counts = (value) => /^(?:inherit|unset)$/i.test(value.trim());

/**
 * What the styles say that an element is only given when the app runs. For text: on the web the words in a box take the
 * colour of the box over, whoever gave it that; on a phone the box has to hand it on, so it matters whether there is one.
 * And for the variables of CSS, which everything inside can ask for.
 */
export class StyleReaches {
  private readonly known = new Map<string, ReadonlySet<string>>();
  private readonly byElement = new Map<LookElement, ReadonlySet<string>>();

  constructor(
    private readonly usesOf: (fn: t.Node) => readonly LookElement[],
    private readonly by: Names,
    /** only entries that may have such a value; all of them when nothing is said */
    private readonly counts: Counts | null = null,
  ) {}

  private isMeant(value: t.Node, place: Place): boolean {
    const { counts } = this;
    return !counts || (t.isExpression(value) && leavesOf(value, place).some(({ node }) => t.isStringLiteral(node) && counts(node.value)));
  }

  /** The names an object says; `color` of `own.color = tint` is said later. */
  private namesIn(object: t.ObjectExpression, place: Place): string[] {
    return object.properties.flatMap((p) => {
      if (t.isSpreadElement(p)) return leavesOf(p.argument, place).flatMap((leaf) => (t.isObjectExpression(leaf.node) ? this.namesIn(leaf.node, leaf.place) : []));
      const key = keyOf(p);
      return key === null || !t.isObjectProperty(p) || !this.isMeant(p.value, place) ? [] : this.by(kebabCase(key));
    });
  }

  /** The same for a style that is put together line by line: `own.color = tint`. */
  private writtenTo(name: string, place: Place): string[] {
    const binding = place.scope.getBinding(name);
    const node = binding?.path.node;
    if (!binding || !t.isVariableDeclarator(node)) return [];
    const later = binding.referencePaths.flatMap(({ parentPath, key }) => {
      if (key !== 'object' || !parentPath?.isMemberExpression() || !parentPath.parentPath.isAssignmentExpression() || parentPath.key !== 'left') return [];
      const { property, computed } = parentPath.node;
      const css = t.isStringLiteral(property) ? property.value : !computed && t.isIdentifier(property) ? property.name : null;
      return css === null || !this.isMeant(parentPath.parentPath.node.right, place) ? [] : this.by(kebabCase(css));
    });
    return [...(t.isObjectExpression(node.init) ? this.namesIn(node.init, { ...place, scope: binding.path.scope }) : []), ...later];
  }

  /** What a style may say that nobody can follow to where it is written: `s.title` of `const s = useStyles(sheet)`. Its type tells. */
  private byType(code: t.Expression, { ctx }: LookFile): string[] {
    if (this.by !== textBy || this.counts) return [];
    return TEXT_KEYS.filter((key) => ctx.oracle.mayHoldProperty(ctx.file, code.loc, key) !== false).flatMap((key) => this.by(kebabCase(key)));
  }

  /** The names that a style known at run time may say to an element. */
  names(element: LookElement): ReadonlySet<string> {
    let names = this.byElement.get(element);
    if (!names) this.byElement.set(element, (names = this.open(element.inline, element)));
    return names;
  }

  private open(inline: readonly InlineItem[], element: LookElement): ReadonlySet<string> {
    const found = inline.flatMap((item) => (item.kind === 'open' ? [...this.of(item.code, element)] : []));
    return found.length ? new Set(found) : NONE;
  }

  /** Whether a style comes from who uses the component, and nobody in the conversion does. */
  isUnseen(code: t.Expression, element: LookElement): boolean {
    const from = this.from(code, element);
    return from !== null && !this.usesOf(from.fn).length;
  }

  /** The component and the prop a style comes from. */
  private from(code: t.Expression, { source, file }: LookElement): { fn: t.Function; prop: string } | null {
    const fn = source && ownerOf(source.path);
    const prop = fn && file ? propOf(code, fn, placeOf(file.view, source.scope)) : null;
    return fn && prop ? { fn, prop } : null;
  }

  of(code: t.Expression, element: LookElement): ReadonlySet<string> {
    const { source, file } = element;
    if (!source || !file) return NONE;
    const place = placeOf(file.view, source.scope);
    const { fn, prop } = this.from(code, element) ?? {};
    if (!fn || !prop) {
      const leaves = leavesOf(code, place);
      const said = leaves.flatMap((leaf) => (t.isObjectExpression(leaf.node) ? this.namesIn(leaf.node, leaf.place) : t.isIdentifier(leaf.node) ? this.writtenTo(leaf.node.name, leaf.place) : []));
      return new Set([...said, ...(leaves.some(isUnclear) ? this.byType(code, file) : [])]);
    }
    const key = `${file.ctx.file} ${fn.start} ${prop}`;
    const known = this.known.get(key);
    if (known) return known;
    // a component that uses itself adds nothing to what others hand it
    this.known.set(key, NONE);
    const names = new Set(this.usesOf(fn).flatMap((use) => [...this.given(use, prop)]));
    this.known.set(key, names);
    return names;
  }

  /** What a use of a component says with one of its props. */
  private given(use: LookElement, prop: string): ReadonlySet<string> {
    if (!use.source || !use.file) return NONE;
    const written = attributeOf(use.source.node, prop);
    const inline = prop === 'style' ? use.inline : written ? readStyle(valueOfAttribute(written), placeOf(use.file.view, use.source.scope)) : [];
    const said = inline.flatMap((item) => (item.kind === 'set' && (!this.counts || this.counts(onlyWord(item.value) ?? '')) ? this.by(item.name) : []));
    // `<Frame {...props}/>` hands on what it is given itself
    const spread = written ? [] : use.spreads.filter((one) => t.isIdentifier(one)).flatMap((one) => [...this.of(t.memberExpression(t.cloneNode(one), t.identifier(prop)), use)]);
    return new Set([...said, ...this.open(inline, use), ...spread]);
  }
}

const TEXT_KEYS = ['color', 'font', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'textAlign', 'textTransform', 'textDecoration', 'textDecorationLine', 'fontVariantNumeric', 'textShadow'];

/** Whether what an expression comes to is not written anywhere it can be followed to: what a parameter holds, what a hook of a package gives. */
function isUnclear({ node, place }: Leaf): boolean {
  if (t.isObjectExpression(node) || t.isLiteral(node)) return false;
  if (t.isIdentifier(node) && node.name === 'undefined') return false;
  const held = t.isIdentifier(node) ? place.scope.getBinding(node.name)?.path.node : null;
  return !(t.isVariableDeclarator(held) && t.isObjectExpression(held.init));
}

/** The text properties of React Native that a CSS property says. */
export const textBy: Names = (css) => (css === 'font' ? ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight'] : Object.keys(SOURCES).filter((name) => SOURCES[name]?.some((source) => source === css || source.startsWith(`${css}-`))));

/** A variable of CSS by its own name. */
export const variableBy: Names = (css) => (css.startsWith('--') ? [css] : []);
