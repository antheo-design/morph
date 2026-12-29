import * as t from '@babel/types';
import type { ComponentIR, KeptMarkup, ModuleIR, ScriptItem, TNode } from '../../../ir/model.js';
import type { TypeOracle } from '../../../ir/oracle.js';
import { lowerModuleMarkup, unwrap } from '../../../ir/lower.js';
// M4: the function a tree helper was lowered from
import { fragmentSource } from '../../../ir/fragment-source.js';
import { templateExpressions } from '../../shared/inline.js';
import { elementTags } from '../../shared/fragments.js';
import type { BankPiece } from './helpers.js';
import { BANK_READS } from './plan.js';
import { walk } from './receivers.js';
import { prepareBankedUiSdk } from '../ui-sdk.js';
// M4: the DOM event and element types of a handler carried with its event parameter
import { elementType, eventType, plainEventParams } from '../emit.js';

/**
 * Markup a component builds in its script code on Angular, through the file's template bank: the value lowering kept
 * because a template has no form for it (FunctionIR.keptMarkup, a `value` entry: `const out: ReactNode[] = []; for (…)
 * out.push(<mark key={a}>{text.slice(a, b)}</mark>)`, or `const icon = on ? <A/> : <B/>`) stays script code, a member
 * of the class computed as React computes it, and each element in it becomes a value of the bank,
 * `markup(FileMarkup, 'Marked_outAndAt_1', { text: text, a: a, b: b }, a)`, whose `<ng-template let-text="text" …>`
 * holds the element's markup. A React element captures the values it reads when it is created, and so does the
 * context object; the value is computed again when what it reads changes (a signal), so the directive gets new values
 * as React gets new elements. Where the value is rendered (`{out}`), `<ng-container [morphNode]="out()" />` stamps it.
 *
 * Taken only when every element lowers as module markup with no diagnostic, reads no handler, ref or children, and
 * every read of the value (and of values made from it) in the template is a child it renders or a test; otherwise
 * the kept value keeps lowering's error.
 */

/** One kept value written through the bank. */
interface KeptWrite {
  kept: Extract<KeptMarkup, { kind: 'value' }>;
  /** each element of its code, as a banked piece (the context names are the piece's params) */
  pieces: KeptPiece[];
}

/** One place the template renders a kept expression, written as a member of the class. */
interface KeptSite {
  kept: Extract<KeptMarkup, { kind: 'expression' }>;
  node: Extract<TNode, { type: 'unconverted' }>;
  /** the member's name */
  name: string;
  pieces: KeptPiece[];
  /** the template branches the place sits in, outermost first */
  guards: Guard[];
}

/** A render helper of the component whose value the template renders (`{cell(r, c)}`). */
interface KeptHelper {
  kept: Extract<KeptMarkup, { kind: 'value' }>;
  pieces: KeptPiece[];
  /** the value nodes that render it, each kept by lowering */
  reads: Extract<TNode, { type: 'expr' }>[];
}

export interface KeptValues {
  comp: ComponentIR;
  writes: KeptWrite[];
  sites: KeptSite[];
  helpers: KeptHelper[];
  /** the template's `{…}` children that render the values: printed through the directive */
  reads: TNode[];
  /** the written values' names and the names of values made from them */
  carrying: Set<string>;
  /** M4: the template places lowering left unconverted for a written value (`{chips}`), drawn through the directive */
  valueNodes: Extract<TNode, { type: 'unconverted' }>[];
}

/**
 * Binding kinds a banked element may read through its context: values, and the component's functions (class arrow
 * members, bound). Not a state setter or a callback prop that is an output: the class reads either name as a value as
 * its signal or its output, which the banked template would call as a function.
 */
const VALUE_KINDS = new Set(['prop', 'state', 'derived', 'param', 'id', 'function']);

/** The code nodes an item holds (a block's statements, a derived value's initializer). */
function codeOf(item: Extract<ScriptItem, { kind: 'block' | 'derived' | 'function' }>): t.Node[] {
  if (item.kind === 'block') return item.statements;
  if (item.kind === 'derived') return [item.init];
  return [item.node];
}

/** The names an item binds inside its own code: its variables, loop variables, nested functions' parameters. */
function boundInside(roots: t.Node[]): Set<string> {
  const out = new Set<string>();
  for (const root of roots)
    t.traverseFast(root, (n) => {
      if (t.isVariableDeclarator(n)) for (const name of Object.keys(t.getBindingIdentifiers(n.id))) out.add(name);
      if (t.isFunction(n)) for (const p of n.params) for (const name of Object.keys(t.getBindingIdentifiers(p))) out.add(name);
      if (t.isCatchClause(n) && n.param) for (const name of Object.keys(t.getBindingIdentifiers(n.param))) out.add(name);
    });
  return out;
}

/** A copy of code with the given elements replaced by `null` (for reading the names the rest binds). */
function withoutJsx(code: t.Node, roots: t.Node[]): t.Node {
  const skip = new Set(roots);
  const copy = (n: t.Node): t.Node => {
    if (skip.has(n)) return t.nullLiteral();
    const out = t.cloneNode(n, false);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      if (Array.isArray(v)) Reflect.set(out, key, v.map((c: unknown) => (t.isNode(c) ? copy(c) : c)));
      else if (t.isNode(v)) Reflect.set(out, key, copy(v));
    }
    return out;
  };
  return copy(code);
}

/** The outermost elements in code (nested functions entered: an element made there captures its values the same way). */
function jsxRoots(roots: t.Node[]): (t.JSXElement | t.JSXFragment)[] {
  const out: (t.JSXElement | t.JSXFragment)[] = [];
  const visit = (n: t.Node): void => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) {
      out.push(n);
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(v) ? v : [v]) if (t.isNode(c)) visit(c);
    }
  };
  for (const r of roots) visit(r);
  return out;
}

function keyOf(jsx: t.JSXElement | t.JSXFragment): t.Expression | null {
  if (!t.isJSXElement(jsx)) return null;
  const attr = jsx.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' }));
  if (!attr) return null;
  if (t.isStringLiteral(attr.value)) return attr.value;
  return t.isJSXExpressionContainer(attr.value) && t.isExpression(attr.value.expression) ? attr.value.expression : null;
}

/** Whether a lowered template holds something a banked piece of a component cannot carry yet (a handler, a ref). */
function carriesBehaviour(template: TNode, inlined: ReadonlySet<string>): boolean {
  let found = false;
  walk([template], (n) => {
    if (n.type === 'element' && n.attrs.some((a) => a.kind === 'ref' || a.kind === 'spread' || a.kind === 'html')) found = true;
    if (n.type === 'unconverted' || n.type === 'render' || n.type === 'slot') found = true;
    // a private component the module writes in place where it is used: its handlers have no typed home in the bank
    if (n.type === 'element' && n.component && inlined.has(n.tag)) found = true;
  });
  return found;
}

/** The value names an item declares. */
function namesOf(item: ScriptItem): string[] {
  if (item.kind === 'derived') return item.names;
  if (item.kind === 'block' || item.kind === 'function') return [item.name];
  return [];
}

function readsAnyIn(nodes: t.Node[], names: ReadonlySet<string>, comp: ComponentIR): boolean {
  let found = false;
  for (const root of nodes)
    t.traverseFast(root, (n) => {
      if (t.isIdentifier(n) && names.has(comp.refs.get(n) ?? '')) found = true;
    });
  return found;
}

function itemCode(item: ScriptItem): t.Node[] {
  const out: t.Node[] = [];
  for (const v of Object.values(item)) {
    if (t.isNode(v)) out.push(v);
    else if (Array.isArray(v)) for (const x of v) if (t.isNode(x)) out.push(x);
  }
  return out;
}

/**
 * Each element in code as a banked piece named `<prefix>_<n>`, or null when one cannot be: it lowers with a diagnostic,
 * holds a ref, a spread or an unconverted part, or reads a component name that is no value (a ref, a hook's result,
 * children).
 */
function bankPiecesOf(mod: ModuleIR, comp: ComponentIR, code: t.Node[], prefix: string, moduleNames: ReadonlySet<string>, outputs: ReadonlySet<string>, inlined: ReadonlySet<string>): KeptPiece[] | null {
  const childrenProps = new Set([...comp.props.filter((p) => p.kind === 'children' || p.kind === 'node').map((p) => p.local), ...outputs]);
  const roots = jsxRoots(code);
  // the code's own names, outside its elements (a handler's parameters inside an element are not among them)
  const inside = boundInside(code.map((c) => withoutJsx(c, roots)));
  const locals = new Set([...comp.bindings.keys(), ...inside].filter((n) => !moduleNames.has(n) || inside.has(n)));
  if (!roots.length) return null;
  const pieces: KeptPiece[] = [];
  const taken = new Set([...comp.bindings.keys(), ...moduleNames, ...inside]);
  for (const [i, jsx] of roots.entries()) {
    // a DOM handler that sets state or calls a callback prop (`onClick={() => setPicked(item)}`) is carried whole, as a
    // function the class writes (`onClick1: () => this.picked.set(item)`), which the template calls
    const { copy, lifted } = liftHandlers(jsx, comp, taken, outputs);
    // a handler's own parameters (`onChange={(val) => …}`) are the event's, not names the element carries
    const own = boundInside([copy]);
    const lowered = lowerModuleMarkup(mod, copy, new Set([...locals, ...lifted.keys()].filter((n) => !own.has(n))));
    // UI SDK parts in the markup: each the element it renders with its directive, as in the component's own template
    if (!prepareBankedUiSdk(mod, comp, lowered.template)) return null;
    if (lowered.diagnostics.some((d) => d.severity === 'error' || d.severity === 'warning') || carriesBehaviour(lowered.template, inlined)) return null;
    // (a name both bound inside the element and read from outside it: not followed)
    if ([...own].some((n) => locals.has(n))) return null;
    // each context name is a value: a variable of the code, or a prop, state, value or function of the component
    for (const name of lowered.reads) {
      if (inside.has(name) || lifted.has(name)) continue;
      const b = comp.bindings.get(name);
      if (!b || !VALUE_KINDS.has(b.kind) || childrenProps.has(name)) return null;
    }
    // React's key is the value's key (the directive keeps or remakes the view by it), not a block of the template
    const key = keyOf(jsx);
    const template: TNode = key && lowered.template.type === 'keyed' ? { type: 'fragment', children: lowered.template.children } : lowered.template;
    pieces.push({ name: `${prefix}_${i + 1}`, jsx, template, params: lowered.reads, moduleNames: lowered.moduleNames, key, lifted });
  }
  return pieces;
}

/**
 * M4. A handler carried whole that takes the event (`onKeyDown={(e) => { if (e.key === 'ArrowRight') setReversed(…) }}`):
 * the DOM event type and the element it sits on, written on its parameter in class code (as React types it: the event
 * with that element as `currentTarget`, then the plain DOM event the template passes, see plainEventParams).
 */
const handlerEvents = new WeakMap<t.Node, { event: string; element: string }>();

/** A banked piece, with the handlers carried whole as values of its context (by context name). */
type KeptPiece = BankPiece & { lifted: Map<string, t.Expression> };

/**
 * A copy of an element in which each DOM handler that is a function of no parameters and reads a state setter or a
 * callback prop (names the class reads as a signal or an output, not as a function) is replaced by a name of its own;
 * those names and the handlers they stand for. The handler is written in class code, where the class reads the setter
 * and the output as React's code calls them, and made where the element is made, as React makes it on that render.
 */
function liftHandlers(jsx: t.JSXElement | t.JSXFragment, comp: ComponentIR, taken: Set<string>, outputs: ReadonlySet<string>): { copy: t.JSXElement | t.JSXFragment; lifted: Map<string, t.Expression> } {
  const lifted = new Map<string, t.Expression>();
  const needsClass = (fn: t.Node): boolean => {
    let found = false;
    t.traverseFast(fn, (n) => {
      if (!t.isIdentifier(n)) return;
      const own = comp.refs.get(n);
      if (own !== undefined && (comp.bindings.get(own)?.kind === 'setter' || outputs.has(own))) found = true;
    });
    return found;
  };
  // `onDom`: the node is an attribute of an element written with a lowercase tag (a DOM element)
  const copy = (n: t.Node, onDom: boolean, parentOf: t.Node | null = null): t.Node => {
    const out = t.cloneNode(n, false);
    if (onDom && t.isJSXAttribute(n) && t.isJSXIdentifier(n.name) && /^on[A-Z]/.test(n.name.name) && t.isJSXExpressionContainer(n.value)) {
      const fn = n.value.expression;
      // M4: or one parameter, the event, of a DOM event the template can type
      const tag = t.isJSXOpeningElement(parentOf) && t.isJSXIdentifier(parentOf.name) && /^[a-z]/.test(parentOf.name.name) ? parentOf.name.name : null;
      const takesEvent = (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && fn.params.length === 1 && t.isIdentifier(fn.params[0]) && !fn.params[0].typeAnnotation && !!tag && eventType(n.name.name) !== 'any';
      if ((t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && (!fn.params.length || takesEvent) && !fn.async && needsClass(fn)) {
        if (takesEvent && tag) handlerEvents.set(fn, { event: eventType(n.name.name), element: elementType(tag) });
        const base = n.name.name;
        let name = base;
        for (let k = 1; taken.has(name); k++) name = `${base}${k + 1}`;
        taken.add(name);
        lifted.set(name, fn);
        return Object.assign(out, { value: t.jsxExpressionContainer(Object.assign(t.identifier(name), { loc: fn.loc })) });
      }
    }
    // M4: a component's callback prop too (`<Chip onPick={() => setPicked(tag)} />`, an output the template binds)
    const dom = t.isJSXOpeningElement(n) && t.isJSXIdentifier(n.name);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      const child = (c: t.Node): t.Node => copy(c, dom && key === 'attributes' && t.isJSXAttribute(c), n);
      if (Array.isArray(v)) Reflect.set(out, key, v.map((c: unknown) => (t.isNode(c) ? child(c) : c)));
      else if (t.isNode(v)) Reflect.set(out, key, child(v));
    }
    return out;
  };
  const result = copy(jsx, false);
  if (!t.isJSXElement(result) && !t.isJSXFragment(result)) throw new Error('an element copies as an element');
  return { copy: result, lifted };
}

/** Each template place lowering left unconverted with its kept expression, outside loops and markup passed to a prop. */
function keptSites(template: TNode): { node: Extract<TNode, { type: 'unconverted' }>; id: string; guards: Guard[] }[] {
  const out: { node: Extract<TNode, { type: 'unconverted' }>; id: string; guards: Guard[] }[] = [];
  const visit = (nodes: TNode[], guards: Guard[]): void => {
    for (const n of nodes) {
      if (n.type === 'unconverted' && n.kept !== undefined) out.push({ node: n, id: n.kept, guards });
      // (a loop's row, a prop's markup: the expression may read names only the template has)
      if (n.type === 'element') visit(n.children, guards);
      else if (n.type === 'if') n.branches.forEach((b, i) => visit(b.children, [...guards, { test: b.test, before: n.branches.slice(0, i).flatMap((x) => (x.test ? [x.test] : [])) }]));
      else if (n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') visit(n.children, guards);
    }
  };
  visit([template], []);
  return out;
}

/** A branch of the template's `@if` a place sits in: its own test (null: the last `@else`) and the tests before it. */
interface Guard {
  test: t.Expression | null;
  before: t.Expression[];
}

/** Whether every name an expression reads (outside its own variables) is the component's, the module's or a global. */
function readsOnlyClassNames(expr: t.Expression, comp: ComponentIR, moduleNames: ReadonlySet<string>, isPageGlobal: (name: string) => boolean): boolean {
  const inside = boundInside([expr]);
  let ok = true;
  t.traverse(expr, (n, ancestors) => {
    if (!ok || !t.isIdentifier(n)) return;
    const parent = ancestors[ancestors.length - 1];
    if (parent && (t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && parent.key === 'property' && !parent.node.computed) return;
    if (parent && (t.isObjectProperty(parent.node) || t.isObjectMethod(parent.node)) && parent.key === 'key' && !parent.node.computed) return;
    if (inside.has(n.name) || moduleNames.has(n.name) || isPageGlobal(n.name)) return;
    const own = comp.refs.get(n);
    if (own === undefined || !comp.bindings.has(own)) ok = false;
  });
  return ok;
}

/**
 * The kept markup of a component this module can write through the bank, planned without changing anything; null when
 * there is none. `moduleNames`: every name the module declares or imports; `callbackInputs`: the callback props (by
 * key) the component takes as function inputs rather than outputs (it tests them, or uses what they return); `inlined`:
 * the private components the module writes in place where they are used.
 */
export function planKeptValues(mod: ModuleIR, comp: ComponentIR, oracle: TypeOracle | null, moduleNames: ReadonlySet<string>, isPageGlobal: (name: string) => boolean, callbackInputs: ReadonlySet<string>, inlined: ReadonlySet<string>): KeptValues | null {
  if (!oracle) return null;
  // callback props that are outputs: the class reads their names as the output, not a function
  const outputs = new Set(comp.props.filter((p) => p.kind === 'event' && !callbackInputs.has(p.key)).map((p) => p.local));
  const kept = (comp.keptMarkup ?? []).filter((k): k is Extract<KeptMarkup, { kind: 'value' }> => k.kind === 'value' && (k.item.kind === 'block' || k.item.kind === 'derived'));
  // markup the template renders in place from an expression (`{(() => { … return <div/>; })()}`): a member of its own
  const sites: KeptSite[] = [];
  const taken = new Set([...comp.bindings.keys(), ...moduleNames]);
  for (const s of keptSites(comp.template)) {
    const entry = comp.keptMarkup?.find((k): k is Extract<KeptMarkup, { kind: 'expression' }> => k.kind === 'expression' && k.id === s.id);
    if (s.node === comp.template || !entry || !readsOnlyClassNames(entry.expr, comp, moduleNames, isPageGlobal)) continue;
    // the branch tests the place sits under are written into the member too (they narrow what the expression reads)
    if (!s.guards.every((g) => [...g.before, ...(g.test ? [g.test] : [])].every((e) => readsOnlyClassNames(e, comp, moduleNames, isPageGlobal)))) continue;
    // reading a kept value lowering did not hand back as code: not followed
    if ((comp.keptMarkup ?? []).some((k) => k.kind === 'value' && readsAnyIn([entry.expr], new Set(k.names), comp))) continue;
    let name = 'view';
    for (let i = 1; taken.has(name); i++) name = `view${i + 1}`;
    const pieces = bankPiecesOf(mod, comp, [entry.expr], `${comp.name}_${name}`, moduleNames, outputs, inlined);
    if (!pieces) continue;
    taken.add(name);
    sites.push({ kept: entry, node: s.node, name, pieces, guards: s.guards });
  }
  let writes: KeptWrite[] = [];
  for (const k of kept) {
    if (k.after && !comp.items.includes(k.after)) continue;
    const pieces = bankPiecesOf(mod, comp, codeOf(k.item), `${comp.name}_${namesOf(k.item)[0] ?? 'value'}`, moduleNames, outputs, inlined);
    if (pieces) writes.push({ kept: k, pieces });
  }
  // render helpers of the component read as values (`{cell(r, c)}`): functions of the class returning bank values
  const helpers: KeptHelper[] = [];
  for (const k of comp.keptMarkup ?? []) {
    if (k.kind !== 'value' || k.item.kind !== 'function' || (k.after && !comp.items.includes(k.after))) continue;
    const names = new Set([k.item.name]);
    const reads: Extract<TNode, { type: 'expr' }>[] = [];
    let ok = true;
    walk([comp.template, ...comp.fragments.map((f) => f.template)], (n) => {
      for (const e of nodeExpressions(n)) {
        if (!readsAnyIn([e], names, comp)) continue;
        // a value node lowering kept, rendering the helper's value as it is (or one of two)
        if (n.type === 'expr' && n.kept !== undefined && e === n.expr && onlyValueCalls(n.expr, names, comp)) reads.push(n);
        else ok = false;
      }
    });
    // script code, or other kept code, reading it: not followed
    if (comp.items.some((i) => readsAnyIn(itemCode(i), names, comp))) ok = false;
    if ((comp.keptMarkup ?? []).some((o) => o !== k && o.kind !== 'expression' && readsAnyIn(o.kind === 'value' ? codeOf(o.item) : [o.node], names, comp))) ok = false;
    if (!ok || !reads.length) continue;
    const pieces = bankPiecesOf(mod, comp, [k.item.node], `${comp.name}_${k.item.name}`, moduleNames, outputs, inlined);
    if (pieces) helpers.push({ kept: k, pieces, reads });
  }
  if (!writes.length && !sites.length && !helpers.length) return null;
  // the values made from the written ones (`out = outAndAt.out`, and values computed from those)
  const carrying = new Set(writes.flatMap((w) => namesOf(w.kept.item)));
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of comp.items) {
      if (item.kind !== 'derived' && item.kind !== 'block') continue;
      if (namesOf(item).every((n) => carrying.has(n)) || !readsAnyIn(itemCode(item), carrying, comp)) continue;
      for (const n of namesOf(item)) carrying.add(n);
      grew = true;
    }
  }
  // every template read of them: a child it renders (through the directive where it may be markup) or a test
  const reads: TNode[] = [];
  let stray = false;
  const touches = (e: t.Node): boolean => readsAnyIn([e], carrying, comp);
  walk([comp.template], (n) => {
    if (n.type === 'expr') {
      if (!touches(n.expr)) return;
      const kind = oracle.elementKind(comp.file, n.expr.loc);
      if (kind.element || kind.unknown) reads.push(n);
      return;
    }
    if (n.type === 'element') {
      for (const a of n.attrs) {
        const e = a.kind === 'event' ? a.handler : a.kind === 'static' || a.kind === 'bool' || a.kind === 'slotProp' ? null : a.expr;
        if (e && touches(e)) stray = true;
      }
      return;
    }
    const other: t.Node[] = n.type === 'for' ? [n.iterable, ...n.locals] : n.type === 'keyed' ? [n.key] : n.type === 'render' ? n.args : n.type === 'slot' ? (n.args ?? []) : n.type === 'presence' ? n.attrs.flatMap((a) => (a.kind === 'expr' ? [a.expr] : [])) : [];
    if (other.some(touches)) stray = true;
  });
  // a fragment of the component (a render helper lowering wrote as a template of its own) reading them: not followed
  if (comp.fragments.some((f) => { let hit = false; walk([f.template], (n) => { if (n.type === 'expr' && touches(n.expr)) hit = true; }); return hit; })) stray = true;
  // M4: a written value the template renders where lowering left it unconverted (`{chips}` of a block lowering kept)
  const valueNodes: Extract<TNode, { type: 'unconverted' }>[] = [];
  walk([comp.template], (n) => {
    if (n.type === 'unconverted' && n.value !== undefined && carrying.has(n.value)) valueNodes.push(n);
  });
  // M4: each written value must be rendered somewhere (a read or such a place), or it is not written: its error stays;
  // nor when script code reads its elements (`const first = out[0]`: the class would hold bank values there, not
  // React's elements; a block's own picks, `out = outAndAt.out`, and `.length` are fine)
  writes = writes.filter((w) => !scriptReadsElements(comp, w.kept));
  writes = writes.filter((w) => {
    const names = new Set(namesOf(w.kept.item));
    const made = [...carrying].filter((n) => !names.has(n));
    return valueNodes.some((v) => v.value !== undefined && names.has(v.value)) || reads.some((r) => r.type === 'expr' && readsAnyIn([r.expr], new Set([...names, ...made]), comp));
  });
  if (stray || (!reads.length && !valueNodes.length) || !writes.length) {
    writes = [];
    reads.length = 0;
    valueNodes.length = 0;
    carrying.clear();
  }
  if (!writes.length && !sites.length && !helpers.length) return null;
  // inside banked markup, a value that may hold markup (`{note}` of a local holding an element) renders through the
  // directive too
  for (const p of [...writes, ...sites, ...helpers].flatMap((w) => w.pieces))
    walk([p.template], (n) => {
      if (n.type !== 'expr') return;
      const kind = oracle.elementKind(comp.file, n.expr.loc);
      if (kind.element || kind.unknown) reads.push(n);
    });
  return { comp, writes, reads, carrying, sites, helpers, valueNodes };
}

/**
 * M4. A render helper that renders itself (a tree: `renderNode(node, depth)` whose markup calls `renderNode(child,
 * depth + 1)` for each child), which a template cannot write in place: kept as a function of the component, as the
 * bank writes the component's render helpers read as values (each element it returns a bank value, the class method
 * returning them, each call rendered through the directive). Its calls in the component's template become value nodes
 * calling it, and its error is reported here (`report`), so it stays when the bank cannot write the helper. Only a
 * helper whose calls all sit in the component's own template (or its own markup), with the function it came from.
 */
export function keepTreeHelpers(comp: ComponentIR, report: (message: string, line: number | undefined) => object): void {
  for (const def of [...comp.fragments]) {
    const source = fragmentSource(def);
    // a helper that renders a component it picks from its arguments (`const Icon = ICONS[name]; return <Icon/>`): written
    // in place the template has no name for the tag, while a bank value carries the component it picked
    const own = new Set(def.locals.flatMap((l) => l.declarations.flatMap((d) => Object.keys(t.getBindingIdentifiers(d.id)))));
    const picked = [...elementTags(def.template)].find((tag) => own.has(tag));
    if ((!def.recursive && !picked) || !source) continue;
    const calls: Extract<TNode, { type: 'render' }>[] = [];
    walk([comp.template], (n) => {
      if (n.type === 'render' && n.name === def.name) calls.push(n);
    });
    let elsewhere = false;
    for (const f of comp.fragments) {
      if (f === def) continue;
      walk([f.template], (n) => {
        if (n.type === 'render' && n.name === def.name) elsewhere = true;
      });
    }
    if (!calls.length || elsewhere || comp.bindings.has(def.name)) continue;
    const diagnostic = report(def.recursive ? `${def.name} renders itself (a tree); a template repeats itself only through a component.` : `${def.name} renders <${picked}>, a component it picks from its arguments; written in place, the template has no name to render it by.`, source.loc?.start.line);
    comp.fragments.splice(comp.fragments.indexOf(def), 1);
    comp.bindings.set(def.name, { name: def.name, kind: 'function', reactive: false });
    const id = `tree:${def.name}`;
    for (const c of calls) {
      const callee = t.identifier(def.name);
      comp.refs.set(callee, def.name);
      const expr = t.callExpression(callee, c.args);
      Reflect.deleteProperty(c, 'name');
      Reflect.deleteProperty(c, 'args');
      Object.assign(c, { type: 'expr' as const, expr, kept: id });
    }
    // the helper's own call of itself inside its markup reads the class method, as the template's calls do
    t.traverseFast(source, (n) => {
      if (t.isIdentifier(n, { name: def.name }) && !comp.refs.has(n)) comp.refs.set(n, def.name);
    });
    (comp.keptMarkup ??= []).push({ kind: 'value', item: { kind: 'function', name: def.name, node: source }, names: [def.name], reactive: true, after: null, diagnostic: diagnostic as KeptDiagnostic });
  }
}

type KeptDiagnostic = Extract<KeptMarkup, { kind: 'value' }>['diagnostic'];

/** M4. Whether a component item other than the value's own picks reads the value's entries (anything but `.length`). */
function scriptReadsElements(comp: ComponentIR, kept: Extract<KeptMarkup, { kind: 'value' }>): boolean {
  const names = new Set(kept.names);
  const block = kept.item.kind === 'block' ? kept.item.name : null;
  let found = false;
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (found) return;
    // (by name too: lowering keeps no reference for a name it took out of the component's values; a local of the
    // same name refuses, which only keeps the error)
    if (t.isIdentifier(n) && (names.has(comp.refs.get(n) ?? '') || names.has(n.name))) {
      const length = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n && !parent.computed && t.isIdentifier(parent.property, { name: 'length' });
      if (!length) found = true;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, n);
    }
  };
  for (const item of comp.items) {
    // `parts = partsAndAt.parts`: a value the block gives out
    if (block && kept.item.kind === 'block' && kept.item.members && item.kind === 'derived' && t.isMemberExpression(item.init) && !item.init.computed && t.isIdentifier(item.init.object) && comp.refs.get(item.init.object) === block) continue;
    for (const node of itemCode(item)) visit(node, null);
  }
  return found;
}

/** The code expressions a template node holds itself (not its children's). */
function nodeExpressions(n: TNode): t.Node[] {
  switch (n.type) {
    case 'expr':
      return [n.expr];
    case 'element':
      return n.attrs.flatMap((a) => (a.kind === 'event' ? [a.handler] : a.kind === 'static' || a.kind === 'bool' || a.kind === 'slotProp' ? [] : [a.expr]));
    case 'if':
      return n.branches.flatMap((b) => (b.test ? [b.test] : []));
    case 'for':
      return [n.iterable, ...n.locals];
    case 'keyed':
      return [n.key];
    case 'render':
      return n.args;
    case 'slot':
      return n.args ?? [];
    case 'presence':
      return n.attrs.flatMap((a) => (a.kind === 'expr' ? [a.expr] : []));
    default:
      return [];
  }
}

/** Whether every read of `names` in `e` is the callee of a call that is the value of `e` (or of one of its arms). */
function onlyValueCalls(e: t.Expression, names: ReadonlySet<string>, comp: ComponentIR): boolean {
  const values = new Set<t.Node>();
  const arms = (x: t.Expression): void => {
    const n = unwrap(x);
    values.add(n);
    if (t.isConditionalExpression(n)) {
      arms(n.consequent);
      arms(n.alternate);
    } else if (t.isLogicalExpression(n)) arms(n.right);
  };
  arms(e);
  let ok = true;
  t.traverse(e, (n, ancestors) => {
    if (!t.isIdentifier(n) || !names.has(comp.refs.get(n) ?? '')) return;
    const parent = ancestors[ancestors.length - 1];
    if (parent && t.isCallExpression(parent.node) && parent.key === 'callee' && values.has(parent.node)) return;
    // `PARTS[id].map(part)`: the helper called on each entry, the list of its values rendered as React renders an array
    const call = parent?.node;
    if (call && t.isCallExpression(call) && values.has(call) && parent.key === 'arguments' && call.arguments.length === 1 && call.arguments[0] === n && t.isMemberExpression(call.callee) && !call.callee.computed && t.isIdentifier(call.callee.property, { name: 'map' })) return;
    ok = false;
  });
  return ok;
}

/** A copy of a type with React's element types as the runtime's node type (the source's own node is left as it is). */
function nodeTypeOf(type: t.TSType, nodeType: string, reactNames: ReadonlySet<string>): t.TSType {
  const copy = t.cloneNode(type, true);
  asNodeTypes(copy, nodeType, reactNames);
  return copy;
}

/** React's element types in a type (`ReactNode[]`, `React.ReactElement | null`) as the runtime's node type, in place. */
function asNodeTypes(root: t.Node, nodeType: string, reactNames: ReadonlySet<string>): void {
  t.traverseFast(root, (n) => {
    if (!t.isTSTypeReference(n)) return;
    const name = n.typeName;
    const react = (t.isIdentifier(name) && reactNames.has(name.name)) || (t.isTSQualifiedName(name) && t.isIdentifier(name.left) && (name.left.name === 'React' || name.left.name === 'JSX'));
    const base = t.isIdentifier(name) ? name.name : t.isTSQualifiedName(name) ? name.right.name : '';
    if (!react || !/^(ReactNode|ReactElement|ReactChild|Element)$/.test(base)) return;
    n.typeName = t.identifier(nodeType);
    n.typeParameters = null;
  });
}

/** Puts `next` where `old` sits among a template's children (the places keptSites visits). */
function replaceNode(root: TNode, old: TNode, next: TNode): void {
  const swap = (nodes: TNode[]): void => {
    const at = nodes.indexOf(old);
    if (at >= 0) nodes[at] = next;
    for (const n of nodes) {
      if (n.type === 'element') swap(n.children);
      else if (n.type === 'if') for (const b of n.branches) swap(b.children);
      else if (n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') swap(n.children);
    }
  };
  swap([root]);
}

/** A copy of a code node with each node in `replace` swapped, keeping every identifier's link to its binding. */
function copyLinked<T extends t.Node>(node: T, replace: Map<t.Node, t.Node>, refs: WeakMap<t.Node, string>): T {
  const copy = (n: t.Node): t.Node => {
    const swap = replace.get(n);
    if (swap) return swap;
    const out = t.cloneNode(n, false);
    const ref = refs.get(n);
    if (ref !== undefined) refs.set(out, ref);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      if (Array.isArray(v)) Reflect.set(out, key, v.map((c: unknown) => (t.isNode(c) ? copy(c) : c)));
      else if (t.isNode(v)) Reflect.set(out, key, copy(v));
    }
    return out;
  };
  const result = copy(node);
  if (result.type !== node.type) throw new Error('a node copies as its own kind');
  return result as T;
}

/**
 * Writes the planned values: each element in the code becomes its bank value, React's element types in the code the
 * runtime's node type, the item goes back into the class's items where lowering took it from (computed again when what
 * it reads changes), the values made from it follow it, the reads print through the directive, and lowering's error
 * for the value is withdrawn. `reactNames`: the local names of React's types the module imports.
 */
export function writeKeptValues(plan: KeptValues, markupFn: string, bank: string, nodeType: string, reactNames: ReadonlySet<string>, diagnostics: object[]): void {
  const { comp } = plan;
  const reactive = new Set<string>();
  const valuesOf = (pieces: KeptPiece[]): Map<t.Node, t.Node> => {
    const replace = new Map<t.Node, t.Node>();
    for (const p of pieces) {
      const ctx = t.objectExpression(
        p.params.map((name) => {
          // a handler carried whole: written here, in class code, as React's code wrote it
          const handler = p.lifted.get(name);
          if (handler) {
            const written = copyLinked(handler, new Map(), comp.refs);
            // M4: its event parameter typed as React types it, then as the template's plain DOM event
            const typed = handlerEvents.get(handler);
            const param = (t.isArrowFunctionExpression(written) || t.isFunctionExpression(written)) && t.isIdentifier(written.params[0]) ? written.params[0] : null;
            if (typed && param) {
              param.typeAnnotation = t.tsTypeAnnotation(t.tsIntersectionType([t.tsTypeReference(t.identifier(typed.event)), t.tsTypeLiteral([t.tsPropertySignature(t.identifier('currentTarget'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier(typed.element))))])]));
              plainEventParams(written);
            }
            return t.objectProperty(t.identifier(name), written);
          }
          const value = t.identifier(name);
          // the name read where the element read it (a prop or state of the component, or a variable of the code)
          let at: string | undefined;
          t.traverseFast(p.jsx, (n) => {
            if (at === undefined && t.isIdentifier(n, { name })) at = comp.refs.get(n);
          });
          if (at !== undefined) comp.refs.set(value, at);
          return t.objectProperty(t.identifier(name), value);
        }),
      );
      const key = p.key ? copyLinked(p.key, new Map(), comp.refs) : null;
      replace.set(p.jsx, t.callExpression(t.identifier(markupFn), [t.identifier(bank), t.stringLiteral(p.name), ctx, ...(key ? [key] : [])]));
    }
    return replace;
  };
  const withdraw = (d: object): void => {
    const found = diagnostics.indexOf(d);
    if (found >= 0) diagnostics.splice(found, 1);
  };
  // a template place rendering a kept expression: a member computed as React computes the expression on each render
  // (an immediately called function is its body), printed through the directive where the place was
  for (const s of plan.sites) {
    const init = copyLinked(s.kept.expr, valuesOf(s.pieces), comp.refs);
    asNodeTypes(init, nodeType, reactNames);
    const called = t.isCallExpression(init) && !init.arguments.length && (t.isArrowFunctionExpression(init.callee) || t.isFunctionExpression(init.callee)) && !init.callee.params.length && !init.callee.async && !init.callee.generator ? init.callee : null;
    // React evaluates the expression only inside the branches it sits in: the member returns nothing outside them (it is
    // read only inside them), and their tests narrow its names as React's code had them narrowed
    const guards: t.Statement[] = s.guards.flatMap((g) => [
      ...g.before.map((e) => t.ifStatement(copyLinked(e, new Map(), comp.refs), t.returnStatement(t.nullLiteral()))),
      ...(g.test ? [t.ifStatement(t.unaryExpression('!', copyLinked(g.test, new Map(), comp.refs)), t.returnStatement(t.nullLiteral()))] : []),
    ]);
    const body: t.Statement[] | null = called && t.isBlockStatement(called.body) ? called.body.body : null;
    const value = called && t.isExpression(called.body) ? called.body : init;
    const item: ScriptItem =
      body || guards.length
        ? { kind: 'block', name: s.name, statements: [...guards, ...(body ?? [t.returnStatement(value)])], type: null, returns: true }
        : { kind: 'derived', id: t.identifier(s.name), names: [s.name], init: value, memo: false, type: null, declKind: 'const' };
    comp.items.push(item);
    comp.bindings.set(s.name, { name: s.name, kind: 'derived', reactive: s.kept.reactive });
    const read = t.identifier(s.name);
    comp.refs.set(read, s.name);
    const node: TNode = { type: 'expr', expr: read };
    replaceNode(comp.template, s.node, node);
    BANK_READS.add(node);
    withdraw(s.kept.diagnostic);
  }
  // a render helper whose value the template renders: a function of the class, each element a bank value
  for (const h of plan.helpers) {
    const item = h.kept.item;
    if (item.kind !== 'function') continue;
    const node = copyLinked(item.node, valuesOf(h.pieces), comp.refs);
    asNodeTypes(node, nodeType, reactNames);
    const at = h.kept.after ? comp.items.indexOf(h.kept.after) + 1 : 0;
    comp.items.splice(at, 0, { ...item, node });
    for (const r of h.reads) {
      BANK_READS.add(r);
      const entry = comp.keptMarkup?.find((k) => k.kind === 'expression' && k.id === r.kept);
      if (entry) withdraw(entry.diagnostic);
    }
    withdraw(h.kept.diagnostic);
  }
  for (const w of plan.writes) {
    const replace = valuesOf(w.pieces);
    const item = w.kept.item;
    let written: ScriptItem;
    // (React's element types in the copied code, `const out: ReactNode[] = []`, are the runtime's node)
    if (item.kind === 'block') {
      written = { ...item, statements: item.statements.map((s) => copyLinked(s, replace, comp.refs)), type: item.type ? nodeTypeOf(item.type, nodeType, reactNames) : null };
      for (const s of written.statements) asNodeTypes(s, nodeType, reactNames);
    } else if (item.kind === 'derived') {
      const init = copyLinked(item.init, replace, comp.refs);
      asNodeTypes(init, nodeType, reactNames);
      written = { ...item, init, type: item.type ? nodeTypeOf(item.type, nodeType, reactNames) : null };
    } else continue;
    const at = w.kept.after ? comp.items.indexOf(w.kept.after) + 1 : 0;
    comp.items.splice(at, 0, written);
    if (w.kept.reactive) for (const n of namesOf(written)) reactive.add(n);
    withdraw(w.kept.diagnostic);
  }
  // values computed from a reactive one are reactive too (lowering settled the bindings before the value was kept)
  let grew = reactive.size > 0;
  while (grew) {
    grew = false;
    for (const item of comp.items) {
      if (item.kind !== 'derived' && item.kind !== 'block') continue;
      const names = namesOf(item);
      if (names.every((n) => reactive.has(n)) || !readsAnyIn(itemCode(item), reactive, comp)) continue;
      for (const n of names) reactive.add(n);
      grew = true;
    }
  }
  for (const n of reactive) {
    const b = comp.bindings.get(n);
    if (b) b.reactive = true;
  }
  // the values made from them keep their declared types, as the runtime's node where React named an element type
  // a value a written block gives out that nothing reads (`at = outAndAt.at`, a loop's cursor) is no member of the class
  const blocks = new Set(plan.writes.flatMap((w) => (w.kept.item.kind === 'block' ? [w.kept.item.name] : [])));
  const pick = (item: ScriptItem): boolean => item.kind === 'derived' && t.isMemberExpression(item.init) && t.isIdentifier(item.init.object) && blocks.has(comp.refs.get(item.init.object) ?? '');
  const templates = [comp.template, ...comp.fragments.map((f) => f.template)].flatMap((tpl) => templateExpressions(tpl));
  for (const item of [...comp.items]) {
    if (!pick(item)) continue;
    const names = new Set(namesOf(item));
    if (readsAnyIn(templates, names, comp) || comp.items.some((other) => other !== item && readsAnyIn(itemCode(other), names, comp)) || (comp.keptMarkup ?? []).some((k) => readsAnyIn(k.kind === 'value' ? itemCode(k.item) : [k.kind === 'statement' ? k.node : k.expr], names, comp))) continue;
    comp.items.splice(comp.items.indexOf(item), 1);
  }
  // (the item is this target's own lowering; its type node is the source's, so it is replaced by a copy)
  for (const item of comp.items) {
    if ((item.kind !== 'derived' && item.kind !== 'block') || !item.type || !namesOf(item).some((n) => plan.carrying.has(n))) continue;
    item.type = nodeTypeOf(item.type, nodeType, reactNames);
  }
  for (const r of plan.reads) BANK_READS.add(r);
  // M4: each unconverted place of a written value becomes a read of it, drawn through the directive
  for (const v of plan.valueNodes) {
    const name = v.value;
    if (name === undefined) continue;
    const expr = t.identifier(name);
    comp.refs.set(expr, name);
    Reflect.deleteProperty(v, 'reason');
    Reflect.deleteProperty(v, 'value');
    Reflect.deleteProperty(v, 'kept');
    const read: TNode = Object.assign(v, { type: 'expr' as const, expr });
    BANK_READS.add(read);
  }
}
