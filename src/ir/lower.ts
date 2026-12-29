import * as t from '@babel/types';
import { markPickedKey } from './picked-keys.js';
import { componentFactoriesAsComponents } from './component-factories.js';
import { leftOutOf, READ_AT, takePropsApart } from './whole-props.js';
import { methodType } from './types.js';
import { childAt, isBlankText, isNodeValue, setChildAt } from './walk.js';
import type { NodePath, Scope } from '@babel/traverse';
import type { Diagnostic } from '../types.js';
import { parseSource, print, traverse } from '../analyzer/parse.js';
import { MOTION_PACKAGES } from '../analyzer/deps.js';
import type {
  AttrNode,
  Binding,
  ComponentIR,
  ContextDecl,
  ElementNode,
  FragmentDef,
  FunctionIR,
  HandleMember,
  HookIR,
  HookMarkup,
  HookMarkupImport,
  HookSignature,
  MarkupArg,
  MarkupValue,
  ModuleIR,
  ModuleJsx,
  PropDecl,
  ScriptItem,
  TNode,
} from './model.js';
import { readsLiveMember } from './hook-reads.js';
import { HOOK_VALUE_MARKUP } from './model.js';
import { domAttributeName, domEventName, isDomEventProp } from './dom.js';
import { cloneWithRefs, renameFree, transform } from './rewrite.js';
import { resolveMarkupReads, type MarkupRead } from './fragments.js';
import { collectCompounds, resolveCompoundTags } from './compounds.js';
import { renderSignature, slotName } from './render-props.js';
import { precomputeRunningIndex } from './running-index.js';
import { setFragmentSource } from './fragment-source.js';

export interface LowerContext {
  file: string;
  /** a hook imported into this file, by its local name; null when it cannot be resolved */
  importedHook: (localName: string) => HookSignature | null;
  /**
   * The members of a props type this file does not declare (imported: `CdPlayerProps<D>` from './types'), as the
   * declaring files write them; null when any part cannot be seen into. Only a prop's kind reads it (a member typed
   * React's node is markup the component renders), so a prop the component destructures from such a type renders as a
   * slot exactly as one declared in the file does.
   */
  heritageMembers?: (type: t.TSType) => ReadonlyMap<string, { type: t.TSType | null }> | null;
  /** Whether such a type names every prop a caller can give: no element's attributes are in it, and nothing unseen. */
  heritageIsClosed?: (type: t.TSType) => boolean;
  /**
   * Such a prop that code outside the markup also reads takes its declared kind too (Svelte: a snippet is a value that
   * code can test, `header !== undefined`). Otherwise it keeps the kind 'value' (Vue: a slot is invisible to that code,
   * so markup for it is passed as a value, VueTemplate.valueSlots).
   */
  heritageNodesReadByCode?: boolean;
  /**
   * M4. A block of several values holding elements, of which the component reads one only, becomes that value's own
   * block (soleMarkupMember). Vue and Svelte draw such a value; Angular's template bank writes the block of several
   * values as it is, so it does not ask for this.
   */
  soleMarkupMembers?: boolean;
  /** Takes a component's props apart where it passes them on whole, the listeners its type declares too (ir/whole-props). */
  propsApart?: 'props' | 'listeners too';
}

export const REACT_HOOKS = new Set([
  'useState', 'useReducer', 'useRef', 'useMemo', 'useCallback', 'useEffect', 'useLayoutEffect', 'useInsertionEffect', 'useId',
  'useContext', 'useImperativeHandle', 'useTransition', 'useDeferredValue', 'useSyncExternalStore', 'useDebugValue',
  'useOptimistic', 'useActionState', 'useFormStatus', 'use', 'useEffectEvent',
]);

/** Framer Motion's element props; everything else on a motion element is an ordinary prop (exported for the targets). */
export const MOTION_PROPS: ReadonlySet<string> = new Set([
  'initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'whileFocus', 'whileInView', 'whileDrag',
  'drag', 'dragConstraints', 'dragElastic', 'dragMomentum', 'dragSnapToOrigin', 'layout', 'layoutId', 'custom', 'inherit',
  'viewport', 'onAnimationStart', 'onAnimationComplete', 'onHoverStart', 'onHoverEnd', 'onTap', 'onTapStart', 'onTapCancel',
  'onDragStart', 'onDragEnd', 'onDrag', 'onUpdate', 'onViewportEnter', 'onViewportLeave', 'transformTemplate',
]);

/** Framer Motion hooks with a counterpart in motion-v (Vue) and motion (Svelte). */
const MOTION_HOOKS = new Set([
  'useMotionValue', 'useSpring', 'useTransform', 'useAnimate', 'useAnimation', 'useAnimationControls', 'useInView', 'useScroll',
  'useReducedMotion', 'useMotionValueEvent', 'useAnimationFrame', 'useMotionTemplate', 'useVelocity', 'useTime', 'useDragControls',
]);

const HTML_ATTRIBUTE_TYPES: Record<string, string> = {
  HTMLAttributes: '', AllHTMLAttributes: '', ButtonHTMLAttributes: 'button', InputHTMLAttributes: 'input', AnchorHTMLAttributes: 'a',
  ImgHTMLAttributes: 'img', TextareaHTMLAttributes: 'textarea', SelectHTMLAttributes: 'select', LabelHTMLAttributes: 'label',
  FormHTMLAttributes: 'form', SVGProps: 'svg', SVGAttributes: 'svg', LucideProps: 'svg', CanvasHTMLAttributes: 'canvas', VideoHTMLAttributes: 'video',
  ComponentProps: '', ComponentPropsWithoutRef: '', ComponentPropsWithRef: '', DetailedHTMLProps: '',
};

const NODE_TYPES = new Set(['ReactNode', 'ReactElement', 'Element', 'ReactChild', 'ReactPortal']);

function isComponentName(name: string): boolean {
  return /^[A-Z]/.test(name);
}

/**
 * Whether a function's parameters are a component's: none, or the props object (and a forwarded ref). A function that
 * takes text or a number first (`const I = (d: string) => <svg>…</svg>`), or more than two values, is a render helper
 * whatever its name's case.
 */
function takesProps(fn: t.Function): boolean {
  if (fn.params.length > 2) return false;
  const first = fn.params[0];
  if (!first) return true;
  const param = t.isAssignmentPattern(first) ? first.left : first;
  const note = 'typeAnnotation' in param && t.isTSTypeAnnotation(param.typeAnnotation) ? param.typeAnnotation.typeAnnotation : null;
  return !(t.isTSStringKeyword(note) || t.isTSNumberKeyword(note) || t.isTSBooleanKeyword(note) || t.isTSBigIntKeyword(note) || t.isTSSymbolKeyword(note) || t.isArrayPattern(param));
}

/**
 * Whether a function with a component's name draws something, or stands in the markup for what it does: it builds
 * elements, or all it gives back is its children, a portal or nothing (`function Shortcuts() { useEffect(…); return null; }`).
 */
export function isDrawn(fn: t.Node): boolean {
  if (containsJSX(fn)) return true;
  if (!t.isFunction(fn) || fn.async || fn.generator) return false;
  const draws = (e: t.Expression): boolean => {
    const x = unwrap(e);
    if (t.isConditionalExpression(x)) return draws(x.consequent) && draws(x.alternate);
    if (t.isLogicalExpression(x)) return draws(x.right);
    if (t.isCallExpression(x)) return /^(?:ReactDOM\.)?createPortal$/.test(calleeText(x.callee));
    return t.isNullLiteral(x) || t.isIdentifier(x, { name: 'children' }) || (t.isMemberExpression(x) && !x.computed && t.isIdentifier(x.property, { name: 'children' }));
  };
  if (!t.isBlockStatement(fn.body)) return draws(fn.body);
  const given: (t.Expression | null | undefined)[] = [];
  let callsHook = false;
  const visit = (n: t.Node): void => {
    if (t.isFunction(n)) return;
    if (t.isReturnStatement(n)) given.push(n.argument);
    if (hookName(n)) callsHook = true;
    for (const key of t.VISITOR_KEYS[n.type] ?? []) for (const child of [childAt(n, key)].flat()) if (t.isNode(child)) visit(child);
  };
  visit(fn.body);
  return given.every((e) => !e || draws(e)) && (callsHook || given.some(Boolean));
}

const calleeText = (callee: t.Node): string => (t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) ? `${calleeText(callee.object)}.${callee.property.name}` : '');

function isHookName(name: string): boolean {
  return /^use[A-Z0-9]/.test(name);
}

export function containsJSX(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) found = true;
  });
  return found;
}

/** Strips parentheses, `as`, `satisfies` and `!` from an expression. */
export function unwrap(e: t.Expression): t.Expression {
  let cur: t.Expression = e;
  for (;;) {
    if (t.isTSAsExpression(cur) || t.isTSSatisfiesExpression(cur) || t.isTSNonNullExpression(cur) || t.isParenthesizedExpression(cur) || t.isTSTypeAssertion(cur)) {
      cur = cur.expression;
    } else return cur;
  }
}

/** `e` with another value inside the types said of it: `useContext(Ctx)!` with `ctx` in it is `ctx!`. */
function within(e: t.Expression, value: t.Expression): t.Expression {
  if (t.isParenthesizedExpression(e)) return within(e.expression, value);
  if (t.isTSNonNullExpression(e)) return t.tsNonNullExpression(within(e.expression, value));
  if (t.isTSAsExpression(e)) return t.tsAsExpression(within(e.expression, value), e.typeAnnotation);
  if (t.isTSSatisfiesExpression(e)) return t.tsSatisfiesExpression(within(e.expression, value), e.typeAnnotation);
  return value;
}

/** Strips only the parentheses around an expression: its `as T`, `satisfies T` and `!` stay (they type the value). */
function asserted(e: t.Expression): t.Expression {
  return t.isParenthesizedExpression(e) ? asserted(e.expression) : e;
}

/** `useState` for `useState(...)` and `React.useState(...)`; null when the call is not a hook. */
function hookName(node: t.Node | null | undefined): string | null {
  if (!t.isCallExpression(node)) return null;
  const callee = node.callee;
  if (t.isIdentifier(callee) && isHookName(callee.name)) return callee.name;
  if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) && isHookName(callee.property.name) && t.isIdentifier(callee.object, { name: 'React' })) {
    return callee.property.name;
  }
  return null;
}

/** The values a file imports from React: named ones by local name (to React's name), and namespaces (`React`). */
export interface ReactImports {
  named: Map<string, string>;
  namespaces: Set<string>;
}

export function reactImports(imports: t.ImportDeclaration[]): ReactImports {
  const out: ReactImports = { named: new Map(), namespaces: new Set() };
  for (const decl of imports) {
    if (decl.source.value !== 'react' || decl.importKind === 'type') continue;
    for (const s of decl.specifiers) {
      if (t.isImportSpecifier(s)) {
        if (s.importKind !== 'type') out.named.set(s.local.name, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);
      } else out.namespaces.add(s.local.name);
    }
  }
  return out;
}

/** The React export a call calls (`createContext(…)`, `React.createContext(…)`), or null. */
function reactCall(node: t.Node | null | undefined, react: ReactImports): string | null {
  if (!t.isCallExpression(node)) return null;
  const callee = node.callee;
  if (t.isIdentifier(callee)) return react.named.get(callee.name) ?? null;
  if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object) && react.namespaces.has(callee.object.name) && t.isIdentifier(callee.property)) return callee.property.name;
  return null;
}

/** `useContext(Ctx)` or `use(Ctx)` reading a context by name: the hook and the name, or null. */
function contextRead(node: t.Node | null | undefined, react: ReactImports): { hook: 'useContext' | 'use'; context: string; call: t.CallExpression } | null {
  const name = reactCall(node, react) ?? (t.isCallExpression(node) && t.isIdentifier(node.callee, { name: 'useContext' }) ? 'useContext' : null);
  if (!t.isCallExpression(node) || (name !== 'useContext' && name !== 'use') || node.arguments.length !== 1) return null;
  const arg = node.arguments[0];
  return arg && t.isIdentifier(arg) ? { hook: name, context: arg.name, call: node } : null;
}

/** Whether an expression reads a context as it is computed (not in a function it makes). */
function readsContext(node: t.Node, react: ReactImports): boolean {
  if (contextRead(node, react)) return true;
  if (t.isFunction(node)) return false;
  return (t.VISITOR_KEYS[node.type] ?? []).some((key) => [Reflect.get(node, key) as unknown].flat().some((child) => t.isNode(child) && readsContext(child, react)));
}

function typeParam(call: t.CallExpression): t.TSType | null {
  return call.typeParameters?.params[0] ?? null;
}

function lineOf(node: t.Node | null | undefined): number | undefined {
  return node?.loc?.start.line;
}

/** The type name a reference points at: `React.ReactNode` and `ReactNode` both give 'ReactNode'. */
export function typeRefName(type: t.TSType | null | undefined): string | null {
  if (!t.isTSTypeReference(type)) return null;
  const name = type.typeName;
  if (t.isIdentifier(name)) return name.name;
  if (t.isTSQualifiedName(name)) return name.right.name;
  return null;
}

export function isNodeType(type: t.TSType | null | undefined): boolean {
  if (!type) return false;
  if (t.isTSUnionType(type)) return type.types.some((m) => isNodeType(m));
  const name = typeRefName(type);
  return !!name && NODE_TYPES.has(name);
}

function docOf(node: t.Node): string | null {
  const comment = node.leadingComments?.filter((c) => c.type === 'CommentBlock' && c.value.startsWith('*')).pop();
  return comment ? `/*${comment.value}*/` : null;
}

interface PropsTypeInfo {
  members: Map<string, { type: t.TSType | null; optional: boolean; doc: string | null }>;
  heritage: t.TSType[];
  extendsHtml: ComponentIR['extendsHtml'];
  typeName: string | null;
  type: t.TSType | null;
}

/** Finds the component's props interface (or inline type) in its own module and reads its members. */
function readPropsType(param: t.Node | undefined, program: t.Program, override: t.TSType | null): PropsTypeInfo {
  const info: PropsTypeInfo = { members: new Map(), heritage: [], extendsHtml: null, typeName: null, type: null };
  const annotation = param && 'typeAnnotation' in param && t.isTSTypeAnnotation(param.typeAnnotation) ? param.typeAnnotation.typeAnnotation : override;
  if (!annotation) return info;
  info.type = annotation;
  const visited = new Set<string>();
  const readMembers = (members: t.TSTypeElement[]): void => {
    for (const m of members) {
      if (t.isTSPropertySignature(m) && (t.isIdentifier(m.key) || t.isStringLiteral(m.key))) {
        const name = t.isIdentifier(m.key) ? m.key.name : m.key.value;
        info.members.set(name, { type: m.typeAnnotation?.typeAnnotation ?? null, optional: !!m.optional, doc: docOf(m) });
      } else if (t.isTSMethodSignature(m) && t.isIdentifier(m.key) && m.kind === 'method') info.members.set(m.key.name, { type: methodType(m), optional: !!m.optional, doc: docOf(m) });
    }
  };
  // Framer's `HTMLMotionProps<'button'>` (imported from a motion package): the element's attributes, and its motion
  // props, which the converted element takes as attributes too
  const motionProps = new Set<string>();
  for (const stmt of program.body) {
    if (!t.isImportDeclaration(stmt) || !MOTION_PACKAGES.has(stmt.source.value)) continue;
    for (const s of stmt.specifiers) if (t.isImportSpecifier(s) && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'HTMLMotionProps') motionProps.add(s.local.name);
  }
  const readHeritage = (name: string | null, args: t.TSTypeParameterInstantiation | null | undefined): boolean => {
    const motionTag = name && motionProps.has(name) ? args?.params[0] : undefined;
    if (motionTag) {
      const tag = t.isTSLiteralType(motionTag) && t.isStringLiteral(motionTag.literal) ? motionTag.literal.value : 'div';
      const react = Object.keys(HTML_ATTRIBUTE_TYPES).find((k) => HTML_ATTRIBUTE_TYPES[k] === tag) ?? 'HTMLAttributes';
      info.extendsHtml = { react, element: tag };
      return true;
    }
    if (!name || !(name in HTML_ATTRIBUTE_TYPES)) return false;
    let element = HTML_ATTRIBUTE_TYPES[name] ?? '';
    const first = args?.params[0];
    if (t.isTSLiteralType(first) && t.isStringLiteral(first.literal)) element = first.literal.value;
    else if (t.isTSTypeReference(first)) {
      const el = typeRefName(first);
      const match = el?.match(/^(?:HTML|SVG)(\w*?)Element$/);
      if (match && !element) element = (match[1] ?? '').toLowerCase() || 'div';
      if (name === 'DetailedHTMLProps') return readHeritage(el, first.typeParameters);
      if (el && !match && /^ComponentProps/.test(name)) {
        info.extendsHtml = { react: 'HTMLAttributes', element: 'div', anyElement: true, anyTag: true };
        return true;
      }
      if (el === 'HTMLElement') {
        info.extendsHtml = { react: name, element: element || 'div', anyElement: true };
        return true;
      }
    }
    info.extendsHtml = { react: name, element: element || 'div' };
    return true;
  };
  const visit = (type: t.TSType): void => {
    if (t.isTSTypeLiteral(type)) readMembers(type.members);
    else if (t.isTSIntersectionType(type)) type.types.forEach(visit);
    else if (t.isTSTypeReference(type)) {
      const name = typeRefName(type);
      if (readHeritage(name, type.typeParameters)) return;
      // `Omit<HTMLMotionProps<'button'>, 'children'>`: the element's attributes, the left-out ones declared again
      const omitted = type.typeParameters?.params[0];
      if (name === 'Omit' && t.isTSTypeReference(omitted) && motionProps.has(typeRefName(omitted) ?? '') && readHeritage(typeRefName(omitted), omitted.typeParameters)) return;
      if (name === 'PropsWithChildren' && type.typeParameters?.params[0]) {
        info.members.set('children', { type: null, optional: true, doc: null });
        visit(type.typeParameters.params[0]);
        return;
      }
      if (!name || visited.has(name)) return;
      visited.add(name);
      if (!info.typeName) info.typeName = name;
      let found = false;
      for (const stmt of program.body) {
        const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
        if (t.isTSInterfaceDeclaration(decl) && decl.id.name === name) {
          found = true;
          for (const h of decl.extends ?? []) {
            const hName = t.isIdentifier(h.expression) ? h.expression.name : t.isTSQualifiedName(h.expression) ? h.expression.right.name : null;
            // with the place it stands at: the types of its members are asked for there
            if (!readHeritage(hName, h.typeParameters) && hName) visit(Object.assign(t.tsTypeReference(t.identifier(hName), h.typeParameters ?? null), { loc: h.loc, start: h.start, end: h.end }));
          }
          readMembers(decl.body.body);
        } else if (t.isTSTypeAliasDeclaration(decl) && decl.id.name === name) {
          found = true;
          visit(decl.typeAnnotation);
        }
      }
      if (!found) info.heritage.push(type);
    }
  };
  visit(annotation);
  return info;
}

function propKind(key: string, type: t.TSType | null): PropDecl['kind'] {
  if (key === 'children') return 'children';
  if (key === 'className') return 'class';
  if (key === 'style') return 'style';
  if (key === 'ref') return 'ref';
  if (/^on[A-Z]/.test(key)) return 'event';
  if (isNodeType(type)) return 'node';
  return 'value';
}

/** The identifiers that are references (reads, writes, calls), not declarations or property keys. */
function isReferenceLike(p: NodePath<t.Identifier>): boolean {
  // names inside TypeScript types (`(error: Error) => void`, `typeof x`) are never value reads
  if (p.findParent((x) => x.isTSType() || x.isTSTypeAnnotation() || x.isTSTypeParameterInstantiation() || x.isTSTypeParameterDeclaration() || x.isTSInterfaceBody())) return false;
  if (t.isReferenced(p.node, p.parent, p.parentPath?.parent ?? undefined)) return true;
  const parent = p.parentPath;
  if (parent?.isAssignmentExpression() && parent.node.left === p.node) return true;
  if (parent?.isUpdateExpression()) return true;
  return false;
}

interface Collected {
  refs: WeakMap<t.Node, string>;
  moduleNames: Set<string>;
  /** binding name → paths referencing it */
  uses: Map<string, NodePath<t.Identifier>[]>;
}

/**
 * The names a switch case or an if branch declares in its own block (`case 'balloon': { const hy = fy + 40; const hx =
 * sideAt(shape, hy); … }`), which lowering makes values of the component: collectReferences sees only the function's own
 * names, so their reads are added once they are declared (branchLocalUses).
 */
const BRANCH_LOCALS = new WeakSet<t.Node>();

/**
 * The reads of the branch values lowering made component values (BRANCH_LOCALS), added to `collected` as reads of the
 * component's names: a value another one reads (`hx` reading `hy`) is then read as the value it became (`hy.value` in
 * Vue's computed), and follows it. Without them the read was the bare name: on Vue a computed added to a number (NaN).
 */
function branchLocalUses(fnPath: NodePath<t.Function>, collected: Collected): void {
  fnPath.traverse({
    Identifier(p) {
      if (!isReferenceLike(p)) return;
      const binding = p.scope.getBinding(p.node.name);
      if (!binding || binding.scope === fnPath.scope || !BRANCH_LOCALS.has(binding.identifier)) return;
      collected.refs.set(p.node, p.node.name);
      const list = collected.uses.get(p.node.name) ?? [];
      if (!list.includes(p)) list.push(p);
      collected.uses.set(p.node.name, list);
    },
  });
}

function collectReferences(fnPath: NodePath<t.Function>, programScope: Scope): Collected {
  const scope = fnPath.scope;
  const refs = new WeakMap<t.Node, string>();
  const moduleNames = new Set<string>();
  const uses = new Map<string, NodePath<t.Identifier>[]>();
  fnPath.traverse({
    Identifier(p) {
      if (!isReferenceLike(p)) return;
      const binding = p.scope.getBinding(p.node.name);
      if (!binding) return;
      if (binding.scope === scope) {
        refs.set(p.node, p.node.name);
        const list = uses.get(p.node.name) ?? [];
        list.push(p);
        uses.set(p.node.name, list);
      } else if (binding.scope === programScope) moduleNames.add(p.node.name);
    },
    JSXIdentifier(p) {
      if (!p.parentPath.isJSXOpeningElement() && !p.parentPath.isJSXClosingElement() && !(p.parentPath.isJSXMemberExpression() && p.parentPath.node.object === p.node)) return;
      const binding = p.scope.getBinding(p.node.name);
      if (binding?.scope === programScope) moduleNames.add(p.node.name);
    },
  });
  return { refs, moduleNames, uses };
}

/** Names a declaration pattern binds. */
export function patternNames(id: t.LVal | t.Node): string[] {
  return Object.keys(t.getBindingIdentifiers(id as t.Node, false));
}

/** Root binding names a statement writes to: `x = ..`, `x.a = ..`, `x[k] = ..`, `x.a.b++`. */
/** An expression that does nothing when evaluated: a name, a literal, `void` of either. */
function effectFree(e: t.Expression): boolean {
  if (t.isIdentifier(e) || t.isLiteral(e) || t.isThisExpression(e)) return !t.isTemplateLiteral(e) || e.expressions.every((x) => t.isExpression(x) && effectFree(x));
  if (t.isUnaryExpression(e) && (e.operator === 'void' || e.operator === '!' || e.operator === 'typeof')) return effectFree(e.argument);
  return false;
}

function writtenRoots(stmt: t.Node): string[] {
  const out = new Set<string>();
  const root = (e: t.Node): string | null => {
    let cur: t.Node = e;
    while (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur)) cur = cur.object;
    return t.isIdentifier(cur) ? cur.name : null;
  };
  t.traverseFast(stmt, (n) => {
    if (t.isAssignmentExpression(n)) {
      const r = root(n.left);
      if (r) out.add(r);
    } else if (t.isUpdateExpression(n)) {
      const r = root(n.argument);
      if (r) out.add(r);
    } else if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.property) && /^(push|unshift|splice|set|add|delete|sort|reverse|fill)$/.test(n.callee.property.name)) {
      const r = root(n.callee.object);
      if (r) out.add(r);
    } else if (t.isUnaryExpression(n, { operator: 'delete' })) {
      // delete rim[key]
      const r = root(n.argument);
      if (r) out.add(r);
    } else if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.object, { name: 'Object' }) && t.isIdentifier(n.callee.property, { name: 'assign' }) && n.arguments[0]) {
      // Object.assign(style, extra)
      const r = root(n.arguments[0]);
      if (r) out.add(r);
    }
  });
  return [...out];
}

/** Names a statement declares inside itself: its own locals, loop variables, catch parameters, parameters of functions in it. */
function declaredWithin(stmt: t.Node): Set<string> {
  const out = new Set<string>();
  t.traverseFast(stmt, (n) => {
    if (t.isVariableDeclarator(n)) for (const name of patternNames(n.id)) out.add(name);
    else if (t.isFunction(n)) {
      for (const p of n.params) for (const name of patternNames(p)) out.add(name);
      if ((t.isFunctionDeclaration(n) || t.isFunctionExpression(n)) && n.id) out.add(n.id.name);
    } else if (t.isCatchClause(n) && n.param) for (const name of patternNames(n.param)) out.add(name);
    else if (t.isClassDeclaration(n) && n.id) out.add(n.id.name);
  });
  return out;
}

/** A call of `console.log` and friends: logging is an effect of rendering, never part of a value. */
function logs(stmt: t.Node): boolean {
  let found = false;
  t.traverseFast(stmt, (n) => {
    if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.object, { name: 'console' })) found = true;
  });
  return found;
}

/**
 * What a render-body statement writes, by the kind of thing written: values the component body declares (`values`),
 * refs (`refs`), other component bindings such as props, state or a hook's result (`others`), and names declared
 * outside the component (`outer`: module variables, globals). Its own locals are none of these.
 */
function statementWrites(stmt: t.Statement, ir: FunctionIR, plainValues: ReadonlySet<string>): { values: string[]; refs: string[]; others: string[]; outer: string[] } {
  const within = declaredWithin(stmt);
  const out = { values: new Set<string>(), refs: new Set<string>(), others: new Set<string>(), outer: new Set<string>() };
  const root = (e: t.Node): t.Identifier | null => {
    let cur: t.Node = e;
    while (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur) || t.isTSNonNullExpression(cur) || t.isParenthesizedExpression(cur)) cur = t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur) ? cur.object : cur.expression;
    return t.isIdentifier(cur) ? cur : null;
  };
  const add = (target: t.Node): void => {
    // a destructuring assignment (`[a, b] = [b, a]`) writes every name in it
    const ids = t.isObjectPattern(target) || t.isArrayPattern(target) ? Object.values(t.getBindingIdentifiers(target, false)).flat() : [root(target)];
    for (const id of ids) {
      if (!id) continue;
      // names inside an assignment pattern are not references the collector mapped: they are the component's when it declares them
      const name = ir.refs.get(id) ?? (!within.has(id.name) && ir.bindings.has(id.name) ? id.name : undefined);
      if (!name) {
        if (!within.has(id.name)) out.outer.add(id.name);
        continue;
      }
      const kind = ir.bindings.get(name)?.kind;
      if (kind === 'ref') out.refs.add(name);
      else if (kind === 'derived' && plainValues.has(name)) out.values.add(name);
      else out.others.add(name);
    }
  };
  t.traverseFast(stmt, (n) => {
    if (t.isAssignmentExpression(n)) add(n.left);
    else if (t.isUpdateExpression(n)) add(n.argument);
    else if (t.isUnaryExpression(n, { operator: 'delete' })) add(n.argument);
    else if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.property) && /^(push|pop|shift|unshift|splice|set|add|delete|clear|sort|reverse|fill|copyWithin)$/.test(n.callee.property.name)) add(n.callee.object);
    else if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.object, { name: 'Object' }) && t.isIdentifier(n.callee.property, { name: 'assign' }) && n.arguments[0]) add(n.arguments[0]);
    else if (t.isForOfStatement(n) || t.isForInStatement(n)) {
      // `for (x of list)` with no declaration assigns x
      if (!t.isVariableDeclaration(n.left)) add(n.left);
    }
  });
  return { values: [...out.values], refs: [...out.refs], others: [...out.others], outer: [...out.outer] };
}

/** `undefined` standing in for a declaration's missing initializer (`let label: string;`), to be written as none. */
const NO_INIT = new WeakSet<t.Expression>();

/** The declaration a derived item came from, as a statement (`let label: string;` keeps having no initializer). */
function declarationOf(item: Extract<ScriptItem, { kind: 'derived' }>): t.VariableDeclaration {
  return t.variableDeclaration(item.declKind === 'const' ? 'const' : 'let', [t.variableDeclarator(t.cloneNode(item.id), NO_INIT.has(item.init) ? null : item.init)]);
}

/** A name for the object one block of statements computes several values into: `offsetsAndPast`, `aBAndC`. */
function blockObjectName(members: string[]): string {
  const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
  const [first, ...rest] = members;
  if (!first) return 'values';
  if (!rest.length) return first;
  const last = rest.pop() ?? '';
  return `${first}${rest.map(cap).join('')}And${cap(last)}`;
}

interface TemplateCtx {
  ir: FunctionIR & { props?: PropDecl[] };
  moduleJsx: ModuleJsx | null;
  /** values built imperatively out of elements (`items.push(<li/>)`): not convertible */
  jsxValues: Set<string>;
  /** arrays filled with one element per entry, now filled with the values each reads: the element renders per entry */
  markupLists: Map<string, t.ArrowFunctionExpression>;
  /** render helpers written as fragments (null: the helper has no fragment form); null outside components */
  fragments: Map<string, FragmentDef | null> | null;
  /** the fragments being lowered, outermost first (a call of one of them is recursive) */
  fragmentStack: string[];
  /** names the enclosing loop rows and render helpers declare (outermost first), by the identifier that declares each */
  rows: Map<string, t.Identifier>[];
  motionNames: Set<string>;
  presenceNames: Set<string>;
  /** Framer's wrappers that only coordinate (LayoutGroup, MotionConfig, LazyMotion): written as their children */
  wrapperNames?: Set<string>;
  jsxLocals: Map<string, t.Expression>;
  renderFns: Map<string, t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>;
  /** for each component render helper, the item it followed in the body (KeptMarkup.after, once a read of it is kept) */
  renderFnAfter?: Map<string, ScriptItem | null>;
  propsObject: string | null;
  diag: (code: string, severity: Diagnostic['severity'], message: string, node?: t.Node | null) => void;
  depth: number;
  /** markup a prop's data holds in a component's markup, named (ComponentIR.markupValues); absent where there is no component */
  markupValues?: MarkupValue[];
  /** what the file imports from React (to tell its `use` and `createContext` apart from other functions) */
  react: ReactImports;
  /** markup a hook the component calls returned as one of its values (HookMarkup), written where it is rendered */
  hookMarkup?: (hook: string, member: string) => HookMarkup | null;
  /** imports a name an exported hook's markup reads into the component's file (see markupImportOf) */
  importInto?: (i: HookMarkupImport) => void;
  /** the tests this place stands behind, outermost first: whether each held or failed (see wholeList) */
  guards?: readonly { test: t.Expression; held: boolean }[];
}

/** Lowers what stands behind a test. */
function behind<T>(ctx: TemplateCtx, guards: readonly { test: t.Expression; held: boolean }[], lower: () => T): T {
  const before = ctx.guards;
  ctx.guards = [...(before ?? []), ...guards];
  try {
    return lower();
  } finally {
    ctx.guards = before;
  }
}

/**
 * `{ctl.input}` where `ctl` holds a hook's result and the hook returned that member as markup (moved out of it, see
 * moveMarkupMembers): the markup itself, each value it read from the hook read from `ctl` under its key.
 */
function movedMarkup(expr: t.Expression, ctx: TemplateCtx): t.Expression | null {
  if (!ctx.hookMarkup) return null;
  // `{defs}`: a local destructured from the hook's result (`const { defs } = useGlass()`), or a name holding its whole
  // value when that was markup (`const defs = useGlassDefs()`)
  if (t.isIdentifier(expr)) {
    const name = ctx.ir.refs.get(expr);
    const binding = name ? ctx.ir.bindings.get(name) : undefined;
    if (!name || binding?.kind !== 'hook' || !binding.fromHook || !binding.hookMarkup) return null;
    const moved = ctx.hookMarkup(binding.fromHook, binding.hookMarkup.member);
    if (!moved) return null;
    const locals = binding.hookMarkup.locals;
    return writeMovedMarkup(moved, ctx, (key) => {
      if (locals) {
        const local = locals.get(key);
        if (!local) return null;
        const id = t.identifier(local);
        ctx.ir.refs.set(id, local);
        return id;
      }
      const object = t.identifier(name);
      ctx.ir.refs.set(object, name);
      return t.memberExpression(object, t.identifier(key));
    });
  }
  if (!t.isMemberExpression(expr) || expr.computed || !t.isIdentifier(expr.object) || !t.isIdentifier(expr.property)) return null;
  const holder = ctx.ir.refs.get(expr.object);
  const objectName = expr.object.name;
  const binding = holder ? ctx.ir.bindings.get(holder) : undefined;
  if (!holder || binding?.kind !== 'hook' || !binding.fromHook) return null;
  const moved = ctx.hookMarkup(binding.fromHook, expr.property.name);
  if (!moved || moved.member === HOOK_VALUE_MARKUP) return null;
  return writeMovedMarkup(moved, ctx, (key) => {
    const object = t.identifier(objectName);
    ctx.ir.refs.set(object, holder);
    return t.memberExpression(object, t.identifier(key));
  });
}

/** The markup a hook returned (HookMarkup), copied where a component renders it, each value it read from the hook read through `read(key)`. */
function writeMovedMarkup(moved: HookMarkup, ctx: TemplateCtx, read: (key: string) => t.Expression | null): t.Expression | null {
  // the names of the hook's module it reads are the component's own reads now (Vue's component files import them);
  // an exported hook's, of another file, are imported into this one
  for (const n of moved.moduleReads ?? []) ctx.ir.moduleNames.add(n);
  for (const i of moved.imports ?? []) ctx.importInto?.(i);
  const copy = t.cloneNode(moved.expr, true);
  const inside = new Set<string>();
  t.traverseFast(copy, (n) => {
    if (t.isFunction(n)) for (const q of n.params) for (const nm of Object.keys(t.getBindingIdentifiers(q, false))) inside.add(nm);
  });
  const out = transform(copy, (n, parent) => {
    if (!t.isIdentifier(n) || inside.has(n.name)) return null;
    if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
    if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) return null;
    const key = moved.reads.get(n.name);
    if (!key) return null;
    return read(key);
  });
  return t.isExpression(out) ? out : null;
}

function propByLocal(ctx: TemplateCtx, name: string): PropDecl | undefined {
  return ctx.ir.props?.find((p) => p.local === name);
}

function isEmptyChild(e: t.Node): boolean {
  return t.isNullLiteral(e) || t.isBooleanLiteral(e) || t.isIdentifier(e, { name: 'undefined' }) || t.isJSXEmptyExpression(e) || (t.isArrayExpression(e) && !e.elements.length);
}

/** `createPortal(…)` or `ReactDOM.createPortal(…)`. */
function isPortalCall(call: t.CallExpression): boolean {
  const callee = call.callee;
  return t.isIdentifier(callee, { name: 'createPortal' }) || (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property, { name: 'createPortal' }));
}

/** An expression whose value is a boolean or a string by its form alone (a comparison, `!x`, a literal), never a number. */
function neverNumber(e: t.Expression): boolean {
  const x = unwrap(e);
  if (t.isBooleanLiteral(x) || t.isStringLiteral(x) || t.isTemplateLiteral(x) || t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' })) return true;
  if (t.isUnaryExpression(x)) return x.operator === '!' || x.operator === 'typeof' || x.operator === 'delete';
  if (t.isBinaryExpression(x)) return /^(==|!=|===|!==|<|>|<=|>=|instanceof|in)$/.test(x.operator);
  if (t.isCallExpression(x) && t.isIdentifier(x.callee) && (x.callee.name === 'Boolean' || x.callee.name === 'String')) return true;
  if (t.isLogicalExpression(x)) return x.operator !== '??' ? neverNumber(x.left) && neverNumber(x.right) : false;
  if (t.isConditionalExpression(x)) return neverNumber(x.consequent) && neverNumber(x.alternate);
  return t.isJSXElement(x) || t.isJSXFragment(x) || t.isArrowFunctionExpression(x) || t.isFunctionExpression(x) || t.isObjectExpression(x) || t.isArrayExpression(x);
}

/**
 * `src?.map(fn)` or `a?.b.map(fn)`: the source of a `.map` reached through an optional chain, when it is a plain read
 * (names and non-computed or literal-keyed members, no call), so testing it and then looping over it reads the same value.
 */
function optionalMapSource(expr: t.Expression): { source: t.Expression; fn: t.ArrowFunctionExpression | t.FunctionExpression } | null {
  if (!t.isOptionalCallExpression(expr) || expr.optional || expr.arguments.length !== 1) return null;
  const fn = expr.arguments[0];
  if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn))) return null;
  const callee = expr.callee;
  if (!(t.isOptionalMemberExpression(callee) || t.isMemberExpression(callee)) || callee.computed || !t.isIdentifier(callee.property, { name: 'map' })) return null;
  const source = callee.object;
  let cur: t.Expression = source;
  while (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur)) {
    if (cur.computed && !(t.isStringLiteral(cur.property) || t.isNumericLiteral(cur.property))) return null;
    cur = cur.object;
  }
  return t.isIdentifier(cur) || t.isThisExpression(cur) ? { source, fn } : null;
}

/**
 * A `.flatMap` callback as a `.map` callback whose row renders, in order, the items of the array it returns: each
 * returned array literal becomes a fragment of its items (`[]` renders nothing), a choice of arrays a choice of
 * fragments, a returned element or nested `.map` stays as it is. Null when a return is anything else (an array held in a
 * name, a spread), or an array holds a component or an element whose key is not the row's index: the row has no key of
 * its own, so only elements that hold no state, told apart by position, keep React's identity.
 */
function flatMapRows(fn: t.ArrowFunctionExpression | t.FunctionExpression): t.ArrowFunctionExpression | t.FunctionExpression | null {
  const index = t.isIdentifier(fn.params[1]) ? fn.params[1].name : null;
  const rowItem = (e: t.Expression): t.JSXElement | t.JSXFragment | t.JSXExpressionContainer | null => {
    if (t.isJSXFragment(e)) return e;
    if (t.isJSXElement(e)) {
      const name = e.openingElement.name;
      if (!t.isJSXIdentifier(name) || isComponentName(name.name)) return null;
      const key = e.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' }));
      const value = key && t.isJSXExpressionContainer(key.value) ? key.value.expression : null;
      if (key && !(index && t.isIdentifier(value, { name: index }))) return null;
      const copy = t.cloneNode(e, true);
      copy.openingElement.attributes = copy.openingElement.attributes.filter((a) => a !== key && !(t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' })));
      return copy;
    }
    return t.jsxExpressionContainer(e);
  };
  const convert = (e: t.Expression): t.Expression | null => {
    const x = unwrap(e);
    if (t.isArrayExpression(x)) {
      if (!x.elements.length) return t.nullLiteral();
      const items: (t.JSXElement | t.JSXFragment | t.JSXExpressionContainer)[] = [];
      for (const el of x.elements) {
        const item = el && t.isExpression(el) ? rowItem(el) : null;
        if (!item) return null;
        items.push(item);
      }
      return t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), items);
    }
    if (t.isConditionalExpression(x)) {
      const a = convert(x.consequent);
      const b = convert(x.alternate);
      return a && b ? t.conditionalExpression(x.test, a, b) : null;
    }
    if (t.isLogicalExpression(x) && x.operator === '&&') {
      const right = convert(x.right);
      return right ? t.logicalExpression('&&', x.left, right) : null;
    }
    if (isEmptyChild(x) || t.isJSXElement(x) || t.isJSXFragment(x)) return x;
    if (t.isCallExpression(x) && t.isMemberExpression(x.callee) && t.isIdentifier(x.callee.property, { name: 'map' })) return x;
    return null;
  };
  const copy = t.cloneNode(fn, true);
  if (t.isExpression(copy.body)) {
    const body = convert(copy.body);
    if (!body) return null;
    copy.body = body;
    return copy;
  }
  // the returns of the callback itself (not of functions inside it)
  let ok = true;
  const visit = (n: t.Node): void => {
    if (t.isFunction(n)) return;
    if (t.isReturnStatement(n)) {
      const value = n.argument ? convert(n.argument) : t.nullLiteral();
      if (value) n.argument = value;
      else ok = false;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      if (Array.isArray(v)) for (const c of v) if (t.isNode(c)) visit(c);
      if (t.isNode(v)) visit(v);
    }
  };
  for (const s of copy.body.body) visit(s);
  return ok ? copy : null;
}

/**
 * Whether a choice may come out as markup the component was given (`children ?? 'nobody'`, `label || children`): a slot
 * is no value to choose, so the choice is written as branches. Children or a prop typed as text are values.
 */
function showsWhatIsGiven(e: t.Expression, ctx: TemplateCtx): boolean {
  const x = unwrap(e);
  if (t.isLogicalExpression(x)) return (x.operator !== '&&' && showsWhatIsGiven(x.left, ctx)) || showsWhatIsGiven(x.right, ctx);
  if (t.isConditionalExpression(x)) return showsWhatIsGiven(x.consequent, ctx) || showsWhatIsGiven(x.alternate, ctx);
  const member = t.isMemberExpression(x) && !x.computed && ctx.propsObject && t.isIdentifier(x.object, { name: ctx.propsObject }) && t.isIdentifier(x.property) ? x.property.name : null;
  if (!member && (!t.isIdentifier(x) || ctx.jsxLocals.has(x.name) || ctx.rows.some((r) => r.has(x.name)))) return false;
  const prop = member ? ctx.ir.props?.find((p) => p.key === member) : propByLocal(ctx, (x as t.Identifier).name);
  if (member === 'children' && !prop) return true;
  if (prop?.kind !== 'children' && prop?.kind !== 'node') return false;
  const { type } = prop;
  const text = (y: t.TSType): boolean => t.isTSStringKeyword(y) || t.isTSNumberKeyword(y) || t.isTSUndefinedKeyword(y) || t.isTSNullKeyword(y) || (t.isTSLiteralType(y) && !t.isUnaryExpression(y.literal)) || (t.isTSArrayType(y) && text(y.elementType)) || (t.isTSParenthesizedType(y) && text(y.typeAnnotation)) || (t.isTSUnionType(y) && y.types.every(text));
  return !type || !text(type);
}

/** Whether a list written out holds markup, and whatever it takes in from another list (`...rows`) is markup too. */
function holdsList(list: t.ArrayExpression, ctx: TemplateCtx): boolean {
  const taken = (e: t.Expression): boolean => {
    const x = unwrap(e);
    if (t.isArrayExpression(x)) return !x.elements.length || holdsList(x, ctx);
    if (t.isConditionalExpression(x)) return taken(x.consequent) && taken(x.alternate);
    if (t.isIdentifier(x)) {
      const local = ctx.jsxLocals.get(x.name);
      return ctx.markupLists.has(x.name) || (!!local && taken(local));
    }
    return t.isCallExpression(x) && t.isMemberExpression(x.callee) && t.isIdentifier(x.callee.property, { name: 'map' }) && containsJSX(x);
  };
  return list.elements.every((item) => (t.isSpreadElement(item) ? taken(item.argument) : t.isExpression(item))) && list.elements.some((item) => t.isSpreadElement(item) || (t.isExpression(item) && holdsMarkup(item, ctx)));
}

function lowerChild(e: t.Expression, ctx: TemplateCtx): TNode[] {
  const expr = unwrap(e);
  if (isEmptyChild(expr)) return [];
  // markup a hook returned, rendered here: written here (see moveMarkupMembers)
  const moved = movedMarkup(expr, ctx);
  if (moved) return lowerChild(moved, ctx);
  if (t.isJSXElement(expr) || t.isJSXFragment(expr)) return [lowerJSX(expr, ctx)];
  if (t.isStringLiteral(expr)) return expr.value ? [{ type: 'text', value: expr.value }] : [];
  if (t.isLogicalExpression(expr) && expr.operator === '&&') {
    // React renders a falsy left side that is a number (`0`, `NaN`): ir/falsy settles it with the left side's type
    const rendersFalsy = !neverNumber(expr.left) && !holdsMarkup(expr.left, ctx);
    return [{ type: 'if', branches: [{ test: expr.left, children: behind(ctx, [{ test: expr.left, held: true }], () => lowerChild(expr.right, ctx)) }], ...(rendersFalsy ? { rendersFalsy } : {}) }];
  }
  // `line || undefined`: the empty side renders what the left side's falsy value would (nothing)
  if (t.isLogicalExpression(expr) && (expr.operator === '||' || expr.operator === '??') && isEmptyChild(unwrap(expr.right))) {
    // (but for a 0 or NaN, which `||` leaves out and which shows by itself: ir/falsy settles it with the left side's type)
    if (expr.operator === '??' || neverNumber(expr.left) || holdsMarkup(expr.left, ctx)) return lowerChild(expr.left, ctx);
    return [{ type: 'if', branches: [{ test: expr.left, children: lowerChild(t.cloneNode(expr.left), ctx) }], dropsFalsy: true }];
  }
  if (t.isLogicalExpression(expr) && (expr.operator === '||' || expr.operator === '??') && (holdsMarkup(expr.right, ctx) || showsWhatIsGiven(expr, ctx))) {
    const test = expr.operator === '??' ? t.binaryExpression('!=', expr.left, t.nullLiteral()) : expr.left;
    return [{ type: 'if', branches: [{ test, children: lowerChild(t.cloneNode(expr.left), ctx) }, { test: null, children: lowerChild(expr.right, ctx) }] }];
  }
  if (t.isConditionalExpression(expr)) {
    const branches: { test: t.Expression | null; children: TNode[] }[] = [];
    const failed: { test: t.Expression; held: boolean }[] = [];
    let cur: t.Expression = expr;
    while (t.isConditionalExpression(cur)) {
      const { test, consequent } = cur;
      branches.push({ test, children: behind(ctx, [...failed, { test, held: true }], () => lowerChild(consequent, ctx)) });
      failed.push({ test, held: false });
      cur = unwrap(cur.alternate);
    }
    const otherwise = cur;
    const last = behind(ctx, failed, () => lowerChild(otherwise, ctx));
    // an else arm that is itself a choice (`a ? x : list?.map(…)`) continues the chain (`v-else-if`, `{:else if}`)
    const only = last.length === 1 ? last[0] : undefined;
    if (only?.type === 'if' && !only.rendersFalsy) branches.push(...only.branches);
    else if (last.length) branches.push({ test: null, children: last });
    const leavesNothing = !last.length && (t.isNullLiteral(otherwise) || t.isIdentifier(otherwise, { name: 'undefined' }));
    return [{ type: 'if', branches, ...(leavesNothing ? { leavesNothing: true as const } : {}) }];
  }
  if (t.isCallExpression(expr) && t.isMemberExpression(expr.callee) && t.isIdentifier(expr.callee.property, { name: 'map' }) && (t.isArrowFunctionExpression(expr.arguments[0]) || t.isFunctionExpression(expr.arguments[0]))) {
    return [lowerMap(expr.callee.object as t.Expression, expr.arguments[0], ctx)];
  }
  // `parts.flatMap((part, i) => (i ? [<strong>{x}</strong>, part] : [part]))`: the loop, each row rendering its array's
  // items in order (or the list a nested `.map` makes)
  if (t.isCallExpression(expr) && t.isMemberExpression(expr.callee) && !expr.callee.computed && t.isIdentifier(expr.callee.property, { name: 'flatMap' }) && expr.arguments.length === 1 && t.isExpression(expr.callee.object)) {
    const fn = expr.arguments[0];
    const rows = t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn) ? flatMapRows(fn) : null;
    if (rows) return [lowerMap(expr.callee.object, rows, ctx)];
    if (containsJSX(expr)) {
      const reason = 'A .flatMap whose rows return components, elements keyed by the item, or arrays held in names has no template loop form (a template row is one block with one key). Not converted: return one element per item with .map (its key on that element).';
      ctx.diag('jsx-in-expression', 'error', reason, expr);
      return [keptExpression(reason, expr, ctx)];
    }
  }
  // `list?.map((x) => <el/>)` (or `a?.b.map(…)`): the loop where its source holds a value, nothing where it is nullish.
  // The source is read twice (the test, then the loop), so only a plain read of names and members qualifies.
  const optionalMap = optionalMapSource(expr);
  if (optionalMap) {
    const test = t.binaryExpression('!=', t.cloneNode(optionalMap.source, true), t.nullLiteral());
    return [{ type: 'if', branches: [{ test, children: [behind(ctx, [{ test, held: true }], () => lowerMap(optionalMap.source, optionalMap.fn, ctx))] }] }];
  }
  // Array.from(source, (item, i) => <el/>): the same loop, written without .map
  if (t.isCallExpression(expr) && t.isMemberExpression(expr.callee) && t.isIdentifier(expr.callee.object, { name: 'Array' }) && t.isIdentifier(expr.callee.property, { name: 'from' }) && expr.arguments.length === 2 && t.isExpression(expr.arguments[0]) && (t.isArrowFunctionExpression(expr.arguments[1]) || t.isFunctionExpression(expr.arguments[1]))) {
    return [lowerMap(t.callExpression(t.memberExpression(t.identifier('Array'), t.identifier('from')), [expr.arguments[0]]), expr.arguments[1], ctx)];
  }
  const list = t.isIdentifier(expr) ? ctx.markupLists.get(expr.name) : undefined;
  if (t.isIdentifier(expr) && list) return [lowerMap(t.identifier(expr.name), t.cloneNode(list, true), ctx)];
  if (t.isIdentifier(expr) && ctx.jsxValues.has(expr.name)) {
    return [{ type: 'unconverted', reason: `"${expr.name}" is built imperatively out of elements (pushed into an array or assigned in statements).`, value: expr.name }];
  }
  // a render prop called where its markup goes (`{actions(chosen)}`, `{props.renderItem?.(item)}`)
  if ((t.isCallExpression(expr) || t.isOptionalCallExpression(expr)) && expr.arguments.every((a): a is t.Expression => t.isExpression(a))) {
    const callee = t.isExpression(expr.callee) ? unwrap(expr.callee) : null;
    const shadowed = (n: string): boolean => ctx.rows.some((r) => r.has(n)) || ctx.jsxLocals.has(n);
    const member = (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && ctx.propsObject && t.isIdentifier(callee.object, { name: ctx.propsObject }) ? callee.property : null;
    const prop = t.isIdentifier(callee) && !shadowed(callee.name) ? propByLocal(ctx, callee.name) : t.isIdentifier(member) ? ctx.ir.props?.find((p) => p.key === member.name) : undefined;
    if (prop && renderSignature(prop.type)) return [renderPropCall(prop, expr.arguments.filter((a): a is t.Expression => t.isExpression(a)), ctx)];
  }
  // module-level markup: `{CLOCK}`, `{ICON.play}`, `{ICON[name]}` (unless a component binding shadows the name)
  const mj = ctx.moduleJsx;
  if (mj && ctx.depth < 8) {
    const shadowed = (n: string): boolean => ctx.ir.bindings.has(n) || ctx.jsxLocals.has(n);
    let inlined: t.Expression | null = null;
    if (t.isIdentifier(expr) && !shadowed(expr.name)) inlined = mj.constants.get(expr.name) ?? null;
    if ((t.isMemberExpression(expr) || t.isOptionalMemberExpression(expr)) && t.isIdentifier(expr.object) && !shadowed(expr.object.name)) {
      const map = mj.maps.get(expr.object.name);
      if (map && !expr.computed && t.isIdentifier(expr.property)) inlined = map.get(expr.property.name) ?? t.nullLiteral();
      else if (map && expr.computed && t.isStringLiteral(expr.property)) inlined = map.get(expr.property.value) ?? t.nullLiteral();
      else if (map && expr.computed && t.isExpression(expr.property)) {
        // a dynamic key picks one entry: one branch per key (an array's by position, its length a number)
        const length = mj.lists?.get(expr.object.name);
        const list = expr.object.name;
        const key = length === undefined ? expr.property : (substituteLength(t.cloneNode(expr.property, true), list, length) ?? expr.property);
        const branches = [...map.entries()].map(([k, v]) => ({ test: t.binaryExpression('===', t.cloneNode(key, true), length === undefined ? t.stringLiteral(k) : t.numericLiteral(Number(k))) as t.Expression | null, children: inlineModuleJsx(v, ctx) }));
        const pick: TNode = { type: 'if', branches };
        // an entry the key's type cannot name is left out once types are known (ir/picked-keys)
        if (length === undefined) markPickedKey(pick, expr.property);
        return [pick];
      }
    }
    if (inlined) return inlineModuleJsx(inlined, ctx);
  }
  if (t.isIdentifier(expr)) {
    const local = ctx.jsxLocals.get(expr.name);
    if (local && ctx.depth < 8) {
      ctx.depth++;
      // M4: copyOfLocal is t.cloneNode, remembering the source of each node for a kept expression
      const out = lowerChild(copyOfLocal(local), ctx);
      ctx.depth--;
      return out;
    }
    const prop = propByLocal(ctx, expr.name);
    if (prop?.kind === 'children') return [{ type: 'slot', name: 'default', prop: prop.local, fallback: prop.defaultValue ? lowerChild(t.cloneNode(prop.defaultValue, true), ctx) : [] }];
    if (prop?.kind === 'node') return [{ type: 'slot', name: prop.key, prop: prop.local, fallback: prop.templateDefault ? lowerChild(t.cloneNode(prop.templateDefault, true), ctx) : [] }];
  }
  if (t.isMemberExpression(expr) && ctx.propsObject && t.isIdentifier(expr.object, { name: ctx.propsObject }) && t.isIdentifier(expr.property, { name: 'children' }) && !expr.computed) {
    return [{ type: 'slot', name: 'default', prop: 'children', fallback: [] }];
  }
  if (t.isCallExpression(expr) && t.isIdentifier(expr.callee) && ctx.renderFns.has(expr.callee.name) && ctx.depth < 8) {
    // a pick of module markup (picksModuleMarkup) reads its component's names: written under a row that declares one of
    // them again, it would read the row's; said, never written so
    const fn = ctx.renderFns.get(expr.callee.name);
    if (fn && !containsJSX(fn) && !t.isFunctionDeclaration(fn)) {
      const params = new Set(fn.params.flatMap((p) => (t.isIdentifier(p) ? [p.name] : [])));
      const hidden = [...freeReads(fn.body)].filter((n) => !params.has(n) && ctx.rows.some((r) => r.has(n)));
      if (hidden.length) {
        const reason = `${expr.callee.name} picks module markup reading ${hidden.join(', ')}, which a loop row here declares again: not written in place.`;
        ctx.diag('module-jsx', 'error', reason, expr);
        return [keptExpression(reason, expr, ctx)];
      }
    }
    const inlined = inlineRenderCall(expr, ctx);
    if (inlined) {
      ctx.depth++;
      const out = lowerChild(inlined, ctx);
      ctx.depth--;
      return out;
    }
    const render = fragmentCall(expr, ctx);
    if (render) return [render];
  }
  // createPortal(children, container): the children render under the container, owned by this component
  if (t.isCallExpression(expr) && isPortalCall(expr)) {
    const [content, container] = expr.arguments;
    if (content && container && t.isExpression(content) && t.isExpression(container)) {
      const portal: ElementNode = { type: 'element', tag: 'portal', component: false, motion: null, attrs: [], children: lowerChild(content, ctx), portal: container };
      return [portal];
    }
  }
  // `[<dt key="name" />, note && <dd key="note" />, ...rows.map(…)]`: the items of the list, one after another
  if (t.isArrayExpression(expr) && holdsList(expr, ctx)) return expr.elements.flatMap((item) => (t.isSpreadElement(item) ? lowerChild(item.argument, ctx) : t.isExpression(item) ? lowerChild(item, ctx) : []));
  if (containsJSX(expr)) {
    const reason = 'JSX inside an expression the compiler cannot turn into a template (a value holding elements, a render callback or similar).';
    ctx.diag('jsx-in-expression', 'error', reason, expr);
    return [keptExpression(reason, expr, ctx)];
  }
  return [{ type: 'expr', expr }];
}

/** The names a component's markup arguments took (MarkupArg.name), so each is held under its own. */
const markupArgNames = new WeakMap<object, Set<string>>();

/**
 * A render prop called where its markup goes (`{part(root)}`). An argument that is an element the component built, a
 * markup local (`const root = <div>…</div>`) or an element written in place, is lowered here as the component's own
 * markup (with its state, refs and children) and passed as a value of an element (MarkupArg): its markup is the slot's
 * fallback node at the same position as its entry in `markup`, and the argument names it.
 */
function renderPropCall(prop: PropDecl, args: t.Expression[], ctx: TemplateCtx): TNode {
  const fallback: TNode[] = [];
  const markup: MarkupArg[] = [];
  const taken = markupArgNames.get(ctx.ir) ?? new Set<string>();
  markupArgNames.set(ctx.ir, taken);
  const free = (base: string): string => {
    const used = (n: string): boolean =>
      taken.has(n) || ctx.ir.bindings.has(n) || !!ctx.ir.props?.some((p) => p.local === n || p.key === n) || ctx.ir.moduleNames.has(n) || ctx.renderFns.has(n) || (n !== base && ctx.jsxLocals.has(n)) || ctx.rows.some((r) => r.has(n));
    let name = base;
    for (let i = 2; used(name); i++) name = `${base}${i}`;
    taken.add(name);
    return name;
  };
  const out = args.map((arg, index) => {
    const x = unwrap(arg);
    const named = t.isIdentifier(x) && !ctx.ir.bindings.has(x.name) && !ctx.rows.some((r) => r.has(x.name)) ? ctx.jsxLocals.get(x.name) : undefined;
    const written = t.isJSXElement(x) || t.isJSXFragment(x) ? x : undefined;
    const source = named ?? written;
    if (!source || ctx.depth >= 8) return arg;
    ctx.depth++;
    const nodes = lowerChild(named ? copyOfLocal(named) : cloneWithRefs(source, ctx.ir), ctx);
    ctx.depth--;
    const name = free(t.isIdentifier(x) ? x.name : 'markup');
    markup.push({ index, name });
    fallback.push(nodes.length === 1 && nodes[0] ? nodes[0] : { type: 'fragment', children: nodes });
    return t.identifier(name);
  });
  return { type: 'slot', name: slotName(prop.key), prop: prop.local, fallback, args: out, ...(markup.length ? { markup } : {}) };
}

/**
 * An unconverted node for markup the template has no form for: the expression React renders there and the error just
 * reported for it are kept on the function (KeptMarkup `expression`), named by an id made of the function's name and
 * the expression's place in the source, so a private component's node inlined into another component finds nothing.
 */
/** M4. Each node of a local's value copied where the template reads it, to the source node it copies. */
const inlinedCopies = new WeakMap<t.Node, t.Expression>();

/** M4. A copy of a local's value whose nodes remember the source's (inlinedCopies): t.cloneNode, the same copy. */
function copyOfLocal(local: t.Expression): t.Expression {
  const copy = t.cloneNode(local, true);
  const pair = (a: t.Node, b: t.Node): void => {
    if (t.isExpression(b)) inlinedCopies.set(a, b);
    for (const key of t.VISITOR_KEYS[a.type] ?? []) {
      const x: unknown = Reflect.get(a, key);
      const y: unknown = Reflect.get(b, key);
      if (Array.isArray(x) && Array.isArray(y)) x.forEach((c: unknown, i) => t.isNode(c) && t.isNode(y[i]) && pair(c, y[i]));
      else if (t.isNode(x) && t.isNode(y)) pair(x, y);
    }
  };
  pair(copy, local);
  return copy;
}

function keptExpression(reason: string, expr: t.Expression, ctx: TemplateCtx): TNode {
  const diagnostic = ctx.ir.diagnostics[ctx.ir.diagnostics.length - 1];
  // M4: a local's value written where it is read (`{row}` for `const row = TAGS.reduce(…)`) is a copy, without the
  // offset and the component's references: the expression kept is the source's own
  const source = inlinedCopies.get(expr) ?? expr;
  if (!diagnostic || source.start === null || source.start === undefined) return { type: 'unconverted', reason };
  const id = `${ctx.ir.name}@${source.start}`;
  (ctx.ir.keptMarkup ??= []).push({ kind: 'expression', id, expr: source, reactive: false, diagnostic });
  return { type: 'unconverted', reason, kept: id };
}

/**
 * When a prop value that may hold markup is there, as the receiving component's test of the prop sees it: true
 * (always), false (never: null, undefined, false) or the expression that decides it (`ink` for `ink ? <D/> : undefined`).
 * Markup is always there; any other value is there when it is truthy.
 */
function markupPresence(e: t.Expression, ctx: TemplateCtx, depth: number): t.Expression | boolean {
  const x = unwrap(e);
  if (isEmptyChild(x)) return false;
  if (t.isJSXElement(x) || t.isJSXFragment(x) || depth > 8) return true;
  const copy = (n: t.Expression): t.Expression => cloneWithRefs(n, ctx.ir);
  const not = (n: t.Expression): t.Expression => t.unaryExpression('!', t.isIdentifier(n) || t.isMemberExpression(n) || t.isCallExpression(n) ? n : t.parenthesizedExpression(n));
  if (t.isConditionalExpression(x)) {
    const a = markupPresence(x.consequent, ctx, depth + 1);
    const b = markupPresence(x.alternate, ctx, depth + 1);
    if (a === b && typeof a === 'boolean') return a;
    if (a === true && b === false) return copy(x.test);
    if (a === false && b === true) return not(copy(x.test));
    // `onCard ? <A/> : device ? line : undefined` is there when `onCard || (device && line)`
    if (a === true && typeof b !== 'boolean') return t.logicalExpression('||', copy(x.test), b);
    if (b === false && typeof a !== 'boolean') return t.logicalExpression('&&', copy(x.test), a);
    const lit = (v: t.Expression | boolean): t.Expression => (typeof v === 'boolean' ? t.booleanLiteral(v) : v);
    return t.conditionalExpression(copy(x.test), lit(a), lit(b));
  }
  if (t.isLogicalExpression(x) && x.operator === '&&') {
    const r = markupPresence(x.right, ctx, depth + 1);
    if (r === false) return false;
    return r === true ? copy(x.left) : t.logicalExpression('&&', copy(x.left), r);
  }
  if (t.isLogicalExpression(x) && x.operator === '||') {
    const l = markupPresence(x.left, ctx, depth + 1);
    const r = markupPresence(x.right, ctx, depth + 1);
    if (l === true || r === false) return l;
    if (l === false) return r;
    return r === true ? true : t.logicalExpression('||', l, r);
  }
  if (t.isIdentifier(x)) {
    const local = ctx.jsxLocals.get(x.name);
    if (local && !ctx.ir.bindings.has(x.name)) return markupPresence(t.cloneNode(local, true), ctx, depth + 1);
  }
  if (holdsMarkup(x, ctx)) return true;
  return copy(x);
}

/**
 * A prop value that is data holding markup (`ink ? { list: draw(gem), done: <Drawing/> } : undefined`, an object or an
 * array, under conditions or not): each piece of markup (an element, a render helper's call, an element local) becomes
 * a markup value of the component (ComponentIR.markupValues), and the copy of the data returned holds its name. Null
 * (nothing recorded) when the value is not such data, sits in a loop row or a render helper (the markup would read
 * their names), or holds markup inside a function.
 */
function markupInData(expr: t.Expression, label: string, ctx: TemplateCtx): t.Expression | null {
  const values = ctx.markupValues;
  if (!values || ctx.rows.length || ctx.fragmentStack.length) return null;
  const peel = (e: t.Expression): t.Expression => {
    const x = unwrap(e);
    if (t.isConditionalExpression(x)) return isEmptyChild(unwrap(x.alternate)) ? peel(x.consequent) : isEmptyChild(unwrap(x.consequent)) ? peel(x.alternate) : x;
    if (t.isLogicalExpression(x) && x.operator === '&&') return peel(x.right);
    return x;
  };
  const shape = peel(expr);
  if (!t.isObjectExpression(shape) && !t.isArrayExpression(shape)) return null;
  const isMarkup = (n: t.Node): n is t.Expression =>
    t.isJSXElement(n) || t.isJSXFragment(n) || (t.isCallExpression(n) && t.isIdentifier(n.callee) && ctx.renderFns.has(n.callee.name)) || (t.isIdentifier(n) && ctx.jsxLocals.has(n.name) && !ctx.ir.bindings.has(n.name));
  // markup inside a function of the data reads its parameters: not a value
  let inFunction = false;
  t.traverseFast(expr, (n) => {
    if (t.isFunction(n) && holdsMarkup(n, ctx)) inFunction = true;
  });
  if (inFunction) return null;
  const taken = new Set([...ctx.ir.bindings.keys(), ...(ctx.moduleJsx?.moduleNames ?? []), ...values.map((v) => v.name), ...(ctx.ir.props ?? []).map((p) => p.local)]);
  const fresh = (base: string): string => {
    const camel = base.replace(/[^A-Za-z0-9$]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : '')) || 'markup';
    let out = camel;
    for (let i = 2; taken.has(out); i++) out = `${camel}${i}`;
    taken.add(out);
    return out;
  };
  const found: { name: string; value: t.Expression }[] = [];
  const walk = (node: t.Node, path: string): t.Node => {
    if (t.isFunction(node)) return node;
    if (isMarkup(node)) {
      const name = fresh(path);
      found.push({ name, value: node });
      return t.identifier(name);
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      if (key === 'typeAnnotation') continue;
      const value = childAt(node, key);
      const sub = (child: t.Node): string => (t.isObjectProperty(child) && !child.computed && (t.isIdentifier(child.key) || t.isStringLiteral(child.key)) ? `${path} ${t.isIdentifier(child.key) ? child.key.name : child.key.value}` : path);
      if (Array.isArray(value)) value.forEach((c: unknown, i) => isNodeValue(c) && (value[i] = walk(c, sub(c))));
      else if (isNodeValue(value)) setChildAt(node, key, walk(value, sub(value)));
    }
    return node;
  };
  const copy = walk(cloneWithRefs(expr, ctx.ir), label);
  if (!found.length || !t.isExpression(copy) || containsJSX(copy) || holdsMarkup(copy, ctx)) return null;
  for (const f of found) {
    const nodes = lowerChild(f.value, ctx);
    values.push({ name: f.name, template: nodes.length === 1 && nodes[0] ? nodes[0] : { type: 'fragment', children: nodes }, moduleNames: [] });
  }
  return copy;
}

/**
 * A render prop a caller passes (`actions={(picked) => <Bar rows={picked} />}`): its markup, lowered with the
 * function's parameters as names of their own. Null when the body is more than one returned expression.
 */
function renderPropSlot(name: string, fn: t.ArrowFunctionExpression | t.FunctionExpression, ctx: TemplateCtx): AttrNode | null {
  const only = t.isBlockStatement(fn.body) && fn.body.body.length === 1 ? fn.body.body[0] : undefined;
  const body = t.isExpression(fn.body) ? fn.body : t.isReturnStatement(only) ? (only.argument ?? null) : null;
  if (!body || !fn.params.every((p) => t.isIdentifier(p) || t.isObjectPattern(p) || t.isArrayPattern(p) || t.isAssignmentPattern(p))) return null;
  const scope = new Map<string, t.Identifier>();
  for (const p of fn.params) for (const id of Object.values(t.getBindingIdentifiers(p, false)).flat()) scope.set(id.name, id);
  ctx.rows.push(scope);
  try {
    return { kind: 'slotProp', name, children: lowerChild(body, ctx), render: fn };
  } finally {
    ctx.rows.pop();
  }
}

/** `HAIR.length` written as the array's length, in a key picking one of its elements; null if it reads `HAIR` otherwise. */
function substituteLength(key: t.Expression, list: string, length: number): t.Expression | null {
  let other = false;
  const isLength = (n: t.Node | null): boolean => (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.object, { name: list }) && t.isIdentifier(n.property, { name: 'length' });
  const out = transform(key, (n, parent) => {
    if (isLength(n)) return t.numericLiteral(length);
    if (t.isIdentifier(n, { name: list }) && !((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n && isLength(parent))) other = true;
    return null;
  });
  return other || !t.isExpression(out) ? null : out;
}

/** The names an expression reads (not member names or object keys). */
function freeReads(e: t.Node): Set<string> {
  const out = new Set<string>();
  t.traverse(e, (n, ancestors) => {
    if (!t.isIdentifier(n)) return;
    const parent = ancestors[ancestors.length - 1];
    if (parent && (t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && parent.key === 'property' && !parent.node.computed) return;
    if (parent && t.isObjectProperty(parent.node) && parent.key === 'key' && !parent.node.computed) return;
    out.add(n.name);
  });
  return out;
}

/**
 * A component's function written as one expression of its identifier parameters (`(n) => icons?.[n] ?? ICONS[n]`),
 * which inlineRenderCall writes in place: with its arguments for its parameters, the expression is what the call returns.
 */
function picksModuleMarkup(fn: t.ArrowFunctionExpression | t.FunctionExpression): boolean {
  if (fn.async || fn.generator || !fn.params.every((p) => t.isIdentifier(p))) return false;
  const body = t.isExpression(fn.body) ? fn.body : fn.body.body.length === 1 && t.isReturnStatement(fn.body.body[0]) ? fn.body.body[0].argument : null;
  if (!body) return false;
  // it only reads: no assignment, update, call or nested function (a call of the pick is the value it computes)
  let reads = true;
  t.traverseFast(body, (n) => {
    if (t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isFunction(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isTaggedTemplateExpression(n)) reads = false;
  });
  return reads;
}

/** Whether an expression is or reads markup: JSX, a value holding elements, a render helper's call, module markup. */
function holdsMarkup(e: t.Node, ctx: TemplateCtx): boolean {
  if (containsJSX(e) || refsModuleJsx(e, ctx)) return true;
  let found = false;
  t.traverseFast(e, (n) => {
    if (t.isIdentifier(n) && ctx.jsxLocals.has(n.name) && !ctx.ir.bindings.has(n.name)) found = true;
    if (t.isCallExpression(n) && t.isIdentifier(n.callee) && ctx.renderFns.has(n.callee.name)) found = true;
  });
  return found;
}

/** Lowers a module-level element where a component renders it, importing the module names it mentions. */
/** Whether an expression mentions module-level markup (an element constant, a render helper or an element map). */
function refsModuleJsx(e: t.Node, ctx: TemplateCtx): boolean {
  const mj = ctx.moduleJsx;
  if (!mj) return false;
  let found = false;
  t.traverseFast(e, (n) => {
    if (t.isIdentifier(n) && !ctx.ir.bindings.has(n.name) && (mj.constants.has(n.name) || mj.maps.has(n.name) || mj.renderFns.has(n.name))) found = true;
  });
  return found;
}

function inlineModuleJsx(value: t.Expression, ctx: TemplateCtx): TNode[] {
  const clone = t.cloneNode(value, true);
  const mj = ctx.moduleJsx;
  if (mj) {
    t.traverseFast(clone, (n) => {
      if ((t.isIdentifier(n) || t.isJSXIdentifier(n)) && mj.moduleNames.has(n.name)) ctx.ir.moduleNames.add(n.name);
    });
  }
  ctx.depth++;
  const out = lowerChild(clone, ctx);
  ctx.depth--;
  return out;
}

/** Inlines `renderThing(a, b)` when the helper is `(x, y) => <jsx/>` or returns JSX from its only statement. */
function inlineRenderCall(call: t.CallExpression, ctx: TemplateCtx): t.Expression | null {
  if (!t.isIdentifier(call.callee)) return null;
  const fn = ctx.renderFns.get(call.callee.name);
  if (!fn) return null;
  let body: t.Expression | null = null;
  if (t.isExpression(fn.body)) body = fn.body;
  else if (fn.body.body.length === 1 && t.isReturnStatement(fn.body.body[0]) && fn.body.body[0].argument) body = fn.body.body[0].argument;
  if (!body) return null;
  const map = new Map<string, t.Expression>();
  for (const [i, param] of fn.params.entries()) {
    if (!t.isIdentifier(param)) return null;
    const arg = call.arguments[i];
    if (arg && !t.isExpression(arg)) return null;
    map.set(param.name, arg ? arg : t.identifier('undefined'));
  }
  const clone = t.cloneNode(body, true);
  const replaced = substitute(clone, map);
  // the arguments written in place make some tests constant (`slat ? … : …` with no slat): decided here, as at run time
  return foldConstants(replaced);
}

/** What a literal is when tested (`'' `, `0`, `null`, `undefined` and `false` are falsy), or null if not a literal. */
function literalTruth(e: t.Node): boolean | null {
  // an array or object written in place (an inlined call's argument: `open(GRIN, [41, 15, 13])`) is always truthy
  if (t.isArrayExpression(e) || t.isObjectExpression(e)) return true;
  if (t.isStringLiteral(e)) return e.value !== '';
  if (t.isNumericLiteral(e)) return e.value !== 0 && !Number.isNaN(e.value);
  if (t.isBooleanLiteral(e)) return e.value;
  if (t.isNullLiteral(e) || t.isIdentifier(e, { name: 'undefined' })) return false;
  if (t.isTemplateLiteral(e) && !e.expressions.length) return (e.quasis[0]?.value.cooked ?? '') !== '';
  return null;
}

/** A literal's value, for comparing two of them; `none` when the node is not one. */
function literalValue(e: t.Node): { value: string | number | boolean | null | undefined } | 'none' {
  if (t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e)) return { value: e.value };
  if (t.isNullLiteral(e)) return { value: null };
  if (t.isIdentifier(e, { name: 'undefined' })) return { value: undefined };
  if (t.isTemplateLiteral(e) && !e.expressions.length) return { value: e.quasis[0]?.value.cooked ?? '' };
  return 'none';
}

/**
 * Decides the tests and comparisons an inlined call left between literals (`'before' === 'after'`, `undefined ? a : b`,
 * `!undefined`): the branch that runs takes their place. Everything else is kept as written.
 */
function foldConstants(e: t.Expression): t.Expression {
  const fold = (n: t.Node): t.Node => {
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      if (key === 'typeAnnotation') continue;
      const value = childAt(n, key);
      if (Array.isArray(value)) value.forEach((c: unknown, i) => isNodeValue(c) && (value[i] = fold(c)));
      else if (isNodeValue(value)) setChildAt(n, key, fold(value));
    }
    if (t.isBinaryExpression(n) && ['===', '!==', '==', '!='].includes(n.operator)) {
      const [a, b] = [literalValue(n.left), literalValue(n.right)];
      if (a !== 'none' && b !== 'none') {
        const same = n.operator.length === 3 ? a.value === b.value : a.value == b.value;
        return t.booleanLiteral(n.operator.startsWith('!') ? !same : same);
      }
    }
    if (t.isUnaryExpression(n, { operator: '!' })) {
      const truth = literalTruth(n.argument);
      if (truth !== null) return t.booleanLiteral(!truth);
    }
    if (t.isConditionalExpression(n)) {
      const truth = literalTruth(n.test);
      if (truth !== null) return truth ? n.consequent : n.alternate;
    }
    if (t.isLogicalExpression(n)) {
      const truth = literalTruth(n.left);
      if (truth !== null && n.operator === '&&') return truth ? n.right : n.left;
      if (truth !== null && n.operator === '||') return truth ? n.left : n.right;
      if (n.operator === '??' && literalValue(n.left) !== 'none') return t.isNullLiteral(n.left) || t.isIdentifier(n.left, { name: 'undefined' }) ? n.right : n.left;
    }
    // `{undefined ? … : <img/>}` folded to markup inside JSX stays a child of its container
    return n;
  };
  const out = fold(e);
  return t.isExpression(out) ? out : e;
}

/**
 * A render helper's call with each parameter that has a default given its value as JavaScript gives it: the default
 * where the argument is left out or written `undefined`, the argument where it is a literal, and `arg === undefined ?
 * default : arg` where it is a name or a member read (read twice, which changes nothing). A default must be a literal,
 * which reads nothing the call's place lacks. Null for any other default or argument (the helper stays unconverted).
 */
function withDefaults(args: t.Expression[], params: t.Node[]): t.Expression[] | null {
  if (!params.some((p) => t.isAssignmentPattern(p))) return args;
  const literal = (e: t.Node): boolean => t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e) || t.isNullLiteral(e) || (t.isTemplateLiteral(e) && !e.expressions.length) || (t.isUnaryExpression(e, { operator: '-' }) && t.isNumericLiteral(e.argument));
  const plainRead = (e: t.Expression): boolean => t.isIdentifier(e) || ((t.isMemberExpression(e) || t.isOptionalMemberExpression(e)) && !e.computed && t.isExpression(e.object) && plainRead(e.object));
  const out: t.Expression[] = [];
  for (const [i, p] of params.entries()) {
    const arg = args[i];
    if (!t.isAssignmentPattern(p)) {
      out.push(arg ?? t.identifier('undefined'));
      continue;
    }
    if (!t.isIdentifier(p.left) || !literal(p.right)) return null;
    if (!arg || t.isIdentifier(arg, { name: 'undefined' })) out.push(t.cloneNode(p.right, true));
    else if (literal(arg)) out.push(arg);
    else if (plainRead(arg)) out.push(t.conditionalExpression(t.binaryExpression('===', t.cloneNode(arg, true), t.identifier('undefined')), t.cloneNode(p.right, true), arg));
    else return null;
  }
  return out;
}

/**
 * `row(step, false)` where `row` declares values before its markup, returns early, or renders itself: the helper is
 * lowered once as a fragment (its parameters, its values, its markup) and the call becomes a `render` node. Null when
 * the helper does anything else (statements other than `const` values and early returns, parameters that are not plain
 * names, values made of elements) or the call passes more arguments than it takes.
 */
function fragmentCall(call: t.CallExpression, ctx: TemplateCtx): TNode | null {
  if (!t.isIdentifier(call.callee) || !ctx.fragments) return null;
  const name = call.callee.name;
  const fn = ctx.renderFns.get(name);
  if (!fn || call.arguments.length > fn.params.length || !call.arguments.every((a): a is t.Expression => t.isExpression(a))) return null;
  // markup passed as an argument (`row(e, i, <>…</>)`) would be a snippet passed to a snippet: not converted
  if (call.arguments.some((a) => holdsMarkup(a, ctx))) return null;
  const args = withDefaults(call.arguments, fn.params);
  if (!args) return null;
  const at = ctx.fragmentStack.indexOf(name);
  if (at >= 0) {
    // a call inside its own markup (or inside a fragment it renders): a tree
    for (const n of ctx.fragmentStack.slice(at)) {
      const def = ctx.fragments.get(n);
      if (def) def.recursive = true;
    }
    return { type: 'render', name, args };
  }
  if (!ctx.fragments.has(name)) {
    const def = lowerFragment(name, fn, ctx);
    ctx.fragments.set(name, def);
  }
  return ctx.fragments.get(name) ? { type: 'render', name, args } : null;
}

/**
 * A branch of a render helper that declares values before its markup (`if (typeof icon === 'string') { const Icon =
 * ICONS[icon as Name]; return Icon ? <Icon/> : null; }`): each value becomes a value of the helper, computed before its
 * tests, which is the same value only when computing it early cannot throw or read a narrowed type. So each must be a
 * key of a module-level object literal (`ICONS[name]`, `ICONS.bell`) by a literal, a cast (`icon as Name`), or a name
 * no test of the helper reads. A name taken elsewhere in the helper is renamed in the branch. Null otherwise.
 */
function hoistBranchValues(
  branch: t.Statement,
  tested: Set<string>,
  fn: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration,
  locals: t.VariableDeclaration[],
  params: t.Identifier[],
  ctx: TemplateCtx,
): { locals: t.VariableDeclaration[]; ret: t.ReturnStatement } | null {
  if (!t.isBlockStatement(branch) || branch.body.length < 2) return null;
  const last = branch.body[branch.body.length - 1];
  if (!t.isReturnStatement(last)) return null;
  const objects = ctx.moduleJsx?.constObjects;
  const helperNames = new Set([...params.map((p) => p.name), ...locals.flatMap((l) => patternNames(l))]);
  const safeKey = (k: t.Node): boolean =>
    t.isStringLiteral(k) || t.isNumericLiteral(k) || (t.isTSAsExpression(k) && t.isIdentifier(k.expression)) || (t.isIdentifier(k) && !tested.has(k.name));
  // the module object, not a name the helper, the component or a loop row declares over it
  const moduleObject = (name: string): boolean => !!objects?.has(name) && !helperNames.has(name) && !ctx.ir.bindings.has(name) && !ctx.rows.some((r) => r.has(name));
  const safe = (e: t.Expression): boolean => t.isMemberExpression(e) && t.isIdentifier(e.object) && moduleObject(e.object.name) && (!e.computed || safeKey(e.property));
  // every name the whole helper declares or reads, so a renamed value takes a name of its own
  const taken = new Set<string>(helperNames);
  t.traverseFast(fn, (n) => {
    if (t.isIdentifier(n) || t.isJSXIdentifier(n)) taken.add(n.name);
  });
  const renames = new Map<string, t.Expression>();
  const out: t.VariableDeclaration[] = [];
  for (const stmt of branch.body.slice(0, -1)) {
    const d = t.isVariableDeclaration(stmt) && stmt.kind === 'const' && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
    if (!d || !t.isIdentifier(d.id) || !d.init || containsJSX(d.init)) return null;
    const init = renames.size ? substitute(t.cloneNode(d.init, true), renames) : t.cloneNode(d.init, true);
    if (!safe(init)) return null;
    let local = d.id.name;
    // a name the helper's own scope or another branch already gives a value
    if (helperNames.has(local) || out.some((o) => patternNames(o).includes(local)) || [...locals].some((l) => patternNames(l).includes(local))) {
      let i = 2;
      while (taken.has(`${d.id.name}${i}`)) i++;
      local = `${d.id.name}${i}`;
      taken.add(local);
      renames.set(d.id.name, t.identifier(local));
    }
    helperNames.add(local);
    const id = t.identifier(local);
    if (d.id.typeAnnotation) id.typeAnnotation = t.cloneNode(d.id.typeAnnotation, true);
    out.push(t.variableDeclaration('const', [t.variableDeclarator(id, init)]));
  }
  let argument = last.argument ? t.cloneNode(last.argument, true) : null;
  if (argument && renames.size) {
    // the branch's markup reads the renamed values, as values and as tags (`<Icon/>` → `<Icon2/>`)
    let shadowed = false;
    t.traverseFast(argument, (n) => {
      if ((t.isFunction(n) && n.params.some((p) => Object.keys(t.getBindingIdentifiers(p)).some((x) => renames.has(x)))) || (t.isVariableDeclarator(n) && Object.keys(t.getBindingIdentifiers(n.id)).some((x) => renames.has(x)))) shadowed = true;
    });
    if (shadowed) return null;
    argument = substitute(argument, renames);
    const renameTag = (name: t.JSXOpeningElement['name']): void => {
      let root: t.Node = name;
      while (t.isJSXMemberExpression(root)) root = root.object;
      const to = t.isJSXIdentifier(root) ? renames.get(root.name) : undefined;
      if (t.isJSXIdentifier(root) && to && t.isIdentifier(to)) root.name = to.name;
    };
    t.traverseFast(argument, (n) => {
      if (t.isJSXOpeningElement(n) || t.isJSXClosingElement(n)) renameTag(n.name);
    });
  }
  return { locals: out, ret: t.returnStatement(argument) };
}

/** Whether the component's markup gives a name a meaning of its own (a prop, a value holding elements, a helper). */
function markupMeaning(ctx: TemplateCtx, n: string): boolean {
  return ctx.jsxLocals.has(n) || ctx.markupLists.has(n) || ctx.renderFns.has(n) || ctx.jsxValues.has(n) || !!propByLocal(ctx, n) || n === ctx.propsObject;
}

/**
 * A copy of a render helper whose own names (parameters, values) that the component's markup gives a meaning
 * (`renderIcon(icon)` in a component with an `icon` prop) take a name of their own (`iconValue`): the helper is the same
 * function. Null when it declares no such name.
 */
function withOwnNames<F extends t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>(fn: F, ctx: TemplateCtx): F | null {
  const clone = t.cloneNode(fn, true);
  const file = t.file(t.program([t.isFunctionDeclaration(clone) ? clone : t.expressionStatement(clone)]));
  const taken = new Set<string>();
  t.traverseFast(fn, (n) => {
    if (t.isIdentifier(n) || t.isJSXIdentifier(n)) taken.add(n.name);
  });
  let renamed = false;
  traverse(file, {
    Scopable(p) {
      if (p.isProgram()) return;
      for (const own of Object.keys(p.scope.bindings)) {
        if (!markupMeaning(ctx, own)) continue;
        let fresh = `${own}Value`;
        for (let i = 2; taken.has(fresh) || markupMeaning(ctx, fresh); i++) fresh = `${own}Value${i}`;
        taken.add(fresh);
        p.scope.rename(own, fresh);
        renamed = true;
      }
    },
  });
  return renamed ? clone : null;
}

function lowerFragment(name: string, source: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration, ctx: TemplateCtx): FragmentDef | null {
  // only a module-level helper is copied: it reads no value of the component (whose reads the copy would not carry)
  const fn = (ctx.moduleJsx?.renderFns.get(name) === source ? withOwnNames(source, ctx) : null) ?? source;
  // a parameter with a default takes it at each call (withDefaults): the helper reads the name
  // (with the type TypeScript gives it from its literal default, where it states none: `shine = true` is a boolean)
  const defaultType = (e: t.Expression): t.TSType | null => (t.isBooleanLiteral(e) ? t.tsBooleanKeyword() : t.isNumericLiteral(e) || (t.isUnaryExpression(e, { operator: '-' }) && t.isNumericLiteral(e.argument)) ? t.tsNumberKeyword() : t.isStringLiteral(e) || t.isTemplateLiteral(e) ? t.tsStringKeyword() : null);
  const params = fn.params.flatMap((p) => {
    if (t.isIdentifier(p)) return [p];
    if (!t.isAssignmentPattern(p) || !t.isIdentifier(p.left)) return [];
    const type = p.left.typeAnnotation ? null : defaultType(p.right);
    return [type ? Object.assign(t.cloneNode(p.left), { typeAnnotation: t.tsTypeAnnotation(type) }) : p.left];
  });
  if (!ctx.fragments || params.length !== fn.params.length) return null;
  const locals: t.VariableDeclaration[] = [];
  const branches: { test: t.Expression; value: t.Expression | null }[] = [];
  // names the helper's tests read (a value computed before every test reads them un-narrowed)
  const tested = new Set<string>();
  let result: t.Expression | null = null;
  if (t.isExpression(fn.body)) result = fn.body;
  else {
    for (const stmt of fn.body.body) {
      const d = t.isVariableDeclaration(stmt) && stmt.kind === 'const' && stmt.declarations.length === 1 ? stmt.declarations[0] : undefined;
      if (d && t.isIdentifier(d.id) && d.init && !containsJSX(d.init) && !branches.length) {
        locals.push(stmt as t.VariableDeclaration);
        continue;
      }
      if (t.isReturnStatement(stmt)) {
        result = stmt.argument ?? t.nullLiteral();
        break;
      }
      const cases = switchReturns(stmt);
      if (cases) {
        // its cases narrow what it switches on for the statements after it
        if (t.isSwitchStatement(stmt)) for (const id of namesRead(stmt.discriminant).names) tested.add(id);
        branches.push(...cases.branches);
        if (cases.otherwise) {
          result = cases.otherwise;
          break;
        }
        continue;
      }
      if (t.isIfStatement(stmt)) for (const id of namesRead(stmt.test).names) tested.add(id);
      // `if (…) { const Icon = ICONS[name]; return <Icon/>; }`: values that cannot throw become values of the helper
      const hoisted = t.isIfStatement(stmt) && !onlyReturn(stmt.consequent) ? hoistBranchValues(stmt.consequent, tested, fn, locals, params, ctx) : null;
      if (hoisted) locals.push(...hoisted.locals);
      const ret = t.isIfStatement(stmt) ? (hoisted?.ret ?? onlyReturn(stmt.consequent)) : null;
      if (t.isIfStatement(stmt) && ret && (!stmt.alternate || onlyReturn(stmt.alternate))) {
        branches.push({ test: stmt.test, value: ret.argument && !isEmptyChild(ret.argument) ? ret.argument : null });
        if (stmt.alternate) {
          result = onlyReturn(stmt.alternate)?.argument ?? t.nullLiteral();
          break;
        }
        continue;
      }
      return null;
    }
  }
  // the helper ends after its early returns: the rest renders nothing
  if (!result && branches.length) result = t.nullLiteral();
  if (!result) return null;
  // its parameters and values must not be names the component's markup gives a meaning of its own
  const own = [...params.map((p) => p.name), ...locals.flatMap((l) => patternNames(l))];
  if (own.some((n) => ctx.jsxLocals.has(n) || ctx.markupLists.has(n) || ctx.renderFns.has(n) || ctx.jsxValues.has(n) || propByLocal(ctx, n) || n === ctx.propsObject)) return null;
  const def: FragmentDef = { name, params, locals, template: { type: 'fragment', children: [] }, recursive: false };
  // M4: the function it came from, for a target that draws a tree from it (ir/fragment-source)
  setFragmentSource(def, fn);
  ctx.fragments.set(name, def);
  ctx.fragmentStack.push(name);
  // a helper is written once for all its calls, so the tests around this one say nothing about it
  const { guards } = ctx;
  ctx.guards = undefined;
  // a loop in the helper's markup reads its parameters and values as a row reads its own
  const helperScope = new Map<string, t.Identifier>(params.map((p) => [p.name, p]));
  for (const l of locals) for (const id of Object.values(t.getBindingIdentifiers(l, false)).flat()) helperScope.set(id.name, id);
  ctx.rows.push(helperScope);
  try {
    let children = isEmptyChild(unwrap(result)) ? [] : lowerChild(result, ctx);
    if (branches.length) {
      const chain = withoutEmptyBranches([...branches.map((b) => ({ test: b.test, children: b.value ? lowerChild(b.value, ctx) : [] })), { test: null, children }]);
      const first = chain[0];
      children = !first ? [] : first.test === null ? first.children : [{ type: 'if', branches: chain }];
    }
    def.template = children.length === 1 && children[0] ? children[0] : { type: 'fragment', children };
  } finally {
    ctx.fragmentStack.pop();
    ctx.guards = guards;
    ctx.rows.pop();
  }
  return def;
}

/** Replaces free identifiers named in `map` (not property keys) with clones of their expressions. */
function substitute(node: t.Expression, map: Map<string, t.Expression>): t.Expression {
  const file = t.file(t.program([t.expressionStatement(node)]));
  traverse(file, {
    Identifier(p) {
      const replacement = map.get(p.node.name);
      if (!replacement || !p.isReferencedIdentifier()) return;
      if (p.scope.getBinding(p.node.name)) return;
      p.replaceWith(t.cloneNode(replacement, true));
      p.skip();
    },
  });
  const stmt = file.program.body[0];
  return t.isExpressionStatement(stmt) ? stmt.expression : node;
}

/** Functions made of a row's statements (see lowerMap): their parameters are typed from React's source in every target. */
export const ROW_HELPERS = new WeakSet<t.Node>();

/** The identifiers a statement writes (assigned, updated, deleted from, mutated by a method), at the root of each target. */
function writtenIds(stmt: t.Node): t.Identifier[] {
  const out: t.Identifier[] = [];
  const add = (target: t.Node): void => {
    if (t.isObjectPattern(target) || t.isArrayPattern(target)) {
      out.push(...Object.values(t.getBindingIdentifiers(target, false)).flat());
      return;
    }
    let cur: t.Node = target;
    while (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur) || t.isTSNonNullExpression(cur) || t.isParenthesizedExpression(cur)) cur = t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur) ? cur.object : cur.expression;
    if (t.isIdentifier(cur)) out.push(cur);
  };
  t.traverseFast(stmt, (n) => {
    if (t.isAssignmentExpression(n)) add(n.left);
    else if (t.isUpdateExpression(n)) add(n.argument);
    else if (t.isUnaryExpression(n, { operator: 'delete' })) add(n.argument);
    else if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.property) && /^(push|pop|shift|unshift|splice|set|add|delete|clear|sort|reverse|fill|copyWithin)$/.test(n.callee.property.name)) add(n.callee.object);
    else if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.object, { name: 'Object' }) && t.isIdentifier(n.callee.property, { name: 'assign' }) && n.arguments[0]) add(n.arguments[0]);
    else if ((t.isForOfStatement(n) || t.isForInStatement(n)) && !t.isVariableDeclaration(n.left)) add(n.left);
  });
  return out;
}

/**
 * A row's statement that fills a cache kept in a ref with the row's own entry: `cache.current.set(K, v)`,
 * `cache.current.delete(K)` or `cache.current[K] = v`, where the key K reads the row's own names, and every read of
 * the cache in the row reads that same entry (`.get(K)`, `.has(K)`, `[K]`). React renders the rows in order, but no
 * row sees another row's entry, so the order never shows and each row can compute on its own. The cache is a plain
 * object (a value ref), never state: filling it re-renders nothing.
 */
function rowCacheWrite(stmt: t.Statement, fn: t.ArrowFunctionExpression | t.FunctionExpression, scope: ReadonlyMap<string, t.Identifier>, ctx: TemplateCtx): boolean {
  if (!t.isExpressionStatement(stmt)) return false;
  const e = stmt.expression;
  // `cache.current` of a value ref, by its local name
  const cacheOf = (x: t.Node): string | null => {
    const m = t.isTSNonNullExpression(x) ? x.expression : x;
    if (!t.isMemberExpression(m) || m.computed || !t.isIdentifier(m.property, { name: 'current' }) || !t.isIdentifier(m.object)) return null;
    // a row built from a copy of the source (a list of rows kept in a local) has lost the link: the name is enough
    // when the row does not declare it
    const b = ctx.ir.bindings.get(ctx.ir.refs.get(m.object) ?? (scope.has(m.object.name) ? '' : m.object.name));
    if (b?.kind !== 'ref' || b.refKind === 'dom') return null;
    ctx.ir.refs.set(m.object, b.name);
    return m.object.name;
  };
  let cache: string | null = null;
  let key: t.Node | null = null;
  if (t.isCallExpression(e) && t.isMemberExpression(e.callee) && !e.callee.computed && t.isIdentifier(e.callee.property) && /^(set|delete)$/.test(e.callee.property.name)) {
    cache = cacheOf(e.callee.object);
    key = e.arguments[0] ?? null;
  } else if (t.isAssignmentExpression(e, { operator: '=' }) && t.isMemberExpression(e.left) && e.left.computed) {
    cache = cacheOf(e.left.object);
    key = e.left.property;
  }
  if (!cache || !key || !t.isExpression(key)) return false;
  // keyed by the row: the key reads the row's own names and nothing the row writes
  if (!namesRead(key).names.some((n) => scope.has(n))) return false;
  const keyText = print(key);
  // every other use of the cache in the row reads that entry
  let ok = true;
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (!ok) return;
    if (t.isMemberExpression(n) && cacheOf(n) === cache && parent) {
      const own =
        (t.isMemberExpression(parent) && parent.object === n && parent.computed && print(parent.property) === keyText) ||
        (t.isMemberExpression(parent) && parent.object === n && !parent.computed && t.isIdentifier(parent.property) && /^(get|has|set|delete)$/.test(parent.property.name));
      if (!own) ok = false;
    }
    if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && cacheOf(n.callee.object) === cache) {
      const arg = n.arguments[0];
      if (!arg || print(arg) !== keyText) ok = false;
    }
    for (const k of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, k);
      if (Array.isArray(v)) for (const c of v) if (t.isNode(c)) visit(c, n);
      if (t.isNode(v)) visit(v, n);
    }
  };
  visit(fn.body, null);
  return ok;
}

/** Whether a statement returns from the function it is in (a return inside a function it declares does not). */
function returnsFrom(stmt: t.Node): boolean {
  if (t.isFunction(stmt)) return false;
  if (t.isReturnStatement(stmt)) return true;
  for (const key of t.VISITOR_KEYS[stmt.type] ?? []) {
    const value: unknown = Reflect.get(stmt, key);
    for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child) && returnsFrom(child)) return true;
  }
  return false;
}

/**
 * `if (a) return <A/>; else if (b) return null; else return <C/>;`: the tests and values of a chain whose every branch
 * only returns (its final `else` in `otherwise`). Null for any other statement.
 */
function returnChain(stmt: t.Statement): { branches: { test: t.Expression; value: t.Expression | null }[]; otherwise: t.ReturnStatement | null } | null {
  const branches: { test: t.Expression; value: t.Expression | null }[] = [];
  let cur: t.Statement | null | undefined = stmt;
  while (t.isIfStatement(cur)) {
    const ret = onlyReturn(cur.consequent);
    if (!ret) return null;
    branches.push({ test: cur.test, value: ret.argument && !isEmptyChild(ret.argument) ? ret.argument : null });
    cur = cur.alternate;
  }
  if (!branches.length) return null;
  if (!cur) return { branches, otherwise: null };
  const otherwise = onlyReturn(cur);
  return otherwise ? { branches, otherwise } : null;
}

/**
 * `list.map((x, i, all) => …)`: a template loop has no name for the whole list, so a row reads the list itself. One that
 * is worked out (`rows.filter(keep).map(…)`) becomes a value of the component first, so no row works it out again; behind
 * a test (`data && data.rows.filter(keep).map(…)`) it takes the test with it. Gives the list to loop over.
 */
function wholeList(iterable: t.Expression, fn: t.ArrowFunctionExpression | t.FunctionExpression, ctx: TemplateCtx): t.Expression {
  const param = fn.params[2];
  if (!param) return iterable;
  const reads = t.isIdentifier(param) ? readsOf(param.name, fn) : null;
  if (reads && !reads.length) return iterable;
  const rowNames = new Set([...ctx.rows, ...fn.params.map((p) => Object.values(t.getBindingIdentifiers(p, false)).flat().map((id) => [id.name, id] as const))].flatMap((r) => [...r].map(([name]) => name)));
  const list = unwrap(iterable);
  let root: t.Expression = list;
  while (t.isMemberExpression(root) && !root.computed) root = root.object as t.Expression;
  const declared = new Set<string>();
  t.traverseFast(fn.body, (n) => {
    if (t.isVariableDeclarator(n)) for (const name of patternNames(n.id)) declared.add(name);
  });
  const own = new Set(fn.params.flatMap((p) => patternNames(p as t.LVal)));
  let source: t.Expression | null = t.isIdentifier(root) && !own.has(root.name) && !declared.has(root.name) ? list : null;
  const insideRow = namesRead(iterable).names.some((n) => ctx.rows.some((r) => r.has(n)));
  if (reads && !source && !insideRow) {
    let name = 'list';
    for (let i = 2; ctx.ir.bindings.has(name) || ctx.ir.moduleNames.has(name) || rowNames.has(name) || declared.has(name) || ctx.renderFns.has(name) || ctx.jsxLocals.has(name); i++) name = `list${i}`;
    source = t.identifier(name);
    ctx.ir.refs.set(source, name);
    ctx.ir.items.push({ kind: 'derived', id: t.identifier(name), names: [name], init: behindItsTests(iterable, ctx), memo: false, type: null, declKind: 'const' });
    declare(ctx.ir, { name, kind: 'derived', reactive: false });
  }
  if (!reads || !source) {
    ctx.diag('map-list', 'error', `The row reads the whole list, the third argument of .map(), ${reads ? 'and that list is worked out inside another row' : 'taken apart by a pattern'}: a template loop has no name for it. Name the list before the loop and read that name.`, param);
    return iterable;
  }
  const refs = ctx.ir.refs;
  const copy = (n: t.Expression): t.Expression => {
    const made = t.cloneNode(n, true);
    if (t.isIdentifier(n) && refs.has(n)) refs.set(made, refs.get(n)!);
    if (t.isMemberExpression(n) && t.isMemberExpression(made)) made.object = copy(n.object as t.Expression);
    return made;
  };
  const whole = source;
  for (const put of reads) put(copy(whole));
  return source === list ? iterable : source;
}

/** `data ? data.rows.filter(keep) : []`: a list taken out of the tests it stood behind asks those that are about what it reads. */
function behindItsTests(list: t.Expression, ctx: TemplateCtx): t.Expression {
  const read = new Set(namesRead(list).names);
  let out = list;
  for (const { test, held } of [...(ctx.guards ?? [])].reverse()) {
    const { names } = namesRead(test);
    if (!names.some((n) => read.has(n)) || names.some((n) => ctx.rows.some((r) => r.has(n)))) continue;
    const asked = cloneWithRefs(test, ctx.ir);
    out = held ? t.conditionalExpression(asked, out, t.arrayExpression([])) : t.conditionalExpression(asked, t.arrayExpression([]), out);
    for (const name of names) read.add(name);
  }
  return out;
}

/** Where a function reads one of its parameters: for each place, what puts another value there. */
function readsOf(name: string, fn: t.ArrowFunctionExpression | t.FunctionExpression): ((value: t.Expression) => void)[] {
  const puts: ((value: t.Expression) => void)[] = [];
  const visit = (n: t.Node): void => {
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child = childAt(n, key);
      const look = (c: unknown, put: (value: t.Expression) => void): void => {
        if (!t.isNode(c)) return;
        if (t.isIdentifier(c, { name }) && t.isReferenced(c, n)) {
          puts.push((value) => {
            if (t.isObjectProperty(n)) n.shorthand = false;
            put(value);
          });
        } else if (!(t.isFunction(c) && c.params.some((p) => patternNames(p as t.LVal).includes(name)))) visit(c);
      };
      if (Array.isArray(child)) child.forEach((c, i) => look(c, (value) => (child[i] = value)));
      else look(child, (value) => setChildAt(n, key, value));
    }
  };
  visit(t.arrowFunctionExpression([], fn.body));
  if (t.isIdentifier(fn.body, { name })) return [(value) => (fn.body = value)];
  return puts;
}

function lowerMap(mapped: t.Expression, fn: t.ArrowFunctionExpression | t.FunctionExpression, ctx: TemplateCtx): TNode {
  const iterable = wholeList(mapped, fn, ctx);
  const [itemParam, indexParam] = fn.params;
  const item = itemParam && (t.isIdentifier(itemParam) || t.isObjectPattern(itemParam) || t.isArrayPattern(itemParam)) ? itemParam : null;
  const index = t.isIdentifier(indexParam) ? indexParam.name : null;
  // the names the row declares, by the identifier that declares each (a helper takes the ones it reads as parameters)
  const scope = new Map<string, t.Identifier>();
  if (item) for (const id of Object.values(t.getBindingIdentifiers(item, false)).flat()) scope.set(id.name, id);
  if (t.isIdentifier(indexParam)) scope.set(indexParam.name, indexParam);
  /**
   * The row's values in order: a declaration (`const a = …`), or statements that compute values of the row
   * (`const parts: string[] = []; if (blur) parts.push(…)`), which become a helper function of the component.
   */
  type RowValue = { kind: 'local'; decl: t.VariableDeclarator; declKind: 'const' | 'let'; names: string[] } | { kind: 'block'; names: string[]; statements: t.Statement[]; types: Map<string, t.TSType | null> };
  const values: RowValue[] = [];
  /** for each value, how many of the row's early returns come before it (it knows their tests failed) */
  const guardsBefore = new Map<RowValue, number>();
  // `if (test) return <A/>;` (or `return null`) before the row's own return: a branch of the row, in order
  const branches: { test: t.Expression; value: t.Expression | null; after: number }[] = [];
  const rowJsx: string[] = [];
  let result: t.Expression | null = null;
  const valueOf = (name: string): RowValue | undefined => values.find((v) => v.names.includes(name));
  const readsAny = (node: t.Node, names: ReadonlySet<string>): boolean => namesRead(node).names.some((n) => names.has(n));
  const valueNodes = (v: RowValue): t.Node[] => (v.kind === 'local' ? [v.decl] : v.statements);
  /** a statement that only computes values the row declared joins their computation (see joinValues in lowerBody) */
  const join = (names: string[], stmt: t.Statement): boolean => {
    const parts = [...new Set(names.map(valueOf))];
    if (parts.some((p) => !p)) return false;
    const ordered = (parts as RowValue[]).sort((a, b) => values.indexOf(a) - values.indexOf(b));
    if (ordered.some((p) => p.kind === 'local' && !t.isIdentifier(p.decl.id))) return false;
    const first = values.indexOf(ordered[0] as RowValue);
    const merged = new Set(ordered.flatMap((p) => p.names));
    // something between reads one of them as it stood before this statement
    if (values.slice(first + 1).some((v) => !ordered.includes(v) && valueNodes(v).some((n) => readsAny(n, merged)))) return false;
    if (branches.some((b) => b.after > first && (readsAny(b.test, merged) || (b.value && readsAny(b.value, merged))))) return false;
    const statements: t.Statement[] = [];
    const types = new Map<string, t.TSType | null>();
    for (const p of ordered) {
      if (p.kind === 'local') {
        const id = p.decl.id as t.Identifier;
        statements.push(t.variableDeclaration(p.declKind, [p.decl]));
        types.set(id.name, t.isTSTypeAnnotation(id.typeAnnotation) ? id.typeAnnotation.typeAnnotation : null);
      } else {
        statements.push(...p.statements);
        for (const [n, ty] of p.types) types.set(n, ty);
      }
    }
    statements.push(stmt);
    const block: RowValue = { kind: 'block', names: [...merged], statements, types };
    guardsBefore.set(block, Math.min(...ordered.map((p) => guardsBefore.get(p) ?? 0)));
    for (const p of ordered) values.splice(values.indexOf(p), 1);
    values.push(block);
    return true;
  };
  if (t.isExpression(fn.body)) result = fn.body;
  else {
    for (const stmt of fn.body.body) {
      if (t.isVariableDeclaration(stmt) && stmt.kind === 'const' && stmt.declarations.length === 1 && t.isIdentifier(stmt.declarations[0]?.id) && stmt.declarations[0]?.init && containsJSX(stmt.declarations[0].init)) {
        // a local holding elements (`const body = <>...</>`) is inlined where the row uses it
        const d = stmt.declarations[0];
        if (d && t.isIdentifier(d.id) && d.init) {
          rowJsx.push(d.id.name);
          ctx.jsxLocals.set(d.id.name, d.init);
        }
        continue;
      }
      if (t.isVariableDeclaration(stmt) && stmt.kind !== 'var' && !containsJSX(stmt)) {
        for (const d of stmt.declarations) {
          const value: RowValue = { kind: 'local', decl: d, declKind: stmt.kind === 'let' ? 'let' : 'const', names: patternNames(d.id) };
          values.push(value);
          guardsBefore.set(value, branches.length);
          for (const id of Object.values(t.getBindingIdentifiers(d.id, false)).flat()) scope.set(id.name, id);
        }
        continue;
      }
      if (t.isReturnStatement(stmt)) {
        result = stmt.argument ?? null;
        break;
      }
      const chain = returnChain(stmt);
      if (chain) {
        // `if (!item.visible) return null;` skips the row, `if (c.future) return <Void/>;` renders another branch:
        // the rest of the body renders only when no earlier test holds
        for (const b of chain.branches) branches.push({ ...b, after: values.length });
        if (chain.otherwise) {
          result = chain.otherwise.argument ?? null;
          break;
        }
        continue;
      }
      // what the statement changes: the row's own values, or anything else (a running counter, a cache, a ref)
      const within = declaredWithin(stmt);
      const written = writtenIds(stmt).filter((id) => !within.has(id.name));
      const own = [...new Set(written.filter((id) => valueOf(id.name)).map((id) => id.name))];
      const outside = [...new Set(written.filter((id) => !valueOf(id.name)).map((id) => id.name))];
      let setsState = false;
      t.traverseFast(stmt, (n) => {
        if (t.isCallExpression(n) && t.isIdentifier(n.callee) && ctx.ir.bindings.get(ctx.ir.refs.get(n.callee) ?? '')?.kind === 'setter') setsState = true;
      });
      const at = `A ${stmt.type} inside a .map() callback`;
      if (returnsFrom(stmt)) ctx.diag('map-statement', 'error', `${at} returns from the row in a way a template cannot branch on (only \`if (…) return …\` chains can).`, stmt);
      else if (containsJSX(stmt)) ctx.diag('map-statement', 'error', `${at} builds elements in statements; a template loop renders the markup a row returns.`, stmt);
      else if (logs(stmt)) ctx.diag('map-statement', 'error', `${at} logs while rendering each row; a template loop runs no statements per row.`, stmt);
      else if (setsState) ctx.diag('map-statement', 'error', `${at} sets state while rendering each row; a template loop runs no statements per row.`, stmt);
      else if (outside.length && rowCacheWrite(stmt, fn, scope, ctx) && namesRead(stmt).names.some((n) => valueOf(n)) && join([...new Set(namesRead(stmt).names.filter((n) => valueOf(n)))], stmt)) {
        // a per-row memo (`cache.current.set(row.id, value)`): it reads and fills the row's own entry only, so the
        // order rows render in never shows; it joins the computation of the row values it stores
        continue;
      } else if (outside.length) {
        ctx.diag('loop-mutation', 'error', `${at} changes ${outside.join(', ')} while rendering each row (a running counter or a cache filled by rendering); a template renders each row on its own, in no set order.`, stmt);
      } else if (own.length && join(own, stmt)) continue;
      else if (own.length) ctx.diag('map-statement', 'error', `${at} changes ${own.join(', ')} after the row has read ${own.length > 1 ? 'them' : 'it'}; computed once per row, the earlier read would see the final value.`, stmt);
      else if (!(t.isExpressionStatement(stmt) && effectFree(stmt.expression))) ctx.diag('map-statement', 'error', `${at} runs only for its effects (it computes no value of the row); a template loop runs no statements per row.`, stmt);
    }
  }
  let key: t.Expression | null = null;
  const body = result ? unwrap(result) : null;
  if (t.isJSXElement(body)) {
    const keyAttr = body.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' }));
    if (keyAttr) {
      if (t.isJSXExpressionContainer(keyAttr.value) && t.isExpression(keyAttr.value.expression)) key = keyAttr.value.expression;
      else if (t.isStringLiteral(keyAttr.value)) key = keyAttr.value;
      body.openingElement.attributes = body.openingElement.attributes.filter((a) => a !== keyAttr);
    }
  }
  // a row that changes a variable while rendering (`const i = ++n`) depends on render order: no template has that
  let mutates = false;
  for (const v of values) {
    if (v.kind !== 'local') continue;
    t.traverseFast(v.decl, (n) => {
      if (t.isUpdateExpression(n) || t.isAssignmentExpression(n)) mutates = true;
    });
  }
  if (mutates) {
    for (const name of rowJsx) ctx.jsxLocals.delete(name);
    const reason = 'A .map() callback changes a variable while rendering (a running counter); a template loop cannot.';
    ctx.diag('loop-mutation', 'error', reason, fn);
    return { type: 'unconverted', reason };
  }
  // the row's values as template locals: a declaration as it is, statements as a call of a helper made of them
  const locals = rowLocals(values, guardsBefore, branches, scope, ctx);
  // a loop inside the row, or a helper made of its statements, reads the row's names
  ctx.rows.push(scope);
  try {
    let children = body ? lowerChild(body, ctx) : [];
    for (const name of rowJsx) ctx.jsxLocals.delete(name);
    if (branches.length) {
      // only skips: one test on the row (`v-if="!(a) && !(b)"`); otherwise a chain, the row's own return last
      if (branches.every((b) => !b.value)) {
        const test = branches.map((b) => t.unaryExpression('!', t.parenthesizedExpression(b.test))).reduce<t.Expression>((a, b) => t.logicalExpression('&&', a, b), t.booleanLiteral(true));
        const cond = t.isLogicalExpression(test) && t.isBooleanLiteral(test.left) ? test.right : test;
        children = [{ type: 'if', branches: [{ test: cond, children }] }];
      } else {
        const chain: { test: t.Expression | null; children: TNode[] }[] = branches.map((b) => ({ test: b.test, children: b.value ? lowerChild(b.value, ctx) : [] }));
        chain.push({ test: null, children });
        children = [{ type: 'if', branches: chain }];
      }
    }
    if (!key) {
      const own = rowKey(children, index, fn, ctx.ir);
      if (own) return { type: 'for', iterable, item, index: own.index, key: own.key, locals, children: own.children };
    }
    return { type: 'for', iterable, item, index, key, locals, children };
  } finally {
    ctx.rows.pop();
  }
}

/**
 * Rows that differ (`item === 'gap' ? <span key={`gap-${i}`}/> : <button key={item}/>`) each say their key where they are
 * built, and React finds a row again by it wherever it moved. A template's loop needs the key itself: with it on the
 * row's element, a row whose neighbours changed would be made anew, and lose its focus and state. What has no key of its
 * own (a skipped row) goes by its position, as in React.
 */
function rowKey(children: TNode[], index: string | null, row: t.Function, ir: FunctionIR): { key: t.Expression; index: string; children: TNode[] } | null {
  const [choice] = children;
  if (children.length !== 1 || choice?.type !== 'if') return null;
  const keyOf = (nodes: TNode[]): t.Expression | null => (nodes.length === 1 && nodes[0]?.type === 'keyed' ? nodes[0].key : null);
  if (!choice.branches.some((b) => keyOf(b.children))) return null;
  let place = index;
  if (!place) {
    const taken = new Set(ir.bindings.keys());
    t.traverseFast(row, (n) => void (t.isIdentifier(n) && taken.add(n.name)));
    place = 'index';
    for (let i = 2; taken.has(place); i++) place = `index${i}`;
  }
  const byPlace = (): t.Expression => t.templateLiteral([t.templateElement({ raw: 'row ', cooked: 'row ' }), t.templateElement({ raw: '', cooked: '' }, true)], [t.identifier(place)]);
  const last = choice.branches.at(-1);
  let key: t.Expression = last && !last.test ? (keyOf(last.children) ?? byPlace()) : byPlace();
  for (const b of [...choice.branches].reverse()) if (b.test) key = t.conditionalExpression(cloneWithRefs(b.test, ir), keyOf(b.children) ?? byPlace(), key);
  const branches = choice.branches.map((b) => ({ ...b, children: b.children.flatMap((c) => (c.type === 'keyed' && b.children.length === 1 ? c.children : [c])) }));
  return { key, index: place, children: [{ ...choice, branches }] };
}

/**
 * A row's values as template locals (`{@const}`, `@let`, the fields of Vue's row objects), in order. A declaration
 * stays as it is, read once per row. Statements computing values (`const parts = []; if (blur) parts.push(…)`) become a
 * function of the component, taking the row names they read as typed parameters, and the row declares what it returns:
 * `const parts = partsOf(blur)` (several values: `const ab = abOf(…)`, then `const a = ab.a` each). A value after the
 * row's early returns knows their tests failed, as React's types did (see narrowAfterGuards).
 */
function rowLocals(
  values: ({ kind: 'local'; decl: t.VariableDeclarator; declKind: 'const' | 'let'; names: string[] } | { kind: 'block'; names: string[]; statements: t.Statement[]; types: Map<string, t.TSType | null> })[],
  guardsBefore: Map<unknown, number>,
  branches: { test: t.Expression }[],
  scope: Map<string, t.Identifier>,
  ctx: TemplateCtx,
): t.VariableDeclaration[] {
  const locals: t.VariableDeclaration[] = [];
  const taken = (name: string): boolean =>
    ctx.ir.bindings.has(name) || ctx.renderFns.has(name) || ctx.jsxLocals.has(name) || !!ctx.moduleJsx?.moduleNames.has(name) || ctx.ir.moduleNames.has(name) || scope.has(name) || ctx.rows.some((r) => r.has(name)) || ctx.ir.items.some((i) => i.kind === 'function' && i.name === name);
  const fresh = (base: string): string => {
    let name = base;
    for (let i = 2; taken(name); i++) name = `${base}${i}`;
    return name;
  };
  /**
   * A value declared after the row's early returns exists only when their tests failed; a template computes it for
   * every row. When it reads a path a test proves present (`if (!meta) return …; const note = meta.note`), it is
   * computed only then: `!meta ? undefined! : meta.note`, which TypeScript narrows as React's code was, and whose other
   * side (typed `never`) no branch that renders reads.
   */
  const onlyWhenFailed = (init: t.Expression, guards: { test: t.Expression }[], facts: ReadonlySet<string>, reader: t.Node = init): t.Expression => {
    let reads = false;
    t.traverseFast(reader, (n) => {
      const k = t.isExpression(n) ? pathKey(n) : null;
      if (k && facts.has(k)) reads = true;
    });
    // a member of a member of a name the tests read (`if (p.type === 'text') return …; const v = map.get(p.claim.id)`):
    // on a row that returned earlier it may not be there, and reading it would throw where React never read it
    const tested = new Set<string>();
    for (const g of guards) t.traverseFast(g.test, (n) => {
      if (t.isIdentifier(n)) tested.add(n.name);
    });
    t.traverseFast(reader, (n) => {
      if (reads || !(t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) || t.isOptionalMemberExpression(n)) return;
      const inner = n.object;
      if (!(t.isMemberExpression(inner) && !t.isOptionalMemberExpression(inner))) return;
      let root: t.Node = inner;
      while (t.isMemberExpression(root)) root = root.object;
      if (t.isIdentifier(root) && tested.has(root.name)) reads = true;
    });
    // a name told apart by a tag (`p.type === 'text'`): its other members exist only on the variants past the tests
    const tagged = new Map<string, string>();
    for (const g of guards) t.traverseFast(g.test, (n) => {
      if (!t.isBinaryExpression(n) || !/^[!=]==?$/.test(n.operator)) return;
      for (const [a, b] of [[n.left, n.right], [n.right, n.left]] as const) {
        if (t.isMemberExpression(a) && !a.computed && t.isIdentifier(a.object) && t.isIdentifier(a.property) && (t.isStringLiteral(b) || t.isNumericLiteral(b) || t.isBooleanLiteral(b))) tagged.set(a.object.name, a.property.name);
      }
    });
    if (!reads && tagged.size) t.traverseFast(reader, (n) => {
      if (t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object) && t.isIdentifier(n.property) && tagged.has(n.object.name) && tagged.get(n.object.name) !== n.property.name) reads = true;
    });
    if (!reads) return init;
    const failed = guards.map((g) => t.cloneNode(g.test, true)).reduce((a, b) => t.logicalExpression('||', a, b));
    return t.conditionalExpression(failed, t.tsNonNullExpression(t.identifier('undefined')), init);
  };
  for (const v of values) {
    const facts = new Set<string>();
    const before = branches.slice(0, guardsBefore.get(v) ?? 0);
    for (const b of before) nonNullFacts(b.test, false, facts);
    if (v.kind === 'local') {
      if (!v.decl.init) v.decl.init = t.identifier('undefined');
      else if (before.length) v.decl.init = onlyWhenFailed(v.decl.init, before, facts);
      locals.push(t.variableDeclaration('const', [v.decl]));
      continue;
    }
    // the row names the statements read, outermost scope first, each a parameter typed where React declared it
    const within = declaredWithin(t.blockStatement(v.statements));
    const read = new Set(namesRead(t.blockStatement(v.statements)).names);
    const declaring = new Map<string, t.Identifier>();
    for (const s of [...ctx.rows, scope]) for (const [name, id] of s) if (read.has(name) && !within.has(name)) declaring.set(name, id);
    const params = [...declaring.entries()].map(([name, id]) => {
      const p = t.identifier(name);
      // the parameter stands where React declared the name: the type oracle reads its type there
      p.start = id.start ?? null;
      p.end = id.end ?? null;
      p.loc = id.loc ?? null;
      return p;
    });
    const single = v.names.length === 1 ? v.names[0] : undefined;
    const fnName = fresh(`${single ?? blockObjectName(v.names)}Of`);
    const ret = single ? t.identifier(single) : t.objectExpression(v.names.map((n) => t.objectProperty(t.identifier(n), t.identifier(n), false, true)));
    const node = t.functionDeclaration(t.identifier(fnName), params, t.blockStatement([...v.statements, t.returnStatement(ret)]));
    const callee = t.identifier(fnName);
    ctx.ir.refs.set(callee, fnName);
    // called only where the row's early returns failed, and inside, the paths they prove present are stated so
    const call = facts.size ? onlyWhenFailed(t.callExpression(callee, params.map((p) => t.identifier(p.name))), before, facts, node.body) : t.callExpression(callee, params.map((p) => t.identifier(p.name)));
    if (facts.size) assertPaths(node.body, facts);
    ROW_HELPERS.add(node);
    ctx.ir.items.push({ kind: 'function', name: fnName, node });
    declare(ctx.ir, { name: fnName, kind: 'function', reactive: false });
    if (single) {
      locals.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(single), call)]));
      continue;
    }
    const object = fresh(blockObjectName(v.names));
    scope.set(object, t.identifier(object));
    locals.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(object), call)]));
    for (const n of v.names) locals.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(n), t.memberExpression(t.identifier(object), t.identifier(n)))]));
  }
  return locals;
}

/**
 * A `switch` whose every case returns (cases with no statements fall through to the next): the branches it picks, as
 * tests on its subject, and what the default returns. Null for any other switch, or a subject that is not a plain read
 * (the tests repeat it).
 */
/**
 * `switch (kind) { case 'a': return <A/>; … }`: the cases as branches. With `locals`, a case may declare values before
 * its return (`case 'pro': { const inner = …; return …; }`) when `locals` accepts them; they come back with the branch.
 */
function switchReturns(
  stmt: t.Statement,
  locals?: (decls: t.Statement[]) => boolean,
): { branches: { test: t.Expression; value: t.Expression | null; locals?: t.VariableDeclaration[] }[]; otherwise: t.Expression | null; otherwiseLocals?: t.VariableDeclaration[] } | null {
  if (!t.isSwitchStatement(stmt) || !stmt.cases.length) return null;
  let subject: t.Expression = stmt.discriminant;
  while (t.isMemberExpression(subject) && !subject.computed) subject = subject.object;
  if (!t.isIdentifier(subject)) return null;
  const branches: { test: t.Expression; value: t.Expression | null; locals?: t.VariableDeclaration[] }[] = [];
  let pending: t.Expression[] = [];
  let otherwise: t.Expression | null = null;
  let otherwiseLocals: t.VariableDeclaration[] | undefined;
  let sawDefault = false;
  for (const c of stmt.cases) {
    if (!c.test) {
      // a default that shares its body with cases before it simply returns that body for them too
      sawDefault = true;
      pending = [];
    } else pending.push(t.binaryExpression('===', t.cloneNode(stmt.discriminant, true), c.test));
    if (!c.consequent.length) continue;
    const body = c.consequent.length === 1 && t.isBlockStatement(c.consequent[0]) ? c.consequent[0].body : c.consequent;
    const last = body[body.length - 1];
    const ret = t.isReturnStatement(last) ? last : null;
    const before = body.slice(0, -1);
    if (!ret || (before.length && !(locals && locals(before)))) return null;
    const own = before.length ? before.filter((x): x is t.VariableDeclaration => t.isVariableDeclaration(x)) : undefined;
    const value = ret.argument && !isEmptyChild(ret.argument) ? ret.argument : null;
    if (sawDefault) {
      // statements after the default are cases the default would not have reached in order: keep it simple
      if (c !== stmt.cases[stmt.cases.length - 1]) return null;
      otherwise = value ?? t.nullLiteral();
      otherwiseLocals = own;
      continue;
    }
    const test = pending.reduce<t.Expression | null>((a, b) => (a ? t.logicalExpression('||', a, b) : b), null);
    if (test) branches.push(own ? { test, value, locals: own } : { test, value });
    pending = [];
  }
  if (pending.length) return null;
  return otherwiseLocals ? { branches, otherwise, otherwiseLocals } : { branches, otherwise };
}

/**
 * A chain of branches without the ones that render nothing (`if (!lead.mark) return null;`): the branches after one
 * take its test's negation (`lead.mark && …`), as the chain implied.
 */
function withoutEmptyBranches(branches: { test: t.Expression | null; children: TNode[] }[]): { test: t.Expression | null; children: TNode[] }[] {
  const out: { test: t.Expression | null; children: TNode[] }[] = [];
  let guard: t.Expression | null = null;
  const not = (e: t.Expression): t.Expression => (t.isUnaryExpression(e, { operator: '!' }) ? e.argument : t.unaryExpression('!', e));
  for (const b of branches) {
    if (!b.children.length) {
      if (b.test === null) break;
      const negated = not(b.test);
      guard = guard ? t.logicalExpression('&&', guard, negated) : negated;
      continue;
    }
    const test = b.test === null ? guard : guard ? t.logicalExpression('&&', t.cloneNode(guard, true), b.test) : b.test;
    out.push({ test, children: b.children });
    if (b.test === null) break;
  }
  return out;
}

/** The return a statement is made of (`return x;` or `{ return x; }`), or null. */
function onlyReturn(s: t.Statement): t.ReturnStatement | null {
  if (t.isReturnStatement(s)) return s;
  return t.isBlockStatement(s) && s.body.length === 1 && t.isReturnStatement(s.body[0]) ? s.body[0] : null;
}

function jsxName(name: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName): string {
  if (t.isJSXIdentifier(name)) return name.name;
  if (t.isJSXNamespacedName(name)) return `${name.namespace.name}:${name.name.name}`;
  return `${jsxName(name.object)}.${name.property.name}`;
}

/**
 * A component of the file whose whole markup is one call of a function it is given, with its other props or its
 * children (`function AsPart({ part, children }) { return <>{part(children)}</>; }`): it hands its children, as they
 * are, to that function. ModuleJsx.applies holds its props by role; null for any other component.
 */
function appliesRenderProp(fn: t.Function): { fn: string; args: string[] } | null {
  if (fn.params.length !== 1) return null;
  const param = fn.params[0];
  const pattern = t.isObjectPattern(param) ? param : null;
  if (!pattern) return null;
  const keyOf = new Map<string, string>();
  for (const p of pattern.properties) {
    if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key) || !t.isIdentifier(p.value)) return null;
    keyOf.set(p.value.name, p.key.name);
  }
  let body: t.Node | null | undefined = fn.body;
  if (t.isBlockStatement(body)) body = body.body.length === 1 && t.isReturnStatement(body.body[0]) ? body.body[0].argument : null;
  let call: t.Node | null | undefined = body ? unwrap(body as t.Expression) : null;
  if (t.isJSXFragment(call)) {
    const kids = call.children.filter((c) => !(t.isJSXText(c) && isBlankText(c.value)));
    const only = kids.length === 1 ? kids[0] : undefined;
    call = t.isJSXExpressionContainer(only) && t.isExpression(only.expression) ? unwrap(only.expression) : null;
  }
  if (!t.isCallExpression(call) || !t.isIdentifier(call.callee)) return null;
  const fnKey = keyOf.get(call.callee.name);
  if (!fnKey) return null;
  const args: string[] = [];
  for (const a of call.arguments) {
    const key = t.isIdentifier(a) ? keyOf.get(a.name) : undefined;
    if (!key || key === fnKey) return null;
    args.push(key);
  }
  return { fn: fnKey, args };
}

/**
 * `<AsPart part={asPart}>{panel}</AsPart>`, AsPart being a component that only calls the function it is given with its
 * children (appliesRenderProp): that call, written where the element is (`asPart(<div …/>)`), so the markup goes to the
 * function as React hands it: a render prop of this component called with an element it built (renderPropCall), or a
 * function written here, its parameters taking the arguments. Null for any other element, or one passing props a call
 * cannot carry (a spread, a key, a ref).
 */
function appliedRenderProp(node: t.JSXElement, ctx: TemplateCtx): t.Expression | null {
  const name = node.openingElement.name;
  const spec = t.isJSXIdentifier(name) && !ctx.ir.bindings.has(name.name) && !ctx.jsxLocals.has(name.name) && !ctx.rows.some((r) => r.has(name.name)) ? ctx.moduleJsx?.applies?.get(name.name) : undefined;
  if (!spec) return null;
  const given = new Map<string, t.Expression>();
  for (const a of node.openingElement.attributes) {
    if (!t.isJSXAttribute(a) || !t.isJSXIdentifier(a.name) || a.name.name === 'key' || a.name.name === 'ref') return null;
    const v = a.value;
    if (!v) given.set(a.name.name, t.booleanLiteral(true));
    else if (t.isStringLiteral(v)) given.set(a.name.name, v);
    else if (t.isJSXExpressionContainer(v) && t.isExpression(v.expression)) given.set(a.name.name, v.expression);
    else return null;
  }
  const fn = given.get(spec.fn);
  if (!fn) return null;
  const kids = t.react.buildChildren(node);
  if (kids.some((k) => t.isJSXSpreadChild(k))) return null;
  const children = (kids.length === 1 ? kids[0] : kids.length ? t.jsxFragment(t.jsxOpeningFragment(), t.jsxClosingFragment(), node.children) : t.identifier('undefined')) as t.Expression;
  const args = spec.args.map((key) => (key === 'children' ? (given.get('children') ?? children) : (given.get(key) ?? t.identifier('undefined'))));
  const f = unwrap(fn);
  if ((t.isArrowFunctionExpression(f) || t.isFunctionExpression(f)) && !f.async && !f.generator) {
    const ret = t.isBlockStatement(f.body) ? (f.body.body.length === 1 && t.isReturnStatement(f.body.body[0]) ? f.body.body[0].argument : null) : f.body;
    const params = f.params.map((p) => (t.isIdentifier(p) ? p.name : null));
    if (ret && params.every((p): p is string => p !== null) && params.length <= args.length) {
      // its parameters take the arguments (each further use a copy of the argument, as the element React renders twice)
      let rebinds = false;
      t.traverseFast(ret, (n) => {
        if (t.isFunction(n)) for (const q of n.params) for (const nm of Object.keys(t.getBindingIdentifiers(q, false))) if (params.includes(nm)) rebinds = true;
      });
      if (!rebinds) {
        const uses = new Map<string, number>();
        const out = transform(cloneWithRefs(ret, ctx.ir), (n, parent) => {
          if (!t.isIdentifier(n)) return null;
          const i = params.indexOf(n.name);
          if (i < 0) return null;
          if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
          if (parent && (t.isObjectProperty(parent) || t.isJSXAttribute(parent)) && (parent as { key?: t.Node; name?: t.Node }).key === n) return null;
          const arg = args[i] ?? t.identifier('undefined');
          const count = uses.get(n.name) ?? 0;
          uses.set(n.name, count + 1);
          return count === 0 ? arg : cloneWithRefs(arg, ctx.ir);
        });
        if (t.isExpression(out)) return out;
      }
    }
  }
  return t.callExpression(fn, args);
}

function lowerJSX(node: t.JSXElement | t.JSXFragment, ctx: TemplateCtx): TNode {
  // `<AsPart part={asPart}>{panel}</AsPart>` where AsPart only calls `part(children)`: that call, written here
  const applied = t.isJSXElement(node) ? appliedRenderProp(node, ctx) : null;
  if (applied && ctx.depth < 8) {
    ctx.depth++;
    const nodes = lowerChild(applied, ctx);
    ctx.depth--;
    return nodes.length === 1 && nodes[0] ? nodes[0] : { type: 'fragment', children: nodes };
  }
  const children: TNode[] = [];
  // `<Menu>{(close) => <Item onClick={close} />}</Menu>`: children as a render function, a scoped default slot
  const renderChildren: AttrNode[] = [];
  const parentName = t.isJSXElement(node) ? jsxName(node.openingElement.name) : '';
  const toComponent = isComponentName(parentName) || (parentName.includes('.') && !ctx.motionNames.has(parentName.slice(0, parentName.indexOf('.'))));
  for (const child of t.react.buildChildren(node)) {
    if (t.isJSXSpreadChild(child)) {
      ctx.diag('spread-child', 'error', 'A spread child ({...items}) has no template form.', child);
      continue;
    }
    if (toComponent && (t.isArrowFunctionExpression(child) || t.isFunctionExpression(child)) && containsJSX(child)) {
      const slot = renderPropSlot('children', child, ctx);
      if (slot) {
        renderChildren.push(slot);
        continue;
      }
    }
    children.push(...lowerChild(child as t.Expression, ctx));
  }
  if (t.isJSXFragment(node)) return { type: 'fragment', children };
  const opening = node.openingElement;
  const fullName = jsxName(opening.name);
  if (fullName === 'style' || fullName === 'script') {
    ctx.diag('style-element', 'info', `A <${fullName}> element in the markup is rendered as a dynamic element (templates reserve the tag).`, node);
  }
  if (fullName === 'React.Fragment' || fullName === 'Fragment') {
    const keyAttr = opening.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' }));
    if (keyAttr && t.isJSXExpressionContainer(keyAttr.value) && t.isExpression(keyAttr.value.expression)) {
      return { type: 'keyed', key: keyAttr.value.expression, children };
    }
    return { type: 'fragment', children };
  }
  // React's <Suspense> shows its fallback while something inside suspends (a lazy component, use() of a promise, a
  // data library). Nothing in converted output suspends (async components and use() are refused, what lazy() loads is
  // imported (written/lazy.ts), a foreign component is refused), so it renders its children and the fallback never shows
  const reactName = opening.name.type === 'JSXIdentifier' ? ctx.react.named.get(fullName) : t.isJSXMemberExpression(opening.name) && t.isJSXIdentifier(opening.name.object) && ctx.react.namespaces.has(opening.name.object.name) ? opening.name.property.name : undefined;
  if (reactName === 'Suspense') {
    const fallback = opening.attributes.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'fallback' }));
    ctx.diag('suspense', 'info', `<${fullName}> renders its children: nothing in the converted output suspends (async components and use() are not converted, and what lazy() loads is imported), so ${fallback ? 'its fallback would never show and is left out' : 'it has nothing to wait for'}.`, node);
    return { type: 'fragment', children };
  }
  let motion: Record<string, t.Expression> | null = null;
  let tag = fullName;
  let component = isComponentName(fullName) || fullName.includes('.');
  const dot = fullName.indexOf('.');
  if (dot > 0 && ctx.motionNames.has(fullName.slice(0, dot))) {
    tag = fullName.slice(dot + 1);
    component = isComponentName(tag);
    motion = {};
  }
  if (ctx.wrapperNames?.has(fullName)) {
    ctx.diag('motion-wrapper', 'warning', `<${fullName}> coordinates layout animations, which are not converted: its children render as they are.`, opening);
    return { type: 'fragment', children };
  }
  if (ctx.presenceNames.has(fullName)) {
    const attrs = lowerAttributes(opening.attributes, 'AnimatePresence', true, ctx).attrs;
    return { type: 'presence', attrs, children };
  }
  const { attrs, key, motionProps } = lowerAttributes(opening.attributes, tag, component, ctx, motion !== null);
  attrs.push(...renderChildren);
  if (motion) motion = motionProps;
  // `<div {...props} />`: React renders the children the rest carries; a template has to say so with a slot
  const rest = (ctx.ir as { rest?: string | null }).rest;
  if (rest && !children.length && !VOID_ELEMENTS.has(tag) && attrs.some((a) => a.kind === 'spread' && t.isIdentifier(unwrap(a.expr), { name: rest }))) {
    const slot = restChildrenSlot(ctx);
    if (slot) children.push(slot);
  }
  const line = node.loc?.start.line;
  const element: ElementNode = { type: 'element', tag, ...(line ? { line } : {}), component, motion, attrs, children };
  if (key) return { type: 'keyed', key, children: [element] };
  return element;
}

/** The `children` props restChildrenSlot declared (they came in a rest, not from the source's own destructuring). */
const ADDED_CHILDREN = new WeakSet<PropDecl>();

// elements whose content is not markup: no slot is added in them
const VOID_ELEMENTS = new Set(['textarea', 'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** The default slot for children that arrive inside a props rest: a `children` prop is declared for it when missing. */
function restChildrenSlot(ctx: TemplateCtx): TNode | null {
  const props = ctx.ir.props;
  if (!props) return null;
  // the rest spread on a second element renders the same children again
  const added = props.find((p) => ADDED_CHILDREN.has(p));
  if (added) return { type: 'slot', name: 'default', prop: added.local, fallback: [] };
  // a component that takes `children` out itself has none left in its rest
  if (props.some((p) => p.key === 'children') || ctx.ir.bindings.has('children')) return null;
  const prop: PropDecl = { key: 'children', local: 'children', defaultValue: null, kind: 'children', type: null, optional: true, inherited: true, doc: null, templateDefault: null };
  ADDED_CHILDREN.add(prop);
  props.push(prop);
  declare(ctx.ir, { name: 'children', kind: 'prop', reactive: true });
  return { type: 'slot', name: 'default', prop: prop.local, fallback: [] };
}

function lowerAttributes(
  attributes: (t.JSXAttribute | t.JSXSpreadAttribute)[],
  tag: string,
  component: boolean,
  ctx: TemplateCtx,
  isMotion = false,
): { attrs: AttrNode[]; key: t.Expression | null; motionProps: Record<string, t.Expression> } {
  const attrs: AttrNode[] = [];
  const motionProps: Record<string, t.Expression> = {};
  let key: t.Expression | null = null;
  for (const attr of attributes) {
    if (t.isJSXSpreadAttribute(attr)) {
      attrs.push({ kind: 'spread', expr: attr.argument });
      continue;
    }
    const name = jsxName(attr.name);
    let expr: t.Expression | null = null;
    let jsxValue: t.JSXElement | t.JSXFragment | null = null;
    if (attr.value === null || attr.value === undefined) expr = null;
    else if (t.isStringLiteral(attr.value)) expr = attr.value;
    else if (t.isJSXExpressionContainer(attr.value)) {
      if (t.isJSXEmptyExpression(attr.value.expression)) continue;
      expr = attr.value.expression;
      const inner = unwrap(expr);
      if (t.isJSXElement(inner) || t.isJSXFragment(inner)) jsxValue = inner;
    } else if (t.isJSXElement(attr.value) || t.isJSXFragment(attr.value)) jsxValue = attr.value;

    if (name === 'key') {
      if (expr) key = expr;
      continue;
    }
    if (isMotion && MOTION_PROPS.has(name)) {
      motionProps[name] = expr ?? t.booleanLiteral(true);
      continue;
    }
    if (name === 'suppressHydrationWarning' || name === 'suppressContentEditableWarning') continue;
    if (name === 'ref') {
      // `ref={undefined}` (a test an inlined call decided) puts no ref
      if (expr && !isEmptyChild(unwrap(expr))) attrs.push({ kind: 'ref', expr });
      continue;
    }
    if (jsxValue) {
      if (component) attrs.push({ kind: 'slotProp', name, children: [lowerJSX(jsxValue, ctx)] });
      else ctx.diag('jsx-attribute', 'error', `JSX passed to the <${tag}> attribute "${name}".`, attr);
      continue;
    }
    if (expr && component && refsModuleJsx(expr, ctx)) {
      attrs.push({ kind: 'slotProp', name, children: lowerChild(expr, ctx) });
      continue;
    }
    if (expr && t.isIdentifier(unwrap(expr)) && component && ctx.jsxLocals.has((unwrap(expr) as t.Identifier).name)) {
      const local = ctx.jsxLocals.get((unwrap(expr) as t.Identifier).name);
      if (local) {
        attrs.push({ kind: 'slotProp', name, children: lowerChild(t.cloneNode(local, true), ctx) });
        continue;
      }
    }
    // markup written here, or read from a value holding it (`device ? content : undefined` with `content` an element)
    if (expr && component && (containsJSX(expr) || holdsMarkup(expr, ctx))) {
      const fn = unwrap(expr);
      if (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) {
        // a render prop (`actions={(picked) => <Bar/>}`): a scoped slot, a snippet with parameters
        const slot = renderPropSlot(name, fn, ctx);
        if (slot) attrs.push(slot);
        else ctx.diag('render-prop', 'error', `"${name}" on <${tag}> passes a render function whose body is more than one returned expression (statements, early returns); only \`(args) => markup\` converts.`, attr);
        continue;
      }
      // data that holds markup (`art={ink ? { list: draw(gem) } : undefined}`): each piece of markup a value of the
      // component's own, by name, and the data passed as written
      const data = markupInData(expr, name, ctx);
      if (data) {
        attrs.push({ kind: 'expr', name: name === 'className' ? 'class' : name, expr: data });
        continue;
      }
      // markup chosen by a condition (`art={ink ? <Drawing/> : undefined}`): passed only while it is there, as React
      // passes undefined otherwise
      const when = markupPresence(expr, ctx, 0);
      // the tests that decide whether it is there are the slot's own condition: its markup is what remains
      const peel = (e: t.Expression): t.Expression => {
        const x = unwrap(e);
        if (t.isConditionalExpression(x) && isEmptyChild(unwrap(x.alternate))) return peel(x.consequent);
        if (t.isConditionalExpression(x) && isEmptyChild(unwrap(x.consequent))) return peel(x.alternate);
        if (t.isLogicalExpression(x) && x.operator === '&&') return peel(x.right);
        return e;
      };
      if (when !== false) attrs.push({ kind: 'slotProp', name, children: lowerChild(when === true ? expr : peel(expr), ctx), ...(when !== true ? { when } : {}) });
      continue;
    }
    if (expr && containsJSX(expr)) {
      ctx.diag('jsx-attribute', 'error', `Elements passed to the <${tag}> attribute "${name}".`, attr);
      continue;
    }
    if (name === 'style' && expr && !t.isStringLiteral(expr)) {
      attrs.push({ kind: 'style', expr });
      continue;
    }
    if (name === 'dangerouslySetInnerHTML' && expr) {
      const inner = unwrap(expr);
      const html = t.isObjectExpression(inner)
        ? inner.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: '__html' }))?.value
        : t.memberExpression(inner, t.identifier('__html'));
      if (html && t.isExpression(html)) attrs.push({ kind: 'html', expr: html });
      continue;
    }
    if (/^on[A-Z]/.test(name) && expr && !t.isStringLiteral(expr)) {
      const capture = name.endsWith('Capture') && name !== 'onGotPointerCapture' && name !== 'onLostPointerCapture';
      const react = capture ? name.slice(0, -'Capture'.length) : name;
      attrs.push({ kind: 'event', name: component ? react : domEventName(react, tag, attributes), react, capture, handler: expr });
      continue;
    }
    const outName = component ? (name === 'className' ? 'class' : name) : domAttributeName(name);
    // `aria-hidden` alone is true, which React writes as the word: an empty `aria-hidden=""` means it is not hidden
    const starts = !component && (name === 'defaultValue' || name === 'defaultChecked') ? { starts: true as const } : {};
    if (expr === null && (/^(aria|data)-/.test(name) || (!component && TRUE_AS_A_WORD.has(name)))) attrs.push({ kind: 'static', name: outName, value: 'true' });
    else if (expr === null) attrs.push({ kind: 'bool', name: outName, ...starts });
    else if (t.isStringLiteral(expr)) attrs.push({ kind: 'static', name: outName, value: expr.value, ...starts });
    else {
      const inner = unwrap(expr);
      if (t.isStringLiteral(inner)) attrs.push({ kind: 'static', name: outName, value: inner.value, ...starts });
      else if (t.isTemplateLiteral(inner) && inner.expressions.length === 0) attrs.push({ kind: 'static', name: outName, value: inner.quasis[0]?.value.cooked ?? '', ...starts });
      else attrs.push({ kind: 'expr', name: outName, expr, ...starts });
    }
  }
  return { attrs, key, motionProps };
}

/** Attributes that are no switches: their value is the word `true` or `false`, and React writes it (BOOLEANISH_STRING of react-dom). */
const TRUE_AS_A_WORD: ReadonlySet<string> = new Set(['contentEditable', 'draggable', 'spellCheck', 'value', 'autoReverse', 'externalResourcesRequired', 'focusable', 'preserveAlpha']);

function newFunctionIR(name: string, file: string): FunctionIR {
  return { name, file, items: [], bindings: new Map(), refs: new WeakMap(), diagnostics: [], moduleNames: new Set() };
}

function declare(ir: FunctionIR, binding: Binding): void {
  ir.bindings.set(binding.name, binding);
}

/** Splits a function body into script items; returns the final returned expression and early-return branches. */
function lowerBody(
  fnPath: NodePath<t.Function>,
  ir: FunctionIR,
  ctx: LowerContext,
  isComponent: boolean,
  tctx: TemplateCtx,
  propsObject: string | null,
  mergeProps: (pattern: t.ObjectPattern) => boolean,
  /** moves a type declared in the body to module level; false when it cannot go there */
  hoistType: (stmt: t.TSTypeAliasDeclaration | t.TSInterfaceDeclaration) => boolean = () => false,
): { returns: t.Expression | null; early: { test: t.Expression; value: t.Expression | null }[] } {
  // `const useTheme = () => useContext(Theme)`: the context is read in a body, as in the long form
  if (t.isExpression(fnPath.node.body) && readsContext(fnPath.node.body, tctx.react)) fnPath.node.body = t.blockStatement([t.returnStatement(fnPath.node.body)]);
  const body = fnPath.node.body;
  const early: { test: t.Expression; value: t.Expression | null }[] = [];
  if (t.isExpression(body)) return { returns: body, early };
  let returns: t.Expression | null = null;
  const diag = tctx.diag;
  /** values declared by plain declarations of this body, which statements after them may go on building */
  const plainValues = new Set<string>();
  /** blocks that compute several values at once, with the values (each declared after it as `name = block.name`) */
  const multi = new Map<ScriptItem, string[]>();
  /** each early return's test, with the items that existed before it (the ones after it know the test failed) */
  const guards: { test: t.Expression; before: Set<ScriptItem> }[] = [];
  /** facts the test of an early-return branch gives the values that branch declares */
  const branchFacts = new Map<ScriptItem, t.Expression[]>();
  let idCounter = 0;

  // `useContext(Ctx)` / `use(Ctx)`: a context read of its own, first in the body (reading a context has no effect, so
  // React's order does not matter). Destructured, or read inside an expression (`useContext(Palette).led ?? fallback`),
  // the call reads a name made up for it, which the destructuring or the expression then reads.
  const contextNames = new Set<string>();
  const readContext = (read: NonNullable<ReturnType<typeof contextRead>>, name: string | null): t.Identifier => {
    let local = name;
    if (!local) {
      const lower = `${read.context.charAt(0).toLowerCase()}${read.context.slice(1)}`;
      const base = /Context$/.test(lower) ? lower : `${lower}Context`;
      local = base;
      for (let i = 2; ir.bindings.has(local) || fnPath.scope.hasBinding(local); i++) local = `${base}${i}`;
    }
    ir.items.push({ kind: 'context', name: local, context: read.context, hook: read.hook, call: read.call });
    declare(ir, { name: local, kind: 'derived', reactive: true });
    contextNames.add(local);
    const id = t.identifier(local);
    ir.refs.set(id, local);
    return id;
  };
  const liftNested = (node: t.Node): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const value: unknown = Reflect.get(node, key);
      const visit = (child: unknown, set: (n: t.Node) => void): void => {
        if (!t.isNode(child) || t.isFunction(child)) return;
        const read = contextRead(t.isExpression(child) ? unwrap(child) : child, tctx.react);
        if (read) set(t.isExpression(child) ? within(child, readContext(read, null)) : readContext(read, null));
        else liftNested(child);
      };
      if (Array.isArray(value)) value.forEach((v, i) => visit(v, (n) => (value[i] = n)));
      else visit(value, (n) => Reflect.set(node, key, n));
    }
  };
  body.body = body.body.flatMap((stmt) => {
    if (t.isVariableDeclaration(stmt)) {
      stmt.declarations = stmt.declarations.filter((d) => {
        const read = d.init ? contextRead(unwrap(d.init), tctx.react) : null;
        if (!read) return true;
        if (t.isIdentifier(d.id) && asserted(d.init!) === read.call) {
          readContext(read, d.id.name);
          return false;
        }
        d.init = within(d.init!, readContext(read, null));
        return true;
      });
      if (!stmt.declarations.length) return [];
    }
    liftNested(stmt);
    return [stmt];
  });
  /** `if (!ctx) throw new Error('… must be used inside …')`: a test of context reads only, ending in a throw */
  const contextGuard = (stmt: t.Statement): stmt is t.IfStatement => {
    if (!t.isIfStatement(stmt) || stmt.alternate) return false;
    const cons = stmt.consequent;
    if (!(t.isThrowStatement(cons) || (t.isBlockStatement(cons) && cons.body.length === 1 && t.isThrowStatement(cons.body[0])))) return false;
    let reads = 0;
    let others = 0;
    t.traverseFast(stmt.test, (n) => {
      const name = t.isIdentifier(n) ? ir.refs.get(n) : undefined;
      if (!name) return;
      if (contextNames.has(name)) reads++;
      else others++;
    });
    return reads > 0 && others === 0;
  };

  // `useId()` nested inside an expression becomes its own top-level id, so every target can call it at the top.
  const hoistIds = (expr: t.Node): void => {
    const replace = (node: t.Node): void => {
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const value = childAt(node, key);
        const visit = (child: unknown, set: (n: t.Node) => void): void => {
          if (!child || typeof child !== 'object' || !('type' in child)) return;
          const c = child as t.Node;
          if (hookName(c) === 'useId') {
            let name = idCounter === 0 ? 'uid' : `uid${idCounter + 1}`;
            while (ir.bindings.has(name) || fnPath.scope.hasBinding(name)) name = `uid${++idCounter + 1}`;
            idCounter++;
            ir.items.push({ kind: 'id', name });
            declare(ir, { name, kind: 'id', reactive: false });
            set(t.identifier(name));
            return;
          }
          replace(c);
        };
        if (Array.isArray(value)) value.forEach((v, i) => visit(v, (n) => (value[i] = n)));
        else visit(value, (n) => (setChildAt(node, key, n)));
      }
    };
    replace(expr);
  };

  // React hooks called inside an expression (`return useMemo(() => urls.map(load), [urls])`, `cb ?? useCallback(f, [])`)
  // are written as what they compute: a memo is a cache of a pure value, so its value in place (the derived value
  // around it is already recomputed when its inputs change); a callback is the function; useReducedMotion is the
  // media query. A hook declared on its own (`const x = useMemo(...)`) keeps the richer handling below.
  const inlineHooks = (root: t.Node, skipSelf: boolean): void => {
    const visit = (node: t.Node): void => {
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        const value = childAt(node, key);
        const swap = (child: t.Node): t.Node => {
          const name = hookName(child);
          const call = child as t.CallExpression;
          const fn = call.arguments?.[0];
          if ((name === 'useMemo' || name === 'useCallback') && fn && (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn))) {
            if (name === 'useCallback') return fn;
            if (t.isExpression(fn.body)) return t.parenthesizedExpression(fn.body);
            return t.callExpression(t.parenthesizedExpression(t.arrowFunctionExpression([], fn.body)), []);
          }
          if (name === 'useReducedMotion' && !call.arguments.length) {
            return t.memberExpression(t.callExpression(t.identifier('matchMedia'), [t.stringLiteral('(prefers-reduced-motion: reduce)')]), t.identifier('matches'));
          }
          return child;
        };
        if (Array.isArray(value)) {
          value.forEach((c, i) => {
            if (!c || typeof c !== 'object' || !('type' in c)) return;
            const next = swap(c as t.Node);
            value[i] = next;
            visit(next);
          });
        } else if (value && typeof value === 'object' && 'type' in value) {
          const next = swap(value as t.Node);
          setChildAt(node, key, next);
          visit(next);
        }
      }
    };
    if (skipSelf) visit(root);
    else {
      const holder = t.expressionStatement(root as t.Expression);
      visit(holder);
    }
  };
  for (const stmt of body.body) {
    // `const x = useMemo(...)` itself is handled as a declaration; hooks nested anywhere else are written in place
    if (t.isVariableDeclaration(stmt)) {
      for (const d of stmt.declarations) {
        if (!d.init) continue;
        if (hookName(unwrap(d.init))) inlineHooks(unwrap(d.init), true);
        else {
          const holder = t.variableDeclarator(t.identifier('_'), d.init);
          inlineHooks(holder, true);
          d.init = holder.init;
        }
      }
    } else inlineHooks(stmt, true);
  }

  /** The block of several values a name belongs to, if any. */
  const multiOf = (name: string): ScriptItem | undefined => [...multi.entries()].find(([, members]) => members.includes(name))?.[0];
  /** The item that declares a value of the body: its declaration, the block building it, or the block of several. */
  const ownerOf = (name: string): ScriptItem | undefined =>
    multiOf(name) ?? ir.items.find((i) => (i.kind === 'derived' && i.names.includes(name)) || (i.kind === 'block' && !i.returns && i.name === name));
  const readsAnyOf = (item: ScriptItem, names: ReadonlySet<string>): boolean => {
    let found = false;
    for (const value of Object.values(item)) {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (!t.isNode(v)) continue;
        t.traverseFast(v, (n) => {
          if (t.isIdentifier(n) && names.has(ir.refs.get(n) ?? '')) found = true;
        });
      }
    }
    return found;
  };
  /**
   * Adds a statement to the computation of the values it writes. One value: its declaration becomes a block that ends
   * by returning it. Several: one block declares them all, runs the statement, and returns them together
   * (`{ offsets, past }`); each value is then read from that object. False when that would change what other code
   * reads (something between the declarations and the statement reads one of them, as it stood before the statement).
   */
  const joinValues = (names: string[], stmt: t.Statement): boolean => {
    const owners = [...new Set(names.map(ownerOf))];
    if (owners.some((o) => !o)) return false;
    const parts = owners.filter((o): o is ScriptItem => !!o);
    const only = parts.length === 1 ? parts[0] : undefined;
    if (only?.kind === 'block' && multi.has(only)) {
      only.statements.splice(only.statements.length - 1, 0, stmt);
      return true;
    }
    if (only?.kind === 'block' && !only.returns) {
      only.statements.push(stmt);
      return true;
    }
    if (only?.kind === 'derived' && only.names.length === 1 && t.isIdentifier(only.id)) {
      const block: ScriptItem = { kind: 'block', name: only.id.name, statements: [declarationOf(only), stmt], type: only.type };
      ir.items[ir.items.indexOf(only)] = block;
      // it stands where the declaration stood, before the same early returns
      for (const g of guards) if (g.before.has(only)) g.before.add(block);
      return true;
    }
    if (only) return false;
    // several values
    if (!parts.every((o) => (o.kind === 'derived' && o.names.length === 1 && t.isIdentifier(o.id)) || (o.kind === 'block' && (!o.returns || multi.has(o))))) return false;
    const members: string[] = [];
    const removed = new Set<ScriptItem>();
    const ordered = [...parts].sort((a, b) => ir.items.indexOf(a) - ir.items.indexOf(b));
    const statements: t.Statement[] = [];
    // the values' declared types, which the values keep once read from the block
    const types = new Map<string, t.TSType | null>();
    for (const o of ordered) {
      removed.add(o);
      if (o.kind === 'derived') {
        members.push(...o.names);
        statements.push(declarationOf(o));
        for (const n of o.names) types.set(n, o.type);
      } else if (o.kind === 'block') {
        const own = multi.get(o);
        if (own) {
          members.push(...own);
          statements.push(...o.statements.slice(0, -1));
          // the values it gave out (`past = offsetsAndPast.past`) go with it
          for (const i of ir.items) {
            if (i.kind !== 'derived' || i.names.length !== 1 || !own.includes(i.names[0] ?? '') || !t.isMemberExpression(i.init) || !t.isIdentifier(i.init.object, { name: o.name })) continue;
            removed.add(i);
            types.set(i.names[0] ?? '', i.type);
          }
        } else {
          members.push(o.name);
          statements.push(...o.statements);
          types.set(o.name, o.type);
        }
      }
    }
    const first = ir.items.indexOf(ordered[0] as ScriptItem);
    const memberSet = new Set(members);
    if (ir.items.slice(first + 1).some((i) => !removed.has(i) && i.kind !== 'function' && i.kind !== 'effect' && readsAnyOf(i, memberSet))) return false;
    for (const o of ordered) {
      if (!multi.has(o) || o.kind !== 'block') continue;
      multi.delete(o);
      ir.bindings.delete(o.name);
    }
    statements.push(stmt, t.returnStatement(t.objectExpression(members.map((m) => t.objectProperty(t.identifier(m), t.identifier(m), false, true)))));
    let name = blockObjectName(members);
    for (let i = 2; ir.bindings.has(name) || fnPath.scope.hasBinding(name); i++) name = `${blockObjectName(members)}${i}`;
    ir.items = ir.items.filter((i) => !removed.has(i));
    const block: ScriptItem = { kind: 'block', name, statements, type: null, returns: true, members };
    ir.items.push(block);
    declare(ir, { name, kind: 'derived', reactive: false });
    multi.set(block, members);
    for (const m of members) {
      const object = t.identifier(name);
      ir.refs.set(object, name);
      ir.items.push({ kind: 'derived', id: t.identifier(m), names: [m], init: t.memberExpression(object, t.identifier(m)), memo: false, type: types.get(m) ?? null, declKind: 'const' });
    }
    return true;
  };

  /** locals holding elements declared with `let`, which a later switch or if chain may reassign (see choiceAfter) */
  const letNames = new Set<string>();
  for (const stmt of body.body) {
    if (t.isReturnStatement(stmt)) {
      returns = stmt.argument ?? t.nullLiteral();
      break;
    }
    // a case's own values (`case 'pro': { const inner = …; return …; }`): consts named nowhere else, no markup in them
    const seenLocal = new Set<string>();
    const caseLocals = (decls: t.Statement[]): boolean =>
      decls.every((l) => t.isVariableDeclaration(l) && l.kind === 'const' && l.declarations.every((d) => t.isIdentifier(d.id) && !!d.init && !containsJSX(d.init) && !ir.bindings.has(d.id.name) && !seenLocal.has(d.id.name) && !!seenLocal.add(d.id.name)));
    const cases = isComponent ? switchReturns(stmt, caseLocals) : null;
    if (cases) {
      // `switch (code) { case 'fi': return <Fi/>; … }`: one early-return branch per case, the default last; a case's values
      // exist only when its test holds (as an if chain's do)
      const declareCase = (locals: t.VariableDeclaration[] | undefined, facts: t.Expression[]): void => {
        for (const l of locals ?? []) {
          for (const d of l.declarations) {
            if (!t.isIdentifier(d.id) || !d.init) continue;
            const item: ScriptItem = { kind: 'derived', id: d.id, names: [d.id.name], init: d.init, memo: false, type: null, declKind: 'const' };
            ir.items.push(item);
            branchFacts.set(item, facts);
            declare(ir, { name: d.id.name, kind: 'derived', reactive: false });
            BRANCH_LOCALS.add(d.id);
          }
        }
      };
      for (const c of cases.branches) {
        declareCase(c.locals, [c.test]);
        guards.push({ test: c.test, before: new Set(ir.items) });
      }
      declareCase(cases.otherwiseLocals, []);
      early.push(...cases.branches.map((c) => ({ test: c.test, value: c.value })));
      if (cases.otherwise) {
        returns = cases.otherwise;
        break;
      }
      continue;
    }
    if (t.isIfStatement(stmt)) {
      // `if (cond) { const a = ...; return <A/>; }`: an early-return branch; its consts become (lazy) derived values
      // (in a hook, the branches fold into its returned value). `else if` chains are branches in the same order.
      const branch = (s: t.Statement): { locals: t.VariableDeclaration[]; ret: t.ReturnStatement } | null => {
        const list = t.isBlockStatement(s) ? s.body : [s];
        const last = list[list.length - 1];
        if (!t.isReturnStatement(last)) return null;
        const locals = list.slice(0, -1);
        if (!locals.every((l): l is t.VariableDeclaration => t.isVariableDeclaration(l) && l.kind === 'const' && l.declarations.every((d) => t.isIdentifier(d.id) && !!d.init && !containsJSX(d.init) && !ir.bindings.has(d.id.name)))) return null;
        return { locals: locals as t.VariableDeclaration[], ret: last };
      };
      const chain: { test: t.Expression; b: NonNullable<ReturnType<typeof branch>> }[] = [];
      let otherwise: NonNullable<ReturnType<typeof branch>> | null = null;
      let ok = true;
      for (let cur: t.Statement | null | undefined = stmt; cur; ) {
        if (t.isIfStatement(cur)) {
          const b = branch(cur.consequent);
          if (!b) {
            ok = false;
            break;
          }
          chain.push({ test: cur.test, b });
          cur = cur.alternate;
          continue;
        }
        otherwise = branch(cur);
        if (!otherwise) ok = false;
        break;
      }
      const isLast = body.body.indexOf(stmt) === body.body.length - 1;
      if (ok && chain.length && (!otherwise || isLast)) {
        // a branch's values exist only when its test holds (and, as for every value after a guard, earlier tests failed)
        const declareLocals = (locals: t.VariableDeclaration[], facts: t.Expression[]): void => {
          for (const l of locals) {
            for (const d of l.declarations) {
              if (!t.isIdentifier(d.id) || !d.init) continue;
              const item: ScriptItem = { kind: 'derived', id: d.id, names: [d.id.name], init: d.init, memo: false, type: null, declKind: 'const' };
              ir.items.push(item);
              branchFacts.set(item, facts);
              declare(ir, { name: d.id.name, kind: 'derived', reactive: false });
              BRANCH_LOCALS.add(d.id);
            }
          }
        };
        for (const { test, b } of chain) {
          declareLocals(b.locals, [test]);
          guards.push({ test, before: new Set(ir.items) });
          early.push({ test, value: b.ret.argument ?? null });
        }
        if (otherwise) {
          declareLocals(otherwise.locals, []);
          returns = otherwise.ret.argument ?? t.nullLiteral();
          break;
        }
        continue;
      }
    }
    if (t.isVariableDeclaration(stmt)) {
      for (const decl of stmt.declarations) {
        const init = decl.init ? unwrap(decl.init) : null;
        const hook = hookName(init);
        const call = t.isCallExpression(init) ? init : null;
        const id = decl.id;
        if (!t.isLVal(id)) continue;
        if (hook && call) {
          // `const [, redraw] = useState(0)`: the state nobody reads is named after its setter
          if ((hook === 'useState' || hook === 'useReducer') && t.isArrayPattern(id) && !id.elements[0] && t.isIdentifier(id.elements[1])) {
            const setter = id.elements[1].name;
            const base = /^set[A-Z]/.test(setter) ? `${setter.charAt(3).toLowerCase()}${setter.slice(4)}` : `${setter}State`;
            let name = base;
            for (let i = 2; ir.bindings.has(name) || fnPath.scope.hasBinding(name); i++) name = `${base}${i}`;
            id.elements[0] = t.identifier(name);
          }
          lowerHookDeclaration(hook, call, id, stmt, ir, ctx, diag);
          const reducer = ir.items.at(-1);
          // (`history<T>` names the function `history`)
          const named = reducer?.kind === 'reducer' && t.isTSInstantiationExpression(reducer.reducer) ? reducer.reducer.expression : reducer?.kind === 'reducer' ? reducer.reducer : null;
          if (reducer?.kind === 'reducer' && t.isIdentifier(named)) {
            const at = fnPath.scope.getBinding(named.name)?.path.node;
            const made = t.isVariableDeclarator(at) ? at.init : at;
            if (t.isFunction(made)) reducer.declared = made;
          }
          continue;
        }
        if (t.isObjectPattern(id) && propsObject && t.isIdentifier(init, { name: propsObject }) && mergeProps(id)) continue;
        if (t.isIdentifier(id) && init && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init))) {
          // a function that picks module markup by its arguments (`const ic = (n) => icons?.[n] ?? ICONS[n]`) is a render
          // helper too: its body is written where the markup calls it, so the module table is read in markup only
          if (isComponent && (containsJSX(init) || (picksModuleMarkup(init) && refsModuleJsx(init, tctx)))) {
            tctx.renderFns.set(id.name, init);
            (tctx.renderFnAfter ??= new Map()).set(id.name, ir.items[ir.items.length - 1] ?? null);
            continue;
          }
          // (`const onKeys: KeyHandler = (e) => …`: the declaration's type types its parameters)
          const declared = t.isTSTypeAnnotation(id.typeAnnotation) ? id.typeAnnotation.typeAnnotation : null;
          ir.items.push({ kind: 'function', name: id.name, node: init, ...(declared ? { type: declared } : {}) });
          declare(ir, { name: id.name, kind: 'function', reactive: false });
          continue;
        }
        // a value built from another one holding elements (`const heading = title ?? totalNode`) holds elements too
        const readsMarkup = (e: t.Node): boolean => {
          let found = false;
          t.traverseFast(e, (n) => {
            if (t.isIdentifier(n) && tctx.jsxLocals.has(n.name) && !ir.bindings.has(n.name)) found = true;
            // (a call of the component's own render helper: `custom === 'pill' ? shapeBox(4, 9) : null`)
            if (t.isCallExpression(n) && t.isIdentifier(n.callee) && tctx.renderFns.has(n.callee.name) && !ir.bindings.has(n.callee.name)) found = true;
          });
          return found;
        };
        if (isComponent && t.isIdentifier(id) && init && (containsJSX(init) || refsModuleJsx(init, tctx) || readsMarkup(init))) {
          tctx.jsxLocals.set(id.name, init);
          if (stmt.kind === 'let') letNames.add(id.name);
          continue;
        }
        if (init) hoistIds(init);
        const names = patternNames(id);
        const typeAnn = t.isIdentifier(id) && t.isTSTypeAnnotation(id.typeAnnotation) ? id.typeAnnotation.typeAnnotation : null;
        // the value keeps the source's assertion (`[…].filter(Boolean) as Step[]`, `[…] as const`): it is the value's type
        let value = decl.init && init && init !== decl.init ? asserted(decl.init) : init;
        if (!value) {
          value = t.identifier('undefined');
          NO_INIT.add(value);
        }
        ir.items.push({ kind: 'derived', id, names, init: value, memo: false, type: typeAnn, declKind: stmt.kind === 'let' ? 'let' : stmt.kind === 'var' ? 'var' : 'const' });
        for (const name of names) {
          declare(ir, { name, kind: 'derived', reactive: false });
          plainValues.add(name);
        }
      }
      continue;
    }
    if (t.isFunctionDeclaration(stmt) && stmt.id) {
      if (isComponent && containsJSX(stmt)) {
        tctx.renderFns.set(stmt.id.name, stmt);
        (tctx.renderFnAfter ??= new Map()).set(stmt.id.name, ir.items[ir.items.length - 1] ?? null);
        continue;
      }
      ir.items.push({ kind: 'function', name: stmt.id.name, node: stmt });
      declare(ir, { name: stmt.id.name, kind: 'function', reactive: false });
      continue;
    }
    if (t.isExpressionStatement(stmt)) {
      const hook = hookName(stmt.expression);
      if (hook && t.isCallExpression(stmt.expression)) {
        lowerHookStatement(hook, stmt.expression, ir, ctx, diag);
        continue;
      }
    }
    // a component's providers are fixed by where it sits in the tree: the check that one is there runs once, at setup
    if (contextGuard(stmt)) {
      const tested = new Set<string>();
      t.traverseFast(stmt.test, (n) => {
        const name = t.isIdentifier(n) ? ir.refs.get(n) : undefined;
        if (name) tested.add(name);
      });
      for (const item of ir.items) if (item.kind === 'context' && tested.has(item.name)) item.guarded = true;
      ir.items.push({ kind: 'statement', node: stmt, guard: true });
      continue;
    }
    // a type declared in the body (`type Tile = …`) does nothing at run time: it is declared at module level
    if (t.isTSTypeAliasDeclaration(stmt) || t.isTSInterfaceDeclaration(stmt)) {
      if (!hoistType(stmt)) ir.items.push({ kind: 'statement', node: stmt });
      continue;
    }
    let setsState = false;
    let returnsInside = false;
    // a function declared inside may return; only a return of the statement itself leaves the component
    const findReturns = (n: t.Node): void => {
      if (t.isFunction(n)) return;
      if (t.isReturnStatement(n)) returnsInside = true;
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const value: unknown = Reflect.get(n, key);
        for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child)) findReturns(child);
      }
    };
    findReturns(stmt);
    // a setter called by a handler of an element the statement builds (`out.push(<b onClick={() => setPicked(x)} />)`)
    // runs when the element is clicked, not while rendering: it does not make the statement adjust state
    const findSetters = (n: t.Node, handler: boolean): void => {
      if (!handler && t.isCallExpression(n) && t.isIdentifier(n.callee)) {
        const name = ir.refs.get(n.callee);
        if (name && ir.bindings.get(name)?.kind === 'setter') setsState = true;
      }
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const value: unknown = Reflect.get(n, key);
        for (const child of Array.isArray(value) ? value : [value]) {
          if (!t.isNode(child)) continue;
          const inHandler = handler || (t.isJSXAttribute(n) && t.isJSXExpressionContainer(child) && t.isFunction(child.expression));
          findSetters(child, inHandler);
        }
      }
    };
    findSetters(stmt, false);
    const writes = statementWrites(stmt, ir, plainValues);
    const logging = logs(stmt);
    // a statement that only builds up values declared above (`if (x) style.color = c`, a loop filling an array and
    // summing a total) is part of computing them: it joins the block that computes them, re-run whenever what it reads
    // changes, as React re-runs it on every render
    if (!returnsInside && !setsState && !logging && writes.values.length && !writes.refs.length && !writes.others.length && !writes.outer.length && joinValues(writes.values, stmt)) continue;
    // React's "adjust state while rendering" (`if (prop !== seen) setSeen(prop)`) becomes a pre-render watcher
    if (setsState && !returnsInside) {
      diag('render-state', 'info', 'State adjusted while rendering becomes a watcher that runs before each render.', stmt);
      ir.items.push({ kind: 'effect', phase: 'render', deps: null, body: t.blockStatement([stmt]), core: null });
      continue;
    }
    // a statement with no effect at all (`void _as;` to quiet a lint rule, a bare name): nothing to keep
    if (t.isExpressionStatement(stmt) && effectFree(stmt.expression)) continue;
    // `let mark = <A/>; if (high) mark = <B/>;`: the value holding elements becomes the choice (see assignedChoice)
    const reassigned = isComponent && (t.isIfStatement(stmt) || t.isSwitchStatement(stmt)) ? writtenIds(stmt) : [];
    const only = reassigned[0];
    const local = only && reassigned.every((id) => id.name === only.name) && !ir.bindings.has(only.name) ? tctx.jsxLocals.get(only.name) : undefined;
    const chosen = only && local && letNames.has(only.name) ? choiceAfter(only.name, local, stmt) : null;
    if (only && chosen) {
      tctx.jsxLocals.set(only.name, chosen);
      continue;
    }
    if (containsJSX(stmt)) {
      diag('jsx-in-script', 'error', `A ${stmt.type} in the render body builds elements imperatively; it has no template form.`, stmt);
      const diagnostic = ir.diagnostics[ir.diagnostics.length - 1];
      if (isComponent && diagnostic) (ir.keptMarkup ??= []).push({ kind: 'statement', node: stmt, reactive: false, after: ir.items[ir.items.length - 1] ?? null, diagnostic });
      continue;
    }
    // a ref kept in step with the render (`latest.current = onChange`, `if (!cache.current) cache.current = new Map()`):
    // a watcher that runs before each render whenever what it reads changes, so the ref holds what React's would
    if (!returnsInside && !logging && writes.refs.length && !writes.values.length && !writes.others.length && !writes.outer.length) {
      diag('render-ref', 'info', `${writes.refs.join(', ')} ${writes.refs.length > 1 ? 'are' : 'is'} written while rendering: a watcher writes ${writes.refs.length > 1 ? 'them' : 'it'} before each render, whenever what the statement reads changes.`, stmt);
      // a comment after it belongs to what follows, not inside the watcher
      stmt.trailingComments = null;
      ir.items.push({ kind: 'effect', phase: 'render', deps: null, body: t.blockStatement([stmt]), core: null });
      continue;
    }
    if (returnsInside) {
      diag('render-statement', 'error', `A ${stmt.type} in the render body returns from the component in a way the compiler cannot turn into a template branch (only \`if (…) return …\` chains and a \`switch\` whose every case returns can).`, stmt);
      continue;
    }
    const why = logging
      ? 'it logs while rendering'
      : writes.outer.length
        ? `it changes ${writes.outer.join(', ')}, declared outside the component, while rendering`
        : writes.others.length
          ? `it changes ${writes.others.join(', ')} (not a value the body declares) while rendering`
          : writes.refs.length && writes.values.length
            ? `it both computes ${writes.values.join(', ')} and writes ${writes.refs.join(', ')}`
            : writes.values.length
              ? `it changes ${writes.values.join(', ')}, which other code reads before this statement or which a destructuring declares, so the statement cannot join computing ${writes.values.length > 1 ? 'them' : 'it'}`
              : 'it computes no value the component declares (an effect of rendering)';
    diag('render-statement', 'warning', `A ${stmt.type} in the render body runs once at setup in the target, not on every render: ${why}.`, stmt);
    ir.items.push({ kind: 'statement', node: stmt });
  }
  // a block computing several values: the names inside it are its own locals, not reads of the values it computes
  for (const [block, members] of multi) {
    if (block.kind !== 'block') continue;
    const own = new Set(members);
    for (const s of block.statements) {
      t.traverseFast(s, (n) => {
        if (t.isIdentifier(n) && own.has(ir.refs.get(n) ?? '')) ir.refs.delete(n);
      });
    }
  }
  // a prop's own declared type names the narrowed type in every target (a script-side `typeof prop` would not)
  const declaredType = (path: t.Expression): t.TSType | null => {
    const props = tctx.ir.props ?? [];
    if (t.isIdentifier(path)) return props.find((p) => p.local === path.name)?.type ?? null;
    const member = t.isMemberExpression(path) && !path.computed && propsObject && t.isIdentifier(path.object, { name: propsObject }) ? path.property : null;
    return t.isIdentifier(member) ? (props.find((p) => p.key === member.name)?.type ?? null) : null;
  };
  if (isComponent) narrowAfterGuards(ir, guards, branchFacts, declaredType);
  else {
    // a hook's values are derived the same way: its aliased conditions lose their narrowing just as a component's do
    for (const item of ir.items) {
      const roots = item.kind === 'derived' ? [item.init] : item.kind === 'block' ? item.statements : item.kind === 'function' ? [item.node] : [];
      for (const root of roots) narrowByAliases(root, ir, true);
    }
  }
  // values assembled from elements in statements (`const rows = []; for (...) rows.push(<li/>)`) cannot run as script
  // a value built by calling a render helper (`shape = round ? shapeBox(8) : null`) holds elements just the same
  const markup = (node: t.Node): boolean => {
    if (containsJSX(node)) return true;
    let calls = false;
    t.traverseFast(node, (n) => {
      if (t.isCallExpression(n) && t.isIdentifier(n.callee) && tctx.renderFns.has(n.callee.name)) calls = true;
    });
    return calls;
  };
  // the item each kept piece of markup follows (KeptMarkup.after): the last item kept at or before it
  let lastKept: ScriptItem | null = null;
  const settled = new Map<ScriptItem, ScriptItem | null>();
  const keptBefore = ir.keptMarkup?.length ?? 0;
  const settle = (item: ScriptItem): ScriptItem[] => {
    const jsx = item.kind === 'block' ? item.statements.some((s) => markup(s)) : item.kind === 'derived' ? markup(item.init) : item.kind === 'function' && !isComponent ? markup(item.node) : false;
    if (!jsx) return [item];
    if (isComponent && ((item.kind === 'derived' && item.memo) || (item.kind === 'block' && item.returns)) && item.deps) {
      const code = item.kind === 'derived' ? item.init : t.blockStatement(item.statements);
      const name = item.kind === 'derived' ? item.names.join(', ') : item.name;
      const each = differsEachTime(code, fnPath.scope);
      if (each) diag('memo-markup', 'warning', `${name} is markup React makes once for its list and keeps. A template has no markup that is kept: ${each} in it is asked again when the template is worked out again, so what it shows then changes. Keep the values in the useMemo (or useState(() => …)) and write the markup from them.`, code.loc ? code : (item.deps[0] ?? (item.kind === 'block' ? item.statements[0] : null)));
    }
    // `const squares = useMemo(() => cells.map((c) => <i/>), [cells])`: markup, written where the template renders it;
    // an effect listing it follows what React re-created it on
    if (item.kind === 'derived' && item.memo && item.deps && isComponent && t.isIdentifier(item.id) && !readOutsideDeps(item.id.name, ir, item)) {
      const name = item.id.name;
      const deps = item.deps;
      tctx.jsxLocals.set(name, item.init);
      for (const other of ir.items) {
        if (other.kind !== 'effect' || !other.deps) continue;
        const listed = new Set(other.deps.flatMap((d) => (t.isIdentifier(d) ? [d.name] : [])));
        other.deps = other.deps.flatMap((d) => (t.isIdentifier(d, { name }) ? deps.filter((x) => !(t.isIdentifier(x) && listed.has(x.name))).map((x) => cloneWithRefs(x, ir)) : [d]));
      }
      ir.bindings.delete(name);
      return [];
    }
    // `const cells = useMemo(() => { const peak = …; return grid.cells.map(…); })`: its consts become values of the
    // component, and the markup it returns is written where `cells` is used, like any local holding elements
    // `const cells = []; for (…) cells.push(<i style={…} />)`: the loop pushes the values each element reads, and the
    // template renders one element per entry
    // M4: not when script code reads the elements themselves (`out[0].props`): it would read the values pushed instead
    if (item.kind === 'block' && isComponent && !item.returns && !readsElementsOf(item.name, ir, item)) {
      const list = markupList(item.name, item.statements, ir, tctx);
      if (list) {
        tctx.markupLists.set(item.name, list.row);
        return [{ ...item, statements: list.statements, type: null }];
      }
    }
    if (item.kind === 'block' && isComponent) {
      const opened = openMarkupBlock(item.name, item.statements, ir, markup);
      if (opened) {
        tctx.jsxLocals.set(item.name, opened.markup);
        return opened.items;
      }
      // `let face; switch (design) { case 'mesh': face = <Mesh/>; break; … }`: the value each path assigns, as a choice
      const chosen = assignedChoice(item.name, item.statements);
      if (chosen) {
        tctx.jsxLocals.set(item.name, chosen);
        ir.bindings.delete(item.name);
        return [];
      }
    }
    const names = item.kind === 'block' ? [item.name] : item.kind === 'derived' ? item.names : item.kind === 'function' ? [item.name] : [];
    for (const n of names) tctx.jsxValues.add(n);
    // M4: a block of several values starts with declarations made anew (no line): its first statement as written
    const at = item.kind === 'block' ? (item.statements[0]?.loc ? item.statements[0] : (item.statements.find((s) => s.loc) ?? null)) : null;
    diag('jsx-in-script', 'error', `${names.join(', ')} is built imperatively out of elements; it has no template form.`, at);
    const diagnostic = ir.diagnostics[ir.diagnostics.length - 1];
    if (isComponent && diagnostic && (item.kind === 'block' || item.kind === 'derived' || item.kind === 'function')) (ir.keptMarkup ??= []).push({ kind: 'value', item, names, reactive: false, after: lastKept, diagnostic });
    return [];
  };
  // M4: a block of several values holding elements, of which the component reads one only (`parts` of `{ parts, at }`)
  if (isComponent && ctx.soleMarkupMembers) ir.items = soleMarkupMember(ir, body, markup);
  ir.items = ir.items.flatMap((item) => {
    const out = settle(item);
    lastKept = out[out.length - 1] ?? lastKept;
    settled.set(item, lastKept);
    return out;
  });
  // a statement kept before this pass followed an item the pass may have replaced or left out
  for (const k of ir.keptMarkup?.slice(0, keptBefore) ?? []) if (k.kind !== 'expression') k.after = k.after ? (settled.get(k.after) ?? null) : null;
  for (const [name, after] of tctx.renderFnAfter ?? []) tctx.renderFnAfter?.set(name, after ? (settled.get(after) ?? null) : null);
  // a list filled after other values were declared (`const cells = []; const stride = …; for (…) cells.push(…)`) runs
  // once they exist: it moves after the last value its statements read, unless something between reads the list
  for (const name of tctx.markupLists.keys()) {
    const at = ir.items.findIndex((i) => i.kind === 'block' && i.name === name);
    const item = ir.items[at];
    if (!item || item.kind !== 'block') continue;
    const reads = new Set<string>();
    for (const st of item.statements) {
      t.traverseFast(st, (n) => {
        const b = t.isIdentifier(n) ? ir.refs.get(n) : undefined;
        if (b) reads.add(b);
      });
    }
    let last = at;
    let blocked = false;
    ir.items.forEach((other, j) => {
      if (j <= at) return;
      if (itemNames(other).some((n) => reads.has(n))) last = j;
    });
    for (const other of ir.items.slice(at + 1, last + 1)) {
      for (const value of Object.values(other)) {
        for (const v of Array.isArray(value) ? value : [value]) {
          if (!t.isNode(v)) continue;
          t.traverseFast(v, (n) => {
            if (t.isIdentifier(n) && ir.refs.get(n) === name) blocked = true;
          });
        }
      }
    }
    if (last > at && !blocked) {
      ir.items.splice(at, 1);
      ir.items.splice(last, 0, item);
    }
  }
  // script code that reads a value holding elements (a handler, an effect): it has no such value
  if (isComponent) {
    const reported = new Set<string>();
    for (const item of ir.items) {
      for (const value of Object.values(item)) {
        for (const v of Array.isArray(value) ? value : [value]) {
          if (!t.isNode(v)) continue;
          t.traverseFast(v, (n) => {
            const name = t.isIdentifier(n) ? ir.refs.get(n) : undefined;
            if (!name || reported.has(name) || ir.bindings.has(name) || !(tctx.jsxLocals.has(name) || tctx.renderFns.has(name))) return;
            reported.add(name);
            diag('jsx-in-script', 'error', `"${name}" holds elements and script code reads it (a handler, an effect or a value); elements have no value outside a template.`, n);
          });
        }
      }
    }
  }
  return { returns, early };
}

/** A read the narrowing below can name: `user`, `props.user`, `data.items` (a name and plain property reads). */
function pathKey(e: t.Node): string | null {
  if (t.isIdentifier(e)) return e.name;
  if (t.isTSNonNullExpression(e)) return pathKey(e.expression);
  if (t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.property)) {
    const object = pathKey(e.object);
    return object ? `${object}.${e.property.name}` : null;
  }
  return null;
}

/** The paths a test proves hold a value (neither null nor undefined), when it is true (`holds`) or false. */
export function nonNullFacts(test: t.Expression, holds: boolean, out: Set<string>): void {
  const e = unwrap(test);
  if (t.isUnaryExpression(e, { operator: '!' })) {
    nonNullFacts(e.argument, !holds, out);
    return;
  }
  if (t.isLogicalExpression(e)) {
    // `!a || !b` failed: both hold; `a && b` held: both hold
    if ((e.operator === '||' && !holds) || (e.operator === '&&' && holds)) {
      nonNullFacts(e.left, holds, out);
      nonNullFacts(e.right, holds, out);
    }
    return;
  }
  if (t.isBinaryExpression(e) && (e.operator === '==' || e.operator === '===' || e.operator === '!=' || e.operator === '!==')) {
    const nullish = (x: t.Node): boolean => t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' });
    const path = nullish(e.right) ? e.left : nullish(e.left) ? e.right : null;
    const equal = e.operator === '==' || e.operator === '===';
    const key = path ? pathKey(path) : null;
    if (key && equal !== holds) out.add(key);
    // `image?.src === src` holding: the chain reached `src`, so `image` is there (as TypeScript narrows it in React's
    // code, which reads `image.w` after it only because it type-checked)
    if (!path && equal === holds && (e.operator === '===' || e.operator === '!==')) {
      for (const side of [e.left, e.right]) {
        const chain = t.isExpression(side) ? unwrap(side) : null;
        if (t.isOptionalMemberExpression(chain) && chain.optional) {
          const object = pathKey(chain.object);
          if (object) out.add(object);
        }
      }
    }
    return;
  }
  const key = pathKey(e);
  if (key && holds) out.add(key);
  // `items?.length` true: the chain reached `length`, so `items` is there (TypeScript narrows it so)
  for (let link: t.Node = e; holds && (t.isOptionalMemberExpression(link) || t.isMemberExpression(link)); link = link.object) {
    const object = t.isOptionalMemberExpression(link) && link.optional ? pathKey(link.object) : null;
    if (object) out.add(object);
  }
}

/** A discriminant a test proves: the object read, the member compared and the literal values it may hold. */
interface Discriminant {
  path: t.Expression;
  key: string;
  values: (t.StringLiteral | t.NumericLiteral | t.BooleanLiteral)[];
}

/**
 * The discriminants a test proves when it is true (`holds`) or false: `shape.kind !== 'circle'` failed proves
 * `shape.kind` is 'circle'; `x.kind === 'a' || x.kind === 'b'` held proves it is one of the two.
 */
function discriminantFacts(test: t.Expression, holds: boolean, out: Map<string, Discriminant>): void {
  const e = unwrap(test);
  if (t.isUnaryExpression(e, { operator: '!' })) {
    discriminantFacts(e.argument, !holds, out);
    return;
  }
  if (t.isLogicalExpression(e)) {
    if ((e.operator === '||' && !holds) || (e.operator === '&&' && holds)) {
      discriminantFacts(e.left, holds, out);
      discriminantFacts(e.right, holds, out);
    } else if ((e.operator === '||' && holds) || (e.operator === '&&' && !holds)) {
      // one side or the other: a fact only when both sides name the same member (their values together)
      const left = new Map<string, Discriminant>();
      const right = new Map<string, Discriminant>();
      discriminantFacts(e.left, holds, left);
      discriminantFacts(e.right, holds, right);
      for (const [k, d] of left) {
        const other = right.get(k);
        if (other && other.key === d.key && !out.has(k)) out.set(k, { ...d, values: [...d.values, ...other.values] });
      }
    }
    return;
  }
  if (!t.isBinaryExpression(e) || !/^[!=]==?$/.test(e.operator) || !t.isExpression(e.left)) return;
  const literal = (x: t.Node): x is t.StringLiteral | t.NumericLiteral | t.BooleanLiteral => t.isStringLiteral(x) || t.isNumericLiteral(x) || t.isBooleanLiteral(x);
  const [member, value] = literal(e.right) ? [unwrap(e.left), e.right] : literal(e.left) ? [unwrap(e.right), e.left] : [null, null];
  if (!value || !t.isMemberExpression(member) || member.computed || !t.isIdentifier(member.property)) return;
  const equal = e.operator === '==' || e.operator === '===';
  const key = pathKey(member.object);
  if (key && equal === holds && !out.has(key)) out.set(key, { path: member.object, key: member.property.name, values: [value] });
}

/**
 * The reads of a member other than the discriminant on a narrowed path state the narrowed type, as React's types knew
 * it: `shape.r` after `if (shape.kind !== 'circle') return null` is `(shape as Extract<typeof shape, { kind: 'circle' }>).r`.
 */
function assertDiscriminants(root: t.Node, facts: ReadonlyMap<string, Discriminant>, declaredType: (path: t.Expression) => t.TSType | null): void {
  const narrowed = (object: t.Expression, d: Discriminant): t.Expression => {
    const literal = t.tsTypeLiteral([t.tsPropertySignature(t.identifier(d.key), t.tsTypeAnnotation(d.values.length === 1 && d.values[0] ? t.tsLiteralType(t.cloneNode(d.values[0])) : t.tsUnionType(d.values.map((v) => t.tsLiteralType(t.cloneNode(v))))))]);
    // `typeof shape`, `typeof props.shape`
    const query = (e: t.Expression): t.TSEntityName | null => {
      if (t.isIdentifier(e)) return t.identifier(e.name);
      if (!t.isMemberExpression(e) || e.computed || !t.isIdentifier(e.property)) return null;
      const object = query(e.object);
      return object ? t.tsQualifiedName(object, t.identifier(e.property.name)) : null;
    };
    const declared = declaredType(d.path);
    const name = declared ? null : query(d.path);
    const whole = declared ? t.cloneNode(declared, true) : name ? t.tsTypeQuery(name) : null;
    if (!whole) return object;
    return t.tsAsExpression(object, t.tsTypeReference(t.identifier('Extract'), t.tsTypeParameterInstantiation([whole, literal])));
  };
  const visit = (node: t.Node): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters') continue;
      const value: unknown = Reflect.get(node, key);
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (t.isNode(child)) visit(child);
    }
    if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && !node.computed && t.isIdentifier(node.property) && t.isExpression(node.object)) {
      const k = pathKey(node.object);
      const d = k ? facts.get(k) : undefined;
      if (d && d.key !== node.property.name) node.object = narrowed(node.object, d);
    }
  };
  visit(root);
}

/**
 * Code after `if (!user) return null;` knows `user` holds a value, and TypeScript narrowed it so in React. Moved into
 * a derived value, a block or a function of the component, that code no longer follows the test: each read of such a
 * path where TypeScript needs the value (a property read, a call, an argument, a value) states it with `!`, which is
 * what React's types already knew. A value after the test is only ever read where the test failed (the template's
 * branch for the main return, or other values after it), so the statement is true wherever it runs.
 */
function narrowAfterGuards(ir: FunctionIR, guards: { test: t.Expression; before: Set<ScriptItem> }[], branchFacts: Map<ScriptItem, t.Expression[]>, declaredType: (path: t.Expression) => t.TSType | null): void {
  for (const item of ir.items) {
    if (item.kind !== 'derived' && item.kind !== 'block' && item.kind !== 'function') continue;
    const paths = new Set<string>();
    const discriminants = new Map<string, Discriminant>();
    for (const g of guards) {
      if (g.before.has(item)) continue;
      nonNullFacts(g.test, false, paths);
      discriminantFacts(g.test, false, discriminants);
    }
    for (const f of branchFacts.get(item) ?? []) {
      nonNullFacts(f, true, paths);
      discriminantFacts(f, true, discriminants);
    }
    const roots = item.kind === 'derived' ? [item.init] : item.kind === 'block' ? item.statements : [item.node];
    for (const root of roots) {
      if (paths.size) assertPaths(root, paths);
      if (discriminants.size) assertDiscriminants(root, discriminants, declaredType);
      narrowByAliases(root, ir, true);
    }
  }
}

/**
 * An aliased condition (`const ready = image !== null && loaded`, then `ready ? image.w : 0`) narrows `image` in React's
 * code, both being consts of one render. As a derived value, `ready` no longer tells TypeScript anything about
 * `image`: the branch it guards states what the alias proved, with `!` on those paths.
 */
function narrowByAliases(root: t.Node, ir: FunctionIR, direct = false): void {
  const aliasFacts = (test: t.Node): Set<string> | null => {
    const e = t.isExpression(test) ? unwrap(test) : test;
    if (!t.isIdentifier(e)) return null;
    const alias = ir.items.find((i): i is Extract<ScriptItem, { kind: 'derived' }> => i.kind === 'derived' && t.isIdentifier(i.id) && i.id.name === e.name);
    if (!alias) return null;
    const facts = new Set<string>();
    nonNullFacts(alias.init, true, facts);
    return facts.size ? facts : null;
  };
  // the branch itself may be the path (`isControlled ? controlled : internal`): its value is then stated too
  const whole = (branch: t.Expression, facts: ReadonlySet<string>): t.Expression => {
    const k = t.isTSNonNullExpression(branch) ? null : pathKey(branch);
    return k && facts.has(k) ? t.tsNonNullExpression(branch) : branch;
  };
  // `direct`: a test on the function's own state or derived value (`specs ? rows.map((r) => specs[r.id]) : rows`) holds
  // inside the callbacks of its branch in React, the value being a const of the render; Vue reads it as `.value` and
  // TypeScript forgets a test on a property inside a function, so the reads in those functions state it
  const ownFacts = (test: t.Expression, holds: boolean): Set<string> | null => {
    const facts = new Set<string>();
    nonNullFacts(test, holds, facts);
    const kept = [...facts].filter((p) => {
      const kind = ir.bindings.get(p.split('.')[0] ?? '')?.kind;
      return kind === 'state' || kind === 'derived';
    });
    return kept.length ? new Set(kept) : null;
  };
  const inFunctions = (branch: t.Node | null | undefined, facts: ReadonlySet<string> | null): void => {
    if (!branch || !facts) return;
    t.traverseFast(branch, (f) => {
      if (t.isFunction(f)) assertPaths(f.body, facts);
    });
  };
  t.traverseFast(root, (n) => {
    if (t.isConditionalExpression(n) || t.isIfStatement(n)) {
      const facts = aliasFacts(n.test);
      if (facts) assertPaths(n.consequent, facts);
      if (facts && t.isConditionalExpression(n)) n.consequent = whole(n.consequent, facts);
      if (direct) {
        inFunctions(n.consequent, ownFacts(n.test, true));
        inFunctions(n.alternate, ownFacts(n.test, false));
      }
    } else if (t.isLogicalExpression(n) && n.operator === '&&') {
      const facts = aliasFacts(n.left);
      if (facts) assertPaths(n.right, facts);
      if (facts) n.right = whole(n.right, facts);
      if (direct) inFunctions(n.right, ownFacts(n.left, true));
    }
  });
}

/** Wraps the reads of the given paths in `!` where TypeScript needs a value (see narrowAfterGuards). */
export function assertPaths(root: t.Node, paths: ReadonlySet<string>): void {
  const plain = (parent: t.Node, key: string): boolean => {
    // places where a missing value is fine to TypeScript, or that are not reads
    if (t.isUnaryExpression(parent) || t.isBinaryExpression(parent) || t.isLogicalExpression(parent) || t.isTemplateLiteral(parent)) return true;
    if ((t.isIfStatement(parent) || t.isConditionalExpression(parent) || t.isWhileStatement(parent) || t.isDoWhileStatement(parent) || t.isForStatement(parent)) && key === 'test') return true;
    if ((t.isOptionalMemberExpression(parent) || t.isOptionalCallExpression(parent)) && (key === 'object' || key === 'callee')) return true;
    if (t.isTSNonNullExpression(parent) || t.isUpdateExpression(parent) || t.isVariableDeclarator(parent) && key === 'id') return true;
    if (t.isAssignmentExpression(parent) && key === 'left') return true;
    if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'property' && !parent.computed) return true;
    if ((t.isObjectProperty(parent) || t.isObjectMethod(parent)) && key === 'key' && !parent.computed) return true;
    if (t.isFunction(parent) && key === 'params') return true;
    return false;
  };
  const visit = (node: t.Node): void => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters') continue;
      const value: unknown = Reflect.get(node, key);
      const handle = (child: t.Node, set: (n: t.Node) => void): void => {
        visit(child);
        if (!t.isExpression(child) || t.isTSNonNullExpression(child) || plain(node, key)) return;
        const k = pathKey(child);
        if (k && paths.has(k)) set(t.tsNonNullExpression(child));
      };
      if (Array.isArray(value)) value.forEach((v, i) => t.isNode(v) && handle(v, (n) => (value[i] = n)));
      else if (t.isNode(value)) handle(value, (n) => Reflect.set(node, key, n));
    }
  };
  visit(root);
}

/**
 * A block of statements that returns markup (`{ const peak = …; return rows.map(…); }`) opened up: its consts become
 * derived values of the component (renamed where the component already uses the name) and the markup is returned to
 * be written where the block's value is used. Null when the block does anything but declare values and return markup.
 */
function openMarkupBlock(name: string, statements: t.Statement[], ir: FunctionIR, markup: (n: t.Node) => boolean): { items: ScriptItem[]; markup: t.Expression } | null {
  const guarded = openGuardedMarkup(name, statements, ir, markup);
  if (guarded) return guarded;
  const last = statements[statements.length - 1];
  if (!t.isReturnStatement(last) || !last.argument || !markup(last.argument)) return null;
  const decls = statements.slice(0, -1);
  if (!decls.every((d): d is t.VariableDeclaration => t.isVariableDeclaration(d) && d.kind !== 'var' && d.declarations.every((x) => !!x.init && !markup(x)))) return null;
  const rename = new Map<string, t.Expression>();
  for (const d of decls) {
    for (const x of d.declarations) {
      for (const n of patternNames(x.id)) {
        if (!ir.bindings.has(n) && n !== name) continue;
        let fresh = `${name}${n.charAt(0).toUpperCase()}${n.slice(1)}`;
        while (ir.bindings.has(fresh)) fresh += '_';
        rename.set(n, t.identifier(fresh));
      }
    }
  }
  // the block's own statements, not copies (it is replaced): the scope analysis links their reads of props and state
  // once the body is lowered, so the values follow them (a copy has no links, and would be computed once)
  const block = renameFree(t.blockStatement(statements), rename);
  const items: ScriptItem[] = [];
  for (const d of block.body.slice(0, -1) as t.VariableDeclaration[]) {
    for (const x of d.declarations) {
      // a declared name is a binding (`peak`), not a free use: renameFree leaves it alone, so it is renamed here
      if (!t.isLVal(x.id)) continue;
      const id: t.LVal = t.isIdentifier(x.id) && rename.has(x.id.name) ? t.cloneNode(rename.get(x.id.name) as t.Identifier) : x.id;
      const names = patternNames(id);
      items.push({ kind: 'derived', id, names, init: x.init as t.Expression, memo: false, type: null, declKind: 'const' });
      for (const n of names) declare(ir, { name: n, kind: 'derived', reactive: false });
    }
  }
  const ret = block.body[block.body.length - 1];
  if (!t.isReturnStatement(ret) || !ret.argument) return null;
  linkOpenedNames(items, ret.argument, ir);
  return { items, markup: ret.argument };
}

/**
 * The reads of the values an opened block declares (`sorted` in `top`'s initializer, `top` in the markup) are reads
 * of the component's bindings of those names now: linked, so each target reads them as it reads any value (`.value`
 * in Vue script code).
 */
function linkOpenedNames(items: ScriptItem[], markup: t.Expression, ir: FunctionIR): void {
  const own = new Set(items.flatMap((i) => (i.kind === 'derived' ? i.names : [])));
  const visit = (n: t.Node, shadow: ReadonlySet<string>): void => {
    if (t.isIdentifier(n)) {
      if (own.has(n.name) && !shadow.has(n.name)) ir.refs.set(n, n.name);
      return;
    }
    let inner = shadow;
    // a function's parameters and its own declarations hide a value of the same name
    if (t.isFunction(n)) {
      const hidden = new Set(shadow);
      for (const p of n.params) for (const name of patternNames(p)) hidden.add(name);
      if (t.isBlockStatement(n.body)) for (const s of n.body.body) for (const name of Object.keys(t.getOuterBindingIdentifiers(s))) hidden.add(name);
      inner = hidden;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && key === 'property' && !n.computed) continue;
      if ((t.isObjectProperty(n) || t.isObjectMethod(n)) && key === 'key' && !n.computed) continue;
      if (t.isFunction(n) && key === 'params') continue;
      const value = childAt(n, key);
      for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child)) visit(child, inner);
    }
  };
  for (const root of [...items.flatMap((i) => (i.kind === 'derived' ? [i.init] : [])), markup]) visit(root, new Set());
}

/**
 * Copies of source expressions made while a body is lowered, before its scope analysis links the source's identifiers
 * to bindings (ir.refs): each copy gets its original's links once they exist (see linkPendingCopies).
 */
const pendingRefCopies = new WeakMap<FunctionIR, [t.Node, t.Node][]>();

function linkPendingCopies(ir: FunctionIR): void {
  for (const [original, copy] of pendingRefCopies.get(ir) ?? []) {
    // the same shape: walk both in the same order and give each identifier of the copy its original's binding
    const a: t.Identifier[] = [];
    const b: t.Identifier[] = [];
    t.traverseFast(original, (n) => void (t.isIdentifier(n) && a.push(n)));
    t.traverseFast(copy, (n) => void (t.isIdentifier(n) && b.push(n)));
    a.forEach((id, i) => {
      const name = ir.refs.get(id);
      const other = b[i];
      if (name && other && other.name === id.name) ir.refs.set(other, name);
    });
  }
  pendingRefCopies.delete(ir);
}

/** `if (test) return value;` and nothing else: its test and value (`undefined` for a bare `return;`). */
function guardReturn(s: t.Statement): { test: t.Expression; value: t.Expression } | null {
  if (!t.isIfStatement(s) || s.alternate) return null;
  const body = t.isBlockStatement(s.consequent) ? s.consequent.body : [s.consequent];
  const only = body.length === 1 ? body[0] : null;
  if (!t.isReturnStatement(only)) return null;
  return { test: s.test, value: only.argument ?? t.identifier('undefined') };
}

/** A test that only reads values (no call, assignment or function): it can be evaluated again where the choice is. */
function readOnlyTest(e: t.Node): boolean {
  let ok = true;
  t.traverseFast(e, (n) => {
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isFunction(n) || t.isJSXElement(n) || t.isJSXFragment(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isTaggedTemplateExpression(n)) ok = false;
  });
  return ok;
}

/**
 * A block that returns early before it returns markup (a memo that is the children, nothing, one message or a list):
 * `if (children) return children; if (!errors?.length) return null; const unique = …; if (unique.length == 1) return
 * unique[0]?.message; return <ul>…</ul>`. The value is the choice `children ? children : !errors?.length ? null :
 * unique!.length == 1 ? unique![0]?.message : <ul>…</ul>`, written where the block's value is used. A const declared
 * after a guard becomes a value of the component computed only when no guard before it returned (`children ||
 * !errors?.length ? undefined : …`, so it never runs where React's block did not get to it); the choice reads it where
 * those guards have failed, so it is there (`unique!`). The tests are read again in the choice, so they must only read
 * values. Null for any other shape.
 */
function openGuardedMarkup(name: string, statements: t.Statement[], ir: FunctionIR, markup: (n: t.Node) => boolean): { items: ScriptItem[]; markup: t.Expression } | null {
  const last = statements[statements.length - 1];
  if (!t.isReturnStatement(last) || !last.argument) return null;
  const body = statements.slice(0, -1);
  if (!body.some((s) => guardReturn(s))) return null;
  let guardsSeen = false;
  let anyMarkup = markup(last.argument);
  for (const s of body) {
    const guard = guardReturn(s);
    if (guard) {
      if (!readOnlyTest(guard.test)) return null;
      guardsSeen = true;
      if (markup(guard.value)) anyMarkup = true;
      continue;
    }
    if (!t.isVariableDeclaration(s) || s.kind === 'var' || !s.declarations.every((x) => !!x.init && !markup(x))) return null;
    // a pattern cannot be left empty when a guard returned before it
    if (guardsSeen && !s.declarations.every((x) => t.isIdentifier(x.id))) return null;
  }
  if (!anyMarkup) return null;
  const rename = new Map<string, t.Expression>();
  for (const s of body) {
    if (!t.isVariableDeclaration(s)) continue;
    for (const x of s.declarations) {
      for (const n of patternNames(x.id)) {
        if (!ir.bindings.has(n) && n !== name) continue;
        let fresh = `${name}${n.charAt(0).toUpperCase()}${n.slice(1)}`;
        while (ir.bindings.has(fresh)) fresh += '_';
        rename.set(n, t.identifier(fresh));
      }
    }
  }
  // the block's own statements (it is replaced): script code keeps the nodes the scope analysis links to the
  // component's bindings once the body is lowered; a test needed twice in script is a copy linked then
  const block = renameFree(t.blockStatement(statements), rename);
  const copies = pendingRefCopies.get(ir) ?? [];
  pendingRefCopies.set(ir, copies);
  const linkedCopy = (e: t.Expression): t.Expression => {
    const copy = t.cloneNode(e, true);
    copies.push([e, copy]);
    return copy;
  };
  const lifted = new Set<string>();
  // a value declared after a guard, read where every guard before it failed: it is there
  const present = (e: t.Expression): t.Expression => {
    const out = transform(e, (n, parent) => {
      if (!t.isIdentifier(n) || !lifted.has(n.name)) return null;
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
      if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) return null;
      return t.tsNonNullExpression(t.identifier(n.name));
    });
    return t.isExpression(out) ? out : e;
  };
  const tests: t.Expression[] = [];
  const chain: { test: t.Expression; value: t.Expression }[] = [];
  const items: ScriptItem[] = [];
  for (const s of block.body.slice(0, -1)) {
    const guard = guardReturn(s);
    if (guard) {
      const test = present(guard.test);
      // the template reads names as it writes them: its copies need no links
      chain.push({ test: t.cloneNode(test, true), value: t.cloneNode(present(guard.value), true) });
      tests.push(test);
      continue;
    }
    if (!t.isVariableDeclaration(s)) return null;
    for (const x of s.declarations) {
      if (!x.init || !t.isLVal(x.id)) return null;
      // a declared name is a binding, not a free use: renameFree leaves it alone, so it is renamed here
      const fresh = t.isIdentifier(x.id) ? rename.get(x.id.name) : undefined;
      const id: t.LVal = t.isIdentifier(fresh) ? t.identifier(fresh.name) : x.id;
      const value = present(x.init);
      const anyFailed = tests.map(linkedCopy).reduce<t.Expression | null>((acc, test) => (acc ? t.logicalExpression('||', acc, test) : test), null);
      const init = anyFailed ? t.conditionalExpression(anyFailed, t.identifier('undefined'), value) : value;
      const names = patternNames(id);
      items.push({ kind: 'derived', id, names, init, memo: false, type: null, declKind: 'const' });
      for (const n of names) declare(ir, { name: n, kind: 'derived', reactive: false });
      if (anyFailed) for (const n of names) lifted.add(n);
    }
  }
  const ret = block.body[block.body.length - 1];
  if (!t.isReturnStatement(ret) || !ret.argument) return null;
  const choice = chain.reduceRight<t.Expression>((acc, g) => t.conditionalExpression(g.test, g.value, acc), t.cloneNode(present(ret.argument), true));
  // the reads of the new values are reads of the component's bindings now
  linkOpenedNames(items, choice, ir);
  // the name holds markup now, not a value: a test of it reads the choice's presence (ir/fragments)
  ir.bindings.delete(name);
  return { items, markup: choice };
}

/**
 * `let face: ReactNode; switch (design) { case 'a': face = <A/>; break; case 'b': case 'c': face = <B/>; break; default:
 * face = <C/>; }`, or the same as an `if … else if … else` chain of assignments: every path assigns the value once and
 * does nothing else, so the value is the choice `design === 'a' ? <A/> : design === 'b' || design === 'c' ? <B/> : <C/>`
 * (a path that assigns nothing keeps the declared value). The switch's subject is read once per test, so it must be a
 * plain read (a name or a member of one). Null for any other shape.
 */
export function assignedChoice(name: string, statements: t.Statement[]): t.Expression | null {
  const [decl, chain, ...rest] = statements;
  if (!t.isVariableDeclaration(decl) || decl.kind !== 'let' || decl.declarations.length !== 1 || !chain || rest.length) return null;
  const d = decl.declarations[0];
  if (!d || !t.isIdentifier(d.id, { name })) return null;
  return choiceAfter(name, d.init ?? t.identifier('undefined'), chain);
}

/** The value `name` holds after `chain` (a switch or an if chain assigning it once per path), from `initial`; or null. */
export function choiceAfter(name: string, initial: t.Expression, chain: t.Statement): t.Expression | null {
  /** the value a list of statements assigns to `name` and nothing else (a trailing `break` allowed when `brk`) */
  const assigned = (body: t.Statement[], brk: boolean): t.Expression | null => {
    const list = body.length === 1 && t.isBlockStatement(body[0]) ? body[0].body : body;
    const [only, end, ...more] = list;
    if (more.length || (end && !(brk && t.isBreakStatement(end) && !end.label))) return null;
    if (!t.isExpressionStatement(only) || !t.isAssignmentExpression(only.expression, { operator: '=' }) || !t.isIdentifier(only.expression.left, { name })) return null;
    const value = only.expression.right;
    // the value must not read what it replaces
    let self = false;
    t.traverseFast(value, (n) => {
      if (t.isIdentifier(n, { name })) self = true;
    });
    return self ? null : value;
  };
  const branches: { test: t.Expression; value: t.Expression }[] = [];
  let otherwise: t.Expression = initial;
  if (t.isSwitchStatement(chain)) {
    const subject = chain.discriminant;
    const plain = (e: t.Node): boolean => t.isIdentifier(e) || (t.isMemberExpression(e) && !e.computed && plain(e.object));
    if (!plain(subject)) return null;
    let group: t.Expression[] = [];
    for (const [i, c] of chain.cases.entries()) {
      const last = i === chain.cases.length - 1;
      if (!c.consequent.length) {
        // an empty case falls through to the next one; `default` must stand alone, last
        if (!c.test || last) return null;
        group.push(c.test);
        continue;
      }
      const value = assigned(c.consequent, true);
      // a case that does not end in `break` falls through into the next one's assignment (except the last)
      const ends = last || t.isBreakStatement(c.consequent[c.consequent.length - 1]) || (c.consequent.length === 1 && t.isBlockStatement(c.consequent[0]) && t.isBreakStatement(c.consequent[0].body[c.consequent[0].body.length - 1]));
      if (!value || !ends) return null;
      if (!c.test) {
        if (!last || group.length) return null;
        otherwise = value;
        continue;
      }
      const tests: t.Expression[] = [...group, c.test].map((x) => t.binaryExpression('===', t.cloneNode(subject, true), t.cloneNode(x, true)));
      branches.push({ test: tests.reduce((a, b) => t.logicalExpression('||', a, b)), value });
      group = [];
    }
  } else if (t.isIfStatement(chain)) {
    let cur: t.Statement | null | undefined = chain;
    while (t.isIfStatement(cur)) {
      const value = assigned([cur.consequent], false);
      if (!value) return null;
      branches.push({ test: cur.test, value });
      cur = cur.alternate;
    }
    if (cur) {
      const value = assigned([cur], false);
      if (!value) return null;
      otherwise = value;
    }
  } else return null;
  if (!branches.length) return null;
  return branches.reduceRight<t.Expression>((alt, b) => t.conditionalExpression(b.test, b.value, alt), otherwise);
}

/** The names a script item declares. */
function itemNames(item: ScriptItem): string[] {
  switch (item.kind) {
    case 'state':
    case 'ref':
    case 'block':
    case 'function':
    case 'id':
    case 'context':
      return [item.name];
    case 'reducer':
      return [item.name, item.dispatch];
    case 'derived':
      return item.names;
    case 'hook':
      return item.id ? patternNames(item.id) : [];
    default:
      return [];
  }
}

/** Whether a binding is read by any script item but `except` other than in an effect's dependency list. */
function readOutsideDeps(name: string, ir: FunctionIR, except: ScriptItem): boolean {
  let found = false;
  const visit = (node: t.Node): void => {
    t.traverseFast(node, (n) => {
      if (t.isIdentifier(n) && ir.refs.get(n) === name) found = true;
    });
  };
  for (const item of ir.items) {
    if (item === except) continue;
    if (item.kind === 'effect') {
      visit(item.body);
      continue;
    }
    for (const value of Object.values(item)) {
      for (const v of Array.isArray(value) ? value : [value]) if (t.isNode(v)) visit(v);
    }
  }
  return found;
}

/**
 * M4. Whether code outside `except` reads a list's entries (anything but its `.length`): a list whose entries become
 * the values each element reads (markupList) holds those values, not elements, so such a read would see other things.
 */
function readsElementsOf(name: string, ir: FunctionIR, except: ScriptItem): boolean {
  let found = false;
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (found) return;
    if (t.isIdentifier(n) && ir.refs.get(n) === name) {
      const length = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n && !parent.computed && t.isIdentifier(parent.property, { name: 'length' });
      if (!length) found = true;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, n);
    }
  };
  for (const item of ir.items) {
    if (item === except) continue;
    for (const value of Object.values(item)) for (const v of Array.isArray(value) ? value : [value]) if (t.isNode(v)) visit(v, null);
  }
  return found;
}

/** Free names an expression reads, JSX tags included (over-approximate: names a nested function declares count). */
function namesRead(node: t.Node): { names: string[]; tags: Set<string> } {
  const names: string[] = [];
  const tags = new Set<string>();
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (t.isIdentifier(n)) {
      const property = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed;
      const key = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed;
      if (!property && !key && !names.includes(n.name)) names.push(n.name);
      return;
    }
    if (t.isJSXIdentifier(n)) {
      // `<i>` is the element, `<Icon>` and `<icons.Play>` name values
      const tag = parent && (t.isJSXOpeningElement(parent) || t.isJSXClosingElement(parent)) && isComponentName(n.name);
      if (tag || (parent && t.isJSXMemberExpression(parent) && parent.object === n)) {
        tags.add(n.name);
        if (!names.includes(n.name)) names.push(n.name);
      }
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters') continue;
      const value: unknown = Reflect.get(n, key);
      for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child)) visit(child, n);
    }
  };
  visit(node, null);
  return { names, tags };
}

/**
 * `const cells: ReactNode[] = []; for (…) { const r = …; cells.push(<i key={…} style={…} />); }`: one element per entry,
 * built in statements. The loop keeps running in script and pushes, instead of the element, the values it reads that
 * the statements declare or change (`{ x, y, r }`, taken at the moment of the push, as React's element took them); the
 * template renders the element once per entry, from those values. Each attribute is evaluated once per entry and render,
 * as in React. Null unless the statements only fill the array, with one element pushed in one place.
 */
function markupList(name: string, statements: t.Statement[], ir: FunctionIR, tctx: TemplateCtx): { statements: t.Statement[]; row: t.ArrowFunctionExpression } | null {
  const [first, ...rest] = statements;
  const decl = t.isVariableDeclaration(first) && first.declarations.length === 1 ? first : null;
  const d = decl?.declarations[0];
  const init = d?.init ? unwrap(d.init) : null;
  if (!decl || !d || !t.isIdentifier(d.id, { name }) || !t.isArrayExpression(init) || init.elements.length || !rest.length) return null;
  const body = rest.map((s) => cloneWithRefs(s, ir));
  const pushes: t.CallExpression[] = [];
  let jsxCount = 0;
  let reads = 0;
  let helpers = false;
  for (const s of body) {
    t.traverseFast(s, (n) => {
      if (t.isJSXElement(n) || t.isJSXFragment(n)) jsxCount++;
      if (t.isIdentifier(n, { name })) reads++;
      if (t.isCallExpression(n) && t.isIdentifier(n.callee) && tctx.renderFns.has(n.callee.name)) helpers = true;
      if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && t.isIdentifier(n.callee.object, { name }) && t.isIdentifier(n.callee.property, { name: 'push' }) && !n.callee.computed && n.arguments.length === 1) {
        const arg = n.arguments[0];
        if (arg && t.isExpression(arg) && t.isJSXElement(unwrap(arg))) pushes.push(n);
      }
    });
  }
  const push = pushes[0];
  const jsx = push?.arguments[0] && t.isExpression(push.arguments[0]) ? unwrap(push.arguments[0]) : null;
  if (pushes.length !== 1 || !push || !t.isJSXElement(jsx) || reads !== 1 || helpers) return null;
  // only the pushed element itself is markup (a nested element is part of it)
  let inner = 0;
  t.traverseFast(jsx, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) inner++;
  });
  if (inner !== jsxCount) return null;
  // the names the statements declare or change: the element must take their values at the push
  const local = new Set<string>();
  // M4: the element's own functions (`onClick={() => list.filter((p) => p !== word)}`) declare names of their own, read
  // there only: they are not the statements' values, which the push must carry
  const declares = (n: t.Node): void => {
    if (n === jsx) return;
    if (t.isVariableDeclarator(n) || t.isCatchClause(n)) for (const x of patternNames(t.isVariableDeclarator(n) ? n.id : (n.param ?? t.identifier('_')))) local.add(x);
    if (t.isFunction(n)) for (const p of n.params) for (const x of patternNames(p)) local.add(x);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) declares(c);
    }
  };
  for (const s of body) {
    declares(s);
    for (const r of writtenRoots(s)) local.add(r);
  }
  local.delete(name);
  const { names, tags } = namesRead(jsx);
  const captured = names.filter((n) => local.has(n));
  if (captured.some((n) => tags.has(n))) return null;
  push.arguments = [t.objectExpression(captured.map((n) => t.objectProperty(t.identifier(n), t.identifier(n), false, true)))];
  const id = t.identifier(name);
  const declaration = t.variableDeclaration(decl.kind, [t.variableDeclarator(id, t.arrayExpression([]))]);
  const pattern = captured.length ? [t.objectPattern(captured.map((n) => t.objectProperty(t.identifier(n), t.identifier(n), false, true)))] : [];
  return { statements: [declaration, ...body], row: t.arrowFunctionExpression(pattern, jsx) };
}

/**
 * M4. `const parts = []; let at = 0; while (…) { parts.push(<mark/>); at = …; } parts.push(text.slice(at))`: the
 * statements change two values, so lowering computes them in one block (`partsAndAt`, `{ parts, at }`), each read from
 * it after. When the block holds elements and the component reads one of its values only (no item, hook, effect,
 * handler or the returned markup names the others), the others are locals of that one's computation: the block
 * becomes the value's own (`parts`, returning it), and the reads of the object go. Any other block stays as it was.
 */
function soleMarkupMember(ir: FunctionIR, body: t.BlockStatement | t.Expression, markup: (node: t.Node) => boolean): ScriptItem[] {
  let items = ir.items;
  for (const block of ir.items) {
    if (block.kind !== 'block' || !block.members || !block.returns || !block.statements.some((s) => markup(s))) continue;
    const members = new Set(block.members);
    const last = block.statements[block.statements.length - 1];
    if (!t.isReturnStatement(last) || !t.isObjectExpression(last.argument)) continue;
    // the values read from the object, and every other read of the object (none allowed)
    const reads = new Map<ScriptItem, Extract<ScriptItem, { kind: 'derived' }>>();
    for (const i of items) if (i.kind === 'derived' && i.names.length === 1 && members.has(i.names[0] ?? '') && t.isMemberExpression(i.init) && t.isIdentifier(i.init.object, { name: block.name })) reads.set(i, i);
    let objectRead = false;
    for (const i of items) {
      if (i === block || reads.has(i)) continue;
      for (const value of Object.values(i)) {
        for (const v of Array.isArray(value) ? value : [value]) {
          if (!t.isNode(v)) continue;
          t.traverseFast(v, (n) => {
            if (t.isIdentifier(n) && (ir.refs.get(n) ?? '') === block.name) objectRead = true;
          });
        }
      }
    }
    if (objectRead) continue;
    // the members something reads: the source's own identifiers (inside the block they are its locals, not reads)
    const used = new Set<string>();
    t.traverseFast(body, (n) => {
      const name = t.isIdentifier(n) ? ir.refs.get(n) : undefined;
      if (name && members.has(name)) used.add(name);
    });
    const [only, ...more] = [...used];
    const read = [...reads.values()].find((r) => r.names[0] === only);
    if (!only || more.length || !read) continue;
    const own: ScriptItem = { kind: 'block', name: only, statements: [...block.statements.slice(0, -1), t.returnStatement(t.identifier(only))], type: read.type, returns: true };
    items = items.flatMap((i) => (i === block ? [own] : reads.has(i) ? [] : [i]));
    ir.bindings.delete(block.name);
    for (const m of members) if (m !== only) ir.bindings.delete(m);
  }
  return items;
}

function lowerHookDeclaration(
  hook: string,
  call: t.CallExpression,
  id: t.LVal,
  stmt: t.Statement,
  ir: FunctionIR,
  ctx: LowerContext,
  diag: TemplateCtx['diag'],
): void {
  const arg0 = call.arguments[0];
  const first = arg0 && t.isExpression(arg0) ? arg0 : null;
  // a hook of the project may have the name of one of React's
  if (REACT_HOOKS.has(hook) && ctx.importedHook(hook)) return lowerCustomHook(hook, call, id, stmt, ir, ctx, diag);
  switch (hook) {
    case 'useState': {
      if (!t.isArrayPattern(id)) break;
      const [valueId, setterId] = id.elements;
      if (!t.isIdentifier(valueId)) break;
      let init: t.Expression | null = first;
      if (init && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) && init.params.length === 0) {
        init = t.isExpression(init.body) ? init.body : t.callExpression(t.parenthesizedExpression(init), []);
      }
      // a function under a name is called for the first value (ir/starting-functions settles it with its type)
      const givenBare = !!init && init === first && (t.isIdentifier(init) || t.isMemberExpression(init) || t.isOptionalMemberExpression(init) || t.isCallExpression(init)) && !t.isIdentifier(init, { name: 'undefined' });
      const setter = t.isIdentifier(setterId) ? setterId.name : null;
      ir.items.push({ kind: 'state', name: valueId.name, setter, init, type: typeParam(call), ...(givenBare ? { givenBare } : {}) });
      declare(ir, { name: valueId.name, kind: 'state', reactive: true });
      if (setter) declare(ir, { name: setter, kind: 'setter', reactive: false, state: valueId.name });
      return;
    }
    case 'useReducer': {
      if (!t.isArrayPattern(id)) break;
      const [valueId, dispatchId] = id.elements;
      const [, given, initializer] = call.arguments;
      if (!t.isIdentifier(valueId) || !t.isIdentifier(dispatchId) || !first || !given || !t.isExpression(given) || (initializer && !t.isExpression(initializer))) break;
      // `useReducer(reducer, given, makeFirst)`: the first state is what the function makes of the second argument
      const init = !initializer || t.isIdentifier(initializer, { name: 'undefined' }) ? given : t.callExpression(t.isFunction(initializer) ? t.parenthesizedExpression(initializer) : initializer, [given]);
      ir.items.push({ kind: 'reducer', name: valueId.name, dispatch: dispatchId.name, reducer: first, init });
      declare(ir, { name: valueId.name, kind: 'reducer', reactive: true });
      declare(ir, { name: dispatchId.name, kind: 'dispatch', reactive: false });
      return;
    }
    case 'useRef': {
      if (!t.isIdentifier(id)) break;
      ir.items.push({ kind: 'ref', name: id.name, init: first, type: typeParam(call) });
      declare(ir, { name: id.name, kind: 'ref', reactive: false, refKind: 'value' });
      return;
    }
    case 'useMemo': {
      if (!first || !(t.isArrowFunctionExpression(first) || t.isFunctionExpression(first))) break;
      const names = patternNames(id);
      const depsArg = call.arguments[1];
      const memoDeps = t.isArrayExpression(depsArg) ? { deps: depsArg.elements.filter((e): e is t.Expression => t.isExpression(e)) } : {};
      // the memo's type: `useMemo<T>(…)`, else the callback's written return type (`useMemo((): Look => …)`)
      const memoType = typeParam(call) ?? (first.returnType && t.isTSTypeAnnotation(first.returnType) ? first.returnType.typeAnnotation : null);
      if (t.isExpression(first.body)) {
        ir.items.push({ kind: 'derived', id, names, init: first.body, memo: true, type: memoType, declKind: 'const', ...memoDeps });
      } else if (t.isIdentifier(id)) {
        ir.items.push({ kind: 'block', name: id.name, statements: first.body.body, type: memoType, returns: true, ...memoDeps });
      } else {
        ir.items.push({ kind: 'derived', id, names, init: t.callExpression(t.parenthesizedExpression(first), []), memo: true, type: memoType, declKind: 'const', ...memoDeps });
      }
      for (const name of names) declare(ir, { name, kind: 'derived', reactive: false });
      return;
    }
    case 'useCallback':
    case 'useEffectEvent': {
      if (!t.isIdentifier(id) || !first || !(t.isArrowFunctionExpression(first) || t.isFunctionExpression(first))) break;
      const isEvent = hook === 'useEffectEvent';
      ir.items.push({ kind: 'function', name: id.name, node: first, ...(isEvent ? { latest: true } : {}) });
      const depsArg = isEvent ? undefined : call.arguments[1];
      const deps = t.isArrayExpression(depsArg) ? depsArg.elements.filter((e): e is t.Expression => t.isExpression(e)) : undefined;
      declare(ir, { name: id.name, kind: 'function', reactive: false, ...(deps ? { deps } : {}) });
      return;
    }
    case 'useId': {
      if (!t.isIdentifier(id)) break;
      ir.items.push({ kind: 'id', name: id.name });
      declare(ir, { name: id.name, kind: 'id', reactive: false });
      return;
    }
    case 'useSyncExternalStore': {
      // a store read: state seeded from the snapshot, kept current by a subscription made once mounted
      const subscribe = call.arguments[0];
      const snapshot = call.arguments[1];
      if (!(t.isIdentifier(id) || t.isObjectPattern(id) || t.isArrayPattern(id)) || !subscribe || !snapshot || !t.isExpression(subscribe) || !t.isExpression(snapshot)) break;
      // `const { time } = useSyncExternalStore(...)`: the snapshot is state, the names derive from it
      let stateName = t.isIdentifier(id) ? id.name : 'storeSnapshot';
      while (!t.isIdentifier(id) && ir.bindings.has(stateName)) stateName += '_';
      const read = (): t.Expression => {
        const s = t.cloneNode(snapshot, true);
        mapNames(s, ir);
        return (t.isArrowFunctionExpression(s) || t.isFunctionExpression(s)) && s.params.length === 0 && t.isExpression(s.body) ? s.body : t.callExpression(s, []);
      };
      let setter = `set${stateName.charAt(0).toUpperCase()}${stateName.slice(1)}`;
      while (ir.bindings.has(setter)) setter += '_';
      const typed = typeParam(call);
      // the state only ever holds what the snapshot returns: typed as the snapshot's own value when it is written in
      // place (`() => (rtl ? 'rtl' : 'ltr')` holds 'rtl' | 'ltr', which the hook's inference widens to string)
      const snapshotValue = (t.isArrowFunctionExpression(snapshot) || t.isFunctionExpression(snapshot)) && t.isExpression(snapshot.body) ? snapshot.body : call;
      ir.items.push({ kind: 'state', name: stateName, setter, init: read(), type: typed, ...(typed ? {} : { typeFrom: snapshotValue }) });
      declare(ir, { name: stateName, kind: 'state', reactive: true });
      declare(ir, { name: setter, kind: 'setter', reactive: false, state: stateName });
      if (!t.isIdentifier(id)) {
        const source = t.identifier(stateName);
        ir.refs.set(source, stateName);
        const names = patternNames(id);
        ir.items.push({ kind: 'derived', id, names, init: source, memo: false, type: null, declKind: 'const' });
        for (const n of names) declare(ir, { name: n, kind: 'derived', reactive: true });
      }
      const setterId = t.identifier(setter);
      ir.refs.set(setterId, setter);
      const sub = t.cloneNode(subscribe, true);
      mapNames(sub, ir);
      const listener = t.arrowFunctionExpression([], t.callExpression(setterId, [read()]));
      // a subscribe written as a literal that takes no listener (`() => () => {}`, a store that never changes) is called
      // as it is written
      const literal = t.isArrowFunctionExpression(sub) || t.isFunctionExpression(sub);
      const takesListener = !(literal && sub.params.length === 0);
      // a subscribe passed by name (`noop`) is typed as React's parameter types it, whatever it declares itself
      const named: t.Statement[] = [];
      let callee: t.Expression = sub;
      if (!literal) {
        // named apart from what it is given (`subscribe` itself, often)
        let local = 'subscribe';
        while (namesRead(sub).names.includes(local)) local = `${local}ToStore`;
        const name = t.identifier(local);
        const listenerParam = Object.assign(t.identifier('onStoreChange'), { typeAnnotation: t.tsTypeAnnotation(t.tsFunctionType(null, [], t.tsTypeAnnotation(t.tsVoidKeyword()))) });
        name.typeAnnotation = t.tsTypeAnnotation(t.tsFunctionType(null, [listenerParam], t.tsTypeAnnotation(t.tsFunctionType(null, [], t.tsTypeAnnotation(t.tsVoidKeyword())))));
        named.push(t.variableDeclaration('const', [t.variableDeclarator(name, sub)]));
        callee = t.identifier(local);
      }
      const body = t.blockStatement([t.expressionStatement(t.callExpression(setterId, [read()])), ...named, t.returnStatement(t.callExpression(callee, takesListener ? [listener] : []))]);
      for (const n of [body]) t.traverseFast(n, (x) => {
        if (t.isIdentifier(x) && x.name === setter) ir.refs.set(x, setter);
      });
      ir.items.push({ kind: 'effect', phase: 'effect', deps: [], body, core: null });
      return;
    }
    case 'useDeferredValue': {
      if (!first) break;
      diag('deferred-value', 'warning', 'useDeferredValue has no counterpart; the value is used directly (no deferral).', call);
      const names = patternNames(id);
      ir.items.push({ kind: 'derived', id, names, init: first, memo: false, type: null, declKind: 'const' });
      for (const name of names) declare(ir, { name, kind: 'derived', reactive: false });
      return;
    }
    default:
      break;
  }
  if (REACT_HOOKS.has(hook)) {
    const code = hook === 'useContext' ? 'context' : hook === 'useImperativeHandle' ? 'imperative-handle' : `react-${hook}`;
    diag(code, 'error', hook === 'useContext' ? 'useContext is converted when it reads a context by its name (`useContext(ThemeContext)`); this call reads another expression.' : `${hook} is not converted (it needs a React-only runtime feature).`, stmt);
    ir.items.push({ kind: 'statement', node: stmt });
    return;
  }
  lowerCustomHook(hook, call, id, stmt, ir, ctx, diag);
}

function lowerCustomHook(hook: string, call: t.CallExpression, id: t.LVal | null, stmt: t.Node, ir: FunctionIR, ctx: LowerContext, diag: TemplateCtx['diag']): void {
  if (MOTION_HOOKS.has(hook) && !ctx.importedHook(hook)) {
    ir.items.push({ kind: 'hook', hook, call, id, source: 'motion' });
    // useInView's value is React state (re-rendering, read by effects as a dependency); the others hand back motion
    // values and functions, which are not
    for (const name of id ? patternNames(id) : []) declare(ir, { name, kind: 'hook', reactive: hook === 'useInView', fromHook: hook });
    return;
  }
  const signature = ctx.importedHook(hook);
  if (!signature) {
    diag('unknown-hook', 'error', `${hook} comes from outside the compiled files, so its result cannot be mapped.`, stmt);
    ir.items.push({ kind: 'statement', node: t.isStatement(stmt) ? stmt : t.expressionStatement(call) });
    return;
  }
  const members = signature.returnShape.members;
  // `const { theme, toggle } = useTheme()` where the hook returns one reactive value (a context it read, say): the hook's
  // value under a name of its own, and the names destructured from it as values derived from that
  if (id && !t.isIdentifier(id) && signature.returnShape.kind === 'value' && members[0]?.reactive) {
    const lower = hook.replace(/^use/, '');
    const base = `${lower.charAt(0).toLowerCase()}${lower.slice(1) || 'hook'}Value`;
    let name = base;
    for (let i = 2; ir.bindings.has(name) || patternNames(id).includes(name); i++) name = `${base}${i}`;
    const holder = t.identifier(name);
    ir.refs.set(holder, name);
    ir.items.push({ kind: 'hook', hook, call, id: holder, source: 'local' });
    declare(ir, { name, kind: 'hook', reactive: true, fromHook: hook });
    const source = t.identifier(name);
    ir.refs.set(source, name);
    const names = patternNames(id);
    ir.items.push({ kind: 'derived', id, names, init: source, memo: false, type: null, declKind: 'const' });
    for (const n of names) declare(ir, { name: n, kind: 'derived', reactive: true });
    return;
  }
  // `const pair = usePair()` kept whole while it gives a list: a name for each member, and the list of them
  if (t.isIdentifier(id) && signature.returnShape.kind === 'array' && members.some((m) => m.reactive)) {
    const names = members.map((_, i) => {
      let name = `${id.name}${i}`;
      while (ir.bindings.has(name) || ir.moduleNames.has(name)) name = `${name}_`;
      return name;
    });
    lowerCustomHook(hook, call, t.arrayPattern(names.map((name) => t.identifier(name))), stmt, ir, ctx, diag);
    const list = t.arrayExpression(names.map((name) => {
      const member = t.identifier(name);
      ir.refs.set(member, name);
      return member;
    }));
    ir.items.push({ kind: 'derived', id, names: [id.name], init: t.tsAsExpression(list, t.tsTypeReference(t.identifier('const'))), memo: false, type: null, declKind: 'const' });
    declare(ir, { name: id.name, kind: 'derived', reactive: true });
    return;
  }
  const wholeReactive = !!id && t.isIdentifier(id) && signature.returnShape.kind === 'object' && members.some((m) => m.reactive);
  ir.items.push({ kind: 'hook', hook, call, id, source: 'local', ...(wholeReactive ? { wholeReactive } : {}), ...(signature.returnShape.kind === 'array' && members.some((m) => m.reactive) ? { liveList: true } : {}) });
  if (!id) return;
  if (t.isIdentifier(id)) {
    const value = signature.returnShape.kind === 'value' ? members[0] : undefined;
    // the hook's whole value was markup: the name holds the values it reads, and renders the markup (movedMarkup)
    const whole = signature.markup?.some((m) => m.member === HOOK_VALUE_MARKUP);
    const functions = signature.returnShape.kind === 'object' ? members.filter((m) => m.fn).map((m) => m.name) : [];
    const fixed = signature.returnShape.kind === 'object' ? members.filter((m) => m.fn && m.fixed).map((m) => m.name) : [];
    const live = signature.returnShape.kind === 'object' ? members.filter((m) => m.reactive).map((m) => m.name) : [];
    declare(ir, { name: id.name, kind: 'hook', reactive: value?.reactive ?? false, fromHook: hook, ...(value?.isRef ? { refKind: 'dom' as const } : {}), ...(whole ? { hookMarkup: { member: HOOK_VALUE_MARKUP } } : {}), ...(value?.fn ? { hookFunction: true, ...(value.fixed ? { deps: [] } : {}) } : {}), ...(functions.length ? { hookFunctions: functions } : {}), ...(fixed.length ? { hookFixedFunctions: fixed } : {}), ...(live.length ? { hookReactiveMembers: live } : {}) });
    return;
  }
  const entries: [string, string][] = [];
  const markupLocals = new Map<string, { member: string; locals: Map<string, string> }>();
  if (t.isObjectPattern(id)) {
    for (const prop of id.properties) {
      if (t.isObjectProperty(prop) && t.isIdentifier(prop.key) && t.isIdentifier(prop.value)) entries.push([prop.key.name, prop.value.name]);
      else if (t.isObjectProperty(prop) && t.isIdentifier(prop.key) && t.isAssignmentPattern(prop.value) && t.isIdentifier(prop.value.left)) entries.push([prop.key.name, prop.value.left.name]);
      else diag('hook-pattern', 'error', `An unusual destructuring of ${hook}()'s result.`, prop);
    }
    takeMovedMarkupKeys(id, signature, ir, entries, markupLocals);
  } else if (t.isArrayPattern(id)) {
    id.elements.forEach((el, i) => {
      if (t.isIdentifier(el)) entries.push([members[i]?.name ?? String(i), el.name]);
      else if (el) diag('hook-pattern', 'error', `An unusual destructuring of ${hook}()'s result.`, el);
    });
  }
  for (const [key, local] of entries) {
    const markup = markupLocals.get(local);
    const member = members.find((m) => m.name === key);
    if (!member && !markup) diag('hook-member', 'warning', `${hook}() does not visibly return "${key}"; it is treated as a plain value.`, stmt);
    declare(ir, { name: local, kind: 'hook', reactive: member?.reactive ?? false, fromHook: hook, ...(member?.isRef ? { refKind: 'dom' as const } : {}), ...(markup ? { hookMarkup: markup } : {}), ...(member?.fn ? { hookFunction: true, ...(member.fixed ? { deps: [] } : {}) } : {}) });
  }
}

/**
 * `const { surface, defs } = useGlass()` where the hook returned `defs` as markup, moved to where it renders (see
 * moveMarkupMembers): the hook no longer returns `defs`, so the pattern stops taking it, and takes instead each key the
 * markup reads (`defsMap: defsMap`, or the local it already has for that key), so that `{defs}` renders the markup
 * reading those locals (movedMarkup). Each added key joins `entries`; `markupLocals` gets, for each markup local, the
 * member it was and the local of each key.
 */
function takeMovedMarkupKeys(
  id: t.ObjectPattern,
  signature: HookSignature,
  ir: FunctionIR,
  entries: [string, string][],
  markupLocals: Map<string, { member: string; locals: Map<string, string> }>,
): void {
  const markup = signature.markup ?? [];
  if (!markup.length || id.properties.some((p) => t.isRestElement(p))) return;
  const taken = new Set([...ir.bindings.keys(), ...ir.moduleNames, ...entries.map(([, l]) => l)]);
  for (const prop of [...id.properties]) {
    if (!t.isObjectProperty(prop) || prop.computed || !t.isIdentifier(prop.key) || !t.isIdentifier(prop.value)) continue;
    const moved = markup.find((m) => m.member === (prop.key as t.Identifier).name);
    if (!moved) continue;
    const local = prop.value.name;
    const locals = new Map<string, string>();
    for (const key of new Set(moved.reads.values())) {
      const already = entries.find(([k]) => k === key);
      if (already) {
        locals.set(key, already[1]);
        continue;
      }
      const suffix = key.startsWith(moved.member) && key.length > moved.member.length ? key.slice(moved.member.length) : `${key.charAt(0).toUpperCase()}${key.slice(1)}`;
      let name = `${local}${suffix}`;
      for (let i = 2; taken.has(name); i++) name = `${local}${suffix}${i}`;
      taken.add(name);
      const value = t.identifier(name);
      ir.refs.set(value, name);
      id.properties.push(t.objectProperty(t.identifier(key), value, false, key === name));
      entries.push([key, name]);
      locals.set(key, name);
    }
    id.properties = id.properties.filter((p) => p !== prop);
    markupLocals.set(local, { member: moved.member, locals });
  }
}

/** An expression whose value is never a function, by its form alone (a literal, arithmetic, `void x`, `!x`, `x++`). */
function neverCallable(e: t.Expression): boolean {
  const x = unwrap(e);
  if (t.isLiteral(x) || t.isUpdateExpression(x) || t.isUnaryExpression(x) || t.isBinaryExpression(x) || t.isArrayExpression(x) || t.isObjectExpression(x) || t.isJSXElement(x) || t.isJSXFragment(x)) return true;
  if (t.isConditionalExpression(x)) return neverCallable(x.consequent) && neverCallable(x.alternate);
  if (t.isLogicalExpression(x)) return neverCallable(x.left) && neverCallable(x.right);
  if (t.isSequenceExpression(x)) {
    const last = x.expressions[x.expressions.length - 1];
    return !!last && neverCallable(last);
  }
  if (t.isAssignmentExpression(x)) return x.operator !== '=' && x.operator !== '||=' && x.operator !== '&&=' && x.operator !== '??=' ? true : neverCallable(x.right);
  return false;
}

function lowerHookStatement(hook: string, call: t.CallExpression, ir: FunctionIR, ctx: LowerContext, diag: TemplateCtx['diag']): void {
  if (hook === 'useEffect' || hook === 'useLayoutEffect' || hook === 'useInsertionEffect') {
    const fn = call.arguments[0];
    const depsArg = call.arguments[1];
    if (!fn || !(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) || fn.async) {
      diag('effect-shape', 'error', `${hook} needs an inline, non-async callback to be converted.`, call);
      ir.items.push({ kind: 'statement', node: t.expressionStatement(call) });
      return;
    }
    let deps: t.Expression[] | null = null;
    if (depsArg) {
      if (!t.isArrayExpression(depsArg)) {
        diag('effect-deps', 'error', `${hook} dependencies must be an array literal.`, call);
        ir.items.push({ kind: 'statement', node: t.expressionStatement(call) });
        return;
      }
      deps = depsArg.elements.filter((e): e is t.Expression => t.isExpression(e));
    }
    const body = t.isBlockStatement(fn.body) ? fn.body : t.blockStatement([t.returnStatement(fn.body)]);
    // `useEffect(() => () => cleanup, [])` returns the cleanup. Any other expression body returns its value, which React
    // runs on cleanup when it is a function (`() => stop`, `() => subscribe(fn)`, `() => (on ? stop : undefined)`): it
    // stays returned, and ir/effect-returns turns it into a statement when React's types say it is never a function. A
    // value that cannot be a function by its form (`() => void tick()`, `() => n + 1`) is a statement now.
    const expressionBody = t.isExpression(fn.body) && !t.isArrowFunctionExpression(fn.body) && !t.isFunctionExpression(fn.body);
    if (expressionBody && t.isExpression(fn.body) && neverCallable(fn.body)) body.body = [t.expressionStatement(fn.body)];
    const returnsExpression = expressionBody && t.isReturnStatement(body.body[0]);
    ir.items.push({ kind: 'effect', phase: hook === 'useEffect' ? 'effect' : 'layout', deps, body, core: null, ...(returnsExpression ? { returnsExpression: true } : {}) });
    return;
  }
  if (hook === 'useDebugValue') return;
  if (hook === 'useImperativeHandle') {
    const factory = call.arguments[1];
    if (!factory || !(t.isArrowFunctionExpression(factory) || t.isFunctionExpression(factory)) || factory.async) {
      diag('imperative-handle', 'error', 'useImperativeHandle with a handle factory other than an inline function is not converted.', call);
      ir.items.push({ kind: 'statement', node: t.expressionStatement(call) });
      return;
    }
    const single = t.isExpression(factory.body) ? unwrap(factory.body) : factory.body.body.length === 1 && t.isReturnStatement(factory.body.body[0]) && factory.body.body[0].argument ? unwrap(factory.body.body[0].argument) : null;
    if (t.isObjectExpression(single) && single.properties.every((p) => !t.isSpreadElement(p))) {
      ir.items.push({ kind: 'expose', object: single });
      return;
    }
    // `() => inputRef.current!`: the handle is one of the component's own elements, as if the ref were forwarded to it
    const current = single && (t.isMemberExpression(single) || t.isOptionalMemberExpression(single)) && !single.computed && t.isIdentifier(single.property, { name: 'current' }) && t.isIdentifier(single.object) ? single.object : null;
    const refName = current ? ir.refs.get(current) : undefined;
    if (refName && ir.bindings.get(refName)?.kind === 'ref') {
      ir.items.push({ kind: 'forward', ref: refName });
      return;
    }
    const value = single ?? (t.isBlockStatement(factory.body) ? factory.body : unwrap(factory.body));
    const written = typeParam(call) ?? (t.isTSTypeAnnotation(factory.returnType) ? factory.returnType.typeAnnotation : null);
    ir.items.push({ kind: 'handle', value, members: handleMembers(value, ir), type: written });
    return;
  }
  if (REACT_HOOKS.has(hook)) {
    diag(hook === 'useImperativeHandle' ? 'imperative-handle' : `react-${hook}`, 'error', `${hook} is not converted.`, call);
    ir.items.push({ kind: 'statement', node: t.expressionStatement(call) });
    return;
  }
  lowerCustomHook(hook, call, null, call, ir, ctx, diag);
}

/**
 * The members a handle shows, read from its form: an object literal (with spreads of values the component declares), a
 * choice or fallback between such forms (a member is `always` there only when every form has it), a value the component
 * declares as one, or a block's returned values. Null when a form shows nothing (a hook's result, a parameter).
 */
function handleMembers(value: t.Expression | t.BlockStatement, ir: FunctionIR, depth = 0): HandleMember[] | null {
  if (depth > 8) return null;
  const isFn = (e: t.Node): boolean => {
    if (t.isFunction(e)) return true;
    const name = t.isIdentifier(e) ? ir.refs.get(e) : undefined;
    return !!name && ir.bindings.get(name)?.kind === 'function';
  };
  const merge = (forms: (HandleMember[] | null)[]): HandleMember[] | null => {
    const lists: HandleMember[][] = [];
    for (const f of forms) {
      if (!f) return null;
      lists.push(f);
    }
    const out: HandleMember[] = [];
    for (const list of lists) {
      for (const m of list) {
        if (out.some((o) => o.name === m.name)) continue;
        const all = lists.map((l) => l.find((x) => x.name === m.name));
        out.push({ name: m.name, always: all.every((x) => !!x?.always), fn: all.every((x) => !x || x.fn) });
      }
    }
    return out;
  };
  if (t.isBlockStatement(value)) {
    const returned: t.Expression[] = [];
    const visit = (n: t.Node): void => {
      if (t.isFunction(n)) return;
      if (t.isReturnStatement(n) && n.argument) returned.push(unwrap(n.argument));
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const child: unknown = Reflect.get(n, key);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
      }
    };
    visit(value);
    return returned.length ? merge(returned.map((r) => handleMembers(r, ir, depth + 1))) : null;
  }
  const e = unwrap(value);
  if (t.isObjectExpression(e)) {
    const out: HandleMember[] = [];
    for (const p of e.properties) {
      if (t.isSpreadElement(p)) {
        const spread = handleMembers(p.argument, ir, depth + 1);
        if (!spread) return null;
        for (const m of spread) if (!out.some((o) => o.name === m.name)) out.push(m);
        continue;
      }
      const key = !p.computed && t.isIdentifier(p.key) ? p.key.name : !p.computed && t.isStringLiteral(p.key) ? p.key.value : null;
      if (!key) return null;
      const fn = t.isObjectMethod(p) ? p.kind === 'method' : t.isExpression(p.value) && isFn(p.value);
      const at = out.findIndex((o) => o.name === key);
      if (at >= 0) out.splice(at, 1);
      out.push({ name: key, always: true, fn });
    }
    return out;
  }
  if (t.isConditionalExpression(e)) return merge([handleMembers(e.consequent, ir, depth + 1), handleMembers(e.alternate, ir, depth + 1)]);
  if (t.isLogicalExpression(e)) return merge([handleMembers(e.left, ir, depth + 1), handleMembers(e.right, ir, depth + 1)]);
  const name = t.isIdentifier(e) ? ir.refs.get(e) : undefined;
  const item = name ? ir.items.find((i) => (i.kind === 'derived' && i.names.length === 1 && t.isIdentifier(i.id) && i.id.name === name) || (i.kind === 'block' && i.name === name && i.returns)) : undefined;
  if (item?.kind === 'derived') return handleMembers(item.init, ir, depth + 1);
  if (item?.kind === 'block') return handleMembers(t.blockStatement(item.statements), ir, depth + 1);
  return null;
}

/** Maps the free identifiers of a synthesized or cloned node to this function's bindings, by name. */
function mapNames(node: t.Node, ir: FunctionIR): void {
  t.traverseFast(node, (n) => {
    if (t.isIdentifier(n) && ir.bindings.has(n.name)) ir.refs.set(n, n.name);
  });
}

/** Marks which bindings (of `settle`, all of them unless said) are reactive (follow props or state), following functions and derived values in order. */
function computeReactivity(ir: FunctionIR, settle: readonly ScriptItem[] = ir.items): void {
  const readsReactive = (node: t.Node, extra: Set<string> = new Set()): boolean => {
    let found = false;
    t.traverseFast(node, (n) => {
      if (found || !t.isIdentifier(n)) return;
      const name = ir.refs.get(n);
      if (!name) return;
      const b = ir.bindings.get(name);
      if (b?.reactive || extra.has(name)) found = true;
    });
    return found || readsLiveMember(node, ir);
  };
  // functions that read reactive values make any derived value calling them reactive (Vue's computed tracks through calls)
  const reactiveFns = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of ir.items) {
      if (item.kind === 'function' && !reactiveFns.has(item.name) && readsReactive(item.node, reactiveFns)) {
        reactiveFns.add(item.name);
        changed = true;
      }
    }
  }
  for (const item of settle) {
    if (item.kind === 'derived') {
      const reactive = readsReactive(item.init, reactiveFns);
      for (const name of item.names) {
        const b = ir.bindings.get(name);
        if (b) b.reactive = reactive;
      }
    } else if (item.kind === 'block') {
      const reactive = item.statements.some((s) => readsReactive(s, reactiveFns));
      const b = ir.bindings.get(item.name);
      if (b) b.reactive = reactive;
    }
  }
}

/**
 * A memo is worked out again when its list changes, and for nothing else:
 *
 *     useMemo(() => shuffle(WORDS), [round])     // for each round, though it reads none
 *     useMemo(() => shuffle(items), [])          // once: another list of items does not shuffle them again
 *
 * A computed value follows what it reads. So it also reads what only the list holds, and one that must not follow what it
 * reads is made as the component starts, as state nothing sets. In between (a list that holds a part of what is read) the
 * difference is said. Whether anything was changed.
 */
function followMemoLists(ir: FunctionIR, diag: (code: string, severity: Diagnostic['severity'], message: string, node?: t.Node | null) => void): boolean {
  const items = new Map<string, t.Node[]>();
  for (const i of ir.items) {
    if (i.kind === 'function') items.set(i.name, [i.node]);
    else if (i.kind === 'block') items.set(i.name, i.statements);
    else if (i.kind === 'derived') for (const name of i.names) items.set(name, [i.init]);
  }
  // What is read, as paths (`user`, `user.id`, `props.rows.length`). A path that is only asked whether it is there
  // (`user ? user.name : ''`) ends in `?`; one a method is called on is read whole (`rows.join()` reads `rows`).
  const roots = (nodes: readonly t.Node[], found = new Set<string>(), seen = new Set<string>()): Set<string> => {
    const visit = (n: t.Node, above: readonly t.Node[]): void => {
      const name = t.isIdentifier(n) ? ir.refs.get(n) : undefined;
      const binding = name ? ir.bindings.get(name) : undefined;
      const behind = name ? items.get(name) : undefined;
      if (name && behind) {
        if (!seen.has(name)) {
          seen.add(name);
          roots(behind, found, seen);
        }
      } else if (name && binding && (binding.reactive || binding.kind === 'propsObject')) found.add(pathRead(name, n, above));
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const child = childAt(n, key);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, [n, ...above]);
      }
    };
    for (const n of nodes) visit(n, []);
    return found;
  };
  const rootOf = (path: string): string => {
    const [root = path, member] = path.replace(/\?$/, '').split(/(?=[.[])/);
    return ir.bindings.get(root)?.kind === 'propsObject' && member ? root + member : root;
  };
  let changed = false;
  ir.items = ir.items.map((item): ScriptItem => {
    if (!(item.kind === 'derived' ? item.memo : item.kind === 'block' && item.returns) || (item.kind !== 'derived' && item.kind !== 'block') || !item.deps) return item;
    const read = roots(item.kind === 'block' ? item.statements : [item.init]);
    const listed = roots(item.deps);
    const starts = (path: string, with_: string): boolean => path === with_ || (path.startsWith(with_) && /[.[]/.test(path[with_.length] ?? ''));
    // `[user.id]` holds `user.id.length`, not `user`; and all that is asked of a `user` that is only tested
    const holds = (path: string): boolean => {
      const asked = path.endsWith('?');
      const plain = asked ? path.slice(0, -1) : path;
      return [...listed].map((l) => l.replace(/\?$/, '')).some((l) => starts(plain, l) || (asked && starts(l, plain)));
    };
    const missing = [...new Set([...read].filter((r) => !holds(r)).map((r) => r.replace(/\?$/, '')))];
    // (a computed value follows the whole of what it reads a part of)
    const followed = new Set([...read].flatMap((r) => [rootOf(r), rootOf(r).split('.')[0]!]));
    const more = item.deps.filter((dep) => [...roots([dep])].some((r) => !followed.has(rootOf(r)) && !read.has(rootOf(r).split('.')[0]!)));
    if (!missing.length && !more.length) return item;
    const name = item.kind === 'block' ? item.name : t.isIdentifier(item.id) ? item.id.name : null;
    const body = item.kind === 'block' ? item.statements : [t.returnStatement(item.init)];
    if (missing.length && !listed.size && name) {
      changed = true;
      const init = item.kind === 'derived' ? item.init : t.callExpression(t.parenthesizedExpression(t.arrowFunctionExpression([], t.blockStatement(body))), []);
      declare(ir, { name, kind: 'state', reactive: true });
      return { kind: 'state', name, setter: null, init, type: item.type };
    }
    if (missing.length) {
      const names = missing.join(', ');
      diag('memo-list', 'warning', `The list of this useMemo does not hold ${names}, which it reads: React works ${name ?? 'the value'} out again only when the list changes, here it is worked out again when ${names} change${missing.length > 1 ? '' : 's'} too. With ${names} in the list the two are the same.`, item.deps[0]);
    }
    if (!more.length) return item;
    changed = true;
    const statements = [...more.map((dep) => t.expressionStatement(t.unaryExpression('void', cloneWithRefs(dep, ir)))), ...body];
    if (item.kind === 'block') return { ...item, statements };
    if (name) return { kind: 'block', name, statements, type: item.type, returns: true, deps: item.deps };
    return { ...item, init: t.callExpression(t.parenthesizedExpression(t.arrowFunctionExpression([], t.blockStatement(statements))), []) };
  });
  return changed;
}

/** The path read from a name (`user.id` of `user.id.length` is `user.id.length`), with a `?` when it is only tested. */
function pathRead(name: string, node: t.Node, above: readonly t.Node[]): string {
  let path = name;
  let at = node;
  let i = 0;
  for (; i < above.length; i++) {
    const parent = above[i]!;
    if (t.isTSNonNullExpression(parent)) {
      at = parent;
      continue;
    }
    if (!(t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) || parent.object !== at) break;
    const caller = above[i + 1];
    if ((t.isCallExpression(caller) || t.isOptionalCallExpression(caller)) && caller.callee === parent) break;
    path += parent.computed ? `[${print(parent.property)}]` : t.isIdentifier(parent.property) ? `.${parent.property.name}` : '';
    at = parent;
  }
  const parent = above[i];
  const tested =
    ((t.isConditionalExpression(parent) || t.isIfStatement(parent)) && parent.test === at) ||
    t.isUnaryExpression(parent, { operator: '!' }) ||
    (t.isLogicalExpression(parent, { operator: '&&' }) && parent.left === at) ||
    (t.isBinaryExpression(parent) && /^[!=]==?$/.test(parent.operator) && [parent.left, parent.right].some((x) => t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' })));
  return tested ? `${path}?` : path;
}

/** What gives another answer each time it is asked, in a node or in the functions of the file it calls: its text. */
function differsEachTime(node: t.Node, scope: Scope, depth = 0): string | null {
  let found: string | null = null;
  t.traverseFast(node, (n) => {
    if (found) return;
    if (t.isNewExpression(n) && t.isIdentifier(n.callee, { name: 'Date' }) && !n.arguments.length && !scope.hasBinding('Date', true)) found = 'new Date()';
    if (!t.isCallExpression(n)) return;
    const { callee } = n;
    if (t.isMemberExpression(callee) && t.isIdentifier(callee.object) && t.isIdentifier(callee.property)) {
      const text = `${callee.object.name}.${callee.property.name}`;
      if (EACH_TIME.has(text) && !scope.hasBinding(callee.object.name, true)) found = `${text}()`;
    } else if (t.isIdentifier(callee) && depth < 4) {
      const made = scope.getBinding(callee.name)?.path.node;
      if (made && (t.isFunctionDeclaration(made) || (t.isVariableDeclarator(made) && t.isFunction(made.init))) && differsEachTime(made, scope, depth + 1)) found = `${callee.name}()`;
    }
  });
  return found;
}
const EACH_TIME: ReadonlySet<string> = new Set(['Math.random', 'Date.now', 'performance.now', 'crypto.randomUUID', 'crypto.getRandomValues']);

/**
 * Whether each piece of markup kept out of the items (KeptMarkup) reads reactive state, worked out as computeReactivity
 * works out a block's binding (a reactive binding, or a function of the component that reads one), held on the entry so
 * the bindings stay as other targets see them. Run once the template is lowered (its kept expressions included).
 */
function settleKeptReactivity(ir: FunctionIR): void {
  if (!ir.keptMarkup?.length) return;
  const reactiveFns = new Set<string>();
  const readsReactive = (node: t.Node): boolean => {
    let found = false;
    t.traverseFast(node, (n) => {
      if (found || !t.isIdentifier(n)) return;
      const name = ir.refs.get(n);
      if (name && (ir.bindings.get(name)?.reactive || reactiveFns.has(name))) found = true;
      // a kept render helper is no binding: its calls are read by name
      if (!name && helpers.has(n.name) && reactiveFns.has(n.name)) found = true;
    });
    return found || readsLiveMember(node, ir);
  };
  // kept render helpers count as the component's functions: a value calling one that reads state is reactive
  const helpers = new Set(ir.keptMarkup.flatMap((k) => (k.kind === 'value' && k.item.kind === 'function' ? [k.item.name] : [])));
  const functions = [...ir.items, ...ir.keptMarkup.flatMap((k) => (k.kind === 'value' && k.item.kind === 'function' ? [k.item] : []))];
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of functions) {
      if (item.kind === 'function' && !reactiveFns.has(item.name) && readsReactive(item.node)) {
        reactiveFns.add(item.name);
        changed = true;
      }
    }
  }
  for (const k of ir.keptMarkup) {
    const roots: t.Node[] = k.kind === 'statement' ? [k.node] : k.kind === 'expression' ? [k.expr] : k.item.kind === 'block' ? k.item.statements : k.item.kind === 'derived' ? [k.item.init] : [k.item.node];
    k.reactive = roots.some(readsReactive);
  }
}

/** Decides what each useRef is: a DOM ref (used in `ref={}`), a value box, and whether the object escapes. */
function classifyRefs(ir: FunctionIR, uses: Map<string, NodePath<t.Identifier>[]>): void {
  for (const binding of ir.bindings.values()) {
    if (binding.kind !== 'ref') continue;
    let dom = false;
    let escapes = false;
    for (const p of uses.get(binding.name) ?? []) {
      const parent = p.parentPath;
      if (parent?.isJSXExpressionContainer() && parent.parentPath?.isJSXAttribute() && t.isJSXIdentifier(parent.parentPath.node.name, { name: 'ref' })) {
        dom = true;
        continue;
      }
      if (parent?.isMemberExpression() && parent.node.object === p.node && !parent.node.computed && t.isIdentifier(parent.node.property, { name: 'current' })) continue;
      escapes = true;
    }
    binding.refKind = dom ? 'dom' : 'value';
    binding.escapes = escapes;
  }
}

const CANVAS_CALLS = /^(requestAnimationFrame|getContext)$/;

/** Effects that drive a canvas or an animation-frame loop move into a framework-free core function. */
function extractCores(ir: ComponentIR): void {
  let count = 0;
  for (const item of ir.items) {
    if (item.kind !== 'effect') continue;
    let usesLoop = false;
    let usesReact = false;
    t.traverseFast(item.body, (n) => {
      if (t.isCallExpression(n)) {
        const callee = n.callee;
        const name = t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? callee.property.name : '';
        if (CANVAS_CALLS.test(name)) usesLoop = true;
        if (hookName(n)) usesReact = true;
      }
      if (t.isJSXElement(n)) usesReact = true;
    });
    if (!usesLoop || usesReact) continue;
    const inputs = new Set<string>();
    const setters = new Set<string>();
    const boxes = new Set<string>();
    let elementRef: string | null = null;
    let blocked = false;
    const visit = (n: t.Node, parent: t.Node | null): void => {
      if (t.isIdentifier(n)) {
        const name = ir.refs.get(n);
        if (name) {
          const b = ir.bindings.get(name);
          if (!b) return;
          if (b.kind === 'setter') setters.add(name);
          else if (b.kind === 'ref') {
            const isCurrent = t.isMemberExpression(parent) && parent.object === n && t.isIdentifier(parent.property, { name: 'current' });
            if (b.refKind === 'dom' && isCurrent && !elementRef) elementRef = name;
            else if (b.refKind === 'dom' && name === elementRef) return;
            else boxes.add(name);
          } else if (b.kind === 'dispatch' || b.kind === 'rest') blocked = true;
          else inputs.add(name);
        }
        return;
      }
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const value = childAt(n, key);
        if (Array.isArray(value)) value.forEach((v) => v && typeof v === 'object' && 'type' in v && visit(v as t.Node, n));
        else if (value && typeof value === 'object' && 'type' in value) visit(value as t.Node, n);
      }
    };
    visit(item.body, null);
    if (!elementRef || blocked) continue;
    for (const box of boxes) {
      const b = ir.bindings.get(box);
      if (b) b.escapes = true;
    }
    count++;
    const base = ir.name.charAt(0).toUpperCase() + ir.name.slice(1);
    item.core = { name: `mount${base}${count > 1 ? count : ''}`, elementRef, inputs: [...inputs], setters: [...setters], boxes: [...boxes] };
  }
}

/** The type a ref holds: `T` of `Ref<T>`, `ForwardedRef<T>`, `RefObject<T>`, `MutableRefObject<T>` (a union's ref member). */
function refTarget(type: t.TSType): t.TSType | null {
  if (t.isTSUnionType(type)) {
    for (const member of type.types) {
      const found = refTarget(member);
      if (found) return found;
    }
    return null;
  }
  const name = typeRefName(type);
  const arg = t.isTSTypeReference(type) ? type.typeParameters?.params[0] : undefined;
  return name && /^(Ref|ForwardedRef|RefObject|MutableRefObject|LegacyRef)$/.test(name) && arg ? arg : null;
}

/** Lowers one component function. */
function lowerComponent(
  fnPath: NodePath<t.Function>,
  name: string,
  meta: { exported: boolean; isDefault: boolean; forwardRef: boolean; propsType: t.TSType | null; handleType: t.TSType | null },
  module: ModuleIR,
  program: t.Program,
  programScope: Scope,
  ctx: LowerContext,
): ComponentIR {
  // a running index across nested rows becomes each row's own position (see ir/running-index)
  precomputeRunningIndex(fnPath);
  const fn = fnPath.node;
  // `function Field(props) { return <input {...props} /> }`: the same as `{ ...props }` (see ir/whole-props)
  const wholeType = readPropsType(fn.params[0], program, meta.propsType);
  const listeners = ctx.propsApart === 'listeners too' ? [...wholeType.members.keys()].filter(isDomEventProp) : [];
  // `interface Props extends LoaderProps`: its names are all known where the other file can be seen into
  const isClosed = !wholeType.extendsHtml && wholeType.heritage.every((h) => ctx.heritageIsClosed?.(h)) && wholeType.members.size + wholeType.heritage.length > 0;
  const keptWhole = ctx.propsApart ? takePropsApart(fnPath, listeners, isClosed, ctx.propsApart === 'props', new Set([...leftOutOf(wholeType.type, program)].filter((k) => !wholeType.members.has(k)))) : null;
  const base = newFunctionIR(name, ctx.file);
  const collected = collectReferences(fnPath, programScope);
  base.refs = collected.refs;
  base.moduleNames = collected.moduleNames;
  const ir: ComponentIR = {
    ...base,
    type: 'component',
    ...(fnPath.node.loc ? { line: fnPath.node.loc.start.line } : {}),
    exported: meta.exported,
    isDefault: meta.isDefault,
    propsStyle: 'none',
    propsObject: null,
    props: [],
    rest: null,
    propsType: null,
    propsTypeName: null,
    declared: new Map(),
    propsHeritage: [],
    extendsHtml: null,
    forwardRef: null,
    typeParams: t.isTSTypeParameterDeclaration(fn.typeParameters) ? fn.typeParameters : null,
    template: { type: 'fragment', children: [] },
    fragments: [],
    provides: [],
    handleType: meta.handleType,
  };
  const diag: TemplateCtx['diag'] = (code, severity, message, node) => {
    ir.diagnostics.push({ code, severity, message, file: ctx.file, ...(lineOf(node) ? { line: lineOf(node) } : {}) });
  };
  // an async function component is a React Server Component: it waits for data while it renders, which no client
  // component of any target does (a Vue setup, a Svelte script and an Angular class render synchronously)
  if (fn.async) diag('async-component', 'error', `${name} is an async component (a React Server Component that awaits while it renders); no target renders a component that waits. Load the data outside it (in the page or a loader) and pass it in as props, then convert the component that renders it.`, fn);
  if (keptWhole) {
    diag(
      'props-whole',
      'error',
      `${name} passes on whatever props its caller gives (a spread of its props object) and ${keptWhole.reason}. In the output only the props its type names itself are certain to arrive. Take the props apart in the parameter, \`({ disabled, ...rest })\`, and spread the rest.`,
      keptWhole.node,
    );
  }
  const param = fn.params[0];
  const typeInfo = readPropsType(param, program, meta.propsType);
  ir.propsType = typeInfo.type;
  ir.propsTypeName = typeInfo.typeName;
  ir.declared = typeInfo.members;
  ir.propsHeritage = typeInfo.heritage;
  ir.extendsHtml = typeInfo.extendsHtml;
  // the members of the heritage types imported from other files (each resolved once, on the first prop that needs it)
  let inheritedTypes: Map<string, t.TSType | null> | null = null;
  const inheritedType = (key: string): t.TSType | null => {
    if (!ctx.heritageMembers || !typeInfo.heritage.length) return null;
    if (!inheritedTypes) {
      inheritedTypes = new Map();
      for (const h of typeInfo.heritage) for (const [k, m] of ctx.heritageMembers(h) ?? []) if (!inheritedTypes.has(k)) inheritedTypes.set(k, m.type);
    }
    return inheritedTypes.get(key) ?? null;
  };
  // whether code outside the markup reads the prop (a memo, an effect, a handler): such a prop keeps the kind 'value'
  // (Vue then passes markup for it as a value the code sees, VueTemplate.valueSlots; a slot would hide it from that code)
  const readOutsideMarkup = (local: string): boolean => {
    const binding = fnPath.scope.getBinding(local);
    if (!binding) return true;
    return binding.referencePaths.some((p) => {
      for (let cur = p.parentPath; cur && cur !== fnPath; cur = cur.parentPath) {
        if (cur.isFunction()) return true;
        if (cur.isJSXExpressionContainer()) return false;
      }
      return true;
    });
  };

  const addProp = (key: string, local: string, defaultValue: t.Expression | null, readAt?: t.SourceLocation): void => {
    const member = typeInfo.members.get(key);
    const type = member?.type ?? null;
    ir.props.push({
      key,
      local,
      ...(readAt ? { readAt } : {}),
      defaultValue,
      // a member of an imported props type that only the markup reads: its kind as that type declares it (the prop's own
      // type stays as before)
      kind: propKind(key, member ? type : !ctx.heritageNodesReadByCode && readOutsideMarkup(local) ? null : inheritedType(key)),
      type,
      optional: member?.optional ?? true,
      inherited: !member && key !== 'children',
      doc: member?.doc ?? null,
      templateDefault: null,
    });
    declare(ir, { name: local, kind: 'prop', reactive: true });
  };
  const readPattern = (pattern: t.ObjectPattern): boolean => {
    for (const prop of pattern.properties) {
      if (t.isRestElement(prop)) {
        if (t.isIdentifier(prop.argument)) {
          ir.rest = prop.argument.name;
          declare(ir, { name: prop.argument.name, kind: 'rest', reactive: true });
        }
        continue;
      }
      const key = t.isIdentifier(prop.key) ? prop.key.name : t.isStringLiteral(prop.key) ? prop.key.value : null;
      if (!key || prop.computed) {
        diag('prop-pattern', 'error', 'A computed prop name in the props destructuring.', prop);
        continue;
      }
      if (t.isIdentifier(prop.value)) addProp(key, prop.value.name, null, READ_AT.get(prop.value));
      else if (t.isAssignmentPattern(prop.value) && t.isIdentifier(prop.value.left)) addProp(key, prop.value.left.name, prop.value.right);
      else diag('prop-pattern', 'error', `The prop "${key}" is destructured into a nested pattern.`, prop);
    }
    return true;
  };
  if (t.isObjectPattern(param)) {
    ir.propsStyle = 'destructured';
    readPattern(param);
  } else if (t.isIdentifier(param)) {
    ir.propsStyle = 'object';
    ir.propsObject = param.name;
    declare(ir, { name: param.name, kind: 'propsObject', reactive: true });
    for (const [key, member] of typeInfo.members) {
      ir.props.push({ key, local: key, defaultValue: null, kind: propKind(key, member.type), type: member.type, optional: member.optional, inherited: false, doc: member.doc, templateDefault: null });
    }
  } else if (param) {
    diag('props-param', 'error', `Unusual props parameter (${param.type}).`, param);
  }
  const refParam = fn.params[1];
  if (meta.forwardRef && t.isIdentifier(refParam)) {
    ir.forwardRef = refParam.name;
    declare(ir, { name: refParam.name, kind: 'prop', reactive: false });
    // `(props, ref: ForwardedRef<Handle>)`
    if (!ir.handleType && t.isTSTypeAnnotation(refParam.typeAnnotation)) ir.handleType = refTarget(refParam.typeAnnotation.typeAnnotation);
  }
  // React 19: `ref` is a plain prop, forwarded as forwardRef's is
  const refProp = ir.props.find((p) => p.key === 'ref');
  if (!ir.forwardRef && refProp && ir.propsStyle === 'destructured') {
    ir.forwardRef = refProp.local;
    const b = ir.bindings.get(refProp.local);
    if (b) b.reactive = false;
    if (!ir.handleType && refProp.type) ir.handleType = refTarget(refProp.type);
  }

  const motionNames = module.motionNames;
  const presenceNames = new Set<string>();
  const wrapperNames = new Set<string>();
  for (const imp of module.imports) {
    if (!/^(framer-motion|motion\/react)/.test(imp.source.value)) continue;
    for (const s of imp.specifiers) {
      if (t.isImportSpecifier(s) && t.isIdentifier(s.imported) && s.imported.name === 'AnimatePresence') presenceNames.add(s.local.name);
      if (t.isImportSpecifier(s) && t.isIdentifier(s.imported) && /^(LayoutGroup|MotionConfig|LazyMotion)$/.test(s.imported.name)) wrapperNames.add(s.local.name);
    }
  }
  const tctx: TemplateCtx = { ir, moduleJsx: module.moduleJsx, motionNames, presenceNames, wrapperNames, jsxLocals: new Map(), jsxValues: new Set(), markupLists: new Map(), fragments: new Map(), fragmentStack: [], rows: [], renderFns: new Map(module.moduleJsx.renderFns), propsObject: ir.propsObject, diag, depth: 0, react: reactImports(module.imports), markupValues: [], hookMarkup: (hook, member) => ctx.importedHook(hook)?.markup?.find((m) => m.member === member) ?? null, importInto: (i) => {
    const taken = module.imports.some((d) => d.specifiers.some((s) => s.local.name === i.local)) || module.moduleBody.some((s) => Object.keys(t.getOuterBindingIdentifiers(t.isExportNamedDeclaration(s) && s.declaration ? s.declaration : s)).includes(i.local));
    const decl = taken ? null : markupImportDeclaration(i, ctx.file);
    if (decl) module.imports.push(decl);
  } };
  // `const { a = 1 } = props` right in the body: when props is used for nothing else, those become the props
  const propsUses = ir.propsObject ? (collected.uses.get(ir.propsObject) ?? []) : [];
  const mergeProps = (pattern: t.ObjectPattern): boolean => {
    if (propsUses.length !== 1) return false;
    ir.props = [];
    ir.propsStyle = 'destructured';
    ir.bindings.delete(ir.propsObject ?? '');
    ir.propsObject = null;
    tctx.propsObject = null;
    return readPattern(pattern);
  };
  // a markup default (`icon = <Clock/>`, `icon = CLOCK`) is the slot's fallback, not a prop default
  for (const p of ir.props) {
    if (p.defaultValue && (p.kind === 'node' || p.kind === 'value') && (containsJSX(p.defaultValue) || refsModuleJsx(p.defaultValue, tctx))) {
      p.templateDefault = p.defaultValue;
      p.defaultValue = null;
      if (p.kind === 'value') p.kind = 'node';
    }
  }
  // a type declared in the body goes to module level unless it reads the component's own names (its type parameters,
  // `typeof` a local) or another module name is already called so
  const typeParamNames = new Set(ir.typeParams?.params.map((p) => p.name) ?? []);
  const hoistType = (decl: t.TSTypeAliasDeclaration | t.TSInterfaceDeclaration): boolean => {
    const name = decl.id.name;
    const taken = [...module.moduleBody, ...module.imports].some((s) => {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isImportDeclaration(d)) return d.specifiers.some((x) => x.local.name === name);
      if (t.isTSTypeAliasDeclaration(d) || t.isTSInterfaceDeclaration(d) || t.isTSEnumDeclaration(d) || t.isClassDeclaration(d)) return d.id?.name === name;
      return !!d && Object.keys(t.getOuterBindingIdentifiers(d)).includes(name);
    });
    if (taken || typeParamNames.has(name)) return false;
    let local = false;
    t.traverseFast(decl, (n) => {
      if (t.isTSTypeReference(n) || t.isTSTypeQuery(n) || t.isTSExpressionWithTypeArguments(n)) {
        let id: t.Node = t.isTSTypeReference(n) ? n.typeName : t.isTSTypeQuery(n) ? n.exprName : n.expression;
        while (t.isTSQualifiedName(id)) id = id.left;
        if (t.isIdentifier(id) && (typeParamNames.has(id.name) || (t.isTSTypeQuery(n) && fnPath.scope.hasOwnBinding(id.name)))) local = true;
      }
    });
    if (local) return false;
    module.moduleBody.push(decl);
    return true;
  };
  const { returns, early } = lowerBody(fnPath, ir, ctx, true, tctx, ir.propsObject, mergeProps, hoistType);
  // names declared by merged props destructuring are props now: map their references too
  for (const prop of ir.props) {
    for (const p of collected.uses.get(prop.local) ?? []) ir.refs.set(p.node, prop.local);
  }
  branchLocalUses(fnPath, collected);
  classifyRefs(ir, collected.uses);
  linkPendingCopies(ir);
  computeReactivity(ir);
  if (followMemoLists(ir, diag)) computeReactivity(ir);
  extractCores(ir);

  const written = ir.items.length;
  const lowerReturn = (e: t.Expression | null): TNode[] => (e ? lowerChild(e, tctx) : []);
  if (early.length) {
    const failed = (count: number): { test: t.Expression; held: boolean }[] => early.slice(0, count).map((b) => ({ test: b.test, held: false }));
    const branches: { test: t.Expression | null; children: TNode[] }[] = early.map((b, i) => ({ test: b.test, children: behind(tctx, [...failed(i), { test: b.test, held: true }], () => lowerReturn(b.value)) }));
    branches.push({ test: null, children: behind(tctx, failed(early.length), () => lowerReturn(returns)) });
    ir.template = { type: 'if', branches };
  } else {
    const nodes = lowerReturn(returns);
    ir.template = nodes.length === 1 && nodes[0] ? nodes[0] : { type: 'fragment', children: nodes };
  }
  // the lists that the template's loops name (wholeList) follow what they are worked out from
  if (ir.items.length > written) computeReactivity(ir, ir.items.slice(written));
  // names that hold markup, read by the template outside the places it renders them: tests read their presence
  const mj = module.moduleJsx;
  ir.fragments = [...(tctx.fragments?.values() ?? [])].filter((f): f is FragmentDef => f !== null);
  if (tctx.markupValues?.length) ir.markupValues = tctx.markupValues;
  const markupNames = {
    holdsMarkup: (n: string) => !ir.bindings.has(n) && (tctx.jsxLocals.has(n) || tctx.jsxValues.has(n) || tctx.renderFns.has(n) || mj.constants.has(n) || mj.maps.has(n)),
    valueOf: (n: string) => tctx.jsxLocals.get(n) ?? mj.constants.get(n) ?? null,
    renderFn: (n: string) => (ir.bindings.has(n) ? null : (tctx.renderFns.get(n) ?? null)),
  };
  const reads = resolveMarkupReads(ir.template, markupNames);
  for (const f of ir.fragments) {
    const own = [...f.params.map((p) => p.name), ...f.locals.flatMap((l) => patternNames(l))];
    for (const l of f.locals) {
      const holder: TNode = { type: 'expr', expr: l.declarations[0]?.init ?? t.identifier('undefined') };
      // a helper's local is no template node: its reads are reported, not kept
      reads.push(...resolveMarkupReads(holder, markupNames, own).map((r) => ({ name: r.name, node: r.node })));
      if (holder.type === 'expr' && l.declarations[0]) l.declarations[0].init = holder.expr;
    }
    reads.push(...resolveMarkupReads(f.template, markupNames, own));
  }
  for (const r of reads) {
    diag('jsx-in-script', 'error', `${r.name ? `"${r.name}" holds elements and is` : 'An element is'} read here as a value (not rendered, not tested); a template has no value made of elements.`, r.node);
    keepMarkupRead(r, reads, ir, tctx);
  }
  settleKeptReactivity(ir);
  // references inside JSX-valued locals were cloned into the template: map clones of component bindings too
  remapClones(ir);
  trimBlockMembers(ir);
  // `{ready && <img width={image.w} />}` with `const ready = image !== null`: the template states what the alias proved
  narrowTemplateAliases(ir.template, ir, new Set());
  for (const f of ir.fragments) narrowTemplateAliases(f.template, ir, new Set());
  reportMovedMarkupReads(ir, tctx);
  return ir;
}

/**
 * A member a hook returned as markup, read anywhere but where it renders (`{ctl.input}`): it moved to the render sites
 * (moveMarkupMembers), so the hook's result no longer holds it. Said, as it has no value to read.
 */
function reportMovedMarkupReads(ir: ComponentIR, tctx: TemplateCtx): void {
  if (!tctx.hookMarkup) return;
  const roots: t.Node[] = [];
  for (const item of ir.items) {
    for (const value of Object.values(item)) {
      if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) roots.push(v);
      if (t.isNode(value)) roots.push(value);
    }
  }
  const visit = (n: TNode): void => {
    switch (n.type) {
      case 'expr':
        roots.push(n.expr);
        return;
      case 'element':
        for (const a of n.attrs) {
          if (a.kind === 'expr' || a.kind === 'spread' || a.kind === 'style') roots.push(a.expr);
          else if (a.kind === 'event') roots.push(a.handler);
          else if (a.kind === 'slotProp') a.children.forEach(visit);
        }
        n.children.forEach(visit);
        return;
      case 'if':
        for (const b of n.branches) {
          if (b.test) roots.push(b.test);
          b.children.forEach(visit);
        }
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach(visit);
        return;
      default:
        return;
    }
  };
  visit(ir.template);
  for (const f of ir.fragments) visit(f.template);
  const seen = new Set<string>();
  // the names that hold a hook's moved markup themselves (`const { defs } = …`, `const defs = useGlassDefs()`): every
  // place that renders one was given the markup, so any read left is a read of a value it no longer has. A name holding
  // the hook's whole value reads the markup's values as its members (`defs.size`), which are values.
  const declared = new Set<t.Node>(ir.items.flatMap((i) => (i.kind === 'hook' && i.id ? [i.id] : [])));
  for (const root of roots) {
    t.traverse(root, (n, ancestors) => {
      if (!t.isIdentifier(n) || declared.has(n)) return;
      const name = ir.refs.get(n);
      const binding = name ? ir.bindings.get(name) : undefined;
      if (!binding?.fromHook || !binding.hookMarkup) return;
      const moved = tctx.hookMarkup?.(binding.fromHook, binding.hookMarkup.member);
      if (!moved) return;
      const parent = ancestors[ancestors.length - 1]?.node;
      if (!binding.hookMarkup.locals && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === n && !parent.computed && t.isIdentifier(parent.property) && [...moved.reads.values()].includes(parent.property.name)) return;
      if (seen.has(n.name)) return;
      seen.add(n.name);
      tctx.diag('hook-markup', 'error', `${n.name} is markup ${binding.fromHook} returns; it is written where the component renders it ({${n.name}}), and here it is read as a value, which has no markup to hold: not converted.`, n);
    });
    t.traverseFast(root, (n) => {
      if (!t.isMemberExpression(n) || n.computed || !t.isIdentifier(n.object) || !t.isIdentifier(n.property)) return;
      const holder = ir.refs.get(n.object);
      const binding = holder ? ir.bindings.get(holder) : undefined;
      if (!binding?.fromHook || !tctx.hookMarkup?.(binding.fromHook, n.property.name)) return;
      const what = `${n.object.name}.${n.property.name}`;
      if (seen.has(what)) return;
      seen.add(what);
      tctx.diag('hook-markup', 'error', `${what} is markup ${binding.fromHook} returns; it is written where the component renders it ({${what}}), and here it is read as a value, which has no markup to hold: not converted.`, n);
    });
  }
}

/** Aliased conditions in markup (see narrowByAliases): within a branch an alias guards, and inside each expression. */
function narrowTemplateAliases(n: TNode, ir: FunctionIR, facts: ReadonlySet<string>): void {
  const expr = (e: t.Node): void => {
    if (facts.size) assertPaths(e, facts);
    narrowByAliases(e, ir);
  };
  const aliasFacts = (test: t.Expression | null): Set<string> => {
    const out = new Set(facts);
    const e = test ? unwrap(test) : null;
    const alias = t.isIdentifier(e) ? ir.items.find((i): i is Extract<ScriptItem, { kind: 'derived' }> => i.kind === 'derived' && t.isIdentifier(i.id) && i.id.name === e.name) : undefined;
    if (alias) nonNullFacts(alias.init, true, out);
    return out;
  };
  switch (n.type) {
    case 'expr':
      expr(n.expr);
      return;
    case 'element':
      for (const a of n.attrs) {
        if (a.kind === 'slotProp') a.children.forEach((c) => narrowTemplateAliases(c, ir, facts));
        else if (a.kind !== 'static' && a.kind !== 'bool') expr('expr' in a ? a.expr : a.handler);
      }
      n.children.forEach((c) => narrowTemplateAliases(c, ir, facts));
      return;
    case 'if':
      for (const b of n.branches) {
        if (b.test) expr(b.test);
        const inner = aliasFacts(b.test);
        b.children.forEach((c) => narrowTemplateAliases(c, ir, inner));
      }
      return;
    case 'for':
    case 'fragment':
    case 'keyed':
    case 'presence':
      n.children.forEach((c) => narrowTemplateAliases(c, ir, facts));
      return;
    case 'slot':
      n.fallback.forEach((c) => narrowTemplateAliases(c, ir, facts));
      return;
    default:
      return;
  }
}

/**
 * A block computing several values gives out only the ones something reads: a loop counter it also declares
 * (`let i = 0; while (i < n) { total += …; i++; }`) stays its own local.
 */
function trimBlockMembers(ir: ComponentIR): void {
  for (const block of ir.items) {
    if (block.kind !== 'block' || !block.members) continue;
    const ret = block.statements[block.statements.length - 1];
    if (!t.isReturnStatement(ret) || !t.isObjectExpression(ret.argument)) continue;
    const returned = ret.argument;
    const memberItem = (m: string): ScriptItem | undefined =>
      ir.items.find((i) => i.kind === 'derived' && i.names.length === 1 && i.names[0] === m && t.isMemberExpression(i.init) && t.isIdentifier(i.init.object, { name: block.name }));
    const readElsewhere = (m: string): boolean => {
      const own = memberItem(m);
      let found = false;
      const scan = (value: unknown, seen: Set<unknown>): void => {
        if (found || !value || typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        if (value === block || value === own) return;
        if (Array.isArray(value)) {
          for (const v of value) scan(v, seen);
          return;
        }
        if (t.isNode(value)) {
          t.traverseFast(value, (n) => {
            if (t.isIdentifier(n, { name: m })) found = true;
          });
          return;
        }
        for (const [key, v] of Object.entries(value)) if (key !== 'loc') scan(v, seen);
      };
      scan([ir.items, ir.template, ir.fragments, ir.provides, ir.props.map((p) => p.defaultValue)], new Set());
      return found;
    };
    const unread = block.members.filter((m) => !readElsewhere(m));
    // one member stays when none is read, so the block still gives out a value (pruned with it, if nothing reads it)
    if (unread.length === block.members.length) unread.shift();
    for (const m of unread) {
      const own = memberItem(m);
      if (own) ir.items.splice(ir.items.indexOf(own), 1);
      returned.properties = returned.properties.filter((p) => !(t.isObjectProperty(p) && t.isIdentifier(p.key, { name: m })));
      block.members = block.members.filter((x) => x !== m);
      ir.bindings.delete(m);
    }
  }
}

/** Cloned nodes (inlined JSX locals, render helpers) lose their entry in `refs`; map free identifiers by name. */
function remapClones(ir: ComponentIR): void {
  const visit = (node: t.Node | null | undefined, shadow: Set<string>): void => {
    if (!node) return;
    if (t.isIdentifier(node)) {
      if (!ir.refs.has(node) && ir.bindings.has(node.name) && !shadow.has(node.name)) ir.refs.set(node, node.name);
      return;
    }
    let inner = shadow;
    if (t.isFunction(node)) {
      inner = new Set(shadow);
      for (const p of node.params) for (const n of patternNames(p)) inner.add(n);
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && key === 'property' && !node.computed) continue;
      if (t.isObjectProperty(node) && key === 'key' && !node.computed) continue;
      const value = childAt(node, key);
      if (Array.isArray(value)) value.forEach((v) => v && typeof v === 'object' && 'type' in v && visit(v as t.Node, inner));
      else if (value && typeof value === 'object' && 'type' in value) visit(value as t.Node, inner);
    }
  };
  const walkT = (n: TNode, shadow: Set<string>): void => {
    switch (n.type) {
      case 'element':
        for (const a of n.attrs) {
          if (a.kind === 'slotProp') {
            if (a.when) visit(a.when, shadow);
            const inner = a.render ? new Set([...shadow, ...a.render.params.flatMap((p) => patternNames(p))]) : shadow;
            a.children.forEach((c) => walkT(c, inner));
          }
          else if (a.kind !== 'static' && a.kind !== 'bool') visit('expr' in a ? a.expr : a.handler, shadow);
        }
        if (n.motion) Object.values(n.motion).forEach((e) => visit(e, shadow));
        if (n.portal) visit(n.portal, shadow);
        n.children.forEach((c) => walkT(c, shadow));
        return;
      case 'expr':
        visit(n.expr, shadow);
        return;
      case 'if':
        for (const b of n.branches) {
          visit(b.test, shadow);
          b.children.forEach((c) => walkT(c, shadow));
        }
        return;
      case 'for': {
        visit(n.iterable, shadow);
        const inner = new Set(shadow);
        if (n.item) for (const x of patternNames(n.item)) inner.add(x);
        if (n.index) inner.add(n.index);
        for (const l of n.locals) {
          for (const d of l.declarations) visit(d.init, inner);
          for (const x of patternNames(l)) inner.add(x);
        }
        visit(n.key, inner);
        n.children.forEach((c) => walkT(c, inner));
        return;
      }
      case 'slot':
        if (n.args) n.args.forEach((a) => visit(a, shadow));
        n.fallback.forEach((c) => walkT(c, shadow));
        return;
      case 'keyed':
        visit(n.key, shadow);
        n.children.forEach((c) => walkT(c, shadow));
        return;
      case 'presence':
        for (const a of n.attrs) if ('expr' in a) visit(a.expr, shadow);
        n.children.forEach((c) => walkT(c, shadow));
        return;
      case 'fragment':
        n.children.forEach((c) => walkT(c, shadow));
        return;
      case 'render':
        n.args.forEach((a) => visit(a, shadow));
        return;
      case 'text':
        return;
    }
  };
  walkT(ir.template, new Set());
  // a fragment's parameters and values shadow the component's bindings of the same name
  for (const f of ir.fragments) {
    const own = new Set([...f.params.map((p) => p.name)]);
    for (const l of f.locals) {
      for (const d of l.declarations) visit(d.init, own);
      for (const n of patternNames(l)) own.add(n);
    }
    walkT(f.template, own);
  }
}

/**
 * `return useSyncExternalStore(subscribe, get)` (or an arrow whose body is that call): React's store read returned.
 * Written as `const value = useSyncExternalStore(…); return value;`, the form every hook is lowered from.
 */
function nameReturnedHook(fnPath: NodePath<t.Function>): void {
  const fn = fnPath.node;
  // the store read only: other hooks returned as they are already lower in place (a `useMemo` read as its value)
  const isStoreRead = (e: t.Node | null | undefined): e is t.CallExpression => hookName(e) === 'useSyncExternalStore';
  let name = 'value';
  for (let i = 2; fnPath.scope.hasBinding(name); i++) name = `value${i}`;
  const named = (call: t.CallExpression): t.Statement[] => [t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), call)]), t.returnStatement(t.identifier(name))];
  if (t.isExpression(fn.body) && isStoreRead(unwrap(fn.body))) {
    const call = unwrap(fn.body);
    if (!t.isCallExpression(call)) return;
    fn.body = t.blockStatement(named(call));
  } else if (t.isBlockStatement(fn.body)) {
    const last = fn.body.body[fn.body.body.length - 1];
    if (!t.isReturnStatement(last) || !last.argument) return;
    const call = unwrap(last.argument);
    if (!isStoreRead(call) || !t.isCallExpression(call)) return;
    fn.body.body.splice(fn.body.body.length - 1, 1, ...named(call));
  } else return;
  fnPath.scope.crawl();
}

function lowerHook(fnPath: NodePath<t.Function>, name: string, exported: boolean, module: ModuleIR, programScope: Scope, ctx: LowerContext): HookIR {
  nameReturnedHook(fnPath);
  const fn = fnPath.node;
  const base = newFunctionIR(name, ctx.file);
  const collected = collectReferences(fnPath, programScope);
  base.refs = collected.refs;
  base.moduleNames = collected.moduleNames;
  const ir: HookIR = {
    ...base,
    type: 'hook',
    exported,
    params: fn.params,
    returns: null,
    returnShape: { kind: 'value', members: [] },
    typeParams: t.isTSTypeParameterDeclaration(fn.typeParameters) ? fn.typeParameters : null,
    returnType: t.isTSTypeAnnotation(fn.returnType) ? fn.returnType.typeAnnotation : null,
  };
  for (const p of fn.params) for (const n of patternNames(p)) declare(ir, { name: n, kind: 'param', reactive: false });
  const diag: TemplateCtx['diag'] = (code, severity, message, node) => {
    ir.diagnostics.push({ code, severity, message, file: ctx.file, ...(lineOf(node) ? { line: lineOf(node) } : {}) });
  };
  const tctx: TemplateCtx = { ir, moduleJsx: null, motionNames: module.motionNames, presenceNames: new Set(), jsxLocals: new Map(), jsxValues: new Set(), markupLists: new Map(), fragments: null, fragmentStack: [], rows: [], renderFns: new Map(), propsObject: null, diag, depth: 0, react: reactImports(module.imports) };
  const lowered = lowerBody(fnPath, ir, ctx, false, tctx, null, () => false);
  const { early } = lowered;
  let { returns } = lowered;
  // `return useContext(Ctx)!`: read as after a guard
  const said = t.isTSNonNullExpression(returns) && t.isIdentifier(returns.expression) ? returns.expression : null;
  const held = said && ir.items.find((i) => i.kind === 'context' && i.name === said.name);
  if (said && held?.kind === 'context') {
    held.guarded = true;
    returns = said;
  }
  // `if (a) return x; if (b) return y; return z;`: the hook returns `a ? x : b ? y : z` (React runs the rest of its
  // body either way, as the rules of hooks require)
  if (early.length && returns) {
    for (const b of [...early].reverse()) returns = t.conditionalExpression(b.test, b.value ?? t.identifier('undefined'), returns);
  } else if (early.length) diag('hook-early-return', 'error', 'Early returns in a hook body that returns nothing at its end.', fn);
  branchLocalUses(fnPath, collected);
  classifyRefs(ir, collected.uses);
  // parameters ir/live-args keeps live are reactive: values derived from them follow them (computed, $derived)
  for (const p of fn.params) {
    const pattern = t.isObjectPattern(p) ? p : t.isAssignmentPattern(p) && t.isObjectPattern(p.left) ? p.left : null;
    const simple = pattern?.properties.every((x) => t.isObjectProperty(x) && !x.computed && t.isIdentifier(x.key) && (t.isIdentifier(x.value) || (t.isAssignmentPattern(x.value) && t.isIdentifier(x.value.left))));
    const names = pattern && simple && pattern.properties.length ? patternNames(pattern) : [];
    if (t.isIdentifier(p)) {
      const uses = collected.uses.get(p.name) ?? [];
      const callback = uses.some((u) => (u.parentPath?.isCallExpression() || u.parentPath?.isOptionalCallExpression()) && (u.parent as t.CallExpression).callee === u.node);
      // a ref box is read through `.current` only (as in ir/live-args): an options object with a `current` member is a value
      const members = uses.flatMap((u) => ((t.isMemberExpression(u.parent) || t.isOptionalMemberExpression(u.parent)) && u.parent.object === u.node ? [u.parent] : []));
      const box = members.length > 0 && members.every((m) => !m.computed && t.isIdentifier(m.property, { name: 'current' }));
      const typedFunction = t.isTSTypeAnnotation(p.typeAnnotation) && t.isTSFunctionType(p.typeAnnotation.typeAnnotation);
      if (!callback && !box && !typedFunction && uses.length) names.push(p.name);
    }
    for (const name of names) {
      const b = ir.bindings.get(name);
      if (b) b.reactive = true;
    }
  }
  computeReactivity(ir);
  ir.returns = returns;
  /** Whether nothing a function's `useCallback` lists can change. */
  const isFixed = (b: Binding | undefined): boolean =>
    b?.kind === 'setter' || (!!b?.deps && b.deps.every((dep) => {
      const other = t.isIdentifier(dep) ? ir.bindings.get(ir.refs.get(dep) ?? dep.name) : undefined;
      return !!other && (['setter', 'dispatch', 'ref'].includes(other.kind) || ((other.kind === 'function' || !!other.hookFunction) && isFixed(other)));
    }));
  const memberOf = (e: t.Node | null | undefined, key: string): { name: string; reactive: boolean; isRef: boolean; fn?: true; fixed?: true } => {
    if (e && t.isFunction(e)) return { name: key, reactive: false, isRef: false, fn: true };
    if (e && !t.isIdentifier(e)) {
      let reactive = false;
      t.traverseFast(e, (n) => {
        const bn = t.isIdentifier(n) ? ir.refs.get(n) : undefined;
        const bb = bn ? ir.bindings.get(bn) : undefined;
        if (bb && (bb.reactive || bb.kind === 'state' || bb.kind === 'reducer')) reactive = true;
      });
      return { name: key, reactive: reactive || readsLiveMember(e, ir), isRef: false };
    }
    const id = e && t.isIdentifier(e) ? e : null;
    const bname = id ? (ir.refs.get(id) ?? null) : null;
    const b = bname ? ir.bindings.get(bname) : undefined;
    const reactive = !!b && (b.kind === 'state' || b.kind === 'reducer' || (b.kind === 'derived' && b.reactive) || (b.kind === 'hook' && b.reactive) || (b.kind === 'param' && b.reactive));
    return { name: key, reactive, isRef: !!b && b.kind === 'ref' && b.refKind === 'dom', ...(b?.kind === 'function' || b?.kind === 'setter' || b?.hookFunction ? { fn: true as const } : {}), ...(isFixed(b) ? { fixed: true as const } : {}) };
  };
  let ret = returns ? unwrap(returns) : null;
  if (t.isObjectExpression(ret)) moveMarkupMembers(ir, ret, diag, module);
  else if (ret) {
    const holder = wholeValueMarkup(ir, ret, diag, module);
    if (holder) {
      ret = holder;
      ir.returns = holder;
    }
  }
  if (t.isObjectExpression(ret)) {
    ir.returnShape = {
      kind: 'object',
      members: ret.properties.flatMap((p) => {
        if (t.isObjectProperty(p) && t.isIdentifier(p.key) && !p.computed) return [memberOf(p.value, p.key.name)];
        if (t.isObjectMethod(p) && t.isIdentifier(p.key)) return [{ name: p.key.name, reactive: false, isRef: false, fn: true as const }];
        diag('hook-return', 'error', `${name} returns an object with a spread or computed key.`, p);
        return [];
      }),
    };
  } else if (t.isArrayExpression(ret)) {
    ir.returnShape = { kind: 'array', members: ret.elements.map((e, i) => memberOf(e, t.isIdentifier(e) ? e.name : String(i))) };
  } else if (ret) {
    ir.returnShape = { kind: 'value', members: [memberOf(ret, 'value')] };
  }
  return ir;
}

/** `a/b/../c` with `/` for every separator: a path as markup imports compare and write them (no node:path in the browser build). */
function normalPath(p: string): string {
  const out: string[] = [];
  for (const part of p.replace(/\\/g, '/').split('/')) {
    if (part === '..' && out.length && out[out.length - 1] !== '..' && out[out.length - 1] !== '') out.pop();
    else if (part !== '.') out.push(part);
  }
  return out.join('/');
}

const dirOf = (file: string): string => normalPath(file).replace(/\/[^/]*$/, '');
const withoutExtension = (file: string): string => normalPath(file).replace(/\.(tsx|ts|jsx|js|mjs)$/, '');

/**
 * How a file that renders an exported hook's markup reaches `name`, a name of the hook's module it reads: from the
 * package or file the hook's module imports it from (a relative source made absolute), or from the hook's file itself
 * when it declares it (a constant, a function). 'react' for React's Fragment, which every file's markup has; null when
 * it cannot be reached so (a type, a component or hook of the file, an import of anything else of React).
 */
function markupImportOf(module: ModuleIR, name: string, tag: boolean): HookMarkupImport | 'react' | null {
  for (const decl of module.imports) {
    if (decl.importKind === 'type') continue;
    for (const s of decl.specifiers) {
      if (s.local.name !== name || (t.isImportSpecifier(s) && s.importKind === 'type')) continue;
      const imported = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportNamespaceSpecifier(s) ? '*' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const source = decl.source.value;
      if (source === 'react') return tag && imported === 'Fragment' ? 'react' : null;
      return { local: name, imported, source: source.startsWith('.') ? withoutExtension(`${dirOf(module.file)}/${source}`) : source };
    }
  }
  for (const s of module.moduleBody) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!decl || !(t.isVariableDeclaration(decl) || t.isFunctionDeclaration(decl) || t.isClassDeclaration(decl))) continue;
    if (Object.keys(t.getOuterBindingIdentifiers(decl)).includes(name)) return { local: name, imported: name, source: module.file };
  }
  return null;
}

/** Makes the module statement that declares `name` exported (a file that renders the hook's markup imports it). */
function exportDeclaration(module: ModuleIR, name: string): void {
  if (module.exportedNames.has(name)) return;
  module.moduleBody = module.moduleBody.map((s) => {
    if (t.isExportNamedDeclaration(s) || !(t.isVariableDeclaration(s) || t.isFunctionDeclaration(s) || t.isClassDeclaration(s))) return s;
    return Object.keys(t.getOuterBindingIdentifiers(s)).includes(name) ? t.exportNamedDeclaration(s) : s;
  });
  module.exportedNames.add(name);
}

/**
 * The import a file that renders an exported hook's markup writes for one name the markup reads (see markupImportOf):
 * its source relative to that file, or the package. Null when it is the file itself.
 */
function markupImportDeclaration(i: HookMarkupImport, file: string): t.ImportDeclaration | null {
  let source = i.source;
  if (/^([a-zA-Z]:)?\//.test(normalPath(source))) {
    if (withoutExtension(source) === withoutExtension(file)) return null;
    const from = dirOf(file).split('/');
    const to = withoutExtension(source).split('/');
    let k = 0;
    while (k < from.length && k < to.length && from[k]?.toLowerCase() === to[k]?.toLowerCase()) k++;
    const rel = [...from.slice(k).map(() => '..'), ...to.slice(k)].join('/');
    source = rel.startsWith('.') ? rel : `./${rel}`;
  }
  const local = t.identifier(i.local);
  const spec = i.imported === 'default' ? t.importDefaultSpecifier(local) : i.imported === '*' ? t.importNamespaceSpecifier(local) : t.importSpecifier(local, t.identifier(i.imported));
  return t.importDeclaration([spec], t.stringLiteral(source));
}

/** The key a hook's whole value is held under while its markup moves (wholeValueMarkup); never written out. */
const HOOK_VALUE_MARKUP_KEY = '__morphHookValue';

/**
 * A hook that returns markup as its whole value (`return live ? <svg>…</svg> : null`): moved as moveMarkupMembers moves
 * a member, the hook then returning an object of the values the markup reads (`{ size, id }`), and a component that
 * renders the hook's value (`{defs}`) rendering the markup, reading them from it. Null when it does not move.
 */
function wholeValueMarkup(ir: HookIR, ret: t.Expression, diag: TemplateCtx['diag'], module?: ModuleIR): t.ObjectExpression | null {
  if (!containsJSX(ret) || t.isObjectExpression(ret) || t.isArrayExpression(ret) || t.isFunction(ret)) return null;
  const holder = t.objectExpression([t.objectProperty(t.identifier(HOOK_VALUE_MARKUP_KEY), ret)]);
  moveMarkupMembers(ir, holder, diag, module);
  if (!ir.markupMembers?.some((m) => m.member === HOOK_VALUE_MARKUP)) {
    delete ir.markupMembers;
    return null;
  }
  return holder;
}

/**
 * A hook that returns markup among its values (`input: name ? <input type="hidden" name={name} … /> : null`): the
 * markup has no form in a hook (a composable, a rune module, an Angular function run in a class). It belongs to the
 * component that renders it, so it moves there (see movedMarkup): the hook returns the values the markup reads instead,
 * each under the key it already has (`value: committed`) or a new one (`inputName`), and every `{ctl.input}` a component
 * renders becomes the markup reading `ctl.inputName`, `ctl.value` (destructured, `const { input } = useControl()`, the
 * component takes those keys too). The markup reads the hook's own values and globals, tags of the DOM, and, when the
 * hook is not exported (so every component that renders it is of its file, where they are in scope), the names of its
 * module: its constants, imports and components (`<Fragment key>`, `CHANNELS.map(…)`).
 */
function moveMarkupMembers(ir: HookIR, ret: t.ObjectExpression, diag: TemplateCtx['diag'], module?: ModuleIR): void {
  const moved: HookMarkup[] = [];
  const keys = new Set(ret.properties.flatMap((p) => ((t.isObjectProperty(p) || t.isObjectMethod(p)) && t.isIdentifier(p.key) && !p.computed ? [p.key.name] : [])));
  for (const p of [...ret.properties]) {
    if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key) || !t.isExpression(p.value) || !containsJSX(p.value)) continue;
    const member = p.key.name;
    const value = p.value;
    // what it reads: the hook's own values (by binding), globals, and names of its module. Those (its constants, its
    // imports, a component tag) are in scope where the markup lands only when every component that renders it is of the
    // hook's own file: a hook that is not exported. A tag held in one of the hook's own values stops it.
    const locals = new Set<string>();
    const moduleReads = new Set<string>();
    let plain = true;
    const declaredInside = new Set<string>();
    t.traverseFast(value, (n) => {
      if (t.isFunction(n)) for (const q of n.params) for (const nm of Object.keys(t.getBindingIdentifiers(q, false))) declaredInside.add(nm);
    });
    // an exported hook's markup lands in other files: each name of its module it reads is imported there, from where
    // the hook's file imports it or from the hook's file (which exports it for that); React's Fragment is a tag of
    // every file's markup
    const imports: HookMarkupImport[] = [];
    const reach = (name: string, tag: boolean): boolean => {
      if (!ir.exported) return true;
      if (imports.some((i) => i.local === name)) return true;
      const found = module ? markupImportOf(module, name, tag) : null;
      if (found === 'react') return true;
      if (!found) return false;
      imports.push(found);
      return true;
    };
    t.traverseFast(value, (n) => {
      if (!t.isJSXOpeningElement(n) || (t.isJSXIdentifier(n.name) && /^[a-z]/.test(n.name.name))) return;
      let root: t.Node = n.name;
      while (t.isJSXMemberExpression(root)) root = root.object;
      const tag = t.isJSXIdentifier(root) ? root.name : '';
      if (tag && ir.moduleNames.has(tag) && !declaredInside.has(tag) && reach(tag, true)) moduleReads.add(tag);
      else plain = false;
    });
    transform(value, (n, parent) => {
      if (!t.isIdentifier(n) || declaredInside.has(n.name)) return null;
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
      if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) return null;
      const bound = ir.refs.get(n);
      if (bound && ir.bindings.has(bound)) locals.add(bound);
      else if (ir.moduleNames.has(n.name)) {
        if (reach(n.name, false)) moduleReads.add(n.name);
        else plain = false;
      }
      return null;
    });
    if (!plain) continue;
    // (the hook's file exports the declarations the markup reads, for the files it lands in)
    if (module) for (const i of imports) if (i.source === module.file) exportDeclaration(module, i.local);
    // each value it reads, under its key in the result
    const reads = new Map<string, string>();
    for (const local of locals) {
      const same = ret.properties.find((q): q is t.ObjectProperty => t.isObjectProperty(q) && !q.computed && t.isIdentifier(q.key) && q !== p && t.isIdentifier(q.value) && ir.refs.get(q.value) === local);
      if (same && t.isIdentifier(same.key)) {
        reads.set(local, same.key.name);
        continue;
      }
      let key = member === HOOK_VALUE_MARKUP_KEY ? local : `${member}${local.charAt(0).toUpperCase()}${local.slice(1)}`;
      while (keys.has(key)) key = `${key}Value`;
      keys.add(key);
      const id = t.identifier(local);
      ir.refs.set(id, local);
      ret.properties.push(t.objectProperty(t.identifier(key), id, false, false));
      reads.set(local, key);
    }
    ret.properties = ret.properties.filter((q) => q !== p);
    const whole = member === HOOK_VALUE_MARKUP_KEY;
    moved.push({ member: whole ? HOOK_VALUE_MARKUP : member, expr: t.cloneNode(value, true), reads, ...(moduleReads.size ? { moduleReads: [...moduleReads] } : {}), ...(imports.length ? { imports } : {}) });
    const readList = reads.size ? ` (${[...reads].map(([l, k]) => (l === k ? l : `${k}: ${l}`)).join(', ')})` : '';
    diag('hook-markup', 'info', whole ? `${ir.name} returns markup: it is written where a component renders the hook's value, and ${ir.name} returns the values it reads${readList}.` : `${ir.name} returns markup as "${member}": it is written where a component renders it, and ${ir.name} returns the values it reads${readList}.`, p);
  }
  if (!moved.length) return;
  ir.markupMembers = moved;
  // the declared result type names the member that moved: the result is typed by what it returns
  ir.returnType = null;
}

/** `const Ctx = createContext<T>(fallback)` (or `React.createContext`): the context it declares, or null. */
function contextDeclaration(decl: t.Node, react: ReactImports): Omit<ContextDecl, 'exported' | 'statement'> | null {
  if (!t.isVariableDeclaration(decl) || decl.declarations.length !== 1) return null;
  const d = decl.declarations[0];
  const init = d?.init ? unwrap(d.init) : null;
  if (!d || !t.isIdentifier(d.id) || !t.isCallExpression(init) || reactCall(init, react) !== 'createContext' || init.arguments.length > 1) return null;
  const arg = init.arguments[0];
  if (arg && !t.isExpression(arg)) return null;
  return { name: d.id.name, type: typeParam(init), defaultValue: arg ?? t.identifier('undefined') };
}

/** `memo` for `memo(…)` and `React.memo(…)`, `forwardRef` likewise; '' for any other expression. */
function wrapperName(node: t.Node): string {
  if (!t.isCallExpression(node)) return '';
  const callee = node.callee;
  const name = t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) ? callee.property.name : '';
  return name === 'memo' || name === 'forwardRef' ? name : '';
}

/** `memo(Chip)` / `React.memo(Chip, areEqual)`: the component it wraps by name, and the comparator when one is passed. */
function memoOfName(e: t.Expression): { name: string; comparator: t.Node | null } | null {
  const call = unwrap(e);
  if (!t.isCallExpression(call) || wrapperName(call) !== 'memo') return null;
  const arg = call.arguments[0];
  return arg && t.isIdentifier(arg) && isComponentName(arg.name) ? { name: arg.name, comparator: call.arguments[1] ?? null } : null;
}

/**
 * `const useIsoEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect`: the effect hook a browser runs
 * (the branch where `window` or `document` exists), or null for any other declaration.
 */
function effectChoice(decl: t.VariableDeclaration, react: ReactImports): { name: string; hook: string } | null {
  const d = decl.declarations.length === 1 ? decl.declarations[0] : undefined;
  const init = d?.init ? unwrap(d.init) : null;
  if (!d || !t.isIdentifier(d.id) || !isHookName(d.id.name) || !t.isConditionalExpression(init)) return null;
  const hookOf = (e: t.Expression): string | null => (t.isIdentifier(e) ? (react.named.get(e.name) ?? null) : null);
  const a = hookOf(init.consequent);
  const b = hookOf(init.alternate);
  const effects = /^use(Layout|Insertion)?Effect$/;
  if (!a || !b || !effects.test(a) || !effects.test(b)) return null;
  // `typeof window === 'undefined'` holds on the server only
  const test = unwrap(init.test);
  if (!t.isBinaryExpression(test) || !/^[!=]==?$/.test(test.operator) || !t.isUnaryExpression(test.left, { operator: 'typeof' }) || !t.isIdentifier(test.left.argument) || !/^(window|document)$/.test(test.left.argument.name) || !t.isStringLiteral(test.right, { value: 'undefined' })) return null;
  const serverWhenTrue = test.operator === '===' || test.operator === '==';
  return { name: d.id.name, hook: serverWhenTrue ? b : a };
}

/** `forwardRef(PlayerInner)`, also inside `memo(…)`: the component it wraps by name, or null. */
function forwardedName(e: t.Expression): string | null {
  const call = unwrap(e);
  if (!t.isCallExpression(call) || !wrapperName(call)) return null;
  const arg = call.arguments[0];
  if (wrapperName(call) === 'forwardRef') return arg && t.isIdentifier(arg) && isComponentName(arg.name) ? arg.name : null;
  return arg && t.isExpression(arg) ? forwardedName(arg) : null;
}

/** The function a top-level component or hook declaration holds, unwrapping forwardRef() and memo(). */
/**
 * The props type a component's own annotation gives it: `const Card: FC<CardProps> = ({ title }) => …` (also
 * `React.FC`, `FunctionComponent`, `VFC`), where the function's parameter has no type of its own.
 */
function componentAnnotationProps(id: t.Identifier): t.TSType | null {
  const annotation = t.isTSTypeAnnotation(id.typeAnnotation) ? id.typeAnnotation.typeAnnotation : null;
  if (!t.isTSTypeReference(annotation)) return null;
  const name = t.isIdentifier(annotation.typeName) ? annotation.typeName.name : t.isIdentifier(annotation.typeName.right) ? annotation.typeName.right.name : '';
  if (!/^(FC|VFC|FunctionComponent|VoidFunctionComponent)$/.test(name)) return null;
  return annotation.typeParameters?.params[0] ?? null;
}

function unwrapComponentInit(path: NodePath):{ fn: NodePath<t.Function>; forwardRef: boolean; propsType: t.TSType | null; handleType: t.TSType | null; comparator: t.Node | null } | null {
  if (path.isArrowFunctionExpression() || path.isFunctionExpression()) return { fn: path as NodePath<t.Function>, forwardRef: false, propsType: null, handleType: null, comparator: null };
  if (path.isCallExpression()) {
    const calleeName = wrapperName(path.node);
    if (calleeName) {
      const arg = path.get('arguments')[0];
      if (!arg) return null;
      const inner = unwrapComponentInit(arg);
      // forwardRef<Element, Props>(...) and memo<Props>(...) carry the props type in their type arguments
      const typeArgs = path.node.typeParameters?.params ?? [];
      const propsType = inner?.propsType ?? (calleeName === 'forwardRef' ? (typeArgs[1] ?? null) : (typeArgs[0] ?? null));
      const handleType = inner?.handleType ?? (calleeName === 'forwardRef' ? (typeArgs[0] ?? null) : null);
      // memo(Component, areEqual): the second argument only tells React when it may skip a render
      const comparator = inner?.comparator ?? (calleeName === 'memo' ? (path.node.arguments[1] ?? null) : null);
      return inner ? { fn: inner.fn, forwardRef: inner.forwardRef || calleeName === 'forwardRef', propsType, handleType, comparator } : null;
    }
  }
  if (path.isTSAsExpression() || path.isTSSatisfiesExpression() || path.isParenthesizedExpression()) return unwrapComponentInit(path.get('expression') as NodePath);
  return null;
}

/** Parses and lowers a whole source file. */
/**
 * `createElement(Tag, { a: 1, ...rest }, child)` (React's own `createElement`, imported or `React.createElement`) is the
 * element `<Tag a={1} {...rest}>{child}</Tag>`: written as JSX before lowering, so a component returning one is a
 * component. Left as it is when the props are not an object literal, `null` or a name, or a key is computed.
 */
function createElementAsJsx(program: t.Program): void {
  const named = new Set<string>();
  const namespaces = new Set<string>();
  for (const d of program.body) {
    if (!t.isImportDeclaration(d) || d.source.value !== 'react' || d.importKind === 'type') continue;
    for (const s of d.specifiers) {
      if (t.isImportSpecifier(s) && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'createElement' && s.importKind !== 'type') named.add(s.local.name);
      else if (t.isImportDefaultSpecifier(s) || t.isImportNamespaceSpecifier(s)) namespaces.add(s.local.name);
    }
  }
  if (!named.size && !namespaces.size) return;
  const isCreate = (callee: t.Node): boolean =>
    (t.isIdentifier(callee) && named.has(callee.name)) || (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object) && namespaces.has(callee.object.name) && t.isIdentifier(callee.property, { name: 'createElement' }));
  const tagName = (e: t.Node): t.JSXIdentifier | t.JSXMemberExpression | null => {
    if (t.isStringLiteral(e) && /^[a-z][\w-]*$/.test(e.value)) return t.jsxIdentifier(e.value);
    if (t.isIdentifier(e) && /^[A-Z]/.test(e.name)) return t.jsxIdentifier(e.name);
    if (t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.property)) {
      const object = t.isIdentifier(e.object) ? t.jsxIdentifier(e.object.name) : t.isMemberExpression(e.object) ? tagName(e.object) : null;
      return object && !t.isJSXNamespacedName(object) ? t.jsxMemberExpression(object, t.jsxIdentifier(e.property.name)) : null;
    }
    return null;
  };
  const toJsx = (call: t.CallExpression): t.JSXElement | null => {
    const [type, props, ...children] = call.arguments;
    const name = type ? tagName(type) : null;
    if (!name || children.some((c) => !t.isExpression(c))) return null;
    const attrs: (t.JSXAttribute | t.JSXSpreadAttribute)[] = [];
    if (props && !t.isNullLiteral(props) && !t.isIdentifier(props, { name: 'undefined' })) {
      if (t.isIdentifier(props) || t.isMemberExpression(props)) attrs.push(t.jsxSpreadAttribute(props));
      else if (t.isObjectExpression(props)) {
        for (const p of props.properties) {
          if (t.isSpreadElement(p)) attrs.push(t.jsxSpreadAttribute(p.argument));
          else if (t.isObjectProperty(p) && !p.computed && (t.isIdentifier(p.key) || t.isStringLiteral(p.key)) && t.isExpression(p.value)) {
            const key = t.isIdentifier(p.key) ? p.key.name : p.key.value;
            if (!/^[A-Za-z_$][\w$-]*$/.test(key)) return null;
            attrs.push(t.jsxAttribute(t.jsxIdentifier(key), t.isStringLiteral(p.value) ? t.stringLiteral(p.value.value) : t.jsxExpressionContainer(p.value)));
          } else return null;
        }
      } else return null;
    }
    const kids = children.filter((c): c is t.Expression => t.isExpression(c)).map((c) => (t.isJSXElement(c) || t.isJSXFragment(c) ? c : t.jsxExpressionContainer(c)));
    const el = t.jsxElement(t.jsxOpeningElement(name, attrs, !kids.length), kids.length ? t.jsxClosingElement(t.cloneNode(name)) : null, kids, !kids.length);
    el.loc = call.loc;
    return el;
  };
  // inner calls first, so a child made by createElement is JSX by the time its parent is
  program.body = program.body.map((st) => {
    const out = transform(st, (n) => (t.isCallExpression(n) && isCreate(n.callee) ? toJsx(n) : null));
    return t.isStatement(out) ? out : st;
  });
}

export function lowerModule(code: string, ctx: LowerContext): ModuleIR {
  const ast = parseSource(code, ctx.file);
  const program = ast.program;
  createElementAsJsx(program);
  // `export const IconChevron = make(<path …/>)`: each component a factory makes, written as a component of its own
  componentFactoriesAsComponents(program);
  const module: ModuleIR = {
    file: ctx.file,
    components: [],
    hooks: [],
    moduleBody: [],
    imports: [],
    reexports: [],
    exportedNames: new Set(),
    defaultExport: null,
    diagnostics: [],
    motionNames: new Set(),
    moduleJsx: { constants: new Map(), renderFns: new Map(), maps: new Map(), moduleNames: new Set() },
    aliases: new Map(),
    contexts: [],
  };
  const diag = (code: string, severity: Diagnostic['severity'], message: string, node?: t.Node | null): void => {
    module.diagnostics.push({ code, severity, message, file: ctx.file, ...(lineOf(node) ? { line: lineOf(node) } : {}) });
  };
  // memo(Component, areEqual): Vue, Svelte and Angular update a component from the props it reads, with no render to skip
  const comparatorNote = (comparator: t.Node | null, component: string): void => {
    if (!comparator) return;
    diag(
      'memo-comparator',
      'info',
      `The comparator passed to memo() for ${component}${lineOf(comparator) ? ` (line ${lineOf(comparator)})` : ''} is not carried over: React used it to skip re-renders, and the converted component updates whenever a prop it reads changes, even one the comparator ignores.`,
      comparator,
    );
  };
  if (program.directives.some((d) => d.value.value === 'use server')) diag('server-action', 'error', "A 'use server' file (Next.js Server Actions) is app-level code.", program);
  program.directives = program.directives.filter((d) => d.value.value !== 'use client' && d.value.value !== 'use server');

  let programPath: NodePath<t.Program> | null = null;
  traverse(ast, {
    Program(p) {
      programPath = p;
      p.stop();
    },
  });
  const pp = programPath as NodePath<t.Program> | null;
  if (!pp) return module;
  const programScope = pp.scope;

  for (const imp of program.body) {
    if (!t.isImportDeclaration(imp)) continue;
    if (/^(framer-motion|motion\/react)/.test(imp.source.value)) {
      for (const s of imp.specifiers) {
        if (t.isImportSpecifier(s) && t.isIdentifier(s.imported) && (s.imported.name === 'motion' || s.imported.name === 'm')) module.motionNames.add(s.local.name);
      }
    }
  }

  const react = reactImports(program.body.filter((s): s is t.ImportDeclaration => t.isImportDeclaration(s)));
  const pending: { kind: 'component' | 'hook'; path: NodePath<t.Function>; name: string; exported: boolean; isDefault: boolean; forwardRef: boolean; propsType: t.TSType | null; handleType: t.TSType | null }[] = [];
  const localExportLists: t.ExportNamedDeclaration[] = [];
  // React hooks under another name: an import alias (`useLayoutEffect as useLayoutEffectOnClient`), or the SSR-safe
  // choice between two effects (`const useIsoEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect`),
  // which in a browser is always the client branch. Calls through them are the hook itself.
  const hookAliases = new Map<string, string>();
  for (const [local, imported] of react.named) if (local !== imported && REACT_HOOKS.has(imported)) hookAliases.set(local, imported);
  for (const stmtPath of pp.get('body')) {
    const stmt = stmtPath.node;
    if (t.isImportDeclaration(stmt)) {
      module.imports.push(stmt);
      continue;
    }
    if ((t.isExportNamedDeclaration(stmt) && stmt.source) || t.isExportAllDeclaration(stmt)) {
      module.reexports.push(stmt);
      continue;
    }
    let exported = false;
    let isDefault = false;
    let declPath: NodePath = stmtPath;
    if (t.isExportNamedDeclaration(stmt) && stmt.declaration) {
      exported = true;
      declPath = stmtPath.get('declaration') as NodePath;
    } else if (t.isExportNamedDeclaration(stmt)) {
      for (const s of stmt.specifiers) {
        if (t.isExportSpecifier(s)) {
          const exportedName = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
          if (exportedName === 'default') module.defaultExport = s.local.name;
          else module.exportedNames.add(exportedName);
        }
      }
      localExportLists.push(stmt);
      continue;
    } else if (t.isExportDefaultDeclaration(stmt)) {
      if (t.isIdentifier(stmt.declaration)) {
        module.defaultExport = stmt.declaration.name;
        continue;
      }
      // `export default memo(Chip)`: the default export is the component itself
      const memoed = t.isExpression(stmt.declaration) ? memoOfName(stmt.declaration) : null;
      if (memoed) {
        module.defaultExport = memoed.name;
        comparatorNote(memoed.comparator, memoed.name);
        continue;
      }
      exported = true;
      isDefault = true;
      declPath = stmtPath.get('declaration') as NodePath;
      // `export default memo(function Chip() {…})`, `export default memo(forwardRef(…))`: the function is the component
      const wrapped = t.isExpression(declPath.node) && wrapperName(unwrap(declPath.node)) ? unwrapComponentInit(declPath) : null;
      if (wrapped && isDrawn(wrapped.fn.node)) {
        const fnNode = wrapped.fn.node;
        const name = t.isFunctionExpression(fnNode) && fnNode.id && isComponentName(fnNode.id.name) ? fnNode.id.name : defaultNameFor(ctx.file);
        pending.push({ kind: 'component', path: wrapped.fn, name, exported, isDefault, forwardRef: wrapped.forwardRef, propsType: wrapped.propsType, handleType: wrapped.handleType });
        module.defaultExport = name;
        comparatorNote(wrapped.comparator, name);
        continue;
      }
    }
    const decl = declPath.node;
    if (t.isClassDeclaration(decl) && decl.superClass) {
      const sc = decl.superClass;
      const superName = t.isIdentifier(sc) ? sc.name : t.isMemberExpression(sc) && t.isIdentifier(sc.property) ? sc.property.name : '';
      if (/^(Pure)?Component$/.test(superName)) {
        diag('class-component', 'error', `${decl.id?.name ?? 'A class'} is a class component; only function components are converted.`, decl);
        continue;
      }
    }
    if ((t.isFunctionDeclaration(decl) || (isDefault && (t.isArrowFunctionExpression(decl) || t.isFunctionExpression(decl)))) && 'body' in decl) {
      const name = t.isFunctionDeclaration(decl) && decl.id ? decl.id.name : defaultNameFor(ctx.file);
      if (isComponentName(name) && isDrawn(decl) && takesProps(decl)) {
        pending.push({ kind: 'component', path: declPath as NodePath<t.Function>, name, exported, isDefault, forwardRef: false, propsType: null, handleType: null });
        if (exported && !isDefault) module.exportedNames.add(name);
        if (isDefault) module.defaultExport = name;
        continue;
      }
      if (isHookName(name)) {
        pending.push({ kind: 'hook', path: declPath as NodePath<t.Function>, name, exported, isDefault, forwardRef: false, propsType: null, handleType: null });
        if (exported) module.exportedNames.add(name);
        continue;
      }
    }
    const clientEffect = t.isVariableDeclaration(decl, { kind: 'const' }) && !exported ? effectChoice(decl, react) : null;
    if (clientEffect) {
      hookAliases.set(clientEffect.name, clientEffect.hook);
      continue;
    }
    if (t.isVariableDeclaration(decl) && decl.declarations.length === 1) {
      const d = decl.declarations[0];
      const dPath = (declPath as NodePath<t.VariableDeclaration>).get('declarations')[0];
      if (d && dPath && t.isIdentifier(d.id) && d.init) {
        const initPath = dPath.get('init') as NodePath;
        const unwrapped = unwrapComponentInit(initPath);
        if (unwrapped && isComponentName(d.id.name) && (containsJSX(d.init) || isDrawn(unwrapped.fn.node)) && takesProps(unwrapped.fn.node)) {
          const propsType = unwrapped.propsType ?? componentAnnotationProps(d.id);
          pending.push({ kind: 'component', path: unwrapped.fn, name: d.id.name, exported, isDefault: false, forwardRef: unwrapped.forwardRef, propsType, handleType: unwrapped.handleType });
          comparatorNote(unwrapped.comparator, d.id.name);
          if (exported) module.exportedNames.add(d.id.name);
          continue;
        }
        if (unwrapped && isHookName(d.id.name)) {
          pending.push({ kind: 'hook', path: unwrapped.fn, name: d.id.name, exported, isDefault: false, forwardRef: false, propsType: null, handleType: null });
          if (exported) module.exportedNames.add(d.id.name);
          continue;
        }
      }
    }
    // `Thing.displayName = '...'` only labels React DevTools
    if (t.isExpressionStatement(decl) && t.isAssignmentExpression(decl.expression) && t.isMemberExpression(decl.expression.left) && t.isIdentifier(decl.expression.left.property, { name: 'displayName' })) continue;
    // `const ThemeContext = createContext<Theme>(fallback)`: each target declares it its own way, in the same place
    const context = contextDeclaration(decl, react);
    if (context) module.contexts.push({ ...context, exported, statement: stmt });
    if (exported) {
      for (const n of Object.keys(t.getOuterBindingIdentifiers(decl))) module.exportedNames.add(n);
      if (t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl) || t.isTSEnumDeclaration(decl)) module.exportedNames.add(decl.id.name);
    }
    module.moduleBody.push(stmt);
  }
  for (const [local, hook] of hookAliases) {
    for (const ref of programScope.getBinding(local)?.referencePaths ?? []) {
      if (t.isIdentifier(ref.node) && ref.parentPath?.isCallExpression() && ref.parentPath.node.callee === ref.node) ref.node.name = hook;
    }
  }
  // `const Alias = Component`: another name for a component, which the layout gives the component's file (a module
  // statement reading the component would run before it exists: in a Vue or Svelte file the component is the file's
  // default export, never a name its own script declares)
  const componentNames = new Set(pending.filter((p) => p.kind === 'component').map((p) => p.name));
  module.moduleBody = module.moduleBody.filter((stmt) => {
    const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    const d = t.isVariableDeclaration(decl) && decl.kind === 'const' && decl.declarations.length === 1 ? decl.declarations[0] : undefined;
    const init = d?.init ? unwrap(d.init) : null;
    // `const Chip = memo(ChipView)` names the same component; `forwardRef(PlayerInner)` (cast to a generic signature or
    // not) names a component that takes the ref as its second parameter
    const memoed = init ? memoOfName(init) : null;
    const forwarded = init && !memoed ? forwardedName(init) : null;
    const target = memoed ? memoed.name : forwarded ? forwarded : t.isIdentifier(init) ? init.name : null;
    if (!d || !t.isIdentifier(d.id) || !target || !componentNames.has(target)) return true;
    module.aliases.set(d.id.name, target);
    comparatorNote(memoed?.comparator ?? null, target);
    if (forwarded) for (const p of pending) if (p.kind === 'component' && p.name === target) p.forwardRef = true;
    return false;
  });
  collectCompounds(module, componentNames);
  // `export default Chip` where Chip is another name (`const Chip = memo(ChipView)`, a compound): the default is the
  // component
  const defaultAlias = module.defaultExport ? module.aliases.get(module.defaultExport) : undefined;
  if (defaultAlias) module.defaultExport = defaultAlias;
  // `export { bounds }` after a plain declaration: kept for the names still declared at module level (components and
  // hooks move to their own files, and the default export is the layout's), or a plain module would lose the export
  const declared = new Set(module.moduleBody.flatMap((s) => {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!d) return [];
    return t.isTSInterfaceDeclaration(d) || t.isTSTypeAliasDeclaration(d) || t.isTSEnumDeclaration(d) ? [d.id.name] : Object.keys(t.getOuterBindingIdentifiers(d));
  }));
  for (const list of localExportLists) {
    // `export { Panel as Card }`: another name for a component
    for (const s of list.specifiers) {
      if (!t.isExportSpecifier(s)) continue;
      const exportedAs = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
      if (componentNames.has(s.local.name) && exportedAs !== s.local.name && exportedAs !== 'default') {
        module.aliases.set(exportedAs, s.local.name);
        module.exportedNames.add(exportedAs);
      }
    }
    // `import { type Frame } from './prepare'; export type { Frame }`: a name the file imports and lists again is a
    // re-export from that import's source (the target's own path for it is worked out with the other re-exports)
    for (const s of list.specifiers) {
      if (!t.isExportSpecifier(s) || declared.has(s.local.name)) continue;
      const exportedAs = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
      const from = importedBinding(module.imports, s.local.name);
      if (!from || exportedAs === 'default') continue;
      const re = t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier(from.imported), t.identifier(exportedAs))], t.stringLiteral(from.source));
      re.exportKind = list.exportKind === 'type' || s.exportKind === 'type' || from.type ? 'type' : 'value';
      module.reexports.push(re);
    }
    // a hook is exported under its own name where it is written; `export { useFlag as useSwitch }` gives it another one
    const isKept = (local: string, exportedAs: string): boolean => exportedAs !== 'default' && (declared.has(local) || (exportedAs !== local && pending.some((one) => one.kind === 'hook' && one.name === local)));
    const kept = list.specifiers.filter((s): s is t.ExportSpecifier => t.isExportSpecifier(s) && isKept(s.local.name, t.isIdentifier(s.exported) ? s.exported.name : s.exported.value));
    if (kept.length) {
      const decl = t.exportNamedDeclaration(null, kept.map((s) => t.cloneNode(s, true)));
      decl.exportKind = list.exportKind ?? 'value';
      module.moduleBody.push(decl);
    }
  }
  // `export default moonCat` in a file with no component: the value is the module's default (a design a loader imports)
  if (module.defaultExport && declared.has(module.defaultExport) && !pending.some((p) => p.kind === 'component')) {
    module.moduleBody.push(t.exportDefaultDeclaration(t.identifier(module.defaultExport)));
  }

  // Backfill bottom exports (`export { Button }`, `export { Panel as Card }`, `export default Button`,
  // `export const Chip = memo(ChipView)`) onto pending components and hooks so analyze, add, bridge and verify see them.
  const exportedTargets = new Set<string>(module.exportedNames);
  for (const [alias, target] of module.aliases) {
    if (module.exportedNames.has(alias) || module.defaultExport === alias) exportedTargets.add(target);
  }
  for (const list of localExportLists) {
    if (list.exportKind === 'type') continue;
    for (const s of list.specifiers) {
      if (t.isExportSpecifier(s) && s.exportKind !== 'type') exportedTargets.add(s.local.name);
    }
  }
  for (const item of pending) {
    if (module.defaultExport === item.name) {
      item.exported = true;
      item.isDefault = true;
    } else if (exportedTargets.has(item.name)) {
      item.exported = true;
    }
  }

  collectModuleJsx(module, pending.filter((p) => p.kind === 'component').map((p) => p.name), programScope);
  // a component that only calls a function it is given with its children is written as that call where it is rendered
  // (appliedRenderProp); one the file keeps to itself and renders only in elements written so is not a component of
  // the output at all
  const written = new Set<string>();
  for (const p of pending) {
    const spec = p.kind === 'component' && !p.forwardRef ? appliesRenderProp(p.path.node) : null;
    if (!spec) continue;
    (module.moduleJsx.applies ??= new Map()).set(p.name, spec);
    const refs = programScope.getBinding(p.name)?.referencePaths ?? [];
    const asCall = (r: NodePath): boolean => {
      if (r.parentPath?.isJSXClosingElement()) return true;
      const opening = r.parentPath;
      if (!opening?.isJSXOpeningElement()) return false;
      const attrs = opening.node.attributes;
      return attrs.every((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && a.name.name !== 'key' && a.name.name !== 'ref') && attrs.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: spec.fn }));
    };
    if (!p.exported && !p.isDefault && refs.length && refs.every(asCall)) written.add(p.name);
  }
  // hooks first, so components in the same file see their signatures
  const localHooks = new Map<string, HookSignature>();
  const localCtx: LowerContext = { ...ctx, importedHook: (n) => localHooks.get(n) ?? ctx.importedHook(n) };
  const hooks = pending.filter((p) => p.kind === 'hook');
  const lowered = new Map<string, HookIR>();
  for (const item of calledFirst(hooks, programScope)) {
    const hook = lowerHook(item.path, item.name, item.exported, module, programScope, localCtx);
    lowered.set(item.name, hook);
    localHooks.set(item.name, { name: item.name, returnShape: hook.returnShape, file: ctx.file, ...(hook.markupMembers ? { markup: hook.markupMembers } : {}) });
  }
  module.hooks.push(...hooks.flatMap(({ name }) => lowered.get(name) ?? []));
  for (const item of pending.filter((p) => p.kind === 'component' && !written.has(p.name))) {
    module.components.push(lowerComponent(item.path, item.name, item, module, program, programScope, localCtx));
  }
  resolveCompoundTags(module);
  return module;
}

/** The hooks of a file with the ones each of them calls before it: a function may stand below the one that calls it. */
function calledFirst<T extends { name: string; path: NodePath }>(hooks: readonly T[], scope: Scope): T[] {
  const ordered = new Set<T>();
  const seen = new Set<T>();
  const add = (hook: T): void => {
    if (seen.has(hook)) return;
    seen.add(hook);
    for (const other of hooks) if (scope.getBinding(other.name)?.referencePaths.some((r) => r.isDescendant(hook.path))) add(other);
    ordered.add(hook);
  };
  hooks.forEach(add);
  return [...ordered];
}

/**
 * Module-level markup components render: element constants (`const CLOCK = <svg/>`), render helpers
 * (`const icon = (d) => <svg>{d}</svg>`) and maps of elements (`const ICON = { play: icon(<path/>) }`). They leave the
 * module code (where JSX cannot go) and are inlined into templates. Exported ones, and ones other module code reads,
 * stay where they are and are reported.
 */
function collectModuleJsx(module: ModuleIR, componentNames: string[], programScope: Scope): void {
  const mj = module.moduleJsx;
  for (const stmt of module.moduleBody) for (const n of Object.keys(t.getOuterBindingIdentifiers(stmt))) mj.moduleNames.add(n);
  for (const c of componentNames) mj.moduleNames.add(c);
  for (const stmt of module.moduleBody) {
    const d = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (!t.isVariableDeclaration(d) || d.kind !== 'const') continue;
    for (const v of d.declarations) if (t.isIdentifier(v.id) && v.init && t.isObjectExpression(unwrap(v.init))) (mj.constObjects ??= new Set()).add(v.id.name);
  }
  const candidates = new Map<string, t.Statement>();
  // React's own values (isValidElement, cloneElement): a helper that calls them has no template form
  // `isValidElement(x)` is the exception: inlined into a component, each target writes its own element test there
  // (replaceElementTests)
  const reactValues = new Set(
    module.imports
      .filter((d) => d.source.value === 'react' && d.importKind !== 'type')
      .flatMap((d) => d.specifiers.filter((sp) => !(t.isImportSpecifier(sp) && (sp.importKind === 'type' || (t.isIdentifier(sp.imported) ? sp.imported.name : sp.imported.value) === 'isValidElement'))).map((sp) => sp.local.name)),
  );
  const readsReact = (fn: t.Node): boolean => {
    let found = false;
    t.traverseFast(fn, (n) => {
      if (t.isIdentifier(n) && reactValues.has(n.name)) found = true;
    });
    return found;
  };
  // a helper made of `const` values, early returns (`if`, `switch`) and a returned element: a fragment where it is called
  const fragmentBody = (body: t.Statement[]): boolean =>
    body.every((st, i) => (t.isVariableDeclaration(st) && st.kind === 'const' && st.declarations.every((d) => t.isIdentifier(d.id) && !!d.init && !containsJSX(d.init))) || t.isIfStatement(st) || t.isSwitchStatement(st) || (t.isReturnStatement(st) && i === body.length - 1));
  // a function returning data that holds markup (`(ink) => [{ id: 'a', art: <Art/> }]`) is data, not a render helper:
  // its markup may be a value of the module (extractMarkupValues)
  const returnsData = (fn: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration): boolean => {
    const last = t.isExpression(fn.body) ? fn.body : fn.body.body.length === 1 && t.isReturnStatement(fn.body.body[0]) ? fn.body.body[0].argument : null;
    const value = last ? unwrap(last) : null;
    return t.isObjectExpression(value) || (t.isArrayExpression(value) && value.elements.some((e) => t.isObjectExpression(e)));
  };
  const renderBody = (fn: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration): boolean =>
    returnsData(fn) ? false : t.isExpression(fn.body)
      ? containsJSX(fn.body)
      : (fn.body.body.length === 1 && t.isReturnStatement(fn.body.body[0]) && !!fn.body.body[0].argument && containsJSX(fn.body.body[0].argument)) ||
        (containsJSX(fn.body) && fragmentBody(fn.body.body) && !readsReact(fn.body));
  for (const stmt of module.moduleBody) {
    if (t.isFunctionDeclaration(stmt) && stmt.id && (!isComponentName(stmt.id.name) || !takesProps(stmt)) && renderBody(stmt)) {
      mj.renderFns.set(stmt.id.name, stmt);
      candidates.set(stmt.id.name, stmt);
      continue;
    }
    if (!t.isVariableDeclaration(stmt) || stmt.kind !== 'const' || stmt.declarations.length !== 1) continue;
    const d = stmt.declarations[0];
    if (!d || !t.isIdentifier(d.id) || !d.init || !containsJSX(d.init)) continue;
    const init = unwrap(d.init);
    if (t.isJSXElement(init) || t.isJSXFragment(init)) {
      mj.constants.set(d.id.name, init);
      candidates.set(d.id.name, stmt);
    } else if ((t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) && renderBody(init)) {
      mj.renderFns.set(d.id.name, init);
      candidates.set(d.id.name, stmt);
    } else if (t.isObjectExpression(init) && init.properties.every((p) => t.isObjectProperty(p) && !p.computed && (t.isIdentifier(p.key) || t.isStringLiteral(p.key)) && t.isExpression(p.value) && (containsJSX(p.value) || isEmptyChild(p.value)))) {
      // `{ queued: null, done: <Check/> }`: an entry that renders nothing is left out (a key that picks it renders nothing)
      const map = new Map<string, t.Expression>();
      for (const p of init.properties as t.ObjectProperty[]) if (!isEmptyChild(p.value)) map.set(t.isIdentifier(p.key) ? p.key.name : (p.key as t.StringLiteral).value, p.value as t.Expression);
      mj.maps.set(d.id.name, map);
      candidates.set(d.id.name, stmt);
    } else if (t.isArrayExpression(init) && init.elements.length && init.elements.every((e) => t.isExpression(e) && ((containsJSX(e) && !t.isObjectExpression(unwrap(e))) || isEmptyChild(e)))) {
      // an entry that is a record holding markup (`[{ label, icon: <b/> }]`) makes the array data, not an element list:
      // its markup is taken out as values (extractMarkupValues), as when one entry holds none
      // `[null, <path/>, <circle/>]`: an element by position (`HAIR[i % HAIR.length]`), the empty ones render nothing
      const map = new Map<string, t.Expression>();
      init.elements.forEach((e, i) => {
        if (!t.isExpression(e) || isEmptyChild(e)) return;
        // a key told React's array apart; one element picked by its position needs none (each is a branch of its own)
        const entry = t.cloneNode(e, true);
        if (t.isJSXElement(entry)) entry.openingElement.attributes = entry.openingElement.attributes.filter((a) => !(t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'key' })));
        map.set(String(i), entry);
      });
      mj.maps.set(d.id.name, map);
      (mj.lists ??= new Map()).set(d.id.name, init.elements.length);
      candidates.set(d.id.name, stmt);
    }
  }
  // markup written as a value in module data (`const TABS = [{ icon: <Layers size={14} /> }]`): each becomes a markup
  // value of the module, named, and the data holds its name (see ModuleIR.markupValues)
  const values = componentNames.length ? extractMarkupValues(module, candidates) : [];
  // anything other module code or a hook reads stays (and is reported as module-level JSX)
  const readers = [...module.moduleBody.filter((s) => ![...candidates.values()].includes(s)), ...module.hooks.map((h) => t.blockStatement(h.items.flatMap((i) => ('node' in i && t.isStatement(i.node) ? [i.node] : []))))];
  const readNames = new Set<string>();
  // a name read, not a property's key (`{ icon: optionsIcon }` does not read `icon`)
  for (const r of readers) t.traverse(r, (n, ancestors) => {
    const parent = ancestors[ancestors.length - 1];
    const keyOf = parent && (t.isObjectProperty(parent.node) || t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && !parent.node.computed && (parent.key === 'key' || parent.key === 'property');
    // a type's member name (`interface Step { art?: ReactNode }`) reads nothing either
    const typeKey = parent && (t.isTSPropertySignature(parent.node) || t.isTSMethodSignature(parent.node)) && !parent.node.computed && parent.key === 'key';
    if (t.isIdentifier(n) && !keyOf && !typeKey) readNames.add(n.name);
  });
  // inside components, only markup may use them: a read from a handler, an effect or a hook would lose its value
  // the markup taken out of module data as values (above): a read inside one is a read from markup
  const spans = values.flatMap((v) => (v.value.loc ? [v.value.loc] : []));
  const before = (a: { line: number; column: number }, b: { line: number; column: number }): boolean => a.line < b.line || (a.line === b.line && a.column <= b.column);
  const inValue = (loc: t.SourceLocation | null | undefined): boolean => !!loc && spans.some((s) => before(s.start, loc.start) && before(loc.end, s.end));
  const usedOutsideMarkup = (name: string): boolean => {
    const binding = programScope.getBinding(name);
    if (!binding) return false;
    return binding.referencePaths.some((ref) => {
      if (ref.findParent((p) => p.isJSXElement() || p.isJSXFragment() || p.isJSXAttribute())) return false;
      if (inValue(ref.node.loc)) return false;
      // a prop default (`icon = CLOCK`) becomes the slot fallback
      if (ref.findParent((p) => p.isAssignmentPattern() && !!p.parentPath?.isObjectProperty() && !!p.parentPath.parentPath?.isObjectPattern() && !!p.parentPath.parentPath.parentPath?.isFunction())) return false;
      const fn = ref.getFunctionParent();
      if (!fn) return false;
      // a top-level derived value in a component (`const icon = on ? ICON.on : ICON.off`) becomes inline markup too
      const owner = fn.parentPath;
      const fnName = fn.isFunctionDeclaration() ? fn.node.id?.name : owner?.isVariableDeclarator() && t.isIdentifier(owner.node.id) ? owner.node.id.name : owner?.isCallExpression() && owner.parentPath?.isVariableDeclarator() && t.isIdentifier(owner.parentPath.node.id) ? owner.parentPath.node.id.name : undefined;
      if (fnName && componentNames.includes(fnName)) return !ref.findParent((p) => p.isVariableDeclarator() && p.parentPath?.parentPath === fn.get('body'));
      // a component's function that only picks module markup by its arguments (`const ic = (n) => icons?.[n] ?? ICONS[n]`)
      // and that only markup calls: it is written where it is called (picksModuleMarkup), so this is a read from markup
      if (owner?.isVariableDeclarator() && t.isIdentifier(owner.node.id) && (fn.isArrowFunctionExpression() || fn.isFunctionExpression()) && picksModuleMarkup(fn.node)) {
        const comp = owner.getFunctionParent();
        const compOwner = comp?.parentPath;
        const compName = comp?.isFunctionDeclaration() ? comp.node.id?.name : compOwner?.isVariableDeclarator() && t.isIdentifier(compOwner.node.id) ? compOwner.node.id.name : undefined;
        const own = owner.scope.getBinding(owner.node.id.name);
        const calledInMarkup = !!own && own.constantViolations.length === 0 && own.referencePaths.length > 0 && own.referencePaths.every((r) => r.parentPath?.isCallExpression() && r.parentPath.node.callee === r.node && !!r.findParent((p) => p.isJSXExpressionContainer()) && !!r.findParent((p) => p.node === comp?.node));
        if (compName && componentNames.includes(compName) && owner.parentPath?.parentPath === comp?.get('body') && calledInMarkup) return false;
      }
      return !candidates.has(fnName ?? '');
    });
  };
  // an array of elements is only ever indexed (`HAIR[i]`) or measured (`HAIR.length`): passed whole, it is a value
  const onlyIndexed = (name: string): boolean =>
    !!programScope.getBinding(name)?.referencePaths.every((ref) => {
      const parent = ref.parent;
      return (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.object === ref.node && (parent.computed || t.isIdentifier(parent.property, { name: 'length' }));
    });
  for (const [name, stmt] of candidates) {
    if (module.exportedNames.has(name) || readNames.has(name) || usedOutsideMarkup(name) || (mj.lists?.has(name) && !onlyIndexed(name))) {
      mj.constants.delete(name);
      mj.renderFns.delete(name);
      mj.maps.delete(name);
      mj.lists?.delete(name);
      continue;
    }
    module.moduleBody = module.moduleBody.filter((s) => s !== stmt);
  }
  if (values.length) lowerMarkupValues(module, values);
}

/**
 * The markup a module's data holds outside any function (`{ icon: <X/> }`, `[<path/>]`, `{ art: draw(gem) }` with
 * `draw` a module render helper): each is replaced by a fresh name in its statement and returned with it. Statements
 * that are render helpers or element constants (`candidates`) are left to the inlining above.
 */
function extractMarkupValues(module: ModuleIR, candidates: Map<string, t.Statement>): { name: string; value: t.Expression }[] {
  const mj = module.moduleJsx;
  const out: { name: string; value: t.Expression }[] = [];
  const taken = new Set(mj.moduleNames);
  const fresh = (base: string): string => {
    // `DEFAULT_TABS_icon` → `defaultTabsIcon`: each part in lower case when written in capitals, joined in camel case
    const parts = base.split(/[^A-Za-z0-9$]+/).filter(Boolean).map((w) => (w === w.toUpperCase() ? w.toLowerCase() : w));
    const camel = parts.map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1) : w.charAt(0).toLowerCase() + w.slice(1))).join('') || 'markup';
    let name = camel;
    for (let i = 2; taken.has(name); i++) name = `${camel}${i}`;
    taken.add(name);
    return name;
  };
  const isMarkup = (e: t.Node): e is t.Expression =>
    t.isJSXElement(e) || t.isJSXFragment(e) || (t.isCallExpression(e) && t.isIdentifier(e.callee) && mj.renderFns.has(e.callee.name) && candidates.has(e.callee.name));
  const holds = (stmt: t.Node): boolean => {
    let found = false;
    t.traverseFast(stmt, (n) => {
      if (isMarkup(n)) found = true;
    });
    return found;
  };
  for (const stmt of module.moduleBody) {
    if ([...candidates.values()].includes(stmt) || !holds(stmt)) continue;
    const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (!(t.isVariableDeclaration(decl) && decl.kind === 'const') && !(t.isFunctionDeclaration(decl) && decl.id)) continue;
    const found: { name: string; value: t.Expression }[] = [];
    // markup inside a function (`const plans = (ink) => [{ art: ink ? art(gem) : undefined }]`) is a value of the
    // module only while it reads no name the function binds (its parameters, its locals); one that does keeps its JSX
    // and the statement is left as it was
    const local: Set<string>[] = [];
    let inFunction = false;
    // `data`: the node is an entry of an object or an array (through choices), where the receiving component reads it
    // as data and renders it as markup; markup a function returns or keeps in a name is not data and stays
    const walk = (node: t.Node, label: string, data = false): t.Node => {
      if (t.isFunction(node)) local.push(functionLocals(node));
      if (isMarkup(node)) {
        if (local.length && (!data || local.some((names) => freeNames(node).some((n) => names.has(n))))) {
          inFunction = true;
          return node;
        }
        const name = fresh(label);
        found.push({ name, value: node });
        return t.identifier(name);
      }
      const passes = t.isConditionalExpression(node) || t.isLogicalExpression(node) || t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node);
      for (const key of t.VISITOR_KEYS[node.type] ?? []) {
        if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters') continue;
        const value: unknown = Reflect.get(node, key);
        const sub = (child: t.Node): string => (t.isObjectProperty(child) && !child.computed && (t.isIdentifier(child.key) || t.isStringLiteral(child.key)) ? `${label}_${t.isIdentifier(child.key) ? child.key.name : child.key.value}` : label);
        const inData = (t.isObjectProperty(node) && key === 'value') || (t.isArrayExpression(node) && key === 'elements') || (passes && key !== 'test' && data);
        if (Array.isArray(value)) value.forEach((c: unknown, i) => t.isNode(c) && (value[i] = walk(c, sub(c), inData)));
        else if (t.isNode(value)) Reflect.set(node, key, walk(value, sub(value), inData));
      }
      if (t.isFunction(node)) local.pop();
      return node;
    };
    const copy = t.cloneNode(decl, true);
    if (t.isFunctionDeclaration(copy)) walk(copy, copy.id?.name ?? 'markup');
    else
      for (const d of copy.declarations) {
        const init = d.init && t.isIdentifier(d.id) ? walk(d.init, d.id.name) : null;
        if (init && t.isExpression(init)) d.init = init;
      }
    if (inFunction || !found.length || containsJSX(copy)) {
      for (const f of found) taken.delete(f.name);
      continue;
    }
    // the statement now holds names: swap it in place
    if (t.isExportNamedDeclaration(stmt)) stmt.declaration = copy;
    else module.moduleBody[module.moduleBody.indexOf(stmt)] = copy;
    out.push(...found);
  }
  return out;
}

/** Every name a function binds: its parameters and whatever its body declares (nested functions' too, to stay safe). */
function functionLocals(fn: t.Function): Set<string> {
  const names = new Set<string>();
  for (const p of fn.params) for (const n of Object.keys(t.getBindingIdentifiers(p, false))) names.add(n);
  t.traverseFast(fn.body, (n) => {
    if (t.isVariableDeclarator(n) || t.isFunction(n) || t.isCatchClause(n) || t.isClassDeclaration(n)) for (const b of Object.keys(t.getBindingIdentifiers(n, false))) names.add(b);
    if (t.isFunction(n)) for (const p of n.params) for (const b of Object.keys(t.getBindingIdentifiers(p, false))) names.add(b);
    if (t.isCatchClause(n) && n.param) for (const b of Object.keys(t.getBindingIdentifiers(n.param, false))) names.add(b);
  });
  return names;
}

/**
 * The names an expression reads: identifiers that are not a property's key or a member's name, and the root of each
 * element's tag (`<Icon/>`, `<Parts.Body/>`). An attribute's name is not a read.
 */
function freeNames(e: t.Node): string[] {
  const out: string[] = [];
  t.traverse(e, (n, ancestors) => {
    const parent = ancestors[ancestors.length - 1];
    if (t.isIdentifier(n)) {
      const keyOf = parent && (t.isObjectProperty(parent.node) || t.isObjectMethod(parent.node) || t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && !('computed' in parent.node && parent.node.computed) && (parent.key === 'key' || parent.key === 'property');
      if (!keyOf) out.push(n.name);
    } else if (t.isJSXIdentifier(n) && parent && ((t.isJSXOpeningElement(parent.node) && parent.key === 'name') || (t.isJSXMemberExpression(parent.node) && parent.key === 'object'))) out.push(n.name);
  });
  return out;
}

/** Lowers each markup value as module markup (it reads module names, render helpers and constants, never a component's). */
function lowerMarkupValues(module: ModuleIR, values: { name: string; value: t.Expression }[]): void {
  const ir: FunctionIR = { name: '', file: module.file, items: [], bindings: new Map(), refs: new WeakMap(), diagnostics: [], moduleNames: new Set() };
  const diag: TemplateCtx['diag'] = (code, severity, message, node) => {
    module.diagnostics.push({ code, severity, message, file: module.file, ...(lineOf(node) ? { line: lineOf(node) } : {}) });
  };
  const tctx: TemplateCtx = { ir, moduleJsx: module.moduleJsx, motionNames: module.motionNames, presenceNames: new Set(), jsxLocals: new Map(), jsxValues: new Set(), markupLists: new Map(), fragments: null, fragmentStack: [], rows: [], renderFns: new Map(module.moduleJsx.renderFns), propsObject: null, diag, depth: 0, react: reactImports(module.imports) };
  module.markupValues = values.map(({ name, value }) => {
    const nodes = lowerChild(value, tctx);
    return { name, template: nodes.length === 1 && nodes[0] ? nodes[0] : { type: 'fragment', children: nodes }, moduleNames: [...ir.moduleNames] };
  });
}

/**
 * One JSX expression of module code (an exported helper's returned element, a module constant's choice, a table entry)
 * lowered as module markup, with the TemplateCtx lowerMarkupValues uses. `locals` are the names the enclosing function
 * binds (its parameters and consts) that the markup may read: they are plain reads, never module names, and `reads` lists
 * the ones it reads, in source order (the markup's context). The diagnostics lowering reported are returned, not pushed:
 * the caller decides whether the markup was taken. Nothing in the module changes, so other targets see the same module.
 */
export function lowerModuleMarkup(module: ModuleIR, expr: t.Expression, locals: ReadonlySet<string>): { template: TNode; moduleNames: string[]; reads: string[]; diagnostics: Diagnostic[] } {
  const ir: FunctionIR = { name: '', file: module.file, items: [], bindings: new Map(), refs: new WeakMap(), diagnostics: [], moduleNames: new Set() };
  const diagnostics: Diagnostic[] = [];
  const diag: TemplateCtx['diag'] = (code, severity, message, node) => {
    diagnostics.push({ code, severity, message, file: module.file, ...(lineOf(node) ? { line: lineOf(node) } : {}) });
  };
  // a local shadows a module name of the same spelling: it is not module markup
  const mj = module.moduleJsx;
  const without = <V,>(m: Map<string, V>): Map<string, V> => new Map([...m].filter(([k]) => !locals.has(k)));
  const moduleJsx: ModuleIR['moduleJsx'] = { ...mj, constants: without(mj.constants), renderFns: without(mj.renderFns), maps: without(mj.maps), moduleNames: new Set([...mj.moduleNames].filter((n) => !locals.has(n))) };
  const tctx: TemplateCtx = { ir, moduleJsx, motionNames: module.motionNames, presenceNames: new Set(), jsxLocals: new Map(), jsxValues: new Set(), markupLists: new Map(), fragments: null, fragmentStack: [], rows: [], renderFns: new Map(moduleJsx.renderFns), propsObject: null, diag, depth: 0, react: reactImports(module.imports) };
  const nodes = lowerChild(expr, tctx);
  const reads = [...new Set(freeNames(expr).filter((n) => locals.has(n)))];
  return { template: nodes.length === 1 && nodes[0] ? nodes[0] : { type: 'fragment', children: nodes }, moduleNames: [...ir.moduleNames].filter((n) => !locals.has(n)), reads, diagnostics };
}

/**
 * Module render helpers kept as code (`export function renderIcon(icon, size)`), each lowered as a fragment of the
 * module (its parameters, its values, its markup), a call of another one a `render` node. Null when one of them has no
 * fragment form or its markup is reported.
 */
export function lowerModuleFragments(module: ModuleIR, fns: Map<string, t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>): FragmentDef[] | null {
  const ir: FunctionIR = { name: '', file: module.file, items: [], bindings: new Map(), refs: new WeakMap(), diagnostics: [], moduleNames: new Set() };
  let failed = false;
  const diag: TemplateCtx['diag'] = (_code, severity) => {
    if (severity === 'error' || severity === 'warning') failed = true;
  };
  const fragments = new Map<string, FragmentDef | null>();
  const tctx: TemplateCtx = { ir, moduleJsx: module.moduleJsx, motionNames: module.motionNames, presenceNames: new Set(), jsxLocals: new Map(), jsxValues: new Set(), markupLists: new Map(), fragments, fragmentStack: [], rows: [], renderFns: new Map([...module.moduleJsx.renderFns, ...fns]), propsObject: null, diag, depth: 0, react: reactImports(module.imports) };
  const out: FragmentDef[] = [];
  for (const [name, fn] of fns) {
    const def = fragments.has(name) ? fragments.get(name) : lowerFragment(name, fn, tctx);
    if (!def) return null;
  }
  for (const def of fragments.values()) {
    if (!def || !fns.has(def.name)) return null;
    out.push(def);
  }
  return failed ? null : out;
}

/** A name for an anonymous default-exported component: the file's base name in PascalCase. */
function defaultNameFor(file: string): string {
  const base = file.replace(/\\/g, '/').split('/').pop()?.replace(/\.[^.]+$/, '') ?? 'Component';
  const pascal = base.replace(/(^|[-_.\s]+)(\w)/g, (_, __, c: string) => c.toUpperCase());
  return isComponentName(pascal) ? pascal : `Component${pascal}`;
}

/** The import that binds a local name: its source, the name it has there, and whether only its type is imported. */
function importedBinding(imports: t.ImportDeclaration[], local: string): { source: string; imported: string; type: boolean } | null {
  for (const imp of imports) {
    for (const s of imp.specifiers) {
      if (s.local.name !== local) continue;
      if (t.isImportNamespaceSpecifier(s)) return null;
      const imported = t.isImportDefaultSpecifier(s) ? 'default' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const type = imp.importKind === 'type' || (t.isImportSpecifier(s) && s.importKind === 'type');
      return { source: imp.source.value, imported, type };
    }
  }
  return null;
}

/** All diagnostics of a lowered module, its own and its functions'. */
export function moduleDiagnostics(m: ModuleIR): Diagnostic[] {
  return [...m.diagnostics, ...m.hooks.flatMap((h) => h.diagnostics), ...m.components.flatMap((c) => c.diagnostics)];
}


/**
 * A read of markup held as a value that the template cannot render (`{cell(r, c)}`), just reported: when it is the only
 * such read of the template value node it sits in, that node keeps the read (a KeptMarkup `expression` entry with the
 * error just reported, named by the node's `kept`), and a component render helper it calls is kept as a `value` entry
 * (the `function` item it would have been). The helper has no error of its own: its entry carries the first kept read's,
 * so a target withdraws it only with that read.
 */
function keepMarkupRead(r: MarkupRead, reads: MarkupRead[], ir: ComponentIR, tctx: TemplateCtx): void {
  const diagnostic = ir.diagnostics[ir.diagnostics.length - 1];
  const holder = r.holder;
  if (!diagnostic || !holder || holder.kept || reads.filter((x) => x.holder === holder).length !== 1) return;
  const expr = holder.expr;
  if (expr.start === null || expr.start === undefined) return;
  const id = `${ir.name}@${expr.start}`;
  (ir.keptMarkup ??= []).push({ kind: 'expression', id, expr, reactive: false, diagnostic });
  holder.kept = id;
  const helper = r.name ? tctx.renderFns.get(r.name) : undefined;
  if (!helper || ir.keptMarkup.some((k) => k.kind === 'value' && k.names.includes(r.name))) return;
  const calls = renderHelperCalls(helper, r.name, ir, tctx);
  ir.keptMarkup.push({ kind: 'value', item: { kind: 'function', name: r.name, node: helper }, names: [r.name], reactive: false, after: tctx.renderFnAfter?.get(r.name) ?? null, diagnostic, ...(calls.length ? { calls } : {}) });
}

/**
 * The component's other render helpers a kept helper calls, directly or through each other, that lowering keeps
 * nowhere else (no fragment, item or kept entry has them: only kept code calls them). A name the helper declares
 * itself (a parameter or local of the same name) is not one.
 */
function renderHelperCalls(helper: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration, own: string, ir: ComponentIR, tctx: TemplateCtx): { name: string; node: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration }[] {
  const out: { name: string; node: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration }[] = [];
  const seen = new Set<string>([own]);
  const elsewhere = (name: string): boolean =>
    ir.bindings.has(name) || ir.fragments.some((f) => f.name === name) || ir.items.some((i) => (i.kind === 'function' && i.name === name) || (i.kind === 'derived' && i.names.includes(name))) || (ir.keptMarkup ?? []).some((k) => k.kind === 'value' && k.names.includes(name));
  const scan = (fn: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration): void => {
    const declared = new Set<string>();
    t.traverseFast(fn, (n) => {
      if (t.isFunction(n)) for (const p of n.params) for (const b of Object.keys(t.getBindingIdentifiers(p))) declared.add(b);
      if (t.isVariableDeclarator(n)) for (const b of Object.keys(t.getBindingIdentifiers(n.id))) declared.add(b);
    });
    t.traverseFast(fn, (n) => {
      if (!t.isCallExpression(n) || !t.isIdentifier(n.callee)) return;
      const name = n.callee.name;
      const node = tctx.renderFns.get(name);
      if (!node || seen.has(name) || declared.has(name) || elsewhere(name)) return;
      seen.add(name);
      out.push({ name, node });
      scan(node);
    });
  };
  scan(helper);
  return out;
}
