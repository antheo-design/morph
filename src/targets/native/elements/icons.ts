import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { lookOf } from '../look/engine.js';
import { call } from './build.js';
import { bare, type FileView } from './file.js';
import { holdsSvgAttributes } from './types.js';

/**
 * The spreads that hand the attributes of an `<svg>` to an icon of a library (`<Loader {...props}/>` in a component that
 * takes `ComponentProps<'svg'>`). Such an icon draws with react-native-svg, which takes a press, a name and a ref in its own way.
 */
export function svgSpreads(view: FileView): t.JSXSpreadAttribute[] {
  const look = lookOf(view.ctx.conversion);
  return view.elements.flatMap((element) => {
    if (element.tag !== null) return [];
    const spreads = element.node.openingElement.attributes.filter((a) => t.isJSXSpreadAttribute(a)).filter((a) => holdsSvg(view, a.argument, element.scope));
    return spreads.length && look.isIcon(view, element) ? spreads : [];
  });
}

export function translateSpreads(view: FileView, spreads: readonly t.JSXSpreadAttribute[]): void {
  for (const spread of spreads) spread.argument = call(view.ctx.helper('element-svg', 'svgProps'), spread.argument);
}

/** Whether an expression is the props of a component, or what is left of them, that are typed as the attributes of an `<svg>`. */
function holdsSvg(view: FileView, expression: t.Expression, scope: Scope): boolean {
  const node = bare(expression);
  const binding = t.isIdentifier(node) ? scope.getBinding(node.name) : undefined;
  if (!binding) return false;
  const isAll = (pattern: t.Node): boolean => pattern === binding.identifier || (t.isObjectPattern(pattern) && pattern.properties.some((p) => t.isRestElement(p) && p.argument === binding.identifier));
  const { path } = binding;
  if (t.isVariableDeclarator(path.node)) return isAll(path.node.id) && !!path.node.init && holdsSvg(view, path.node.init, path.scope);
  if (binding.kind !== 'param') return false;
  const taken = t.isAssignmentPattern(path.node) ? path.node.left : path.node;
  if (!isAll(taken)) return false;
  const written = (t.isIdentifier(taken) || t.isObjectPattern(taken)) && t.isTSTypeAnnotation(taken.typeAnnotation) ? taken.typeAnnotation.typeAnnotation : null;
  // `forwardRef<SVGSVGElement, ComponentProps<'svg'>>(({ className, ...props }, ref) => …)`
  const made = path.parentPath?.parent;
  const type = written ?? (path.key === 0 && t.isCallExpression(made) ? (made.typeParameters?.params[1] ?? null) : null);
  return !!type && !t.isFlowType(type) && holdsSvgAttributes(view.ctx, type);
}
