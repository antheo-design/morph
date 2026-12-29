import * as t from '@babel/types';
import { allOf, negated } from '../../form/conditions.js';
import { propLocal } from '../../form/names.js';
import { copy, type Piece } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import type { FormComponent, FormHook, FormNode, FormStep } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import { id, toReact } from './code.js';
import { markup } from './jsx.js';
import { printed, spaced, type Line } from './print.js';
import { propsParameter, propsType, refHolds, refIsProp } from './props.js';
import { constant, stepCode, writtenCells } from './steps.js';
import { Writing, type FileWriting } from './writing.js';

type When = Extract<FormNode, { kind: 'when' }>;

const refName = 'ref';
/** where the function goes in the call around it, which is printed without it */
const HOLE = '$component';

/** A component as the function a React developer would write for it. */
export function componentText(c: FormComponent, file: FileWriting): string {
  const w = new Writing(file, c, writtenCells(c), piecesOf(c));
  chooseNames(c, w);
  const takesRef = c.forwards !== null || c.props.some((p) => p.name === refName);
  const asProp = takesRef && refIsProp(c, w);
  const { type, declared } = namedType(c, propsType(c, w), file);
  // React before 19 gives a component its ref beside the props, through forwardRef
  const held = takesRef && !asProp ? refHolds(c, w) : null;
  // the type parameters of the function mean nothing in front of it, so there its own parameters say the types
  const typeArguments = file.typed && held && !c.typeParams ? [held, type ?? t.tsTypeLiteral([])] : null;
  const parameter = propsParameter(c, w, { ref: asProp, type: typeArguments ? null : type });
  const lines: Line[] = [];
  const view = withProviders(c.view, c.steps, file);
  writeBody(c.steps.filter((s) => !(s.kind === 'element' && s.name === refName && c.forwards === refName)), view, w, lines);
  const ref = id(refName);
  if (file.typed && held && !typeArguments) ref.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(file.reactType('ForwardedRef'), t.tsTypeParameterInstantiation([held])));
  const params = takesRef && !asProp ? [parameter ?? id('_props'), ref] : parameter ? [parameter] : [];
  const fn = functionText(c.name, params, lines, c.typeParams);
  const named = c.exported && !c.defaultOnly && !c.exportedAs;
  const after: string[] = [];
  if (c.exportedAs) after.push(`export { ${c.name} as ${c.exportedAs} };`);
  if (c.isDefault && (named || c.exportedAs || (takesRef && !asProp))) after.push(`export default ${c.name};`);
  let whole = `${named ? 'export ' : c.isDefault && !c.exportedAs ? 'export default ' : ''}${fn}`;
  if (takesRef && !asProp) {
    const call = t.callExpression(id(file.react('forwardRef')), [id(HOLE)]);
    if (typeArguments) call.typeParameters = t.tsTypeParameterInstantiation(typeArguments);
    whole = `${named ? 'export ' : ''}${printed(constant(id(c.name), call)).replace(HOLE, () => fn)}`;
  }
  return [...declared, whole, ...after].join('\n\n');
}

/**
 * A React file keeps the type its author wrote. For a component from elsewhere the type of its props is put together here, and
 * unless it is short it gets a name of its own.
 */
function namedType(c: FormComponent, type: t.TSType | null, file: FileWriting): { type: t.TSType | null; declared: string[] } {
  const short = !type || t.isTSTypeReference(type) || (t.isTSTypeLiteral(type) && type.members.length < 3);
  if (short || file.unit.source === 'react' || c.typeParams) return { type, declared: [] };
  const name = file.fresh(`${c.name}Props`);
  return { type: t.tsTypeReference(id(name)), declared: [`${c.exported ? 'export ' : ''}${printed(t.tsTypeAliasDeclaration(id(name), null, type))}`] };
}

export function hookText(h: FormHook, file: FileWriting): string {
  for (const s of h.steps) if (s.kind === 'provide') file.refuse('react-hook-provides', `${h.name} provides ${s.context}, and in React only a component can, with a provider around its view.`, s.at);
  const w = new Writing(file, h, writtenCells(h), piecesOf(h));
  const params = h.params.map((p) => toReact(p, w));
  const lines: Line[] = [];
  const returns = h.returns && waysOut(h.returns, h.steps);
  writeSteps(h.steps, returns?.early ?? [], w, lines, (value) => t.returnStatement(toReact(value, w)));
  if (returns) lines.push(line('return', t.returnStatement(toReact(returns.last, w))));
  const fn = functionText(h.name, params, lines, h.typeParams, h.returnType);
  return h.exportedAs ? `${fn}\n\nexport ${h.exportedAs === 'default' ? `default ${h.name}` : `{ ${h.name} as ${h.exportedAs} }`};` : `${h.exported ? 'export ' : ''}${fn}`;
}

/** Babel prints types of parameters only as parts of a function, so the head is one with nothing in it. */
function functionText(name: string, params: t.Function['params'], body: readonly Line[], typeParams?: t.TSTypeParameterDeclaration | null, returns?: t.TSType): string {
  const head = t.functionDeclaration(id(name), params as t.FunctionDeclaration['params'], t.blockStatement([]));
  if (typeParams) head.typeParameters = copy(typeParams);
  if (returns) head.returnType = t.tsTypeAnnotation(copy(returns));
  return `${printed(head).replace(/\{\s*\}$/, '')}{\n${spaced(body)}\n}`;
}

const line = (sort: string, node: t.Statement): Line => ({ sort, text: printed(node) });

function piecesOf(of: FormComponent | FormHook): Piece[] {
  const steps = of.steps.flatMap((s) => Object.values(s).flatMap((v): Piece[] => (Array.isArray(v) ? v : [v]).filter((x): x is t.Node => typeof x === 'object' && x !== null && 'type' in x)));
  if ('view' in of) return [...steps, of.view, ...of.props.flatMap((p) => (p.fallback ? [p.fallback] : []))];
  return [...steps, ...(of.params as Piece[]), ...(of.returns ? [of.returns] : [])];
}

/**
 * Names as a person would give them. The form numbers a state that has the name of a prop (`checked2`), since there a name
 * means one thing; people let the state have the name and call the prop `checkedProp`. A name that is used as a tag needs a
 * capital.
 */
function chooseNames(c: FormComponent, w: Writing): void {
  const read = namesInCode(c);
  for (const p of c.props) {
    const name = propLocal(p.name);
    const numbered = `${name}2`;
    if (!w.names.has(numbered) || w.names.get(numbered) === 'prop' || !read.has(name)) continue;
    w.shown.set(numbered, name);
    w.shown.set(name, w.fresh(`${name}Prop`));
  }
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'component' || !t.isIdentifier(n.picks) || !w.names.has(n.picks.name)) return;
      const shown = w.local(n.picks.name);
      if (/^[a-z]/.test(shown)) w.shown.set(n.picks.name, w.fresh(shown.charAt(0).toUpperCase() + shown.slice(1)));
    },
  });
}

function namesInCode(c: FormComponent): Set<string> {
  const names = new Set<string>();
  walkComponent(c, { name: (n) => void names.add(n.name), node: (n) => void (n.kind === 'slot' && names.add(n.name)) });
  return names;
}

/**
 * The view with the component's contexts around it. A `provide` step that holds only under a condition stood inside the branch
 * with that condition, so that is where the provider goes.
 */
function withProviders(view: FormNode, steps: readonly FormStep[], file: FileWriting): FormNode {
  let shown = view;
  for (const s of [...steps].reverse()) {
    if (s.kind !== 'provide') continue;
    const around = (children: FormNode[]): FormNode => ({
      kind: 'component',
      name: `${s.context}.Provider`,
      picks: null,
      props: [{ name: 'value', value: s.value, at: s.at }],
      events: [],
      ref: null,
      slots: children.length ? [{ name: 'children', args: [], children }] : [],
      at: s.at,
    });
    const inside = s.given ? inBranch(shown, s.given, around) : around([shown]);
    if (inside) shown = inside;
    else file.refuse('react-provider-place', `${s.context} is provided only under a condition, and no part of the view stands under the same one, so there is no place for its provider.`, s.at);
  }
  return shown;
}

/** The view with everything under a condition put into something. Null when no branch has that condition. */
function inBranch(view: FormNode, condition: t.Expression, around: (children: FormNode[]) => FormNode): FormNode | null {
  const visit = (n: FormNode, conditions: t.Expression[]): FormNode | null => {
    if (n.kind === 'when') {
      const passed: t.Expression[] = [];
      for (const [i, b] of n.branches.entries()) {
        const here = [...conditions, ...passed, ...(b.test ? [b.test] : [])];
        const branch = (children: FormNode[]): When => ({ ...n, branches: n.branches.map((x, j) => (i === j ? { ...x, children } : x)) });
        if (sameConditions(allOf(here), condition)) return branch([around(b.children)]);
        const inside = list(b.children, here);
        if (inside) return branch(inside);
        if (b.test) passed.push(negated(b.test));
      }
      return null;
    }
    if (n.kind !== 'element' && n.kind !== 'keyed' && n.kind !== 'presence' && n.kind !== 'portal' && n.kind !== 'group') return null;
    const inside = list(n.children, conditions);
    return inside && { ...n, children: inside };
  };
  const list = (nodes: FormNode[], conditions: t.Expression[]): FormNode[] | null => {
    for (const [i, n] of nodes.entries()) {
      const made = visit(n, conditions);
      if (made) return nodes.map((x, j) => (i === j ? made : x));
    }
    return null;
  };
  return visit(view, []);
}

/** `a && (b && c)` holds exactly when `a && b && c` does. */
function sameConditions(a: t.Expression | null, b: t.Expression | null): boolean {
  const parts = (e: t.Expression | null): t.Expression[] => (!e ? [] : t.isLogicalExpression(e, { operator: '&&' }) ? [...parts(e.left), ...parts(e.right)] : [e]);
  const [x, y] = [parts(a), parts(b)];
  return x.length === y.length && x.every((e, i) => sameCode(e, y[i]!));
}

interface Way<T> {
  test: t.Expression;
  value: T;
}

/** The steps and what the component shows. */
function writeBody(steps: readonly FormStep[], view: FormNode, w: Writing, lines: Line[]): void {
  const branches = view.kind === 'when' ? view.branches : [];
  const ways: Way<FormNode[]>[] = branches.flatMap((b) => (b.test ? [{ test: b.test, value: b.children }] : []));
  const shows = (nodes: FormNode[]): t.Statement => {
    const [only] = nodes;
    if (nodes.length === 1 && only?.kind === 'group' && only.locals?.length) return t.blockStatement([...only.locals.map((d) => toReact(d, w)), t.returnStatement(markup(only.children, w))]);
    return t.returnStatement(markup(nodes, w));
  };
  const left = writeSteps(steps, ways, w, lines, shows);
  const rest = branches[branches.length - 1]?.test === null ? branches[branches.length - 1]!.children : [];
  const small = (nodes: FormNode[]): boolean => nodes.length === 0 || (nodes.length === 1 && (nodes[0]!.kind === 'text' || (nodes[0]!.kind === 'element' && nodes[0]!.children.every((n) => n.kind === 'text' || n.kind === 'value'))));
  if (view.kind === 'when' && (left.length < ways.length || (ways.length === branches.length - 1 && small(ways[0]?.value ?? [])))) {
    for (const way of left) lines.push(leave(way, shows));
    lines.push({ sort: 'return', text: statementsText(shows(rest)) });
  } else lines.push({ sort: 'return', text: statementsText(shows([view])) });
}

/** A block at the end of a function needs no braces of its own. */
const statementsText = (s: t.Statement): string => (t.isBlockStatement(s) ? s.body.map(printed).join('\n') : printed(s));

const leave = <T>(way: Way<T>, gives: (value: T) => t.Statement, w?: Writing): Line => {
  const out = gives(way.value);
  const small = t.isReturnStatement(out) && (!out.argument || !t.isJSX(out.argument) || (t.isJSXElement(out.argument) && out.argument.children.length === 0));
  return line('leave', t.ifStatement(w ? toReact(way.test, w) : way.test, small || t.isBlockStatement(out) ? out : t.blockStatement([out])));
};

/**
 * Steps in their order. One with `given` is only reached when the component did not return before it, so the returns it needs
 * go in front. Gives back the returns that are left for the end.
 */
function writeSteps<T>(steps: readonly FormStep[], ways: readonly Way<T>[], w: Writing, lines: Line[], gives: (value: T) => t.Statement): Way<T>[] {
  const written = ways.map((way) => ({ ...way, test: toReact(way.test, w) }));
  let left = 0;
  for (const s of steps) {
    if (s.kind === 'provide') continue;
    const condition = 'given' in s ? s.given : undefined;
    let guard: t.Expression | null = null;
    if (condition) {
      const upTo = ways.findIndex((_, i) => sameConditions(allOf(ways.slice(0, i + 1).map((way) => negated(way.test))), condition));
      if (upTo < 0) guard = toReact(condition, w);
      for (; left <= upTo; left++) lines.push(leave(written[left]!, gives));
    }
    const made = stepCode(s, w);
    for (const node of guard ? made.map((m) => guarded(m, guard)) : made) lines.push(line(SORTS[s.kind] ?? 'value', node));
  }
  return written.slice(left);
}

const SORTS: Partial<Record<FormStep['kind'], string>> = { function: 'function', effect: 'effect', expose: 'effect', run: 'effect' };

/** Code that is only safe under a condition no return stands for. */
function guarded(s: t.Statement, condition: t.Expression): t.Statement {
  if (!t.isVariableDeclaration(s)) return t.ifStatement(copy(condition), s);
  const [d] = s.declarations;
  return d?.init && t.isIdentifier(d.id) ? constant(d.id, t.conditionalExpression(copy(condition), d.init, id('undefined'))) : s;
}

/** What a hook returns: `if (a) return b;` before the steps that need it, and the rest as one value. */
function waysOut(returns: t.Expression, steps: readonly FormStep[]): { early: Way<t.Expression>[]; last: t.Expression } {
  const early: Way<t.Expression>[] = [];
  let last = returns;
  const needed = steps.some((s) => 'given' in s && s.given);
  while (needed && t.isConditionalExpression(last)) {
    early.push({ test: last.test, value: last.consequent });
    last = last.alternate;
  }
  return { early, last };
}
