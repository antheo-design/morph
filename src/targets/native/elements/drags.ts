import * as t from '@babel/types';
import type { NativeConversion } from '../plan.js';
import { attributeName, valueOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import { isSvgPart, SVG_TAGS } from './svg.js';

/*
 * HTML's drag and drop between elements of the app (native-runtime/element-drag). Nothing is dragged into an app from
 * outside of it, so where no element of the conversion can be dragged, a place to drop on waits for a file and is told
 * as lost (lost.ts).
 */

const HANDLERS = ['onDragStart', 'onDrag', 'onDragEnd', 'onDragEnter', 'onDragOver', 'onDragLeave', 'onDrop'];
const NAMES: ReadonlySet<string> = new Set(['draggable', ...HANDLERS]);

/** Attributes that an object about a drag has no reason to hold, and one with every attribute does. */
const EVERY = ['className', 'id', 'title', 'tabIndex'];

/** On `motion.div` these three are Motion's own drag, which its element hears. */
const OF_MOTION: ReadonlySet<string> = new Set(['onDragStart', 'onDrag', 'onDragEnd']);
const isMotion = ({ name, tag }: SourceElement): boolean => tag !== null && name.includes('.');

const isOn = (attribute: t.JSXAttribute): boolean => !t.isBooleanLiteral(valueOfAttribute(attribute), { value: false }) && !t.isStringLiteral(attribute.value, { value: 'false' });
const isDrag = (a: t.Node): a is t.JSXAttribute => t.isJSXAttribute(a) && NAMES.has(attributeName(a));

interface Facts {
  /** some element can be dragged */
  hasSource: boolean;
  /** a component is given a handler of a drag, which it may hand on with its other props */
  isHandedOn: boolean;
}
const known = new WeakMap<NativeConversion, Facts>();
const taken = new WeakSet<t.Node>();

function factsOf(conversion: NativeConversion): Facts {
  const before = known.get(conversion);
  if (before) return before;
  const facts: Facts = { hasSource: false, isHandedOn: false };
  for (const ctx of conversion.files.values()) {
    for (const element of viewOf(ctx).elements) {
      const own = element.node.openingElement.attributes.filter((a) => isDrag(a) && !(isMotion(element) && OF_MOTION.has(attributeName(a)))) as t.JSXAttribute[];
      facts.isHandedOn ||= element.tag === null && own.length > 0;
      facts.hasSource ||= own.some((a) => attributeName(a) === 'draggable' && isOn(a)) || spreadsOf(ctx.oracle, ctx.file, element, true, ['draggable']).length > 0;
    }
  }
  known.set(conversion, facts);
  return facts;
}

/** The objects spread on an element that hold a handler of a drag. All the props of an element may (`...rest`): `any` says whether those count. */
function spreadsOf(oracle: FileView['ctx']['oracle'], file: string, { node }: SourceElement, any: boolean, names: readonly string[] = [...NAMES]): t.JSXSpreadAttribute[] {
  return node.openingElement.attributes.filter((a): a is t.JSXSpreadAttribute => {
    if (!t.isJSXSpreadAttribute(a)) return false;
    const holds = (name: string): boolean => oracle.mayHoldProperty(file, a.argument.loc, name) === true;
    // every attribute there is says nothing of a drag; `{ className, ...rest }` has taken one of them out
    return EVERY.some(holds) ? any && names.length > 1 && names.some(holds) : names.some(holds);
  });
}

/** Has the elements of a file dragged, and dropped on, that say so. */
export function takeDrags(view: FileView): void {
  const { ctx } = view;
  const { hasSource, isHandedOn } = factsOf(ctx.conversion);
  if (!hasSource) return;
  for (const element of view.elements) {
    const { node, tag } = element;
    if (tag === null || SVG_TAGS.has(tag) || isSvgPart(view, element)) continue;
    const spreads = new Set<t.Node>(isMotion(element) ? [] : spreadsOf(ctx.oracle, ctx.file, element, isHandedOn));
    const said = node.openingElement.attributes.filter((a) => spreads.has(a) || (isDrag(a) && !(isMotion(element) && OF_MOTION.has(attributeName(a))) && (attributeName(a) !== 'draggable' || isOn(a))));
    if (!said.length) continue;
    const drag = t.objectExpression(said.map((a) => (t.isJSXSpreadAttribute(a) ? t.spreadElement(t.cloneNode(a.argument)) : t.objectProperty(t.identifier(attributeName(a)), valueOfAttribute(a)))));
    ctx.plan(node).wraps.push({ by: 'elements', name: 'Drags', from: 'helper:element-drag', props: new Map([['drag', drag]]) });
    for (const a of said) taken.add(a);
    if (said.some((a) => t.isJSXAttribute(a) && attributeName(a) === 'draggable')) ctx.report('native-drag', 'info', 'On a phone this is picked up by a finger that rests on it, as in the browser of a phone, and goes with the finger itself.', node);
  }
}

/** Whether an attribute of a drag has its place in the output. */
export const isDragTaken = (attribute: t.JSXAttribute): boolean => taken.has(attribute);
