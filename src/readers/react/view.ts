import * as t from '@babel/types';
import { asMarkup } from '../../form/names.js';
import { copy, freeNames, renameInner } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import { childrenOf, markJsxValue, namesOf, unwrap } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { bodyView, canReadBody, constant } from './body-view.js';
import { neutral } from './code.js';
import { elementView } from './element.js';
import { pathOf } from './imports.js';
import { jsxText } from './jsx-text.js';
import type { AnyFunction, Reading } from './reading.js';
import { isSteady, readOnce, steadiness } from './steady.js';

/**
 * Markup as form nodes. An expression is followed as far as it decides what is shown: conditions, `&&`, `map`, a helper
 * of the file, a constant that holds markup, a function called on the spot. Where it can no longer be followed it stays an
 * expression, shown by a `value` node, with any markup in it as `$markup(…)`. So nothing is lost either way.
 */
export function viewOf(expr: t.Expression, r: Reading): FormNode[] {
  const e = unwrap(expr);
  switch (e.type) {
    case 'JSXElement':
      return elementView(e, r);
    case 'JSXFragment':
      r.took(e, e.openingFragment, e.closingFragment);
      return childrenView(e.children, r);
    case 'NullLiteral':
    case 'BooleanLiteral':
      r.took(e);
      return [];
    case 'StringLiteral':
      r.took(e);
      return textNode(e.value, e, r);
    case 'NumericLiteral':
      r.took(e);
      return textNode(String(e.value), e, r);
    case 'TemplateLiteral':
      if (e.expressions.length > 0) break;
      r.took(e, ...e.quasis);
      return textNode(e.quasis[0]?.value.cooked ?? '', e, r);
    case 'Identifier': {
      if (e.name === 'undefined') {
        r.took(e);
        return [];
      }
      const held = r.heldNodes(e.name);
      if (held) {
        r.took(e);
        return held;
      }
      if (r.markupProps.has(e.name)) return [slot(e.name, [], e, r)];
      break;
    }
    case 'ConditionalExpression':
      if (!isMarkup(e, r)) break;
      r.took(e);
      return [when([{ test: testOf(e.test, r), children: viewOf(e.consequent, r) }, { test: null, children: viewOf(e.alternate, r) }], e, r)];
    case 'LogicalExpression':
      if (!isMarkup(e, r)) break;
      return logicalView(e, r);
    case 'ArrayExpression':
      if (!isMarkup(e, r) || e.elements.some((x) => !t.isExpression(x))) break;
      r.took(e);
      return e.elements.flatMap((x) => viewOf(x as t.Expression, r));
    case 'CallExpression':
    case 'OptionalCallExpression': {
      const made = asMarkup(e);
      if (made) return made;
      const nodes = callView(e, r);
      if (nodes) return nodes;
      break;
    }
  }
  return [{ kind: 'value', expr: neutral(expr, r), at: r.at(expr) }];
}

/** One node for a list of them: a component's view, a branch that wants one. */
export function oneNode(nodes: FormNode[], at: t.Node, r: Reading): FormNode {
  return nodes.length === 1 ? nodes[0]! : { kind: 'group', children: nodes, at: r.at(at) };
}

function textNode(value: string, node: t.Node, r: Reading): FormNode[] {
  return value === '' ? [] : [{ kind: 'text', value, at: r.at(node) }];
}

/** Children of an element or fragment, with JSX's whitespace rule. */
export function childrenView(children: t.JSXElement['children'], r: Reading): FormNode[] {
  return textsJoined(children.flatMap((child) => childView(child, r)));
}

/** Texts that touch are one: that is what the page shows. */
function textsJoined(nodes: readonly FormNode[]): FormNode[] {
  const out: FormNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.kind === 'text' && last?.kind === 'text') out[out.length - 1] = { ...last, value: last.value + node.value, at: { ...last.at, endLine: node.at.endLine, endColumn: node.at.endColumn } };
    else out.push(node);
  }
  return out;
}

function childView(child: t.JSXElement['children'][number], r: Reading): FormNode[] {
  switch (child.type) {
    case 'JSXText':
      r.took(child);
      return textNode(jsxText(child.value), child, r);
    case 'JSXExpressionContainer':
      r.took(child);
      if (t.isJSXEmptyExpression(child.expression)) {
        r.took(child.expression);
        return [];
      }
      return viewOf(child.expression, r);
    case 'JSXSpreadChild':
      r.unread('react-spread-child', 'Children are spread into an element ({...list}), which React does not support.', child);
      return [];
    default:
      return viewOf(child, r);
  }
}

/** Whether what an expression gives is markup that viewOf can take apart. */
export function isMarkup(expr: t.Node | null | undefined, r: Reading): boolean {
  if (!expr) return false;
  const e = unwrap(expr);
  switch (e.type) {
    case 'JSXElement':
    case 'JSXFragment':
      return true;
    case 'Identifier':
      return r.held.has(e.name) || r.markupProps.has(e.name);
    case 'ConditionalExpression':
      return isMarkup(e.consequent, r) || isMarkup(e.alternate, r);
    case 'LogicalExpression':
      return isMarkup(e.right, r) || (e.operator !== '&&' && isMarkup(e.left, r));
    case 'ArrayExpression':
      return e.elements.some((x) => isMarkup(x, r));
    case 'CallExpression':
    case 'OptionalCallExpression': {
      if (asMarkup(e)) return true;
      if (r.file.imports.react(e.callee) === 'createPortal' || r.file.imports.react(e.callee) === 'createElement') return true;
      const callee = unwrap(e.callee as t.Expression);
      if (t.isIdentifier(callee)) return r.markupProps.has(callee.name) || r.helper(callee.name) !== undefined;
      const list = listCall(e, r);
      if (list) return givesMarkup(list.each, r);
      return isFunctionValue(callee) && e.arguments.length === 0 && givesMarkup(callee, r);
    }
    default:
      return false;
  }
}

const isFunctionValue = (n: t.Node): n is t.ArrowFunctionExpression | t.FunctionExpression => t.isArrowFunctionExpression(n) || t.isFunctionExpression(n);

/** Whether a function returns markup: some `return` of its own gives it, straight or through a constant it declares. */
export function givesMarkup(fn: AnyFunction, r: Reading): boolean {
  if (fn.async || fn.generator) return false;
  if (t.isExpression(fn.body)) return isMarkup(fn.body, r);
  let found = false;
  const own = new Map<string, t.Expression>();
  const visit = (n: t.Node): void => {
    walkCode(n, {
      enter(x) {
        if (found || (t.isFunction(x) && x !== n)) return false;
        if (t.isVariableDeclarator(x) && t.isIdentifier(x.id) && x.init) own.set(x.id.name, x.init);
        if (t.isAssignmentExpression(x) && t.isIdentifier(x.left) && isMarkup(x.right, r)) own.set(x.left.name, x.right);
        if (t.isReturnStatement(x) && x.argument) {
          const value = unwrap(x.argument);
          found = isMarkup(value, r) || (t.isIdentifier(value) && isMarkup(own.get(value.name), r));
        }
        return undefined;
      },
    });
  };
  visit(fn.body);
  return found;
}

/** A condition, with constants that hold markup read as whether they show anything. */
export function testOf(expr: t.Expression, r: Reading): t.Expression {
  const e = unwrap(expr);
  if (t.isIdentifier(e) && r.held.has(e.name)) {
    const truth = truthOf(r.held.get(e.name)!);
    if (truth) {
      r.took(e);
      return truth;
    }
  }
  if (t.isLogicalExpression(e) && e.operator !== '??') {
    r.took(e);
    const made = t.logicalExpression(e.operator, testOf(e.left, r), testOf(e.right, r));
    made.loc = e.loc;
    return made;
  }
  return neutral(expr, r);
}

/** When held markup is truthy: an element always is, nothing never, a condition when its branch is. Null when it depends on more. */
export function truthOf(nodes: FormNode[]): t.Expression | null {
  if (nodes.length === 0) return t.booleanLiteral(false);
  const [node] = nodes;
  if (nodes.length > 1 || !node) return t.booleanLiteral(true);
  switch (node.kind) {
    case 'value':
      return copy(node.expr);
    case 'slot':
      return node.args.length || node.fallback.length ? null : t.identifier(node.name);
    case 'when': {
      let out: t.Expression = t.booleanLiteral(false);
      for (const b of [...node.branches].reverse()) {
        const truth = truthOf(b.children);
        if (!truth) return null;
        out = b.test ? choose(copy(b.test), truth, out) : truth;
      }
      return out;
    }
    default:
      return t.booleanLiteral(true);
  }
}

function choose(test: t.Expression, yes: t.Expression, no: t.Expression): t.Expression {
  if (t.isBooleanLiteral(no, { value: false })) return t.isBooleanLiteral(yes, { value: true }) ? test : t.logicalExpression('&&', test, yes);
  if (t.isBooleanLiteral(yes, { value: true })) return t.logicalExpression('||', test, no);
  return t.conditionalExpression(test, yes, no);
}

type Branches = Extract<FormNode, { kind: 'when' }>['branches'];

export function when(branches: Branches, at: t.Node, r: Reading): FormNode {
  return { kind: 'when', branches: branchesOf(branches), at: r.at(at) };
}

/** Branches as one list: a last branch that is itself only a choice continues it, and one that shows nothing goes. */
function branchesOf(branches: Branches): Branches {
  const last = branches[branches.length - 1];
  const inner = last?.test === null && last.children.length === 1 ? last.children[0] : undefined;
  const list = inner?.kind === 'when' ? [...branches.slice(0, -1), ...inner.branches] : [...branches];
  if (list[list.length - 1]?.test === null && list[list.length - 1]?.children.length === 0) list.pop();
  return list;
}

/**
 * `test && <b/>` shows the test's own value when it is falsy, and React shows a 0 or NaN. The value stays as the other
 * branch unless its type says it can be no number.
 */
function logicalView(e: t.LogicalExpression, r: Reading): FormNode[] {
  r.took(e);
  if (e.operator === '&&') {
    const kinds = r.kinds.kinds(e.left);
    const markup = isMarkup(e.left, r);
    const shows = !markup && (!kinds || kinds.has('number'));
    if (markup && isGiven(e.left, r) && (!kinds || kinds.has('number'))) r.trust('react-markup-number', 'This tests a value that is given as markup. A 0 given to it would be shown as text here.', e.left);
    const chosen = (left: t.Expression): FormNode[] => {
      const test = testOf(left, r);
      return [when([{ test, children: viewOf(e.right, r) }, { test: null, children: shows ? [{ kind: 'value', expr: copy(test), at: r.at(e.left) }] : [] }], e, r)];
    };
    return shows ? once(e.left, 'test', r, chosen) : chosen(e.left);
  }
  const given = unwrap(e.left);
  if (e.operator === '??' && t.isIdentifier(given) && r.markupProps.has(given.name)) return [{ ...slot(given.name, [], given, r), fallback: viewOf(e.right, r) }];
  return once(e.left, 'first', r, (left) => {
    const test = e.operator === '??' ? t.binaryExpression('!=', neutral(copy(left), r), t.nullLiteral()) : testOf(copy(left), r);
    return [when([{ test, children: viewOf(left, r) }, { test: null, children: viewOf(e.right, r) }], e, r)];
  });
}

/** Whether a value comes from a parent as markup, and not from markup written here, which is never a number. */
function isGiven(expr: t.Expression, r: Reading): boolean {
  const e = unwrap(expr);
  const name = t.isIdentifier(e) ? e : t.isCallExpression(e) || t.isOptionalCallExpression(e) ? unwrap(e.callee) : null;
  return t.isIdentifier(name) && r.markupProps.has(name.name);
}

/**
 * A view that needs the same value in several places. One that could be another each time is worked out once, in a constant
 * of a group around the view.
 */
export function once(value: t.Expression, name: string, r: Reading, view: (value: t.Expression) => FormNode[]): FormNode[] {
  if (isSteady(value, r)) return view(value);
  const held = t.identifier(r.fresh(name));
  held.loc = value.loc;
  r.types.set(held.name, r.kinds.typeOf(value) ?? t.tsUnknownKeyword());
  const locals = [constant(copy(held), neutral(value, r), value)];
  return [{ kind: 'group', locals, children: view(held), at: r.at(value) }];
}

function slot(name: string, args: t.Expression[], at: t.Node, r: Reading): Extract<FormNode, { kind: 'slot' }> {
  r.took(at);
  return { kind: 'slot', name, args, fallback: [], at: r.at(at) };
}

/** Calls a view can follow. Null when this is not one. */
function callView(e: t.CallExpression | t.OptionalCallExpression, r: Reading): FormNode[] | null {
  const args = e.arguments;
  const react = r.file.imports.react(e.callee);
  if (react === 'createPortal' && t.isExpression(args[0])) {
    r.took(e, e.callee, ...(t.isMemberExpression(e.callee) ? [e.callee.object, e.callee.property] : []));
    const portal: FormNode = { kind: 'portal', to: t.isExpression(args[1]) ? neutral(args[1], r) : null, children: viewOf(args[0], r), at: r.at(e) };
    return [t.isExpression(args[2]) ? { kind: 'keyed', key: neutral(args[2], r), children: [portal], at: r.at(e) } : portal];
  }
  if (react === 'createElement') {
    const made = asJsx(e, r);
    return made && elementView(made, r);
  }
  const callee = unwrap(e.callee as t.Expression);
  if (t.isIdentifier(callee)) {
    if (r.markupProps.has(callee.name) && args.every((a) => t.isExpression(a))) {
      r.took(e);
      return [{ ...slot(callee.name, args.map((a) => neutral(a as t.Expression, r)), callee, r), ...(args.length ? {} : { called: true as const }), at: r.at(e) }];
    }
    return helperView(callee.name, e, r);
  }
  const list = listCall(e, r);
  // (rows of text alone are rows too: a template writes them with the same loop)
  if (list) return !list.helper || givesMarkup(list.each, r) ? eachView(list, e, r) : null;
  if (isFunctionValue(callee) && args.length === 0 && givesMarkup(callee, r) && canReadBody(callee)) {
    r.took(e, callee);
    return calledView(callee, [], r);
  }
  return null;
}

/**
 * `createElement('p', { title }, 'text')` as the JSX it is what is left of. Null when the first argument is worked out on the
 * spot, which JSX has no way to write.
 */
export function asJsx(e: t.CallExpression | t.OptionalCallExpression, r: Reading): t.JSXElement | null {
  const [type, props, ...children] = e.arguments;
  const path = t.isExpression(type) ? pathOf(type) : null;
  if (!t.isStringLiteral(type) && !path) return null;
  if ((props && !t.isExpression(props)) || children.some((c) => !t.isExpression(c))) return null;
  let name: t.JSXIdentifier | t.JSXMemberExpression = t.jsxIdentifier(t.isStringLiteral(type) ? type.value : path![0]!);
  if (path) {
    markJsxValue(name);
    for (const p of path.slice(1)) name = t.jsxMemberExpression(name, t.jsxIdentifier(p));
  }
  const given = props && unwrap(props as t.Expression);
  let attributes: (t.JSXAttribute | t.JSXSpreadAttribute)[] = [];
  if (t.isObjectExpression(given) && given.properties.every((p) => t.isSpreadElement(p) || (t.isObjectProperty(p) && !p.computed && t.isExpression(p.value)))) {
    r.took(given);
    attributes = given.properties.map((p) => {
      r.took(p);
      if (t.isSpreadElement(p)) return t.jsxSpreadAttribute(p.argument);
      const { key, value } = p as t.ObjectProperty;
      r.took(key);
      const attribute = t.jsxAttribute(t.jsxIdentifier(t.isIdentifier(key) ? key.name : String((key as t.StringLiteral).value)), t.jsxExpressionContainer(value as t.Expression));
      attribute.loc = p.loc;
      return attribute;
    });
  } else if (given && !t.isNullLiteral(given) && !t.isIdentifier(given, { name: 'undefined' })) attributes = [t.jsxSpreadAttribute(props as t.Expression)];
  else r.took(given);
  r.took(e, e.callee, ...(t.isMemberExpression(e.callee) ? [e.callee.object, e.callee.property] : []));
  if (type) r.file.account.leftOut(type);
  const made = t.jsxElement(t.jsxOpeningElement(name, attributes, false), t.jsxClosingElement(copy(name)), children.map((c) => t.jsxExpressionContainer(c as t.Expression)));
  made.loc = e.loc;
  return made;
}

/** What a function is called with, and whether that can be worked out again where the function reads it. */
interface Given {
  value: t.Expression;
  steady: boolean;
}

/**
 * What a function shows when it is called with `given`. A plain parameter is replaced by its argument. It becomes a constant
 * of the group when it takes a pattern apart, or when its argument has to be worked out once, before anything is shown: one
 * that is another each time, or that a handler would read later. Names of the function that would hide or be hidden by a
 * name around it step aside first, so everything it reads still means the same.
 */
function calledView(fn: AnyFunction, given: Given[], r: Reading): FormNode[] {
  const around = new Set([...r.names.keys(), ...r.setters.keys(), ...r.held.keys(), ...r.helpers.keys(), ...freeNames(...given.map((g) => g.value))]);
  for (const name of declaredNames(fn)) if (around.has(name)) renameInner(fn, name, r.fresh(name));
  const locals: t.VariableDeclaration[] = [];
  const replaced: [string, t.Expression][] = [];
  const types = new Map<string, t.TSType | t.Expression>();
  // one that is read once, at once, may stand there; two could change places, and so could one and what the body does
  const movable = given.filter((g) => !g.steady).length === 1 && steadiness(fn, r) !== 'no';
  fn.params.forEach((param, i) => {
    const target = t.isAssignmentPattern(param) ? param.left : param;
    const { value, steady } = t.isAssignmentPattern(param) ? orDefault(given[i], param.right, target, locals, r) : (given[i] ?? { value: t.identifier('undefined'), steady: true });
    if (t.isAssignmentPattern(param)) r.took(param);
    if (t.isIdentifier(target)) {
      types.set(target.name, value);
      r.took(target);
      if (steady || (movable && readOnce(target.name, bodyOf(fn)))) return void replaced.push([target.name, value]);
    }
    locals.push(constant(t.isIdentifier(target) ? t.identifier(target.name) : (target as t.LVal), value, param));
  });
  writtenTypes(fn, r).forEach((type, name) => types.set(name, type));
  const nodes = functionView(fn, r, types);
  if (!locals.length && !replaced.length) return nodes;
  const [only] = nodes;
  const group: FormNode = nodes.length === 1 && only?.kind === 'group' ? { ...only, locals: [...locals, ...(only.locals ?? [])] } : { kind: 'group', locals, children: nodes, at: r.at(fn) };
  for (const [name, value] of replaced) r.putIn(group, name, value);
  if (group.locals?.length === 0) delete group.locals;
  // an argument that is markup or plain text is only known as that where it now stands
  if (replaced.some(([, value]) => isShown(value, r))) group.children = shownIn(group.children, r);
  return group.locals ? [group] : group.children;
}

const isShown = (e: t.Expression, r: Reading): boolean => isMarkup(e, r) || t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isNullLiteral(e) || t.isBooleanLiteral(e);

/** Nodes with every value in them that turned out to be markup or text shown as that. */
function shownIn(nodes: FormNode[], r: Reading): FormNode[] {
  return textsJoined(
    nodes.flatMap((node): FormNode[] => {
      switch (node.kind) {
        case 'value':
          return isShown(node.expr, r) ? viewOf(node.expr, r) : [node];
        case 'when':
          return [{ ...node, branches: branchesOf(node.branches.map((b) => ({ ...b, children: shownIn(b.children, r) }))) }];
        case 'component':
          return [{ ...node, slots: node.slots.map((s) => ({ ...s, children: shownIn(s.children, r) })) }];
        case 'slot':
          return [{ ...node, fallback: shownIn(node.fallback, r) }];
        case 'text':
        case 'html':
          return [node];
        default:
          return [{ ...node, children: shownIn(node.children, r) }];
      }
    }),
  );
}

/** An argument, or the parameter's default when it is not given. An argument that has to be worked out once gets a constant to be asked by. */
function orDefault(given: Given | undefined, fallback: t.Expression, target: t.Node, locals: t.VariableDeclaration[], r: Reading): Given {
  const other = isSteady(fallback, r);
  if (!given) return { value: neutral(fallback, r), steady: other };
  const kinds = r.kinds.kinds(given.value);
  if (kinds && !kinds.has('nothing')) {
    r.file.account.leftOut(fallback);
    return given;
  }
  let { value } = given;
  if (!given.steady) {
    const name = r.fresh(t.isIdentifier(target) ? target.name : 'given');
    locals.push(constant(t.identifier(name), value, value));
    value = t.identifier(name);
  }
  return { value: t.conditionalExpression(t.binaryExpression('===', copy(value), t.identifier('undefined')), neutral(fallback, r), value), steady: other };
}

const bodyOf = (fn: AnyFunction): t.Node[] => (t.isBlockStatement(fn.body) ? fn.body.body : [fn.body]);

function declaredNames(fn: AnyFunction): Set<string> {
  const names = new Set<string>();
  walkCode(fn as t.Node, { name: (n, place) => void (place.role === 'declare' && names.add(n.name)) });
  return names;
}

/** What a function's body shows, with its parameters read as they are named. `types` says what is known of them. */
function functionView(fn: AnyFunction, r: Reading, types: ReadonlyMap<string, t.TSType | t.Expression>): FormNode[] {
  return shadowed(fn.params.flatMap((p) => namesOf(p)), r, () => {
    types.forEach((type, name) => r.types.set(name, type));
    if (t.isExpression(fn.body)) return viewOf(fn.body, r);
    r.took(fn.body);
    return bodyView(fn.body.body, r, fn);
  });
}

/**
 * A function given to a component to show something with values (`renderItem={(item) => <li/>}`): the names of what it is
 * called with, and its markup. A parameter that is a pattern gets a name and is taken apart inside. Null when its body
 * cannot be followed.
 */
export function markupArguments(fn: AnyFunction): ((r: Reading) => { args: string[]; called?: true; children: FormNode[] }) | null {
  if (!canReadBody(fn) || fn.params.some((p) => !t.isIdentifier(p) && !t.isObjectPattern(p) && !t.isArrayPattern(p))) return null;
  return (r) => {
    r.took(fn);
    const locals: t.VariableDeclaration[] = [];
    const args = fn.params.map((p) => {
      if (t.isIdentifier(p)) {
        r.took(p);
        return p.name;
      }
      const name = r.fresh('given');
      const constant = t.variableDeclaration('const', [t.variableDeclarator(p as t.LVal, t.identifier(name))]);
      constant.loc = p.loc;
      locals.push(constant);
      return name;
    });
    const children = functionView(fn, r, writtenTypes(fn, r));
    return { args, ...(args.length ? {} : { called: true as const }), children: locals.length ? [{ kind: 'group', locals, children, at: r.at(fn) }] : children };
  };
}

/** The types written on a function's parameters, down to the names in a pattern. */
export function writtenTypes(fn: AnyFunction, r: Reading): Map<string, t.TSType> {
  const types = new Map<string, t.TSType>();
  for (const p of fn.params) {
    const target = t.isAssignmentPattern(p) ? p.left : p;
    const written = 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : null;
    if (written) typesOfPattern(target, written, r).forEach((type, name) => types.set(name, type));
  }
  return types;
}

/** Runs with these names meaning a function's own, whatever a name like it holds outside, and forgets them after. */
export function shadowed<T>(names: string[], r: Reading, run: () => T): T {
  const maps = [r.held, r.helpers, r.types] as Map<string, unknown>[];
  const before = maps.map((m) => names.flatMap((n) => (m.has(n) ? [[n, m.get(n)] as const] : [])));
  maps.forEach((m) => names.forEach((n) => m.delete(n)));
  for (const n of names) r.types.set(n, t.tsUnknownKeyword());
  try {
    return run();
  } finally {
    maps.forEach((m, i) => {
      for (const n of names) m.delete(n);
      for (const [n, v] of before[i]!) m.set(n, v);
    });
  }
}

/** A function of the file that a view can read in place: it is not a method, takes no rest, and means the same names here. */
function readable(name: string, r: Reading): AnyFunction | null {
  const fn = r.helper(name);
  if (!fn || !canReadBody(fn) || fn.params.some((p) => t.isRestElement(p)) || !givesMarkup(fn, r)) return null;
  if (r.file.helpers.get(name) === fn) for (const free of freeNames(fn as t.Node)) if (r.names.has(free) || r.setters.has(free)) return null;
  return fn;
}

/** `renderRow(row)`: the helper's own markup, with what it is given in place of its parameters. */
function helperView(name: string, call: t.CallExpression | t.OptionalCallExpression, r: Reading): FormNode[] | null {
  const fn = readable(name, r);
  if (!fn || call.arguments.some((a) => !t.isExpression(a))) return null;
  r.took(call, call.callee, fn, 'id' in fn ? fn.id : null);
  const given = call.arguments.map((a) => ({ steady: isSteady(a, r), value: neutral(a as t.Expression, r) }));
  r.inside.add(name);
  const nodes = calledView(copy(fn), given, r);
  r.inside.delete(name);
  return nodes;
}

interface ListCall {
  list: t.Expression;
  each: AnyFunction;
  /** the nodes of the call that say "for each" and nothing else */
  words: t.Node[];
  /** the helper the function is, when it is one */
  helper: string | null;
}

/** `list.map(fn)`, `list?.map(fn)`, `Array.from(list, fn)`. */
function listCall(e: t.CallExpression | t.OptionalCallExpression, r: Reading): ListCall | null {
  const callee = e.callee;
  if ((!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) || callee.computed || !t.isIdentifier(callee.property)) return null;
  const from = callee.property.name === 'from' && t.isIdentifier(callee.object, { name: 'Array' });
  const given = e.arguments[from ? 1 : 0];
  if (e.arguments.length !== (from ? 2 : 1) || !given || (!from && callee.property.name !== 'map')) return null;
  const fn = unwrap(given);
  const helper = t.isIdentifier(fn) ? fn.name : null;
  const each = helper ? readable(helper, r) : isFunctionValue(fn) ? fn : null;
  if (!each) return null;
  const first = e.arguments[0];
  if (from) return t.isExpression(first) ? { list: t.callExpression(callee, [first]), each, words: [e], helper } : null;
  if (!t.isExpression(callee.object) || r.file.imports.react(callee) !== null || r.file.imports.origin(callee.object)?.path[0] === 'Children') return null;
  // `list?.map` shows nothing for a list that is not there
  const list = callee.optional ? t.logicalExpression('??', callee.object, t.arrayExpression([])) : callee.object;
  return { list, each, words: [e, callee, callee.property, ...(helper ? [fn] : [])], helper };
}

function eachView({ list, each, words, helper }: ListCall, e: t.Node, r: Reading): FormNode[] | null {
  const fn = helper ? copy(each) : each;
  const [item, index, whole] = fn.params;
  if (!canReadBody(fn) || t.isRestElement(item) || (index && !t.isIdentifier(index)) || (whole && !t.isIdentifier(whole))) return null;
  r.took(...words, fn, 'id' in fn ? fn.id : null, index, whole);
  const listType = r.kinds.typeOf(list);
  const itemType = listType && r.kinds.item(listType);
  const types = new Map<string, t.TSType | t.Expression>(item && itemType ? typesOfPattern(item, itemType, r) : []);
  writtenTypes(fn, r).forEach((type, name) => types.set(name, type));
  if (index) types.set(index.name, t.tsNumberKeyword());
  if (helper) r.inside.add(helper);
  let children = functionView(fn, r, types);
  if (helper) r.inside.delete(helper);
  const plain = isPlainValue(list) && isSteady(list, r);
  const shown = neutral(list, r);
  // constants of the callback's own body belong to the row, and its key may read them
  let locals: t.VariableDeclaration[] = [];
  const [only] = children;
  if (children.length === 1 && only?.kind === 'group' && only.locals) {
    locals = only.locals;
    children = only.children;
  }
  // a row that is a list of its own (`[<b key="1"/>]`) stands by its place: the keys in it are its parts'
  const { key, nodes } = isList(fn) ? { key: null, nodes: children } : takeKey(children, r);
  const row: FormNode = { kind: 'each', list: shown, item: null, index: null, key, locals, children: nodes, at: r.at(e) };
  // the list as its rows see it: the same one for all of them
  const held = whole && !plain && reads(rowBody(row), row.key, whole.name) ? r.fresh(whole.name) : null;
  if (whole) {
    const list = held ? t.identifier(held) : shown;
    r.putIn(rowBody(row), whole.name, list);
    if (row.key) row.key = r.putIn(row.key, whole.name, list);
  }
  // the key reads the row's constants, so it is looked at together with them
  const read = freeNames(rowBody({ ...row, children: row.key ? [...nodes, { kind: 'value', expr: row.key, at: row.at }] : nodes }));
  row.item = item && namesOf(item).some((n) => read.has(n)) ? neutral(item as t.LVal, r) : null;
  if (!row.item) r.file.account.leftOut(item);
  row.index = index && read.has(index.name) ? index.name : null;
  if (!held) return [row];
  row.list = t.identifier(held);
  return [{ kind: 'group', locals: [constant(t.identifier(held), shown, list)], children: [row], at: row.at }];
}

const reads = (body: FormNode, key: t.Expression | null, name: string): boolean => freeNames(body, ...(key ? [key] : [])).has(name);

/** A name, or a member of one: reading it again does no work. */
function isPlainValue(expr: t.Expression): boolean {
  const e = unwrap(expr);
  return t.isIdentifier(e) || (t.isMemberExpression(e) && !e.computed && t.isExpression(e.object) && isPlainValue(e.object));
}

/** Whether what a function gives back is always a list it writes out. */
function isList(fn: AnyFunction): boolean {
  const given: t.Node[] = [];
  const look = (n: t.Node): void => {
    if (t.isReturnStatement(n) && n.argument) given.push(unwrap(n.argument));
    else if (!t.isFunction(n)) childrenOf(n).forEach(look);
  };
  if (t.isExpression(fn.body)) given.push(unwrap(fn.body));
  else look(fn.body);
  return given.length > 0 && given.every((g) => t.isArrayExpression(g));
}

/** The part of a row its own names are read in. */
function rowBody(row: Extract<FormNode, { kind: 'each' }>): FormNode {
  return { kind: 'group', locals: row.locals, children: row.children, at: row.at };
}

/** The types of the names a pattern takes out of a value of this type. A name nothing is known of is left out. */
export function typesOfPattern(pattern: t.Node, type: t.TSType, r: Reading): Map<string, t.TSType> {
  const out = new Map<string, t.TSType>();
  if (t.isIdentifier(pattern)) return out.set(pattern.name, type);
  const add = (target: t.Node | null, inner: t.TSType | null): void => {
    if (!target || !inner) return;
    typesOfPattern(t.isAssignmentPattern(target) ? target.left : target, inner, r).forEach((v, k) => out.set(k, v));
  };
  if (t.isObjectPattern(pattern)) for (const p of pattern.properties) if (t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key)) add(p.value, r.kinds.member(type, p.key.name));
  if (t.isArrayPattern(pattern)) pattern.elements.forEach((e, i) => add(e, r.kinds.itemAt(type, i)));
  return out;
}

/**
 * The key of a row: the `key` of what it shows. A row that is a choice has a key in each branch; they make one key together
 * when every branch that shows something has one.
 */
function takeKey(nodes: FormNode[], r: Reading): { key: t.Expression | null; nodes: FormNode[] } {
  const [only] = nodes;
  if (nodes.length !== 1 || !only) return { key: null, nodes };
  if (only.kind === 'keyed') return { key: only.key, nodes: only.children };
  if (only.kind !== 'when') return { key: null, nodes };
  const taken = only.branches.map((b) => ({ test: b.test, empty: b.children.length === 0, ...takeKey(b.children, r) }));
  const keyed = taken.filter((b) => !b.empty);
  if (!keyed.length || keyed.some((b) => !b.key)) return { key: null, nodes };
  const all = keyed.map((b) => b.key!);
  const same = all.every((k) => sameCode(k, all[0]!));
  if (same) all.slice(1).forEach((k) => r.file.account.leftOut(k));
  let key = same ? all[0]! : null;
  // one key for all asks the conditions a second time, so there the keys stay where they are
  if (!key && only.branches.some((b) => b.test && !isSteady(b.test, r))) return { key: null, nodes };
  if (!key) {
    key = t.identifier('undefined');
    for (const b of [...taken].reverse()) key = b.test ? t.conditionalExpression(copy(b.test), b.key ?? t.identifier('undefined'), key) : (b.key ?? key);
  }
  return { key, nodes: [{ ...only, branches: taken.map((b) => ({ test: b.test, children: b.nodes })) }] };
}
