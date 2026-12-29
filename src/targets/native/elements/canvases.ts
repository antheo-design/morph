import type { Binding, NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { NativeContext, NativeConversion } from '../plan.js';
import { browserName } from '../browser/names.js';
import { attributeOf, bare, valueOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import { memberName, outOfTypes } from './nodes.js';
import { forgetNames, reached } from './reach.js';

/**
 * A canvas that code makes and puts into an element of the page: `const canvas = document.createElement('canvas')`,
 * `host.appendChild(canvas)`, `canvas.style.width = '100%'`, `canvas.remove()`. An engine that is given a box to draw in does
 * so, in a file and a class of its own. The canvas draws as one on no screen does, and the element it is put into has a place
 * for it (native-runtime/canvas-made.tsx). Where that element, or anything else asked of the canvas, is not known here,
 * the code is left as it is and reported.
 */

/** What the helper reads of `canvas.style`. */
const STYLES = /^(?:cssText|display|position|inset|top|right|bottom|left|width|height|(?:min|max)(?:Width|Height)|margin(?:Top|Right|Bottom|Left)?|border(?:TopLeft|TopRight|BottomLeft|BottomRight)?Radius|opacity|zIndex|transform|filter|pointerEvents|backgroundColor|boxShadow)$/;
/** What a phone does by itself, or has no use for. */
const NOTHING = /^(?:imageRendering|touchAction|userSelect|willChange|webkitUserSelect|cursor|outline|verticalAlign|contain|backfaceVisibility)$/;
const HOLDS = /^(?:div|section|article|main|header|footer|aside|nav|figure|button|a|form|li)$/;
const camel = (name: string): string => name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** A name the canvas has: a variable, or a field of the class that makes it. */
type Name = { binding: Binding } | { of: NodePath<t.Class>; field: string };

interface Put {
  statement: NodePath<t.ExpressionStatement>;
  into: t.Expression;
  what: t.Expression;
  isFirst: boolean;
}

interface Made {
  view: FileView;
  call: NodePath<t.CallExpression>;
  names: Name[];
  puts: Put[];
  removals: { path: NodePath; what: t.Expression }[];
  /** where it is asked for what the helper has, and would be told that no phone does */
  known: t.Expression[];
}

export function placeCanvases(conversion: NativeConversion): void {
  const all = [...conversion.files.values()].filter(({ code }) => /createElement\(\s*['"]canvas/.test(code) && /\.(?:append(?:Child)?|prepend|insertBefore)\(/.test(code)).flatMap((ctx) => madeIn(viewOf(ctx)));
  const places = new Map<SourceElement, t.Expression>();
  const taken: Made[] = [];
  for (const made of all) {
    const into = made.puts.flatMap(({ into: host, statement }) => {
      const { elements, complete } = reached(made.view, host, statement.scope);
      return complete ? [...elements] : [null];
    });
    const refs = into.map((element) => (element ? refOf(element) : null));
    if (!into.length || refs.some((ref) => !ref)) continue;
    into.forEach((element, i) => element && places.set(element, refs[i] as t.Expression));
    taken.push(made);
  }
  if (!taken.length) return;
  for (const made of taken) rewrite(made);
  for (const [{ node, view }, ref] of places) {
    const name = t.jsxIdentifier(view.ctx.helper('canvas-made', 'CanvasesIn'));
    node.children.push(t.jsxElement(t.jsxOpeningElement(name, [t.jsxAttribute(t.jsxIdentifier('of'), t.jsxExpressionContainer(t.cloneNode(ref)))], true), null, [], true));
    if (!node.openingElement.selfClosing) continue;
    node.openingElement.selfClosing = false;
    node.closingElement = t.jsxClosingElement(t.cloneNode(node.openingElement.name));
  }
  for (const ctx of new Set([...taken.map(({ view }) => view), ...[...places.keys()].map(({ view }) => view)])) ctx.program.scope.crawl();
  forgetNames(conversion);
}

/** The `useRef()` that holds an element, when something can be put into that. */
function refOf({ node, tag, scope }: SourceElement): t.Expression | null {
  const given = attributeOf(node, 'ref');
  const ref = given ? bare(valueOfAttribute(given)) : null;
  if (!HOLDS.test(tag ?? '') || !t.isIdentifier(ref) || attributeOf(node, 'dangerouslySetInnerHTML')) return null;
  const made = scope.getBinding(ref.name)?.path.node;
  const init = t.isVariableDeclarator(made) && t.isIdentifier(made.id) && made.init ? bare(made.init) : null;
  return t.isCallExpression(init) && /^(?:useRef|createRef)$/.test(t.isIdentifier(init.callee) ? init.callee.name : (memberName(init.callee) ?? '')) ? ref : null;
}

/** Whether any code of the conversion draws with more than a 2D context. */
const drawsDeep = ({ conversion }: NativeContext): boolean => [...conversion.files.values()].some(({ code }) => /getContext\(\s*['"](?!2d)/.test(code));

function madeIn(view: FileView): Made[] {
  const found: Made[] = [];
  view.program.traverse({
    CallExpression(call) {
      if (browserName(call, call.node.callee) !== 'document.createElement' || !t.isStringLiteral(call.node.arguments[0], { value: 'canvas' })) return;
      const made = follow({ view, call, names: [], puts: [], removals: [], known: [] });
      if (made?.puts.length) found.push(made);
    },
  });
  return found;
}

const isSame = (a: Name, b: Name): boolean => ('binding' in a ? 'binding' in b && a.binding === b.binding : !('binding' in b) && a.of.node === b.of.node && a.field === b.field);

/** The name an expression is, of a variable or of a field. */
function nameOf(node: t.Node, path: NodePath): Name | null {
  if (t.isIdentifier(node)) {
    const binding = path.scope.getBinding(node.name);
    return binding ? { binding } : null;
  }
  const field = t.isMemberExpression(node) && t.isThisExpression(node.object) ? memberName(node) : null;
  const of = field ? path.findParent((p) => p.isClass()) : null;
  return field && of ? { of: of as NodePath<t.Class>, field } : null;
}

/** Follows a canvas through its names; null where it is asked for something that the helper has not. */
function follow(made: Made): Made | null {
  let context = false;
  const add = (name: Name | null): boolean => {
    if (!name) return false;
    if (!made.names.some((one) => isSame(one, name))) made.names.push(name);
    return true;
  };
  /** what holds the value now, when that is another name of it */
  const passes = (path: NodePath): 'name' | 'lost' | null => {
    const { path: whole, parent } = outOfTypes(path);
    if (parent?.isVariableDeclarator() && whole.key === 'init') return add(t.isIdentifier(parent.node.id) ? nameOf(parent.node.id, parent) : null) ? 'name' : 'lost';
    if (parent?.isAssignmentExpression({ operator: '=' }) && whole.key === 'right') return add(nameOf(parent.node.left, parent)) ? 'name' : null;
    if (parent?.isClassProperty() && whole.key === 'value') return add(t.isIdentifier(parent.node.key) ? { of: parent.parentPath.parentPath as NodePath<t.Class>, field: parent.node.key.name } : null) ? 'name' : 'lost';
    return null;
  };
  if (passes(made.call) !== 'name') return null;
  for (const name of made.names) {
    const { uses, given } = usesOf(name);
    // a name that is something else at times is not only this canvas
    if (!given.every(({ value, path }) => t.isNullLiteral(value) || t.isIdentifier(value, { name: 'undefined' }) || value === made.call.node || made.names.some((one) => {
      const other = nameOf(value, path);
      return !!other && isSame(one, other);
    }))) return null;
    for (const use of uses) {
      if (passes(use)) continue;
      const { path: whole, parent } = outOfTypes(use);
      const what = use.node as t.Expression;
      if (parent?.isCallExpression() || parent?.isOptionalCallExpression()) {
        if (whole.listKey !== 'arguments') return null;
        const { callee } = parent.node;
        const method = memberName(callee);
        const on = t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? callee.object : null;
        const isAt = (method === 'insertBefore' && whole.key === 0 && memberName(bare(parent.node.arguments[1] as t.Expression)) === 'firstChild') || method === 'prepend';
        if (/^(?:append(?:Child)?|prepend|insertBefore)$/.test(method ?? '')) {
          if (!parent.parentPath?.isExpressionStatement() || (method !== 'insertBefore' && parent.node.arguments.length !== 1) || (method === 'insertBefore' && !isAt) || !t.isExpression(on)) return null;
          made.puts.push({ statement: parent.parentPath, into: on, what, isFirst: isAt });
        } else if (method === 'removeChild') made.removals.push({ path: parent, what });
      } else if ((parent?.isMemberExpression() || parent?.isOptionalMemberExpression()) && whole.key === 'object') {
        const member = memberName(parent.node);
        if (member === 'remove') made.known.push(what);
        else if (member === 'style' && canStyle(parent)) made.known.push(what);
        else if (member === 'getContext') {
          const call = parent.parentPath;
          context = true;
          if (!(call?.isCallExpression() || call?.isOptionalCallExpression()) || !t.isStringLiteral(call.node.arguments[0], { value: '2d' })) return null;
        }
      }
    }
  }
  return context || !drawsDeep(made.view.ctx) ? made : null;
}

/** Everywhere a name is read, and everything it is given. */
function usesOf(name: Name): { uses: NodePath[]; given: { value: t.Node; path: NodePath }[] } {
  if ('binding' in name) {
    const { path, constantViolations, referencePaths } = name.binding;
    const init = path.isVariableDeclarator() ? path.node.init : undefined;
    const given = constantViolations.map((one) => ({ value: one.isAssignmentExpression() ? bare(one.node.right) : one.node, path: one }));
    // a parameter is whatever it is given
    return { uses: referencePaths, given: init ? [{ value: bare(init), path }, ...given] : path.isVariableDeclarator() ? given : [{ value: path.node, path }] };
  }
  const uses: NodePath[] = [];
  const given: { value: t.Node; path: NodePath }[] = [];
  name.of.traverse({
    ClassProperty: (path) => void (path.parentPath.parentPath === name.of && t.isIdentifier(path.node.key, { name: name.field }) && path.node.value && given.push({ value: bare(path.node.value), path })),
    MemberExpression(path) {
      if (!t.isThisExpression(path.node.object) || memberName(path.node) !== name.field) return;
      if (path.key === 'left' && path.parentPath.isAssignmentExpression()) given.push({ value: bare(path.parentPath.node.right), path });
      else uses.push(path);
    },
  });
  return { uses, given };
}

/** `canvas.style.width = …`, `canvas.style.setProperty('width', …)`, `Object.assign(canvas.style, { … })`, of styles that the helper reads. */
function canStyle(style: NodePath): boolean {
  const isRead = (name: string | null): boolean => name !== null && (STYLES.test(camel(name)) || NOTHING.test(camel(name)));
  const { path: whole, parent } = outOfTypes(style);
  if (parent?.isCallExpression() && whole.key === 0 && memberName(parent.node.callee) === 'assign') {
    const { arguments: given } = parent.node;
    return given.slice(1).every((one) => t.isObjectExpression(one) && one.properties.every((p) => t.isObjectProperty(p) && !p.computed && isRead(t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null)));
  }
  if (!parent?.isMemberExpression() || whole.key !== 'object') return false;
  const name = memberName(parent.node);
  const around = parent.parentPath;
  if (name === 'setProperty' || name === 'removeProperty') return !!around?.isCallExpression() && t.isStringLiteral(around.node.arguments[0]) && isRead(around.node.arguments[0].value);
  if (!around?.isAssignmentExpression({ operator: '=' }) || parent.key !== 'left') return isRead(name);
  if (name !== 'cssText') return isRead(name);
  const text = bare(around.node.right);
  const said = t.isStringLiteral(text) ? text.value : t.isTemplateLiteral(text) ? text.quasis.map((q) => q.value.cooked ?? '').join('0') : null;
  return said !== null && said.split(';').every((one) => !one.trim() || isRead(one.slice(0, one.indexOf(':')).trim()));
}

function rewrite({ view, call, names, puts, removals, known }: Made): void {
  const { ctx } = view;
  call.node.callee = t.identifier(ctx.helper('canvas-made', 'makeCanvas'));
  call.node.arguments = [];
  call.node.loc = null;
  const type = (): t.TSTypeReference => t.tsTypeReference(t.identifier(ctx.helper('canvas-made', 'MadeCanvas', { type: true })));
  const retype = (path: NodePath | null | undefined): void =>
    void path?.traverse({ TSTypeReference: (one) => void (t.isIdentifier(one.node.typeName, { name: 'HTMLCanvasElement' }) && one.replaceWith(type())) });
  for (const name of names) {
    if ('binding' in name) retype(name.binding.path.get('id') as NodePath);
    else name.of.traverse({ ClassProperty: (path) => void (t.isIdentifier(path.node.key, { name: name.field }) && path.node.typeAnnotation && retype(path.get('typeAnnotation') as NodePath)) });
  }
  // by its place in the source the name would still have the type of an element of a page
  for (const one of known) one.loc = null;
  for (const { path, what } of removals) path.replaceWith(t.callExpression(t.memberExpression({ ...what, loc: null } as t.Expression, t.identifier('remove')), []));
  for (const { statement, into, what, isFirst } of puts) statement.replaceWith(t.expressionStatement(t.callExpression(t.identifier(ctx.helper('canvas-made', 'putCanvas')), [into, what, ...(isFirst ? [t.booleanLiteral(true)] : [])])));
}
