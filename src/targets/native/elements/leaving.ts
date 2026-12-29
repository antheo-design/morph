import * as t from '@babel/types';
import type { NativeConversion } from '../plan.js';
import { attributeName, bare, viewOf, type FileView } from './file.js';
import { componentFunction, returnsOf } from './shows.js';

const fields = new WeakMap<NativeConversion, boolean>();

/** Whether there is a field to type in, so that the keyboard may be open while something else is pressed. */
export function hasFields(conversion: NativeConversion): boolean {
  let has = fields.get(conversion);
  if (has === undefined) fields.set(conversion, (has = [...conversion.files.values()].some((ctx) => viewOf(ctx).elements.some(({ tag }) => tag === 'input' || tag === 'textarea'))));
  return has;
}

const known = new WeakMap<NativeConversion, ReadonlySet<t.Node>>();

/**
 * The outermost boxes of what a file exports, when a field somewhere in the conversion does something as it loses the
 * focus. A press anywhere in them takes the focus from the field, as it does in a browser (native-runtime/form-leave).
 */
export function boxesToLeave(conversion: NativeConversion): ReadonlySet<t.Node> {
  let boxes = known.get(conversion);
  if (!boxes) known.set(conversion, (boxes = findBoxes(conversion)));
  return boxes;
}

function findBoxes(conversion: NativeConversion): ReadonlySet<t.Node> {
  const found = new Set<t.Node>();
  const files = [...conversion.files.values()];
  const entry = files.at(-1);
  if (!entry || !files.some((ctx) => hearsBlur(viewOf(ctx)))) return found;
  const view = viewOf(entry);
  const names = view.ctx.ast.program.body.flatMap((s) => {
    if (t.isExportDefaultDeclaration(s)) return t.isIdentifier(s.declaration) ? [s.declaration.name] : [('id' in s.declaration && t.isIdentifier(s.declaration.id) && s.declaration.id.name) || 'default'];
    if (!t.isExportNamedDeclaration(s) || s.source) return [];
    return [...(s.declaration ? Object.keys(t.getBindingIdentifiers(s.declaration)) : []), ...s.specifiers.flatMap((one) => (t.isExportSpecifier(one) ? [one.local.name] : []))];
  });
  const seen = new Set<t.Node>();
  const ofComponent = (at: FileView, name: string): void => {
    const node = at.topLevel(name);
    const fn = componentFunction(t.isExportDefaultDeclaration(node) ? node.declaration : node);
    if (!fn || seen.has(fn)) return;
    seen.add(fn);
    for (const shown of returnsOf(fn)) outermost(at, shown);
  };
  const outermost = (at: FileView, shown: t.Node | null | undefined): void => {
    const node = t.isExpression(shown) ? bare(shown) : shown;
    if (t.isLogicalExpression(node)) [node.left, node.right].forEach((side) => outermost(at, side));
    else if (t.isConditionalExpression(node)) [node.consequent, node.alternate].forEach((side) => outermost(at, side));
    else if (t.isJSXExpressionContainer(node)) outermost(at, node.expression);
    else if (t.isJSXFragment(node)) node.children.forEach((one) => outermost(at, one));
    else if (t.isJSXElement(node)) {
      const element = at.element(node);
      if (!element) return;
      if (element.tag !== null) return void found.add(node);
      const { name } = node.openingElement;
      if (t.isJSXIdentifier(name)) {
        const own = componentFunction(at.topLevel(name.name));
        const other = own ? null : at.imported(name.name, element.scope);
        if (own) return ofComponent(at, name.name);
        if (other) return ofComponent(other.view, other.exported);
      }
      // a provider draws nothing itself
      node.children.forEach((one) => outermost(at, one));
    }
  };
  for (const name of new Set(names)) ofComponent(view, name);
  return found;
}

/** Whether a field is given something to do as it loses the focus; react-hook-form hands it that in what it spreads. */
function hearsBlur(view: FileView): boolean {
  if (/\breact-hook-form\b/.test(view.ctx.code) && /\b(?:mode|reValidateMode)\s*:\s*['"](?:onBlur|onTouched|all)['"]/.test(view.ctx.code)) return true;
  return view.elements.some(({ node, tag }) => (tag === null || /^(?:input|textarea)$/.test(tag)) && node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && attributeName(a) === 'onBlur'));
}
