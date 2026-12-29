import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeOf, valueOfAttribute, viewOf, type FileView, type SourceElement } from '../elements/file.js';
import { shownIn } from '../elements/shows.js';
import type { NativeConversion } from '../plan.js';
import { isDrawn, sdkPartOf } from './ui-sdk.js';

const done = new WeakSet<NativeConversion>();

/**
 * A layer of UI SDK closes with a press outside it, which the window of a page hears wherever it lands. On a phone a view
 * hears the touches on itself and on what is inside it. So the outermost elements of a component that has layers, its own
 * or those of components it uses, tell the page of every touch.
 */
export function hearTouches(conversion: NativeConversion): void {
  // over all files at once, before any of them is changed
  if (done.has(conversion)) return;
  done.add(conversion);
  const views = [...conversion.files.values()].map(viewOf);
  /** the components with layers, by their function, and which of them another one draws */
  const layered = new Map<t.Node, FileView>();
  const drawnBy = new Set<t.Node>();
  const elements = views.flatMap((view) => view.elements.map((element) => ({ view, element, owner: ownerOf(element) })));
  for (const { view, element, owner } of elements) if (owner && sdkPartOf(view, element)?.opensLayer()) layered.set(owner, view);
  if (!layered.size) return;
  for (let before = -1; before !== layered.size; ) {
    before = layered.size;
    for (const { view, element, owner } of elements) {
      const fn = element.tag || !owner ? null : shownIn(view).functionOf(element.name, element.scope);
      if (!fn || !owner || fn.node === owner || !layered.has(fn.node)) continue;
      layered.set(owner, view);
      drawnBy.add(fn.node);
    }
  }
  const told = new Set<t.Node>();
  const tell = (fn: t.Node): void => {
    if (told.has(fn)) return;
    told.add(fn);
    for (const { view, element, owner } of elements) {
      if (owner !== fn || !isOutermost(view, element)) continue;
      if (isBox(view, element)) hear(view, element);
      else {
        const inside = element.tag ? null : shownIn(view).functionOf(element.name, element.scope);
        if (inside) tell(inside.node);
      }
    }
  };
  for (const fn of layered.keys()) if (!drawnBy.has(fn)) tell(fn);
}

/** The function of the component an element is written in: the outermost one around it. */
function ownerOf(element: SourceElement): t.Node | null {
  let owner: t.Node | null = null;
  for (let at: NodePath | null = element.path.parentPath; at; at = at.parentPath) if (at.isFunction()) owner = at.node;
  return owner;
}

const BOXES = /^(?:div|section|main|article|aside|header|footer|nav|form|ul|ol|fieldset|figure|search)$/;

/** An element of its own on the screen with others in it. */
function isBox(view: FileView, element: SourceElement): boolean {
  if (element.tag) return BOXES.test(element.tag);
  const part = sdkPartOf(view, element);
  return !!part && isDrawn(part);
}

/** Whether nothing around an element, in its component, hears for it. */
function isOutermost(view: FileView, element: SourceElement): boolean {
  if (element.path.findParent((p) => p.isJSXAttribute())) return false;
  for (let around = view.parentOf(element); around; around = view.parentOf(around)) if (isBox(view, around)) return false;
  return true;
}

/** Written as an attribute of the web, before the elements pass turns those into props. */
function hear(view: FileView, { node }: SourceElement): void {
  for (const [name, helper] of [['onTouchStart', 'touchPage'], ['onTouchEnd', 'liftPage']] as const) {
    const told = t.identifier(view.ctx.helper('sdk-layer', helper));
    const own = attributeOf(node, name);
    if (own) own.value = t.jsxExpressionContainer(t.callExpression(t.identifier(view.ctx.helper('element-pointer', 'each')), [told, valueOfAttribute(own)]));
    else node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(name), t.jsxExpressionContainer(told)));
  }
}
