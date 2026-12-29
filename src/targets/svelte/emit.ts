import * as t from '@babel/types';
import type { EmittedFile } from '../../types.js';
import { readsLiveMember } from '../../ir/hook-reads.js';
import type { AttrNode, ComponentIR, ElementNode, FragmentDef, FunctionIR, HookIR, KeptMarkup, ModuleIR, PropDecl, ScriptItem, TNode } from '../../ir/model.js';
import { isBlankText } from '../../ir/walk.js';
import { parseSource } from '../../analyzer/parse.js';
import { MOTION_PACKAGES, resolveLocal } from '../../analyzer/deps.js';
import { assertPaths, nonNullFacts, patternNames, ROW_HELPERS, unwrap } from '../../ir/lower.js';
import { asChildElements } from '../../ir/as-child.js';
import { effectOrder } from '../../ir/effect-order.js';
import { snippetHelperHolder } from '../../ir/helper-snippets.js';
import { domAttributeName, domEventName, isDomEventProp } from '../../ir/dom.js';
import { TYPED_SETTERS, bindingsUsed, cloneWithRefs, givesNothing, isAny, renameFree, rewrite, stripTypes, transform } from '../../ir/rewrite.js';
import { renameBinding } from '../../ir/rename.js';
import { textForm } from '../shared/text-form.js';
import { isStringy, isUnitless, kebabCase, numericLiteral, reactStyleValue, styleKey, unitlessSource } from '../../ir/style.js';
import { markupNames, pruneUnused, wordsIn } from '../shared/prune.js';
import { dispatchParams, reducerArguments, reducerTypes } from '../shared/reducer.js';
import { reactValues, replaceElementTests, reportReactRuntime } from '../shared/react-values.js';
import { ImportSet, importPath, keepProvidersFiled, type ModuleLayout } from '../shared/layout.js';
import { childrenWhile, givenBothWays } from '../shared/given-children.js';
import { isValueTag, tagKindOf } from '../shared/tag-kind.js';
import { expandUse, passesMarkup, snippetArgument, takesRef, templateExpressions } from '../shared/inline.js';
import { droppedSlotMessage, markupArgElement, rendersSlot, renderSignature } from '../../ir/render-props.js';
import { childrenPassedOn, forwardedRefRead } from '../shared/forwarded-values.js';
import { addOriginalImport, moduleFacts, namesIn, NEXT_IMAGE_ONLY, rewriteImportTypes, rewriteReexport, SVELTE_MOTION_HOOKS, transformModuleBody, type ModuleFacts, type WebContext } from '../shared/module.js';
import { bareExpression, holdsMotionValue, isMotionTemplate, motionHookPlan, SCROLL_VALUES, type MotionHookPlan } from '../shared/motion-hooks.js';
import { inheritedAttrType, mapReactTypes, type TypeImport } from '../shared/react-types.js';
import { NameAllocator, asTuple, buildCore, cutLeftoverJsx, dependencyName, moduleLets, moduleSetters, orNull, reactiveDeps, refHolds, routeModuleWrites, typedCall, type CoreModule } from '../shared/script.js';
import { SVG_TAGS, VOID_TAGS, componentStyle, escapeText, genericsAttr, innerHtmlWarning, printExpr, printInline, printProgram } from '../shared/markup.js';
import { contextModuleBody, guardedContext, linkContexts, svelteContextHelper } from '../shared/context.js';
import { childComponent, domElementType as tagElementType, forwardedElement, forwardsElement, handleMemberNames, handleMembers, handleType, handleValue, passesHandle, readsReactive } from '../shared/handles.js';
import { propWrites } from '../shared/prop-writes.js';
import { ACTION_PROPS, MOTION_ACTION, MOTION_ENTER, MOTION_EXIT, MOTION_HELPER_FILE, UNCONVERTED, actionParams, motionFeatures, useMotionHelper, type MotionFeature } from './motion.js';
// M2: layout / layoutId / drag (motion-layout.ts)
import { LAYOUT_HELPER_FILE, MOTION_DRAG, MOTION_LAYOUT, layoutActions } from './motion-layout.js';
import { layoutDragParams, playsLayoutOrDrag, useLayoutHelper } from '../shared/motion-layout.js';
import { CONTROLLED_FILE, DEFAULT_VALUE_FILE, useFieldFile, type FieldFile } from '../shared/field-helpers.js';
import { givenValue, heldOf, isGiven, passedChange, startsOn } from '../shared/fields.js';
import { SVELTE_CONTROLLED, SVELTE_TOUCHED } from './fields.js';
import { MarkupData } from './markup-data/data.js';
import { MARKUP_ELEMENT_TYPE, MARKUP_MODULE_FILE, MARKUP_TYPE, MARKUP_VIEW, MARKUP_VIEW_FILE, useMarkupHelper } from './markup-data/helper.js';
import { drawsModuleData, planModuleData, type ModuleDataPlan } from './markup-data/module-data.js';
import { holdsMotionTag, resolveMotionSpreads, resolveMotionTables } from './motion-table.js';
import { constantKey, enterPlacements, exitPlacements, moduleAnimatesIn, unfollowedEnters, type EnterPlacement, type ExitPlacement } from './presence.js';
import { SVELTE_PORTAL_SOURCE } from '../shared/portal.js';
import { alreadyDomNamed, changeEvent, domPropsSource, inheritedAttributeName, staticDomProps } from './dom-spread.js';
import { passesBitsChild, prepareSvelteRadix } from './radix/index.js';
import { branchTargets, membersInEvery, reachedMembers } from './handle-branches.js';
import { forEachElement } from '../../ir/radix.js';
import { callbackRefDeps, settlesLikeReact } from '../shared/ref-callback.js';
import { svelteHtmlKeys } from './html-keys.js';

/** Rune calls that only build a value: a binding nobody reads can go. */
const PURE_RUNES: ReadonlySet<string> = new Set(['$state', '$state.raw', '$derived', '$derived.by', '$props.id']);
const SVELTE_APIS = ['onMount', 'untrack'] as const;
type SvelteApi = (typeof SVELTE_APIS)[number];

/** `$state` for a plain value and for what is changed in place, `$state.raw` for anything else that could be an object (see the state case in `item`). */
function stateRune({ init, plain: isPlain, deep }: { init: t.Expression | null; plain?: boolean; deep?: boolean }): string {
  if (deep) return '$state';
  if (!isPlain) return '$state.raw';
  if (!init) return '$state';
  const plain = t.isStringLiteral(init) || t.isNumericLiteral(init) || t.isBooleanLiteral(init) || t.isNullLiteral(init) || t.isTemplateLiteral(init) || t.isIdentifier(init, { name: 'undefined' }) || (t.isUnaryExpression(init) && t.isNumericLiteral(init.argument));
  return plain ? '$state' : '$state.raw';
}

/**
 * Names Svelte reads as a rune when `$` comes before them. In a component, a binding named like one turns that rune
 * into a store subscription to the binding (`const state = ...` makes `$state(0)` read the store `state`), which fails
 * at runtime and only warns at compile time (store_rune_conflict). `props` that holds what `$props()` gave is the one
 * Svelte tells apart (see isPropsRune).
 */
const RUNE_NAMES = new Set(['props', 'state', 'derived', 'effect', 'bindable', 'inspect', 'host']);

/** Whether a component passes its forwarded ref on to child components (held in `$state.raw`, read through `$derived`). */
function passesRefOn(ir: FunctionIR): boolean {
  const isComponent = (x: FunctionIR): x is ComponentIR => 'template' in x;
  return isComponent(ir) && !!ir.forwardRef && (!!passesHandle(ir) || !!branchTargets(ir));
}

/** Whether `props` is what `$props()` gave, or one of its members, which Svelte lets be called that. */
const isPropsRune = (ir: FunctionIR, name: string): boolean => name === 'props' && ['propsObject', 'prop', 'rest'].includes(ir.bindings.get(name)?.kind ?? '');

/** Whether the function's script may call the rune (`$state` for its state, refs and element refs, and so on). */
function mayUseRune(ir: FunctionIR, rune: string): boolean {
  switch (rune) {
    case 'props':
      return 'template' in ir && !isPropsRune(ir, rune);
    case 'state':
      return ir.items.some((i) => i.kind === 'state' || i.kind === 'reducer' || i.kind === 'ref' || i.kind === 'hook') || passesRefOn(ir);
    case 'derived':
      return ir.items.some((i) => i.kind === 'derived' || i.kind === 'block' || i.kind === 'hook' || i.kind === 'context' || i.kind === 'handle') || [...ir.bindings.values()].some((b) => b.kind === 'rest') || passesRefOn(ir);
    case 'effect':
      return ir.items.some((i) => i.kind === 'effect');
    case 'bindable':
      return !!Reflect.get(ir, 'forwardRef');
    default:
      return false;
  }
}

/**
 * Renames the bindings of a component or hook named like a rune its script calls (`state` becomes `stateValue`). A
 * conflict this misses is still reported after emission (svelte-rune-name).
 */
function avoidRuneNames(ir: FunctionIR, taken: Set<string>): void {
  for (const name of [...ir.bindings.keys()]) {
    if (!RUNE_NAMES.has(name) || !mayUseRune(ir, name)) continue;
    const kind = ir.bindings.get(name)?.kind;
    const alloc = new NameAllocator([...taken, ...ir.bindings.keys()]);
    const to = alloc.alloc(kind === 'function' ? `${name}Fn` : `${name}Value`);
    if (!renameBinding(ir, name, to)) continue;
    taken.add(to);
    // a list row's helper (ir/lower's ROW_HELPERS) reads the component's names through identifiers lowering did not
    // resolve: its free uses of the old name are the binding's too, unless the helper declares that name itself
    for (const item of ir.items) {
      if (item.kind !== 'function' || !ROW_HELPERS.has(item.node) || declaresName(item.node, name)) continue;
      item.node = renameFree(item.node, new Map([[name, t.identifier(to)]]));
    }
  }
}

/** Whether a function declares a name anywhere inside it (a parameter, a variable, a nested function or class). */
function declaresName(fn: t.Node, name: string): boolean {
  let found = false;
  t.traverseFast(fn, (n) => {
    if (found) return;
    if (t.isFunction(n)) for (const p of n.params) if (name in t.getBindingIdentifiers(p, false)) found = true;
    if ((t.isVariableDeclarator(n) || t.isCatchClause(n)) && name in t.getBindingIdentifiers(t.isCatchClause(n) ? (n.param ?? t.identifier('_')) : n.id, false)) found = true;
    if ((t.isFunctionDeclaration(n) || t.isClassDeclaration(n)) && n.id?.name === name) found = true;
  });
  return found;
}

/** Form fields: a change or input event is dispatched on the field itself, never on something inside it. */
const FIELD_TAGS = new Set(['input', 'textarea', 'select']);

/**
 * React's ChangeEvent on a field types `e.target` as the field; the DOM's (and Svelte's handler types) say only
 * `EventTarget | null` for `target`, and type the field as `currentTarget`. On a field the two are the same element, so
 * an inline handler's `e.target` reads `e.currentTarget`: the same value, typed as React typed it, with no cast.
 */
function changeTargetIsField(handler: t.Expression): t.Expression {
  const fn = unwrap(handler);
  if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn))) return handler;
  const param = fn.params[0];
  if (!t.isIdentifier(param)) return handler;
  const name = param.name;
  const copy = t.cloneNode(fn, true);
  t.traverse(copy, (n, ancestors) => {
    if (!t.isMemberExpression(n) || n.computed || !t.isIdentifier(n.object, { name }) || !t.isIdentifier(n.property, { name: 'target' })) return;
    // (one with its type written is read when the event may be over, and then it is on no element: written/events)
    if (t.isTSAsExpression(ancestors.at(-1)?.node)) return;
    // a nested function that declares the same name sees its own
    const shadowed = ancestors.some(({ node }) => node !== copy && t.isFunction(node) && node.params.some((p) => name in t.getBindingIdentifiers(p)));
    if (!shadowed) n.property = t.identifier('currentTarget');
  });
  return copy;
}

/** Whether a handler reads `.nativeEvent` anywhere. */
function readsNativeEvent(handler: t.Expression): boolean {
  let found = false;
  t.traverseFast(handler, (n) => {
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property, { name: 'nativeEvent' })) found = true;
  });
  return found;
}

/** The DOM event type React's types give `nativeEvent` for a handler prop (React's NativeMouseEvent and the rest). */
function nativeEventType(reactName: string): string {
  const e = reactName.replace(/^on/, '').replace(/Capture$/, '');
  if (/^(Click|DoubleClick|Mouse|ContextMenu|AuxClick)/.test(e)) return 'MouseEvent';
  if (/^(Pointer|GotPointer|LostPointer)/.test(e)) return 'PointerEvent';
  if (/^Key/.test(e)) return 'KeyboardEvent';
  if (/^(Focus|Blur)/.test(e)) return 'FocusEvent';
  if (/^Wheel/.test(e)) return 'WheelEvent';
  if (/^Touch/.test(e)) return 'TouchEvent';
  if (/^(Drag|Drop)/.test(e)) return 'DragEvent';
  if (/^Animation/.test(e)) return 'AnimationEvent';
  if (/^Transition/.test(e)) return 'TransitionEvent';
  return 'Event';
}

/** `e.nativeEvent` → `e` in an inline element handler whose own first parameter is `e` (not where a nested function rebinds it). */
function nativeEventIsEvent(handler: t.Expression, reactName: string): t.Expression {
  const fn = unwrap(handler);
  if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn))) return handler;
  const param = fn.params[0];
  if (!t.isIdentifier(param)) return handler;
  const name = param.name;
  const reads = new Set<t.Node>();
  t.traverse(fn.body, (n, ancestors) => {
    if (!(t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) || n.computed || !t.isIdentifier(n.object, { name }) || !t.isIdentifier(n.property, { name: 'nativeEvent' })) return;
    const shadowed = ancestors.some(({ node }) => t.isFunction(node) && node.params.some((p) => name in t.getBindingIdentifiers(p)));
    if (!shadowed) reads.add(n);
  });
  if (!reads.size) return handler;
  // (the expression is the conversion's own copy, rewritten for the markup: changed in place)
  // `(e.nativeEvent as PointerEvent)`: the author's cast is from the DOM event React typed nativeEvent as (MouseEvent
  // for onClick); Svelte types the handler's event as that event and its currentTarget, which TypeScript will not cast
  // to a sibling event type, so the read is typed as React typed it first: `(e as MouseEvent as PointerEvent)`
  const body = transform(fn.body, (n, parent) => {
    if (!reads.has(n)) return null;
    return t.isTSAsExpression(parent) && parent.expression === n ? t.tsAsExpression(t.identifier(name), t.tsTypeReference(t.identifier(nativeEventType(reactName)))) : t.identifier(name);
  });
  if (t.isBlockStatement(body)) fn.body = body;
  else if (t.isExpression(body) && t.isArrowFunctionExpression(fn)) fn.body = body;
  return handler;
}

function parseStatements(src: string): t.Statement[] {
  return parseSource(src, 'helper.ts').program.body;
}

/** Script-side emission shared by components and rune modules. */
class SvelteScript {
  svelte = new Map<SvelteApi, string>();
  readonly helpers = new Set<'toPx' | 'toStyleString' | 'toStyleObject' | 'motion' | 'motionExit' | 'motionEnter' | 'domProps' | 'domPropsSvg'>();
  /** what the file's motion elements ask of the motion action (see motionFeatures) */
  readonly motion = new Set<MotionFeature>();
  /** the local name of the portal attachment (see SVELTE_PORTAL_SOURCE), once a portal uses it */
  portalName: string | null = null;
  /** what the file's form fields use (targets/svelte/fields) */
  fieldImports: { file: FieldFile; name: string; local: string }[] = [];
  readonly typeImports: TypeImport[] = [];
  readonly imports = new ImportSet();
  readonly cores: { module: CoreModule; name: string }[] = [];
  /** the derived value the effects listing a prop follow, by prop */
  private readonly given = new Map<string, string>();
  /** hook results read through `$derived(result.member)` */
  readonly propRenames = new Map<string, string>();
  private firstId: string | null = null;
  private idCount = 1;
  /** the module counter a hook's `useId()` reads (hookStatements declares it), once one does */
  idCounter: string | null = null;
  constructor(
    readonly ir: FunctionIR,
    readonly alloc: NameAllocator,
    readonly ctx: WebContext,
    readonly facts: ModuleFacts,
  ) {}

  api(name: SvelteApi): string {
    let local = this.svelte.get(name);
    if (!local) {
      local = this.alloc.has(name) ? this.alloc.alloc(`svelte${name.charAt(0).toUpperCase()}${name.slice(1)}`) : name;
      this.alloc.reserve(local);
      this.svelte.set(name, local);
    }
    return local;
  }

  r<T extends t.Node>(node: T, skip?: Set<string>): T {
    return rewrite(node, { ir: this.ir, mode: 'svelte', propRenames: this.propRenames, ...(skip ? { skip } : {}) });
  }

  /** `[first, second]` of what may be a text: Svelte takes a list apart, or what is gone through, but no text. */
  mayBeText(pattern: t.Node): boolean {
    return t.isArrayPattern(pattern) && (this.ctx.oracle?.takenApart(this.ctx.sourceFile, pattern.loc) ?? 'text') === 'text';
  }

  type(type: t.TSType | null): t.TSType | null {
    return type ? mapReactTypes(t.cloneNode(type, true), 'svelte', this.facts.reactNames, this.typeImports) : null;
  }

  warn(code: string, message: string, severity: 'warning' | 'error' | 'info' = 'warning', line?: number): void {
    // an error about a component with no line of its own points at the component (see sparesUnusedComponents)
    const at = line ?? (severity === 'error' ? this.ir.line : undefined);
    this.ctx.diagnostics.push({ code, severity, message, file: this.ctx.sourceRel, target: 'svelte', ...(at ? { line: at } : {}) });
  }

  private decl(name: string | t.LVal, init: t.Expression | null, kind: 'const' | 'let' = 'const'): t.VariableDeclaration {
    return t.variableDeclaration(kind, [t.variableDeclarator(typeof name === 'string' ? t.identifier(name) : name, init)]);
  }

  private rune(name: string, args: t.Expression[], type: t.TSType | null = null): t.CallExpression {
    return typedCall(name, type, args);
  }

  items(): t.Statement[] {
    const out: t.Statement[] = [];
    // a block of several values is destructured where it is declared (`const { a, b } = $derived.by(…)`): the values
    // read from it are declared there
    const destructured = new Set<ScriptItem>();
    for (const block of this.ir.items) {
      if (block.kind !== 'block' || !block.members || !this.ir.bindings.get(block.name)?.reactive) continue;
      const members = block.members;
      for (const other of this.ir.items) {
        if (other.kind === 'derived' && other.names.length === 1 && members.includes(other.names[0] ?? '') && t.isMemberExpression(other.init) && t.isIdentifier(other.init.object, { name: block.name })) destructured.add(other);
      }
    }
    // values lowering kept because they build elements (FunctionIR.keptMarkup), written as data where they can be, each
    // in its place in the source
    const kept = this.markup?.values() ?? [];
    const written = (item: ScriptItem): t.Statement[] => this.item(item).map((s) => mapReactTypes(s, 'svelte', this.facts.reactNames, this.typeImports));
    const print = (item: ScriptItem): void => {
      out.push(...written(item));
    };
    const printKept = (k: Extract<KeptMarkup, { kind: 'value' }>): void => {
      out.push(...this.keptValue(k).map((s) => mapReactTypes(s, 'svelte', this.facts.reactNames, this.typeImports)));
    };
    const placed = new Set<ScriptItem | null>([null, ...this.ir.items]);
    for (const k of kept) if (k.after === null) printKept(k);
    // React runs every layout effect of a commit before any passive one, each kind in source order; Svelte runs a
    // component's `$effect`s and onMounts in the order they are registered (deferred to mount in that order:
    // svelte/src/internal/client/context.js `pop`). A useEffect written before the last useLayoutEffect is registered
    // right after that layout effect, so the layout effects come first and each kind keeps its order.
    const plan = effectOrder(this.ir);
    // the values those effects follow (`const rowsLength = $derived(rows.length)`) stay below what they are read from
    const followed = new Map<ScriptItem, t.Statement[]>();
    for (const item of this.ir.items) {
      // the layout effects written after the first useEffect (or custom hook) are registered in front of it
      if (plan && item === plan.before) {
        for (const h of plan.moved) {
          const statements = written(h);
          followed.set(h, statements.filter((s) => t.isVariableDeclaration(s)));
          out.push(...statements.filter((s) => !t.isVariableDeclaration(s)));
        }
      }
      if (plan?.moved.includes(item)) {
        out.push(...(followed.get(item) ?? []));
        // values kept after it stay where they were: only the effect's registration moves
        for (const k of kept) if (k.after === item) printKept(k);
        continue;
      }
      if (!destructured.has(item)) print(item);
      for (const k of kept) if (k.after === item) printKept(k);
    }
    // one whose neighbour another pass removed goes last: a `$derived` is read only once the script has run
    for (const k of kept) if (!placed.has(k.after)) printKept(k);
    return out;
  }

  /**
   * A kept value written as data: a block that reads reactive values re-runs as React re-renders (`$derived.by`), whatever
   * its binding says (the binding is left as lowering made it for the other targets).
   */
  private keptValue(k: Extract<KeptMarkup, { kind: 'value' }>): t.Statement[] {
    const item = k.item;
    if (item.kind !== 'block' || !k.reactive) return this.item(item);
    const statements = item.statements.map((s) => this.r(s, new Set([item.name])));
    const fn = t.arrowFunctionExpression([], t.blockStatement(item.returns ? statements : [...statements, t.returnStatement(t.identifier(item.name))]));
    return [this.decl(item.name, typedCall('$derived.by', this.type(item.type), [fn]))];
  }

  /** the component's elements held as data (markup-data/data.ts), set by the component's emitter */
  markup: MarkupData | null = null;

  private item(item: ScriptItem): t.Statement[] {
    const b = (name: string) => this.ir.bindings.get(name);
    switch (item.kind) {
      // React state is only ever replaced by its setter, never changed in place, which is $state.raw: a deep $state
      // would hand back a proxy, so `prev !== props.items` stays true forever and an effect loops
      case 'state':
        return [this.decl(item.name, this.rune(stateRune(item), item.init ? [this.r(item.init)] : [], this.type(item.type)), 'let')];
      case 'reducer': {
        const types = reducerTypes(item);
        return [
          this.decl(item.name, this.rune(stateRune(item), [this.r(item.init)], this.type(types.state)), 'let'),
          t.functionDeclaration(
            t.identifier(item.dispatch),
            dispatchParams(types),
            t.blockStatement([t.expressionStatement(t.assignmentExpression('=', t.identifier(item.name), t.callExpression(this.r(item.reducer), reducerArguments(t.identifier(item.name), types))))]),
          ),
        ];
      }
      case 'ref': {
        const binding = b(item.name);
        const type = this.type(item.type);
        // the element a parent's ref reaches: the `ref = $bindable()` prop holds it (see propsDeclaration)
        if (this.forward?.local === item.name) return [];
        if (binding?.refKind === 'dom' && !binding.escapes) {
          const elType = type ?? t.tsTypeReference(t.identifier('HTMLElement'));
          return [this.decl(item.name, this.rune('$state', [t.nullLiteral()], orNull(elType)), 'let')];
        }
        const init = item.init ? this.r(item.init) : null;
        if (binding?.escapes || binding?.refKind === 'dom') {
          const id = t.identifier(item.name);
          // `useRef<T>(null)`: React types `current` as `T | null`
          const dom = binding.refKind === 'dom';
          const inner = dom ? orNull(type ?? t.tsTypeReference(t.identifier('HTMLElement'))) : type && refHolds(type, init);
          if (inner) id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral([t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(inner))]));
          // an element's box starts empty (null); any other `useRef()` holds undefined, as in React
          return [this.decl(id, t.objectExpression([t.objectProperty(t.identifier('current'), init ?? (dom ? t.nullLiteral() : t.identifier('undefined')))]))];
        }
        const id = t.identifier(item.name);
        if (type) id.typeAnnotation = t.tsTypeAnnotation(refHolds(type, init));
        return [this.decl(id, init, 'let')];
      }
      case 'derived': {
        // `const bg = useMotionTemplate\`…\``: motion's form (see motionTemplate)
        if (isMotionTemplate(item.init) && t.isIdentifier(item.id)) return this.motionTemplate(item.id.name, item.init);
        const reactive = item.names.some((n) => b(n)?.reactive);
        if (!reactive) {
          const id = t.cloneNode(item.id, true) as t.LVal;
          return [t.variableDeclaration(item.declKind, [t.variableDeclarator(id, this.r(item.init))])];
        }
        const id = t.cloneNode(item.id, true) as t.LVal;
        if (t.isIdentifier(id)) id.typeAnnotation = null;
        const init = this.r(item.init);
        return [this.decl(id, this.rune('$derived', [this.mayBeText(id) ? t.arrayExpression([t.spreadElement(init)]) : init], t.isIdentifier(item.id) ? this.type(item.type) : null))];
      }
      case 'block': {
        const reactive = b(item.name)?.reactive;
        const skip = new Set([item.name]);
        const statements = item.statements.map((s) => this.r(s, skip));
        const fn = t.arrowFunctionExpression([], t.blockStatement(item.returns ? statements : [...statements, t.returnStatement(t.identifier(item.name))]));
        if (reactive && item.members) {
          const pattern = t.objectPattern(item.members.map((m) => t.objectProperty(t.identifier(m), t.identifier(m), false, true)));
          return [this.decl(pattern, typedCall('$derived.by', null, [fn]))];
        }
        if (reactive) return [this.decl(item.name, typedCall('$derived.by', this.type(item.type), [fn]))];
        if (!item.returns) return statements;
        return [this.decl(item.name, t.callExpression(t.parenthesizedExpression(fn), []))];
      }
      case 'function': {
        const node = this.r(item.node);
        return t.isFunctionDeclaration(node) ? [node] : [this.decl(item.name, node)];
      }
      case 'effect':
        return this.effect(item);
      case 'id': {
        // `$props.id()` is a component's alone (at the top of its script): a hook, a function in the module script,
        // counts its ids on a module counter (see hookStatements), one per call as React's useId gives one per call
        if ((this.ir as { type?: string }).type === 'hook') {
          this.idCounter = this.idCounter ?? 'nextId';
          return [this.decl(item.name, t.templateLiteral([t.templateElement({ raw: 'h', cooked: 'h' }), t.templateElement({ raw: '', cooked: '' }, true)], [t.updateExpression('++', t.identifier(this.idCounter), true)]))];
        }
        // Svelte allows one $props.id() per component: further ids derive from it
        if (this.firstId) {
          this.idCount++;
          return [this.decl(item.name, t.templateLiteral([t.templateElement({ raw: '', cooked: '' }), t.templateElement({ raw: `-${this.idCount}`, cooked: `-${this.idCount}` }, true)], [t.identifier(this.firstId)]))];
        }
        this.firstId = item.name;
        return [this.decl(item.name, t.callExpression(t.memberExpression(t.identifier('$props'), t.identifier('id')), []))];
      }
      case 'hook':
        return item.source === 'motion' ? this.motionHook(item) : this.localHook(item);
      case 'statement':
        return [this.r(item.node)];
      case 'expose':
        return this.expose(item.object);
      case 'forward':
        // the element is bound to the `ref` prop (see propsDeclaration)
        return [];
      case 'handle':
        return this.handle(item);
      case 'context':
        // the provider's getter, called in a reactive scope: the value follows the provider (see shared/context)
        return [this.decl(item.name, t.callExpression(t.memberExpression(t.identifier('$derived'), t.identifier('by')), [t.callExpression(t.memberExpression(t.identifier(item.context), t.identifier('get')), [])]))];
    }
  }

  /** `Ctx.set(() => value)` for each provider the markup had, after every read (a component reads its parent's value). */
  provides(comp: ComponentIR): t.Statement[] {
    return comp.provides.flatMap((p): t.Statement[] => {
      const set = (value: t.Expression): t.Statement => t.expressionStatement(t.callExpression(t.memberExpression(t.identifier(p.context.local), t.identifier('set')), [t.arrowFunctionExpression([], value)]));
      if (!p.when) return [set(this.r(p.value))];
      // a provider under a condition: its value while the condition holds, the one from above (a getter) otherwise
      const above = this.alloc.alloc(`${p.context.local.charAt(0).toLowerCase()}${p.context.local.slice(1)}Above`);
      this.alloc.reserve(above);
      const read = t.callExpression(t.memberExpression(t.identifier(p.context.local), t.identifier('get')), []);
      return [t.variableDeclaration('const', [t.variableDeclarator(t.identifier(above), read)]), set(t.conditionalExpression(this.r(p.when), this.r(p.value), t.callExpression(t.identifier(above), [])))];
    });
  }

  /** A component the markup renders, by tag (set by the emitter, which knows the graph). */
  childOf: (tag: string) => ComponentIR | null = () => null;

  /** The element a parent's `bind:ref` reaches, and the name the component's own code reads it by. */
  forward: { local: string; type: t.TSType } | null = null;

  /** A component another component of the graph renders (set by the emitter, which knows the graph). */
  childOfAny: (parent: ComponentIR, tag: string) => ComponentIR | null = () => null;

  /**
   * The forwarded ref put on a child component whose handle members are all functions (see handleMemberNames), always
   * rendered while this one is: the child bound to a local, and each member an exported function that calls the
   * child's, so a parent's bind:this reaches the functions React's ref.current had.
   */
  private passed: { name: string; tag: string; members: string[] } | null = null;

  passedHandle(comp: ComponentIR, tag: string): string | null {
    const child = this.childOf(tag);
    if (!child || !comp.forwardRef || passesHandle(comp)?.node.tag !== tag || this.ir.items.some((i) => i.kind === 'expose' || i.kind === 'handle')) return null;
    const members = handleMemberNames(child, (parent, inner) => this.childOfAny(parent, inner));
    if (!members?.length || !members.every((m) => m.fn && /^[A-Za-z_$][\w$]*$/.test(m.name) && !this.alloc.has(m.name))) return null;
    if (!this.passed) {
      const name = this.alloc.alloc('inner');
      this.alloc.reserve(name);
      for (const m of members) this.alloc.reserve(m.name);
      this.passed = { name, tag, members: members.map((m) => m.name) };
    }
    return this.passed.name;
  }

  /** The forwarded ref put on one of several branch children (see handle-branches.ts): the local each branch binds. */
  private branchPassed: { name: string; tags: string[]; members: Map<string, boolean> } | null = null;

  passedBranch(comp: ComponentIR, tag: string): string | null {
    if (!comp.forwardRef || this.ir.items.some((i) => i.kind === 'expose' || i.kind === 'handle') || this.passed) return null;
    const targets = branchTargets(comp);
    if (!targets?.some((n) => n.tag === tag)) return null;
    const childOf = (parent: ComponentIR, inner: string): ComponentIR | null => (parent === comp ? this.childOf(inner) : this.childOfAny(parent, inner));
    if (!this.branchPassed) {
      const members = reachedMembers(comp, childOf);
      const every = membersInEvery(comp, childOf);
      if (!members?.length || !every || !members.every((m) => m.fn && /^[A-Za-z_$][\w$]*$/.test(m.name) && !this.alloc.has(m.name))) return null;
      const name = this.alloc.alloc('inner');
      this.alloc.reserve(name);
      for (const m of members) this.alloc.reserve(m.name);
      this.branchPassed = { name, tags: [...new Set(targets.map((n) => n.tag))], members: every };
    }
    return this.branchPassed.name;
  }

  /** Why a forwarded ref put on a child component is not passed on. */
  forwardProblem(tag: string): string {
    const child = this.childOf(tag);
    if (!child) return `<${tag}> is not a component of this conversion, so what its ref holds is unknown; a Svelte parent's bind:ref holds this component's element only.`;
    if (forwardsElement(child)) return `<${tag}> binds its element to its own \`ref\` prop; a Svelte parent's bind:ref holds this component's element only.`;
    return `a Svelte parent's bind:this reaches this component's exports only (the ref is passed on to one component that is always rendered and whose handle members are all functions).`;
  }

  /** `let inner = $state.raw<…>()` and one exported function per member of the child's handle (see passedHandle). */
  passStatements(): t.Statement[] {
    if (this.branchPassed) return this.branchStatements(this.branchPassed);
    if (!this.passed) return [];
    const { name, tag, members } = this.passed;
    const exportsType = t.tsTypeReference(t.identifier('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(tag))]));
    const out: t.Statement[] = [this.decl(name, typedCall('$state.raw', exportsType, []), 'let')];
    for (const m of members) {
      const args = t.restElement(t.identifier('args'));
      args.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Parameters'), t.tsTypeParameterInstantiation([t.tsIndexedAccessType(t.cloneNode(exportsType), t.tsLiteralType(t.stringLiteral(m)))])));
      // the child is bound while this component is mounted, which is when a parent can call it
      const missing = t.ifStatement(t.unaryExpression('!', t.identifier(name)), t.throwStatement(t.newExpression(t.identifier('Error'), [t.stringLiteral(`${m}: <${tag}> is not mounted`)])));
      const call = t.callExpression(t.memberExpression(t.identifier(name), t.identifier(m)), [t.spreadElement(t.identifier('args'))]);
      out.push(t.exportNamedDeclaration(t.functionDeclaration(t.identifier(m), [args], t.blockStatement([missing, t.returnStatement(call)]))));
    }
    return out;
  }

  /**
   * `let inner = $state.raw<ReturnType<typeof A> | ReturnType<typeof B>>()`, bound by every branch, and each member a
   * getter on this component's exports: `const m = $derived(inner?.m)`, or `inner && 'm' in inner ? inner.m : undefined`
   * for a member only some of the children have (see handle-branches.ts).
   */
  private branchStatements({ name, tags, members }: { name: string; tags: string[]; members: Map<string, boolean> }): t.Statement[] {
    const exportsOf = (tag: string): t.TSType => t.tsTypeReference(t.identifier('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(tag))]));
    const type = tags.length > 1 ? t.tsUnionType(tags.map(exportsOf)) : exportsOf(tags[0] ?? '');
    const out: t.Statement[] = [this.decl(name, typedCall('$state.raw', type, []), 'let')];
    for (const [m, every] of members) {
      const read = t.memberExpression(t.identifier(name), t.identifier(m));
      const value = every
        ? t.optionalMemberExpression(t.identifier(name), t.identifier(m), false, true)
        : t.conditionalExpression(t.logicalExpression('&&', t.identifier(name), t.binaryExpression('in', t.stringLiteral(m), t.identifier(name))), read, t.identifier('undefined'));
      out.push(this.decl(m, t.callExpression(t.identifier('$derived'), [value])));
    }
    out.push(t.exportNamedDeclaration(null, [...members.keys()].map((m) => t.exportSpecifier(t.identifier(m), t.identifier(m)))));
    return out;
  }

  /**
   * A handle that is not an object literal: held once (`$derived` when it reads reactive values), and each member a
   * parent reaches is an exported function that calls the current handle's (an exported value would be a snapshot).
   */
  private handle(item: Extract<ScriptItem, { kind: 'handle' }>): t.Statement[] {
    const members = handleMembers(item, this.ir, this.ctx);
    if (!members) {
      this.warn('imperative-handle', 'useImperativeHandle builds its handle from something whose members are not visible (a hook result, a parameter): give the handle a type (`useImperativeHandle<Handle>`, `forwardRef<Handle, Props>`) or an object literal.', 'error');
      return [];
    }
    const reactive = readsReactive(item.value, this.ir);
    const written = handleType(item, this.ir);
    let type = this.type(written);
    // members the type marks optional that the handle always has (`isReady?: () => boolean`, written in the literal):
    // typed as present, `Handle & Required<Pick<Handle, 'isReady'>>`, so the exported function reads them as React's
    // handle holds them
    const declared = written ? this.ctx.types.members(written, this.ctx.sourceFile) : null;
    const present = type && declared ? members.filter((m) => m.always && declared.get(m.name)?.optional) : [];
    if (type && present.length) {
      const keys = t.tsUnionType(present.map((m) => t.tsLiteralType(t.stringLiteral(m.name))));
      const pick = t.tsTypeReference(t.identifier('Pick'), t.tsTypeParameterInstantiation([t.cloneNode(type, true), present.length > 1 ? keys : (keys.types[0] ?? keys)]));
      type = t.tsIntersectionType([type, t.tsTypeReference(t.identifier('Required'), t.tsTypeParameterInstantiation([pick]))]);
    }
    if (!type && members.some((m) => !m.always)) {
      this.warn('imperative-handle', `The handle has ${members.filter((m) => !m.always).map((m) => m.name).join(', ')} in some of its forms only: give it a type (\`useImperativeHandle<Handle>\`, \`forwardRef<Handle, Props>\`) so the exported functions can be typed.`, 'error');
      return [];
    }
    const raw = this.r(item.value);
    const handle = this.alloc.alloc('handle');
    this.alloc.reserve(handle);
    const init = !reactive ? handleValue(raw) : t.isBlockStatement(raw) ? typedCall('$derived.by', type, [t.arrowFunctionExpression([], raw)]) : this.rune('$derived', [raw], type);
    const id = t.identifier(handle);
    if (!reactive && type) id.typeAnnotation = t.tsTypeAnnotation(type);
    const out: t.Statement[] = [this.decl(id, init)];
    const exportAs = (local: string, name: string) => t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier(local), t.identifier(name))]);
    for (const m of members) {
      if (!/^[A-Za-z_$][\w$]*$/.test(m.name)) {
        this.warn('imperative-handle', `The handle member "${m.name}" is not a name a Svelte component can export.`, 'error');
        continue;
      }
      const local = this.alloc.has(m.name) ? this.alloc.alloc(`${m.name}Handle`) : m.name;
      this.alloc.reserve(local);
      const read = t.memberExpression(t.identifier(handle), t.identifier(m.name));
      let decl: t.Declaration;
      if (m.fn) {
        // typed by the handle's own member, through `NonNullable` where one of its forms lacks it
        const member = t.tsTypeQuery(t.tsQualifiedName(t.identifier(handle), t.identifier(m.name)));
        const fnType = m.always ? member : t.tsTypeReference(t.identifier('NonNullable'), t.tsTypeParameterInstantiation([member]));
        const args = t.restElement(t.identifier('args'));
        args.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Parameters'), t.tsTypeParameterInstantiation([fnType])));
        const call = m.always ? t.callExpression(read, [t.spreadElement(t.identifier('args'))]) : t.optionalCallExpression(read, [t.spreadElement(t.identifier('args'))], true);
        decl = t.functionDeclaration(t.identifier(local), [args], t.blockStatement([t.returnStatement(call)]));
      } else if (!reactive) decl = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), read)]);
      else {
        this.warn('imperative-handle', `The handle member "${m.name}" is a value that follows reactive state: a Svelte component exports functions and constants, so it has no live form (make it a function).`, 'error');
        continue;
      }
      out.push(local === m.name ? t.exportNamedDeclaration(decl) : decl);
      if (local !== m.name) out.push(exportAs(local, m.name));
    }
    return out;
  }

  /** The handle's members as component exports (a parent reaches them through bind:this). */
  private expose(obj: t.ObjectExpression): t.Statement[] {
    const out: t.Statement[] = [];
    const exportAs = (local: string, name: string) => t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier(local), t.identifier(name))]);
    for (const p of this.r(obj).properties) {
      const name = (t.isObjectMethod(p) || t.isObjectProperty(p)) && t.isIdentifier(p.key) ? p.key.name : null;
      // { focus }: the component's own function, exported as it is
      if (name && t.isObjectProperty(p) && t.isIdentifier(p.value, { name })) {
        out.push(exportAs(name, name));
        continue;
      }
      // a member named like a prop or a local (open, and an `open` prop) is declared under a free name and exported as itself
      const local = name && this.alloc.has(name) ? this.alloc.alloc(`${name}Handle`) : name;
      if (name && local === name) this.alloc.reserve(name);
      let decl: t.Statement | null = null;
      if (local && t.isObjectMethod(p) && p.kind === 'method') decl = t.functionDeclaration(t.identifier(local), p.params, p.body, p.generator, p.async);
      else if (local && t.isObjectProperty(p) && t.isExpression(p.value)) decl = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), p.value)]);
      if (!decl || !name || !local) {
        this.warn('imperative-handle', 'A computed or spread member of useImperativeHandle is not exported.', 'error');
        continue;
      }
      if (local === name && (t.isFunctionDeclaration(decl) || t.isVariableDeclaration(decl))) out.push(t.exportNamedDeclaration(decl));
      else out.push(decl, exportAs(local, name));
    }
    return out;
  }

  private motionHook(item: Extract<ScriptItem, { kind: 'hook' }>): t.Statement[] {
    const call = this.r(item.call);
    const mapped = item.hook === 'useTransform' && call.arguments.length >= 3 ? 'mapValue' : SVELTE_MOTION_HOOKS[item.hook];
    if (item.hook === 'useReducedMotion') {
      this.warn('motion-hook', 'useReducedMotion reads the media query once, at setup.', 'info');
      const media = t.memberExpression(t.callExpression(t.memberExpression(t.identifier('window'), t.identifier('matchMedia')), [t.stringLiteral('(prefers-reduced-motion: reduce)')]), t.identifier('matches'));
      return item.id ? [this.decl(item.id, media)] : [];
    }
    const plan = motionHookPlan(item.hook, item.call, item.id);
    if (typeof plan === 'string') {
      this.warn('motion-hook', `${plan}: not converted.`, 'error', item.call.loc?.start.line);
      return [];
    }
    if (plan) return this.motionPlan(plan);
    if (item.hook === 'useAnimationFrame') return this.animationFrame(item);
    if (!mapped || item.hook === 'useAnimate') {
      this.warn('motion-hook', `${item.hook} has no drop-in counterpart in motion for Svelte; it is not converted.`, 'error');
      return [];
    }
    // Framer's useTransform and useSpring read their arguments again on every render (new ranges, a new source, a new
    // spring config, what a transform function reads, take effect at once); motion's functions read them when the value
    // is made (a transform function, when its source next changes). useMotionValue reads its initial value once in both.
    if (item.hook === 'useTransform' || item.hook === 'useSpring') {
      const names = reactiveReads(item.call, this.ir);
      const one = names.length === 1;
      if (names.length) this.warn('hook-args-once', `${item.hook}() is given ${names.map((n) => `"${n}"`).join(', ')}, which change${one ? 's' : ''} over the component's life; React's hook reads ${one ? 'it' : 'them'} again on every render, motion's ${mapped}() reads ${one ? 'it' : 'them'} when the value is made${mapped === 'transformValue' ? ' and when its source changes' : ''}, so a later change does not reach the value as it does in React.`, 'warning', item.call.loc?.start.line);
    }
    // (`const motionValue = useMotionValue(0)`: the function is imported under a free name)
    call.callee = t.identifier(this.motionFn(mapped));
    // useSpring(0) is MotionValue<number> by React's overloads; springValue's type parameter would keep the literal (0)
    const source = call.arguments[0];
    const literal = t.isUnaryExpression(source, { operator: '-' }) ? source.argument : source;
    if (mapped === 'springValue' && !call.typeParameters && (t.isNumericLiteral(literal) || t.isStringLiteral(literal) || t.isTemplateLiteral(literal))) {
      call.typeParameters = t.tsTypeParameterInstantiation([t.isNumericLiteral(literal) ? t.tsNumberKeyword() : t.tsStringKeyword()]);
    }
    return item.id ? [this.decl(item.id, call)] : [t.expressionStatement(call)];
  }

  /**
   * useMotionTemplate`…${x}…` over motion's transformValue: `transformValue(() => \`…${x.get()}…\`)`, which follows the
   * motion values it reads, as Framer's template follows its values. A part that is not a motion value is written as
   * it is when it reads nothing reactive; one that reads props or state would be fixed at setup in transformValue
   * (Framer rebuilds the text on render), so it is refused, named.
   */
  private motionTemplate(name: string, tagged: t.TaggedTemplateExpression): t.Statement[] {
    const quasi = tagged.quasi;
    const line = tagged.loc?.start.line;
    const parts: t.Expression[] = [];
    for (const e of quasi.expressions) {
      if (!t.isExpression(e)) {
        this.warn('motion-hook', 'useMotionTemplate holds a type in its template: not converted.', 'error', line);
        return [];
      }
      const bound = t.isIdentifier(e) ? this.ir.refs.get(e) : undefined;
      if (bound && holdsMotionValue(this.ir, bound)) {
        parts.push(t.callExpression(t.memberExpression(t.identifier(bound), t.identifier('get')), []));
        continue;
      }
      if (readsReactive(e, this.ir)) {
        this.warn('motion-hook', `useMotionTemplate reads ${printExpr(e)}, a reactive value that is not a motion value: motion's transformValue would read it once, while Framer rebuilds the text when it changes. Not converted.`, 'error', line);
        return [];
      }
      parts.push(this.r(e));
    }
    const text = t.templateLiteral(quasi.quasis.map((q) => t.cloneNode(q)), parts);
    return [this.decl(name,t.callExpression(t.identifier(this.motionFn('transformValue')), [t.arrowFunctionExpression([], text)]))];
  }

  /** The local name of a `motion` function, imported under a free name when the component has one of its own. */
  private motionFn(name: string): string {
    const known = this.motionFns.get(name);
    if (known) return known;
    const local = this.alloc.has(name) ? this.alloc.alloc(`motion${name.charAt(0).toUpperCase()}${name.slice(1)}`) : name;
    this.alloc.reserve(local);
    this.motionFns.set(name, local);
    this.imports.named('motion', name, local);
    return local;
  }

  /** `motion` functions by name → the local name the file imports each under */
  private readonly motionFns = new Map<string, string>();

  /**
   * useInView and useScroll over `motion`'s inView and scroll, as Framer writes them: started in an effect after render
   * (`ref.current` is the element then), stopped by the effect's cleanup; the effect re-runs when a reactive option it
   * reads changes, as Framer's effect does on its dependencies. useInView's value is `$state` (the markup and effects
   * read it, as React state); useScroll's values are `motionValue`s with no state around them.
   */
  /**
   * Framer's useAnimationFrame(callback): the callback on each frame's update step, given the time since the first frame
   * and the frame's delta. Framer adds it in an effect (`frame.update(tick, true)`, `cancelFrame` on cleanup) and keeps
   * the first frame's time in a ref, so a new callback goes on counting from it: here the time is a plain `let` of the
   * component and the effect re-adds the callback when a value it reads to make it changes. The callback reads state as
   * it is when it runs, as React's newest callback does.
   */
  private animationFrame(item: Extract<ScriptItem, { kind: 'hook' }>): t.Statement[] {
    const callback = item.call.arguments[0];
    if (item.id || item.call.arguments.length !== 1 || !callback || !t.isExpression(callback)) {
      this.warn('motion-hook', 'useAnimationFrame is given other than one callback, or its value is kept: not converted.', 'error', item.call.loc?.start.line);
      return [];
    }
    const frame = this.motionFn('frame');
    const cancel = this.motionFn('cancelFrame');
    const fn = this.r(callback);
    const named = this.alloc.alloc('frameCallback');
    const start = this.alloc.alloc('firstFrame');
    const tick = this.alloc.alloc('tick');
    const data = t.objectPattern([t.objectProperty(t.identifier('timestamp'), t.identifier('timestamp'), false, true), t.objectProperty(t.identifier('delta'), t.identifier('delta'), false, true)]);
    data.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral(['timestamp', 'delta'].map((k) => t.tsPropertySignature(t.identifier(k), t.tsTypeAnnotation(t.tsNumberKeyword())))));
    const tickBody = t.blockStatement([
      t.ifStatement(t.unaryExpression('!', t.identifier(start)), t.expressionStatement(t.assignmentExpression('=', t.identifier(start), t.identifier('timestamp')))),
      t.expressionStatement(t.callExpression(t.identifier(named), [t.binaryExpression('-', t.identifier('timestamp'), t.identifier(start)), t.identifier('delta')])),
    ]);
    // typed as Framer types the callback (time, delta), which also types the parameters the source leaves to inference
    const callbackId = t.identifier(named);
    const number = (name: string): t.Identifier => Object.assign(t.identifier(name), { typeAnnotation: t.tsTypeAnnotation(t.tsNumberKeyword()) });
    callbackId.typeAnnotation = t.tsTypeAnnotation(t.tsFunctionType(null, [number('time'), number('delta')], t.tsTypeAnnotation(t.tsVoidKeyword())));
    const body = t.blockStatement([
      t.variableDeclaration('const', [t.variableDeclarator(callbackId, fn)]),
      this.decl(tick, t.arrowFunctionExpression([data], tickBody)),
      t.expressionStatement(t.callExpression(t.memberExpression(t.identifier(frame), t.identifier('update')), [t.identifier(tick), t.booleanLiteral(true)])),
      t.returnStatement(t.arrowFunctionExpression([], t.callExpression(t.identifier(cancel), [t.identifier(tick)]))),
    ]);
    return [this.decl(start, t.numericLiteral(0), 'let'), t.expressionStatement(t.callExpression(t.identifier('$effect'), [t.arrowFunctionExpression([], body)]))];
  }

  private motionPlan(plan: MotionHookPlan): t.Statement[] {
    const element = (ref: t.Expression): t.Expression => t.logicalExpression('??', this.r(t.memberExpression(bareExpression(ref), t.identifier('current'))), t.identifier('undefined'));
    const effect = (body: t.Statement[]): t.Statement => t.expressionStatement(t.callExpression(t.identifier('$effect'), [t.arrowFunctionExpression([], t.blockStatement(body))]));
    if (plan.hook === 'useInView') {
      const inView = this.motionFn('inView');
      const initial = plan.options.get('initial');
      const set = (value: boolean): t.Statement => t.expressionStatement(t.assignmentExpression('=', t.identifier(plan.name), t.booleanLiteral(value)));
      const body: t.Statement[] = [];
      const target = this.alloc.alloc('element');
      body.push(this.decl(target, this.r(t.memberExpression(plan.ref, t.identifier('current')))), t.ifStatement(t.unaryExpression('!', t.identifier(target)), t.returnStatement()));
      // Framer: `setInView(true); return once ? undefined : () => setInView(false)`; a `once` that is not written out
      // is read in the effect, so a change re-runs it as it re-runs Framer's
      const once = plan.options.get('once');
      const leave = t.arrowFunctionExpression([], t.blockStatement([set(false)]));
      let after: t.Statement[] = [t.returnStatement(leave)];
      const written = once ? bareExpression(once) : null;
      if (t.isBooleanLiteral(written)) {
        if (written.value) after = [];
      } else if (once) {
        const local = this.alloc.alloc('once');
        body.push(this.decl(local, this.r(once)));
        after = [t.returnStatement(t.conditionalExpression(t.identifier(local), t.identifier('undefined'), leave))];
      }
      const options: t.ObjectProperty[] = [];
      const root = plan.options.get('root');
      if (root) options.push(t.objectProperty(t.identifier('root'), element(root)));
      for (const key of ['margin', 'amount']) {
        const value = plan.options.get(key);
        if (value) options.push(t.objectProperty(t.identifier(key), this.r(value)));
      }
      const enter = t.arrowFunctionExpression([], t.blockStatement([set(true), ...after]));
      body.push(t.returnStatement(t.callExpression(t.identifier(inView), [t.identifier(target), enter, ...(options.length ? [t.objectExpression(options)] : [])])));
      return [this.decl(plan.name, this.rune('$state', [initial ? this.r(initial) : t.booleanLiteral(false)]), 'let'), effect(body)];
    }
    const motionValue = this.motionFn('motionValue');
    const scroll = this.motionFn('scroll');
    const out: t.Statement[] = [...plan.values.values()].map((name) => this.decl(name, t.callExpression(t.identifier(motionValue), [t.numericLiteral(0)])));
    // Framer: `scroll((_progress, { x, y }) => { scrollX.set(x.current); … })`, for the values the component takes out
    const axes = [...new Set([...plan.values.keys()].map((k) => SCROLL_VALUES.get(k)?.axis ?? 'y'))].sort();
    const info = t.objectPattern(axes.map((a) => t.objectProperty(t.identifier(a), t.identifier(a), false, true)));
    const sets = [...plan.values].map(([key, name]) => {
      const how = SCROLL_VALUES.get(key);
      return t.expressionStatement(t.callExpression(t.memberExpression(t.identifier(name), t.identifier('set')), [t.memberExpression(t.identifier(how?.axis ?? 'y'), t.identifier(how?.field ?? 'progress'))]));
    });
    const options: t.ObjectProperty[] = [];
    for (const key of ['target', 'container']) {
      const ref = plan.options.get(key);
      if (ref) options.push(t.objectProperty(t.identifier(key), element(ref)));
    }
    for (const key of ['offset', 'axis']) {
      const value = plan.options.get(key);
      if (value) options.push(t.objectProperty(t.identifier(key), this.r(value)));
    }
    const onScroll = t.arrowFunctionExpression([t.identifier('_progress'), info], t.blockStatement(sets));
    out.push(effect([t.returnStatement(t.callExpression(t.identifier(scroll), [onScroll, ...(options.length ? [t.objectExpression(options)] : [])]))]));
    return out;
  }

  /** `const { a, run } = useThing()`: the call once, reactive members through `$derived`, functions as they are. */
  private localHook(item: Extract<ScriptItem, { kind: 'hook' }>): t.Statement[] {
    const call = this.r(item.call);
    if (!item.live) this.checkHookArgs(item.call, item.hook);
    if (!item.id) return [t.expressionStatement(call)];
    const names = patternNames(item.id);
    const reactive = names.filter((n) => this.ir.bindings.get(n)?.reactive);
    // a list with a member that changes is an object with a getter for it, which cannot be taken apart as a list
    if (!reactive.length && !item.liveList) return [this.decl(item.id, call)];
    const holder = this.alloc.alloc(item.hook.replace(/^use/, '').replace(/^./, (c) => c.toLowerCase()) || 'hook');
    const out: t.Statement[] = [this.decl(holder, call)];
    if (t.isIdentifier(item.id)) {
      out.push(this.decl(item.id.name, this.rune('$derived', [t.memberExpression(t.identifier(holder), t.identifier('value'))])));
      return out;
    }
    const plain: t.ObjectProperty[] = [];
    const entries: [string, string][] = [];
    if (t.isObjectPattern(item.id)) {
      for (const p of item.id.properties) {
        if (t.isObjectProperty(p) && t.isIdentifier(p.key)) {
          const local = t.isIdentifier(p.value) ? p.value.name : t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left) ? p.value.left.name : null;
          if (local) entries.push([p.key.name, local]);
        }
      }
    } else if (t.isArrayPattern(item.id)) {
      item.id.elements.forEach((el, i) => {
        if (t.isIdentifier(el)) entries.push([String(i), el.name]);
      });
    }
    for (const [key, local] of entries) {
      const access = /^\d+$/.test(key) ? t.memberExpression(t.identifier(holder), t.numericLiteral(Number(key)), true) : t.memberExpression(t.identifier(holder), t.identifier(key));
      if (reactive.includes(local)) out.push(this.decl(local, this.rune('$derived', [access])));
      else plain.push(t.objectProperty(t.identifier(key), t.identifier(local), false, key === local));
    }
    if (plain.length) {
      if (t.isArrayPattern(item.id)) for (const p of plain) out.push(this.decl((p.value as t.Identifier).name, t.memberExpression(t.identifier(holder), t.numericLiteral(Number((p.key as t.Identifier).name)), true)));
      else out.push(this.decl(t.objectPattern(plain), t.identifier(holder)));
    }
    return out;
  }

  checkHookArgs(call: t.CallExpression, hook: string): void {
    const reactiveIn = (e: t.Node): boolean => {
      if (t.isFunction(e)) return false;
      if (t.isObjectExpression(e)) return e.properties.some((p) => (t.isObjectProperty(p) ? reactiveIn(p.value) : t.isSpreadElement(p) ? reactiveIn(p.argument) : false));
      for (const name of bindingsUsed(e, this.ir)) {
        const binding = this.ir.bindings.get(name);
        if (binding && (binding.kind === 'prop' || binding.kind === 'state' || binding.kind === 'reducer' || binding.kind === 'propsObject' || (binding.kind === 'derived' && binding.reactive))) return true;
      }
      return readsLiveMember(e, this.ir);
    };
    if (call.arguments.some((a) => reactiveIn(a))) {
      this.warn('hook-args-once', `${hook}() is called with reactive values; it reads its arguments once at setup, so later prop or state changes do not reach it.`);
    }
  }

  private effect(item: Extract<ScriptItem, { kind: 'effect' }>): t.Statement[] {
    let body: t.BlockStatement;
    if (item.core && 'template' in this.ir) {
      const comp = this.ir as ComponentIR;
      const core = buildCore(comp, item, item.core, (name) => this.ctx.oracle?.typeOf(this.ctx.sourceFile, comp.name, name) ?? null);
      this.cores.push({ module: core, name: item.core.name });
      const elementRef = item.core.elementRef;
      const elBinding = comp.bindings.get(elementRef);
      const element = elBinding?.escapes ? t.memberExpression(t.identifier(elementRef), t.identifier('current')) : t.identifier(elementRef);
      body = core.call(
        'svelte',
        (name) => t.identifier(name),
        t.tsNonNullExpression(element),
        (name) => this.boxFor(name),
        (name) => this.setterFn(name),
      );
    } else body = this.r(item.body);
    // useLayoutEffect runs after React has written the DOM, before paint: Svelte's `$effect` runs then too (after the
    // DOM update, in the same flush), where `$effect.pre` runs before the update and would measure the DOM as it was
    // (VS6, 4 Dec: a layout effect that re-measured rows after a re-sort read the old rows). Render-time adjustments
    // (phase 'render') run before the DOM update, as React computes them while rendering.
    const effectRune = item.phase === 'render' ? '$effect.pre' : '$effect';
    // a body that only returns its cleanup (`useEffect(() => subscribe(fn), [])`) stays an expression: `() => subscribe(fn)`
    const only = body.body.length === 1 && t.isReturnStatement(body.body[0]) ? body.body[0].argument : null;
    const callback = (): t.ArrowFunctionExpression => t.arrowFunctionExpression([], only ?? body);
    if (item.deps === null) return [t.expressionStatement(t.callExpression(t.identifier(effectRune), [callback()]))];
    const sources = reactiveDeps(item.deps, this.ir).map((d) => this.r(d));
    if (!sources.length) return [t.expressionStatement(t.callExpression(t.identifier(this.api('onMount')), [callback()]))];
    // re-run only when the listed dependencies change, as useEffect does: read them, run the body untracked
    // `[user.id]`: `user` says that it is another object, React asks whether the id is another one. A derived value passes
    // on only what is another one. `[id]` is the same when a parent writes `<Card id={user.id} />`: a prop is what the parent reads
    const values: t.Statement[] = [];
    const reads = sources.map((source) => {
      const prop = t.isIdentifier(source) ? source.name : null;
      if (prop && this.ir.bindings.get(prop)?.kind !== 'prop') return t.expressionStatement(source);
      // one for all effects that list the prop. (`$effect.pre` runs where it stands, so it has its own above it)
      const shared = prop && effectRune === '$effect' ? this.given.get(prop) : undefined;
      const name = shared ?? this.alloc.alloc(prop ? `${prop}Given` : dependencyName(source));
      if (!shared) values.push(this.decl(name, this.rune('$derived', [source])));
      if (prop && effectRune === '$effect') this.given.set(prop, name);
      return t.expressionStatement(t.identifier(name));
    });
    const untracked = t.returnStatement(t.callExpression(t.identifier(this.api('untrack')), [callback()]));
    return [...values, t.expressionStatement(t.callExpression(t.identifier(effectRune), [t.arrowFunctionExpression([], t.blockStatement([...reads, untracked]))]))];
  }

  private boxFor(name: string): t.Expression {
    const b = this.ir.bindings.get(name);
    if (b?.refKind === 'dom' && !b.escapes) {
      return t.objectExpression([t.objectMethod('get', t.identifier('current'), [], t.blockStatement([t.returnStatement(t.identifier(name))]))]);
    }
    return t.identifier(name);
  }

  private setterFn(name: string): t.Expression {
    const state = this.ir.bindings.get(name)?.state ?? name;
    return t.arrowFunctionExpression([t.identifier('value')], t.assignmentExpression('=', t.identifier(state), t.identifier('value')));
  }

  /** The helpers the script declares, and the imports of those written once per conversion (`outPath`: the file's path). */
  /** what callback refs on components keep their elements in */
  readonly refHolders: t.Statement[] = [];

  helperStatements(outPath: string): t.Statement[] {
    const out: t.Statement[] = [];
    if (this.helpers.has('toStyleString')) {
      out.push(...parseStatements(unitlessSource()));
      out.push(
        ...parseStatements(
          "/**\n * React style objects as a style attribute: kebab-case names, px on numbers except unitless properties and custom\n * properties. A style string (the `style` a parent passes) is kept as it is; later parts win, as later keys of a spread do.\n */\nfunction toStyleString(...parts: (Record<string, unknown> | string | null | undefined)[]): string {\n  return parts\n    .flatMap((style) => {\n      if (!style || typeof style === 'string') return style ? [style] : [];\n      return Object.entries(style)\n        .filter(([, value]) => value !== undefined && value !== null && value !== false && value !== '')\n        .map(([key, value]) => {\n          const name = key.startsWith('--') ? key : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/^(webkit|moz|ms)-/, '-$1-');\n          const css = typeof value === 'number' && value !== 0 && !key.startsWith('--') && !UNITLESS.has(key) ? `${value}px` : String(value);\n          return `${name}: ${css}`;\n        });\n    })\n    .join('; ');\n}",
        ),
      );
    }
    // an object of React DOM props spread onto an element, renamed when it arrives (dom-spread.ts)
    if (this.helpers.has('domProps')) out.push(...parseStatements(domPropsSource(this.helpers.has('domPropsSvg'))));
    if (this.helpers.has('toStyleObject')) {
      out.push(
        ...parseStatements(
          "/** A style attribute (`max-width: 4px; --tint: red`) as the object React's `style` was: camelCase names, values kept as written. */\nfunction toStyleObject(style: string | null | undefined): Record<string, string | number | undefined> {\n  const out: Record<string, string | number | undefined> = {};\n  // a `;` inside parentheses (`url(data:image/png;base64,...)`) does not end a declaration\n  for (const declaration of (style ?? '').split(/;(?![^(]*\\))/)) {\n    const colon = declaration.indexOf(':');\n    if (colon < 1) continue;\n    const name = declaration.slice(0, colon).trim();\n    out[name.startsWith('--') ? name : name.replace(/^-(webkit|moz|ms)-/, (_, p: string) => `${p.charAt(0).toUpperCase()}${p.slice(1)}-`).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = declaration.slice(colon + 1).trim();\n  }\n  return out;\n}",
        ),
      );
    }
    // typed like a React style value (CSSProperties takes strings and numbers), so a style directive accepts the result
    if (this.helpers.has('toPx')) out.push(...parseStatements("const toPx = (value: string | number | null | undefined) => (typeof value === 'number' && value !== 0 ? `${value}px` : value);"));
    // the motion action (and the exit transition) live in one file of the conversion, which this file imports
    if (this.helpers.has('motion') || this.helpers.has('motionExit')) {
      const source = importPath(outPath, this.ctx.helperPath?.(MOTION_HELPER_FILE) ?? MOTION_HELPER_FILE);
      this.imports.named(source, MOTION_ACTION);
      if (this.helpers.has('motionEnter')) this.imports.named(source, MOTION_ENTER);
      if (this.helpers.has('motionExit')) this.imports.named(source, MOTION_EXIT);
      useMotionHelper(this.ctx.diagnostics, this.motion);
    }
    for (const { file, name, local } of this.fieldImports) this.imports.named(importPath(outPath, this.ctx.helperPath?.(file) ?? file), name, local);
    // M2: the layout and drag actions, from the conversion's motion-layout.ts
    const layoutNames = layoutActions(this);
    if (layoutNames.size) {
      const source = importPath(outPath, this.ctx.helperPath?.(LAYOUT_HELPER_FILE) ?? LAYOUT_HELPER_FILE);
      for (const name of layoutNames) this.imports.named(source, name);
    }
    if (this.portalName) out.push(...parseStatements(SVELTE_PORTAL_SOURCE.replace('function portal(', `function ${this.portalName}(`)));
    // elements held as data: their types and their renderer live in two files of the conversion, which this file imports
    if (this.markup && (this.markup.sites.length || this.markup.view)) {
      const source = importPath(outPath, this.ctx.helperPath?.(MARKUP_MODULE_FILE) ?? MARKUP_MODULE_FILE);
      if (this.markup.sites.length) this.imports.type(source, MARKUP_ELEMENT_TYPE);
      if (this.markup.type) this.imports.type(source, MARKUP_TYPE);
      if (this.markup.view) this.imports.defaultImport(importPath(outPath, this.ctx.helperPath?.(MARKUP_VIEW_FILE) ?? MARKUP_VIEW_FILE), MARKUP_VIEW);
    }
    return out;
  }
}

/** `typeof x === 'number'` (or 'string'): the value tested, only text where the test holds. */
function textTested(test: t.Expression): t.Expression | null {
  if (!t.isBinaryExpression(test) || (test.operator !== '===' && test.operator !== '==')) return null;
  const of = (x: t.Node, y: t.Node): t.Expression | null =>
    t.isUnaryExpression(x, { operator: 'typeof' }) && (t.isStringLiteral(y, { value: 'number' }) || t.isStringLiteral(y, { value: 'string' })) ? x.argument : null;
  return of(test.left, test.right) ?? of(test.right, test.left);
}

/** The value is one an enclosing branch tested as text. */
function testedAsText(e: t.Expression, scope: { text?: readonly t.Expression[] }): boolean {
  return !!scope.text?.some((x) => t.isNodesEquivalent(x, e));
}

interface Scope {
  loopNames: Set<string>;
  /** the state paths the enclosing {#if} branches proved hold a value (`secret` inside `{#if secret}`) */
  facts?: ReadonlySet<string>;
  /** names the enclosing {#if} branches tested as text (`typeof n === 'number'`, as ir/falsy writes for `{n && …}`) */
  text?: readonly t.Expression[];
  /** directly between the tags of a component, where a snippet is a prop of that component */
  inComponent?: boolean;
}

/**
 * Prints Svelte markup without ever putting whitespace between sibling nodes (Svelte would render it as a space):
 * line breaks go inside tags, before a deferred `>`, the way Prettier formats whitespace-sensitive HTML.
 */
class Markup {
  private out = '';
  /** a tag's closing bracket, held back: inline form, the form at the start of a line, and a forced line break */
  private pending: { inline: string; broken: string; indent: string | null } | null = null;

  private flush(): void {
    if (!this.pending) return;
    this.out += this.pending.indent === null ? this.pending.inline : `\n${this.pending.indent}${this.pending.broken}`;
    this.pending = null;
  }
  write(s: string): void {
    this.flush();
    this.out += s;
  }
  /** Ends a tag; the bracket is held back so the next line can start with it. */
  bracket(inline: string, broken: string, indent: string | null = null): void {
    this.flush();
    this.pending = { inline, broken, indent };
  }
  /** Moves to a new line, if a held bracket makes that safe. */
  breakLine(indent: string): void {
    if (!this.pending) return;
    this.out += `\n${indent}${this.pending.broken}`;
    this.pending = null;
  }
  done(): string {
    this.flush();
    const s = this.out;
    this.out = '';
    return s;
  }
}

/** Private components with no file: the snippets a file must define, and the module names their markup reads. */
interface InlineContext {
  comps: Map<string, ComponentIR>;
  snippets: Set<string>;
  used: Set<string>;
  /** when each motion element's exit plays (see presence.ts) */
  exits?: Map<ElementNode, ExitPlacement>;
  /** when the initial animation of each motion element AnimatePresence `initial={false}` holds back plays (see presence.ts) */
  enters?: Map<ElementNode, EnterPlacement>;
  /** the components among an AnimatePresence initial={false}'s children whose initial animations Svelte plays anyway */
  unfollowed?: (presence: Extract<TNode, { type: 'presence' }>) => string[];
}

class SvelteTemplate {
  m = new Markup();
  /** snippets of markup a caller passes only while a test holds, printed at the top level of the markup */
  readonly hoisted: string[] = [];
  /** printing a private component as a snippet: its props arrive as they are, a style as an object */
  private asSnippet = false;
  /** components whose children arrive through the rest they spread (see restForwardedChildren) */
  forwarded = new Set<ElementNode>();
  /** the component reads its style string back as an object (see styleObjectProp) */
  styleObject = false;
  /** the markup draws elements module code holds as data (through MarkupView, which the file imports) */
  drewData = false;
  constructor(
    readonly comp: ComponentIR,
    readonly script: SvelteScript,
    readonly facts: ModuleFacts,
    readonly moduleWrites: { names: Set<string>; written: Set<string> } | null,
    readonly inline: InlineContext = { comps: new Map(), snippets: new Set(), used: new Set() },
  ) {}

  /** A private component: a snippet call, or (when the caller passes markup, which a call cannot take) its markup in place. */
  private inlined(n: ElementNode, comp: ComponentIR, indent: string, scope: Scope): void {
    for (const name of comp.moduleNames) this.inline.used.add(name);
    if (passesMarkup(n) || takesRef(comp)) {
      this.nodes(expandUse(n, comp, this.comp.refs, (e) => this.script.ctx.oracle?.typeOfExpression(this.script.ctx.sourceFile, e.loc) ?? null), indent, scope);
      return;
    }
    this.inline.snippets.add(comp.name);
    this.m.breakLine(indent);
    // a snippet with no props takes no argument (see snippet())
    const takesProps = comp.props.some((p) => p.key !== 'key' && p.key !== 'ref');
    this.m.write(`{@render ${comp.name}(${takesProps ? this.expr(snippetArgument(n, comp), true) : ''})}`);
  }

  /** `{#snippet Name({ a, b = 1 }: { a: T; b?: U })}` with its derived values as `{@const}`, then its markup. */
  snippet(comp: ComponentIR): void {
    this.asSnippet = true;
    const members: t.TSPropertySignature[] = [];
    const params: t.ObjectProperty[] = [];
    for (const p of comp.props) {
      if (p.key === 'key' || p.key === 'ref') continue;
      const declared = comp.declared.get(p.key);
      let type: t.TSType | null = p.kind === 'children' ? null : this.script.type(declared?.type ?? p.type);
      if (p.kind === 'children' || (p.kind === 'node' && !type)) {
        this.script.typeImports.push({ source: 'svelte', name: 'Snippet' });
        type = p.kind === 'children' ? t.tsTypeReference(t.identifier('Snippet')) : t.tsUnionType([t.tsTypeReference(t.identifier('Snippet')), t.tsStringKeyword(), t.tsNumberKeyword()]);
      }
      const key = /^[A-Za-z_$][\w$]*$/.test(p.key) ? t.identifier(p.key) : t.stringLiteral(p.key);
      const sig = t.tsPropertySignature(t.cloneNode(key), t.tsTypeAnnotation(type ?? t.tsUnknownKeyword()));
      sig.optional = !!p.defaultValue || p.optional || p.kind === 'children' || !declared || declared.optional;
      members.push(sig);
      const value = p.defaultValue && p.kind !== 'children' ? t.assignmentPattern(t.identifier(p.local), t.cloneNode(p.defaultValue, true)) : t.identifier(p.local);
      params.push(t.objectProperty(key, value, false, t.isIdentifier(key) && key.name === p.local && !(p.defaultValue && p.kind !== 'children')));
    }
    const pattern = t.objectPattern(params);
    const type = mapReactTypes(t.tsTypeLiteral(members), 'svelte', this.facts.reactNames, this.script.typeImports);
    for (const name of namesIn([pattern, type])) this.inline.used.add(name);
    // a pattern prints its type only as a function parameter: the two are joined here
    if (params.length) this.typedMarkup = true;
    this.m.write(`{#snippet ${comp.name}(${params.length ? `${printInline(pattern)}: ${printInline(type)}` : ''})}`);
    for (const item of comp.items) {
      if (item.kind === 'derived' && t.isIdentifier(item.id)) this.m.write(`{@const ${item.id.name} = ${this.expr(item.init)}}`);
      else if (item.kind === 'function') {
        const fn = item.node;
        const value = t.isFunctionDeclaration(fn) ? t.arrowFunctionExpression(fn.params, fn.body, fn.async) : fn;
        this.m.write(`{@const ${item.name} = ${this.expr(value)}}`);
      }
    }
    this.node(comp.template, '  ', { loopNames: new Set() });
    // markup its props' data holds: snippets declared in this one, where its props are in scope
    for (const v of comp.markupValues ?? []) this.m.write(this.markupValue(v.name, v.template));
    this.m.write('{/snippet}');
  }

  /** the component's render helpers its markup calls (printed as snippets after it) */
  readonly fragmentsUsed = new Set<string>();
  /** row locals whose object of React DOM props domSpreadLocal wrote with the DOM's names (spread as they are) */
  private readonly domLocals = new Set<string>();
  /** the markup holds TypeScript (typed snippet parameters, a cast): the file needs a `lang="ts"` script to parse */
  typedMarkup = false;

  /** A render helper as a snippet: `{#snippet row(step: Step, sub: boolean)}`, its values as `{@const}`, its markup. */
  /** printing a render helper (its parameters are names a top-level snippet cannot read) */
  private inFragment = false;

  fragment(def: FragmentDef): void {
    this.inFragment = true;
    try {
      this.fragmentBody(def);
    } finally {
      this.inFragment = false;
    }
  }

  private fragmentBody(def: FragmentDef): void {
    const params = def.params.map((p) => {
      const id = t.identifier(p.name);
      id.optional = !!p.optional;
      const declared = t.isTSTypeAnnotation(p.typeAnnotation) ? this.script.type(p.typeAnnotation.typeAnnotation) : null;
      if (declared) {
        const type = mapReactTypes(declared, 'svelte', this.facts.reactNames, this.script.typeImports);
        for (const name of namesIn([type])) this.inline.used.add(name);
        id.typeAnnotation = t.tsTypeAnnotation(type);
        this.typedMarkup = true;
      }
      return id;
    });
    // a parameter prints its `?` and its type only as part of a function
    const head = printInline(t.arrowFunctionExpression(params, t.blockStatement([])));
    this.m.write(`{#snippet ${def.name}(${head.slice(head.indexOf('(') + 1, head.lastIndexOf(') =>'))})}`);
    for (const l of def.locals) {
      const d = l.declarations[0];
      if (d && t.isIdentifier(d.id) && d.init) this.m.write(`{@const ${d.id.name} = ${this.expr(d.init)}}`);
    }
    this.node(def.template, '  ', { loopNames: new Set() });
    this.m.write('{/snippet}');
  }

  /**
   * A row's object of React DOM props spread onto elements (`const props = { className: 'row', onClick: … }` then
   * `<button {...props}>`): Svelte's spread takes the DOM's names (`class`, `onclick`; `onClick` would listen to an event
   * named "Click" and `className` would become an attribute of that name), so the object is written with them, as the
   * attributes written on an element are. Only when every read of it is such a spread and every key has a DOM name;
   * null otherwise (the object is printed as written).
   */
  private domSpreadLocal(d: t.VariableDeclarator, children: TNode[]): t.Expression | null {
    if (!t.isIdentifier(d.id) || !d.init) return null;
    const as = t.isTSAsExpression(d.init) ? d.init : null;
    const obj = as ? as.expression : d.init;
    if (!t.isObjectExpression(obj)) return null;
    const tags = domSpreadTags(children, d.id.name);
    if (!tags?.size) return null;
    const copy = cloneWithRefs(obj, this.comp);
    for (const p of copy.properties) {
      if (!t.isObjectProperty(p) || p.computed) return null;
      const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
      if (key === null || key === 'style' || key === 'ref' || key === 'key' || key === 'children' || key === 'dangerouslySetInnerHTML') return null;
      let dom = domAttributeName(key);
      if (/^on[A-Z]/.test(key)) {
        // React's onChange on a field is the DOM's input event, which depends on the element: not written here
        if (!isDomEventProp(key) || (key === 'onChange' && [...tags].some((tag) => FIELD_TAGS.has(tag)))) return null;
        // React's onFocus and onBlur bubble (focusin, focusout), as the attributes written on an element do
        dom = `on${key === 'onFocus' ? 'focusin' : key === 'onBlur' ? 'focusout' : domEventName(key, '', [])}`;
      }
      if (dom === key) continue;
      p.key = /^[A-Za-z_$][\w$]*$/.test(dom) ? t.identifier(dom) : t.stringLiteral(dom);
      p.shorthand = false;
    }
    this.domLocals.add(d.id.name);
    return as ? t.tsAsExpression(copy, as.typeAnnotation) : copy;
  }

  /** An expression as markup prints it; `post` sees it once rewritten (a copy rewritten first would lose its bindings). */
  expr(e: t.Expression, inline = false, post?: (e: t.Expression) => t.Expression): string {
    const rewritten = this.script.r(e);
    const holder = t.expressionStatement(post ? post(rewritten) : rewritten);
    if (this.moduleWrites) for (const n of routeModuleWrites([holder], this.moduleWrites.names, new Set(this.comp.bindings.keys()))) this.moduleWrites.written.add(n);
    const typed = this.markupTypes(holder.expression);
    return inline ? printInline(typed) : printExpr(typed);
  }

  /**
   * Svelte markup is TypeScript (`lang="ts"`), so an expression keeps the assertions its author wrote (`as Element`,
   * `x!`, `closest<HTMLElement>()`), with React's types mapped: they say what React's types knew. A cast to a React type
   * with no Svelte counterpart is dropped, as are parameter and return annotations (the markup types a handler's
   * event itself).
   */
  private markupTypes(e: t.Expression): t.Expression {
    const hasUnknown = (type: t.TSType): boolean => {
      let found = false;
      t.traverseFast(type, (x) => {
        if (t.isTSUnknownKeyword(x)) found = true;
      });
      return found;
    };
    const mapped = (type: t.TSType): t.TSType | null => {
      const out = this.script.type(type);
      if (!out || (hasUnknown(out) && !hasUnknown(type))) return null;
      for (const name of namesIn([out])) this.inline.used.add(name);
      return out;
    };
    // a cast of the whole value (`{...rest as ButtonProps}`, `style={{ ... } as CSSProperties}`) only restates what the
    // attribute or the component's props already type: dropped, as before
    // `as const` is not one: it narrows the value (`['left', 'right'] as const` iterates literal types), so it stays
    const asConst = (n: t.Node): boolean => t.isTSAsExpression(n) && t.isTSTypeReference(n.typeAnnotation) && t.isIdentifier(n.typeAnnotation.typeName, { name: 'const' });
    let root = e;
    while ((t.isTSAsExpression(root) || t.isTSSatisfiesExpression(root) || t.isTSTypeAssertion(root)) && !asConst(root)) root = root.expression;
    const kept = new WeakSet<t.Node>();
    // a function inside the value (`const go = (i: number) => …` in a handler) is typed by no attribute: its
    // parameters keep the types its author wrote (mapped), or they would be implicitly `any`
    const nestedParams = new WeakSet<t.Node>();
    t.traverseFast(root, (n) => {
      if (TYPED_SETTERS.has(n) && (t.isArrowFunctionExpression(n) || t.isFunctionExpression(n))) for (const p of n.params) t.traverseFast(p, (x) => {
          kept.add(x);
        });
      const handlerRoot = t.isArrowFunctionExpression(root) || t.isFunctionExpression(root);
      if (handlerRoot && n !== root && (t.isArrowFunctionExpression(n) || t.isFunctionExpression(n))) for (const p of n.params) nestedParams.add(p);
    });
    const out = transform(root, (n) => {
      if (asConst(n)) return null;
      if (t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n) || t.isTSTypeAssertion(n)) {
        const type = mapped(n.typeAnnotation);
        if (!type) return n.expression;
        return t.isTSSatisfiesExpression(n) ? t.tsSatisfiesExpression(n.expression, type) : t.tsAsExpression(n.expression, type);
      }
      if ((t.isCallExpression(n) || t.isNewExpression(n)) && t.isTSTypeParameterInstantiation(n.typeParameters)) {
        const params = n.typeParameters.params.map((p) => mapped(p));
        const kept = params.filter((p): p is t.TSType => p !== null);
        n.typeParameters = kept.length === params.length ? t.tsTypeParameterInstantiation(kept) : null;
        return null;
      }
      // a setter's parameter keeps its type (the value, or a function of the previous one), or its function branch is `never`
      // (only a type written in the React source: one the type oracle inferred, parsed from its own text, stays out)
      const written = (x: t.Node): boolean => !!x.loc && x.loc.filename !== 'oracle.ts';
      if ((t.isIdentifier(n) || t.isObjectPattern(n) || t.isArrayPattern(n) || t.isRestElement(n)) && nestedParams.has(n) && t.isTSTypeAnnotation(n.typeAnnotation) && written(n.typeAnnotation.typeAnnotation)) {
        const type = mapped(n.typeAnnotation.typeAnnotation);
        n.typeAnnotation = type ? t.tsTypeAnnotation(type) : null;
        return null;
      }
      if ((t.isIdentifier(n) || t.isObjectPattern(n) || t.isArrayPattern(n) || t.isAssignmentPattern(n) || t.isRestElement(n)) && n.typeAnnotation && !kept.has(n) && !isAny(n.typeAnnotation)) n.typeAnnotation = null;
      if (t.isArrowFunctionExpression(n) || t.isFunctionExpression(n)) {
        n.returnType = null;
        n.typeParameters = null;
      }
      return null;
    }) as t.Expression;
    t.traverseFast(out, (n) => {
      if (t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n) || t.isTSNonNullExpression(n) || t.isTSTypeParameterInstantiation(n)) this.typedMarkup = true;
    });
    return out;
  }

  /** Attribute text inside quotes: Svelte reads `{` as the start of an expression. */
  /**
   * The text a parent writes between the tags of a component whose children React types as text, as that component's
   * `children` prop: one text or one value, as React's type allows; markup there has no text form and is an error.
   */
  private textChildrenAttr(tag: string, children: TNode[]): string | null {
    const only = children.length === 1 ? children[0] : undefined;
    if (only?.type === 'text') return `children="${this.quote(only.value)}"`;
    if (only?.type === 'expr' && !only.markup) return `children={${this.expr(only.expr)}}`;
    this.script.warn('children-value', `<${tag}> takes its children as text (React types them so), and this one is given markup: Svelte passes that text as the children prop, and markup has no text form. Not converted.`, 'error');
    return null;
  }

  private quote(s: string): string {
    return s.replace(/&(?=[a-zA-Z#])/g, '&amp;').replace(/"/g, '&quot;').replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
  }

  /**
   * A value of the component computed from others (`const picture = isPerState(art) ? art[key] : art`) that React's
   * types say may be an element: it holds the snippet a caller passed as often as text or nothing, so it renders as a
   * snippet where it is one, as data reads already do (ir/markup-values), never as the function's source text. Not under
   * a branch that tested it as text (`typeof picture === 'number'`), where it is only text.
   */
  private derivedMarkup(e: t.Expression, scope: Scope): boolean {
    if (!t.isIdentifier(e) || !e.loc || this.comp.bindings.get(e.name)?.kind !== 'derived') return false;
    if (testedAsText(e, scope) || this.script.markup?.readsWritten(e)) return false;
    const kind = this.script.ctx.oracle?.elementKind(this.script.ctx.sourceFile, e.loc);
    return !!kind && kind.element && !kind.unknown;
  }

  /** A handler may call preventDefault: its code says so, or it is a value whose code is not the component's. */
  private mayPreventDefault(handler: t.Expression): boolean {
    const fn = unwrap(handler);
    const own = t.isIdentifier(fn) ? this.comp.items.find((i) => i.kind === 'function' && i.name === fn.name) : undefined;
    const callback = t.isIdentifier(fn) ? this.comp.items.find((i) => i.kind === 'derived' && i.names.length === 1 && i.names[0] === fn.name) : undefined;
    const body = t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn) ? fn : own?.kind === 'function' ? own.node : callback?.kind === 'derived' ? callback.init : null;
    if (!body) return true;
    // the event passed on to other code (`stop(e)`) may be stopped there
    const first = t.isFunction(body) ? body.params[0] : undefined;
    const event = t.isIdentifier(first) ? first.name : null;
    let found = !t.isFunction(body);
    t.traverseFast(body, (n) => {
      if (t.isIdentifier(n, { name: 'preventDefault' })) found = true;
      if (event && (t.isCallExpression(n) || t.isNewExpression(n)) && n.arguments.some((x) => t.isIdentifier(x, { name: event }))) found = true;
    });
    return found;
  }

  nodes(list: TNode[], indent: string, scope: Scope): void {
    const flat = list.flatMap((x) => (x.type === 'fragment' ? x.children : [x]));
    flat.forEach((n, i) => {
      if (n.type === 'text' && (i === 0 || i === flat.length - 1)) this.edgeText(n.value, i === 0, i === flat.length - 1);
      else this.node(n, indent, scope);
    });
  }

  /**
   * Text at the start or end of an element, block or snippet: Svelte removes the whitespace there (`<b>Note: </b>`
   * renders "Note:"), React keeps it, so that whitespace is written as an expression, which Svelte keeps.
   */
  private edgeText(value: string, first: boolean, last: boolean): void {
    const lead = first ? (/^[ \t\r\n]+/.exec(value)?.[0] ?? '') : '';
    const rest = value.slice(lead.length);
    const trail = last ? (/[ \t\r\n]+$/.exec(rest)?.[0] ?? '') : '';
    const middle = rest.slice(0, rest.length - trail.length);
    const kept = (ws: string): string => (ws ? `{'${ws.replace(/\t/g, '\\t').replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'}` : '');
    this.m.write(`${kept(lead)}${middle ? escapeText(middle, true) : ''}${kept(trail)}`);
  }

  node(n: TNode, indent: string, scope: Scope): void {
    switch (n.type) {
      case 'text':
        this.m.write(escapeText(n.value, true));
        return;
      case 'unconverted': {
        // a value script code builds out of elements, written as data: drawn as React draws a child
        const value = this.script.markup?.rendered(n);
        if (value) {
          this.m.breakLine(indent);
          this.m.write(`<${MARKUP_VIEW} value={${this.expr(value, true)}} />`);
          return;
        }
        this.m.write(`<!-- antheo-morph: not converted: ${n.reason.replace(/--/g, '- -')} -->`);
        return;
      }
      case 'render':
        this.fragmentsUsed.add(n.name);
        this.m.breakLine(indent);
        this.m.write(`{@render ${n.name}(${n.args.map((a) => this.expr(a, true)).join(', ')})}`);
        return;
      case 'expr':
        // a value that reads elements module code holds as data (`{marked(label, ranges)}`, a loop item over a table of
        // them): drawn as React draws a child (see markup-data/module-data)
        if (drawsModuleData(n)) {
          this.drewData = true;
          this.m.breakLine(indent);
          this.m.write(`<${MARKUP_VIEW} value={${this.expr(n.expr, true)}} />`);
          return;
        }
        // a value read that lowering kept (`{cell(r, c)}`): drawn by MarkupView once the value it reads is written as
        // data; printed as text it would show an object, so a read that cannot be drawn is an error
        if (n.kept !== undefined && this.script.markup) {
          const value = this.script.markup.rendered(n);
          if (value) {
            this.m.breakLine(indent);
            this.m.write(`<${MARKUP_VIEW} value={${this.expr(value, true)}} />`);
            return;
          }
          if (this.script.markup.readsWritten(n.expr)) {
            this.m.write('<!-- antheo-morph: not converted: markup read as a value -->');
            this.script.warn('jsx-in-script', `${this.comp.name} reads markup built in script code as a value where it cannot be drawn: not converted.`, 'error');
            return;
          }
        }
        if (n.markup || this.derivedMarkup(n.expr, scope)) {
          // markup held as a value is a snippet; anything else it may hold renders as text
          const value = this.expr(n.expr, true);
          // under its element test (`isValidElement(x) ? x : …`, `typeof x === 'function'` here) it is only a snippet
          if (n.markup === 'element') this.m.write(`{@render ${value}()}`);
          // React draws no boolean (`{true}` is nothing); Svelte would print "true", and null or undefined as nothing
          else {
            // TypeScript narrows a name or a member path by the test, not an optional or computed read (`levels[i]?.icon`)
            let call = value;
            if (!/^[\w$]+(\.[\w$]+)*$/.test(value)) {
              this.script.typeImports.push({ source: 'svelte', name: 'Snippet' });
              this.typedMarkup = true;
              call = `(${value} as Snippet)`;
            }
            this.m.write(`{#if typeof ${value} === 'function'}{@render ${call}()}{:else if typeof ${value} !== 'boolean'}{${value}}{/if}`);
          }
          return;
        }
        {
          // React draws no boolean and draws a list's items one after another; Svelte prints `true` and `a,b`
          const form = testedAsText(n.expr, scope) ? null : textForm(n.expr, this.script.ctx);
          const value = this.expr(n.expr);
          if (form === 'boolean') this.m.write(`{#if typeof ${value} !== 'boolean'}{${value}}{/if}`);
          else if (form === 'mixed-list') this.m.write(`{${this.expr(n.expr, true)}?.filter((x) => typeof x !== 'boolean').join('')}`);
          else if (form === 'list' || form === 'maybe-list') this.m.write(`{${this.expr(n.expr, true)}${form === 'maybe-list' ? '?.' : '.'}join('')}`);
          else this.m.write(`{${value}}`);
        }
        return;
      case 'fragment':
        this.nodes(n.children, indent, scope);
        return;
      case 'element':
        this.element(n, indent, scope);
        return;
      case 'if':
        n.branches.forEach((b, i) => {
          this.m.breakLine(indent);
          if (i === 0) this.m.write(`{#if ${this.expr(b.test ?? t.booleanLiteral(true))}}`);
          else if (b.test) this.m.write(`{:else if ${this.expr(b.test)}}`);
          else this.m.write('{:else}');
          // React's state is a const, so a handler inside the branch still knew what the test proved; a Svelte state
          // is a `let` that is assigned, so TypeScript forgets the test inside a function (see attrs)
          const facts = new Set<string>();
          for (const before of n.branches.slice(0, i)) if (before.test) nonNullFacts(before.test, false, facts);
          if (b.test) nonNullFacts(b.test, true, facts);
          const state = new Set([...scope.facts ?? [], ...[...facts].filter((p) => this.comp.bindings.get(p.split('.')[0] ?? '')?.kind === 'state')]);
          const text = b.test ? textTested(b.test) : null;
          this.nodes(b.children, indent + '  ', { ...scope, facts: state, ...(text ? { text: [...scope.text ?? [], text] } : {}) });
        });
        this.m.write('{/if}');
        return;
      case 'for': {
        let children = n.children;
        let key = n.key;
        const only = children.length === 1 ? children[0] : undefined;
        if (!key && only?.type === 'keyed') {
          key = only.key;
          children = only.children;
        }
        const item = n.item ? printInline(stripTypes(t.cloneNode(n.item, true))) : '_item';

        const loopNames = new Set([...scope.loopNames, ...(n.item ? patternNames(n.item) : []), ...(n.index ? [n.index] : [])]);
        this.m.breakLine(indent);
        // Svelte reads a loop's key before the row's {@const} values exist: a key built from them uses their expressions
        let keyExpr = key;
        if (keyExpr && n.locals.length) {
          const locals = new Map<string, t.Expression>();
          for (const local of n.locals) for (const d of local.declarations) if (t.isIdentifier(d.id) && d.init) locals.set(d.id.name, renameFree(t.cloneNode(d.init, true), locals));
          keyExpr = renameFree(t.cloneNode(keyExpr, true), locals);
        }
        // a cast the value keeps (`as const`) is parenthesised, so its `as` is not read as the block's own
        const rows = this.expr(n.iterable, false, (e) => (t.isTSAsExpression(e) ? t.parenthesizedExpression(e) : e));
        const iterable = n.item && this.script.mayBeText(n.item) ? `${rows}.map((row) => [...row])` : rows;
        this.m.write(`{#each ${iterable} as ${item}${n.index ? `, ${n.index}` : ''}${keyExpr ? ` (${this.expr(keyExpr)})` : ''}}`);
        for (const local of n.locals) {
          for (const d of local.declarations) {
            if (d.init) this.m.write(`{@const ${printExpr(stripTypes(t.cloneNode(d.id, true)))} = ${this.expr(this.domSpreadLocal(d, children) ?? d.init)}}`);
          }
        }
        this.nodes(children, indent + '  ', { loopNames });
        this.m.write('{/each}');
        return;
      }
      case 'slot': {
        const prop = this.comp.props.find((p) => p.local === n.prop);
        const name = this.comp.propsObject ? `${this.comp.propsObject}.${n.prop}` : n.prop;
        if (n.args) {
          // an element the component built, passed as it is (MarkupArg): a snippet of its markup, declared beside the call
          const passed = new Map((n.markup ?? []).map((m) => [m.index, m.name] as const));
          (n.markup ?? []).forEach((m, k) => {
            const template = n.fallback[k];
            if (template) this.markupArgSnippet(m.name, template, indent, scope);
          });
          // a render prop called with values: the caller's snippet, rendered with them
          this.m.write(`{@render ${name}?.(${n.args.map((a, i) => passed.get(i) ?? this.expr(a, true)).join(', ')})}`);
          return;
        }
        // children React types as text: the text, as React renders it (its default is the prop's own)
        if (prop?.kind === 'children' && textChildren(this.comp)) {
          this.m.write(`{${name}}`);
          return;
        }
        if (prop?.kind === 'node') {
          // React draws nothing for a boolean (`icon={false}`), and its default only for undefined
          this.m.write(`{#if typeof ${name} === 'function'}{@render ${name}()}{:else if typeof ${name} === 'boolean'}{:else if ${name} !== undefined}{${name}}{:else}`);
          this.nodes(n.fallback, indent, scope);
          this.m.write('{/if}');
          return;
        }
        if (n.fallback.length) {
          this.m.write(`{#if ${name}}{@render ${name}()}{:else}`);
          this.nodes(n.fallback, indent, scope);
          this.m.write('{/if}');
        } else this.m.write(`{@render ${name}?.()}`);
        return;
      }
      case 'keyed':
        // a key that never changes never re-creates anything
        if (constantKey(n.key)) {
          this.nodes(n.children, indent, scope);
          return;
        }
        this.m.write(`{#key ${this.expr(n.key)}}`);
        this.nodes(n.children, indent, scope);
        this.m.write('{/key}');
        return;
      case 'presence': {
        this.script.warn('animate-presence', 'AnimatePresence has no Svelte counterpart: the exits of its children are out: transitions, which Svelte plays when the condition, row or key around them goes.', 'info');
        // initial={false} on the children this file renders is exact (see enterPlacements); another file's are not followed
        const unfollowed = this.inline.unfollowed?.(n) ?? [];
        if (unfollowed.length) this.script.warn('presence-initial', `AnimatePresence initial={false}: ${unfollowed.map((c) => `<${c}>`).join(', ')} ${unfollowed.length > 1 ? 'are' : 'is'} declared in another file, whose motion elements play their initial animation when they first render on Svelte; React shows them at their animate values.`);
        this.nodes(n.children, indent, scope);
        return;
      }
    }
  }

  /**
   * createPortal(children, container): the children rendered here, moved under the container by an attachment that
   * removes them again (see SVELTE_PORTAL_SOURCE). One DOM element carries the attachment itself; anything else (text,
   * several nodes, a component) is wrapped in a `display: contents` element that does.
   */
  private portal(n: ElementNode, container: t.Expression, indent: string, scope: Scope): void {
    if (!this.script.portalName) {
      this.script.portalName = this.script.alloc.has('portal') ? this.script.alloc.alloc('portal') : 'portal';
      this.script.alloc.reserve(this.script.portalName);
    }
    const target = this.expr(container, true);
    const attach = `{@attach ${this.script.portalName}(${target})}`;
    const only = n.children.length === 1 ? n.children[0] : undefined;
    this.m.breakLine(indent);
    this.m.write(`{#key ${target}}`);
    if (only?.type === 'element' && !only.component && !only.portal) this.element(only, indent, scope, [attach]);
    else {
      this.m.write(`<div style="display: contents" ${attach}`);
      this.m.bracket('>', '>');
      this.nodes(n.children, indent + '  ', scope);
      this.m.breakLine(indent);
      this.m.write('</div');
      this.m.bracket('>', '>');
    }
    this.m.write('{/key}');
  }

  /** A markup value of the module (ModuleIR.markupValues): a top-level snippet its data names, reading module names only. */
  markupValue(name: string, template: TNode): string {
    return this.snippetText(name, '', [template], { loopNames: new Set() });
  }

  /** A snippet of markup on its own (`{#snippet name(params)}…{/snippet}`), printed apart from the current markup. */
  private snippetText(name: string, params: string, children: TNode[], scope: Scope): string {
    const saved = this.m;
    this.m = new Markup();
    try {
      this.m.write(`{#snippet ${name}(${params})}`);
      this.nodes(children, '  ', scope);
      this.m.write('{/snippet}');
      return this.m.done();
    } finally {
      this.m = saved;
    }
  }

  /** Whether passed markup can be a snippet at the top of the file: it reads no name of a loop row or a snippet. */
  private hoistable(s: Extract<AttrNode, { kind: 'slotProp' }>, scope: Scope): boolean {
    if (this.asSnippet || this.inFragment) return false;
    const nodes = [...(s.when ? [s.when] : []), ...s.children.flatMap((c) => templateExpressions(c))];
    const read = namesIn(nodes);
    return ![...scope.loopNames].some((n) => read.has(n));
  }

  /**
   * An element the component passes to a render prop as it is (MarkupArg): a snippet of its markup, which renders with
   * the component's state, refs and children, wherever the caller renders it. It takes the attributes a caller's part
   * gives it (`{@render root(boxProps)}` for `render={root}`), spread first on its one element so its own win, as
   * React merges them (`mergeProps(slotProps, elementProps)`); rendered plainly (`{@render root()}`) it takes none.
   */
  private markupArgSnippet(name: string, template: TNode, indent: string, scope: Scope): void {
    const attrs = this.script.alloc.alloc(`${name}Attrs`);
    this.script.alloc.reserve(attrs);
    const element = markupArgElement(template);
    if (element) element.attrs = [{ kind: 'spread', expr: t.identifier(attrs), uiSdk: true }, ...element.attrs];
    this.typedMarkup = true;
    this.m.breakLine(indent);
    this.m.write(`{#snippet ${name}(${attrs}: Record<string, any> = {})}`);
    this.nodes([template], indent + '  ', { ...scope, loopNames: new Set([...scope.loopNames, attrs]) });
    this.m.write('{/snippet}');
  }

  /** A render function's parameters as a snippet's: `picked: Row[], count: number` (the types React gave them). */
  private snippetParams(fn: t.ArrowFunctionExpression | t.FunctionExpression): string {
    return fn.params
      .map((p) => {
        const copy = t.cloneNode(p, true);
        const annotated = (t.isIdentifier(copy) || t.isObjectPattern(copy) || t.isArrayPattern(copy)) && t.isTSTypeAnnotation(copy.typeAnnotation) ? copy : null;
        if (annotated && t.isTSTypeAnnotation(annotated.typeAnnotation)) {
          const type = this.script.type(annotated.typeAnnotation.typeAnnotation);
          if (type) {
            for (const name of namesIn([type])) this.inline.used.add(name);
            annotated.typeAnnotation = t.tsTypeAnnotation(type);
            this.typedMarkup = true;
          } else annotated.typeAnnotation = null;
        }
        // (a function expression keeps its parentheses: an arrow drops them around one untyped name, `root => {}`, as
        // where the browser build has no type for it)
        const head = printInline(t.functionExpression(null, [copy], t.blockStatement([])));
        return head.slice(head.indexOf('(') + 1, head.lastIndexOf(') {'));
      })
      .join(', ');
  }

  /** Elements whose tag may be a component or the name of an element, while one of the two is written. */
  private readonly drawnAs = new Map<ElementNode, 'tag' | 'component'>();

  /** `<Tag>` where Tag is an ElementType: `<svelte:element>` draws the names, and a component is one by itself. */
  private eitherWay(n: ElementNode, indent: string, scope: Scope, extra: string[]): void {
    this.m.breakLine(indent);
    this.m.write(`{#if typeof ${n.tag} === 'string'}`);
    this.drawnAs.set(n, 'tag');
    this.element(n, `${indent}  `, scope, extra);
    this.m.write('{:else}');
    this.drawnAs.set(n, 'component');
    this.element(n, `${indent}  `, scope, extra);
    this.drawnAs.delete(n);
    this.m.write('{/if}');
  }

  private element(n: ElementNode, indent: string, scope: Scope, extra: string[] = []): void {
    if (n.portal) {
      this.portal(n, n.portal, indent, scope);
      return;
    }
    if (n.asChild && !this.slotted.has(n)) {
      this.asChildElement(n, n.asChild, indent, scope, extra);
      return;
    }
    if (n.component) this.passSlotChild(n);
    const inlined = n.component ? this.inline.comps.get(n.tag) : undefined;
    if (inlined) {
      this.inlined(n, inlined, indent, scope);
      return;
    }
    let tag = n.tag;
    let component = n.component;
    if (component && tag === this.facts.nextImage) {
      tag = 'img';
      component = false;
      n.attrs = n.attrs.filter((a) => !('name' in a) || !NEXT_IMAGE_ONLY.test(a.name));
    } else if (component && tag === this.facts.nextLink) {
      tag = 'a';
      component = false;
      n.attrs = n.attrs.filter((a) => !('name' in a) || !/^(prefetch|replace|scroll|shallow|passHref|legacyBehavior)$/.test(a.name));
    }
    const attrs: string[] = [];
    // a tag held in a variable: a component there renders as `<Icon />` (Svelte 5 components are values), a tag name
    // (`as = 'div'`) needs <svelte:element>
    const kind = holdsMotionTag(n) ? 'tag' : component && isValueTag(this.comp, tag) ? (this.drawnAs.get(n) ?? tagKindOf(this.comp, this.script.ctx, tag)) : 'component';
    if (kind === 'either') {
      this.eitherWay(n, indent, scope, extra);
      return;
    }
    const dynamic = kind === 'tag';
    if (!component && (tag === 'style' || tag === 'script')) {
      // a <style> in the markup would be parsed as the component's own CSS
      attrs.push(`this="${tag}"`);
      tag = 'svelte:element';
    }
    if (dynamic) {
      attrs.push(`this={${tag}}`);
      tag = 'svelte:element';
      this.script.warn('dynamic-tag', 'A tag held in a variable becomes <svelte:element>, which expects a tag name (a component would need {@const} and <Component>).', 'info');
    }
    let styleValues: t.ObjectProperty[] = [];
    if (n.motion) {
      for (const name of Object.keys(n.motion)) {
        const what = UNCONVERTED.get(name);
        // M2: layout, layoutId and drag are played by motion-layout.ts (below)
        if (what && !playsLayoutOrDrag(name)) this.script.warn('motion-prop', `Framer Motion ${what} are not converted for Svelte.`);
      }
      // `{...animationProps}`: motion props spread from an object reach the element as attributes, not the action that
      // animates it. React's types say which ones the object may carry: one it always carries is an error, one it may
      // carry (an optional member, as `MotionProps` has) a warning
      for (const a of n.attrs) {
        if (a.kind !== 'spread') continue;
        const members = this.script.ctx.oracle?.propertiesOf(this.script.ctx.sourceFile, a.expr.loc) ?? null;
        const carried = members ? [...members].filter(([k]) => ACTION_PROPS.has(k) || UNCONVERTED.has(k) || k === 'exit') : [];
        if (!carried.length) continue;
        const always = carried.filter(([, optional]) => !optional).map(([k]) => k);
        const spread = printExpr(a.expr);
        if (always.length) this.script.warn('motion-spread', `{...${spread}} on <motion.${n.tag}> carries Framer Motion props (${always.join(', ')}); Svelte animates only the motion props written on the element, so these would become plain attributes. Not converted: write them on <motion.${n.tag}>.`, 'error', a.expr.loc?.start.line);
        else this.script.warn('motion-spread', `{...${spread}} on <motion.${n.tag}> may carry Framer Motion props (${carried.slice(0, 4).map(([k]) => k).join(', ')}…, by its type); Svelte animates only the motion props written on the element, so spread ones become plain attributes and do not animate.`, 'warning', a.expr.loc?.start.line);
      }
      styleValues = this.motionStyleValues(n);
    }
    attrs.push(...this.attrs(n.attrs, tag, component || dynamic, scope.facts, scope.loopNames.size > 0), ...extra);
    const held = heldOf(n);
    if (held) {
      const value = this.expr(held.expr);
      attrs.push(`{@attach ${this.fieldAttachment(CONTROLLED_FILE, SVELTE_CONTROLLED)}(() => ({ ${value === held.name ? value : `${held.name}: ${value}`} }))}`);
    }
    if (n.motion) {
      // the exit is played by the action (motion's own animation, as React plays it) and kept in the page by `out:`
      const exit: ExitPlacement | null = n.motion.exit ? (this.inline.exits?.get(n) ?? { kind: 'differs', why: 'it is markup held in data, rendered wherever that is read' }) : null;
      const plays = !!exit && exit.kind !== 'never';
      // AnimatePresence initial={false} above: the element starts at `animate`, and `in:` plays its initial animation
      // when it is added later (see enterPlacements)
      const enter = this.inline.enters?.get(n);
      const presence = enter?.kind === 'skip' ? { skipInitial: true } : enter?.kind === 'deferred' ? { skipInitial: enter.skip, waitForExit: enter.wait } : {};
      const hasAction = plays || enter?.kind === 'deferred' || Object.keys(n.motion).some((k) => ACTION_PROPS.has(k)) || styleValues.length > 0;
      const params = actionParams(n.motion, styleValues, plays, presence);
      if (hasAction) {
        this.script.helpers.add('motion');
        for (const f of motionFeatures(params, n.tag)) this.script.motion.add(f);
        attrs.push(`use:${MOTION_ACTION}={${this.expr(params)}}`);
      }
      // M2: layout / layoutId / drag through motion's own engines, in the conversion's motion-layout.ts
      const layoutDrag = layoutDragParams(n, this.comp.items);
      for (const w of layoutDrag.warnings) this.script.warn('motion-prop', w.message, 'warning', w.line);
      if (layoutDrag.layout) {
        layoutActions(this.script).add(MOTION_LAYOUT);
        attrs.push(`use:${MOTION_LAYOUT}={${this.expr(layoutDrag.layout)}}`);
      }
      if (layoutDrag.drag) {
        layoutActions(this.script).add(MOTION_DRAG);
        attrs.push(`use:${MOTION_DRAG}={${this.expr(layoutDrag.drag)}}`);
      }
      if (layoutDrag.features.length) useLayoutHelper(this.script.ctx.diagnostics, layoutDrag.features);
      // `in:` before `out:`: an element that comes back while it leaves resumes its transitions in that order, and the
      // enter must see that it is still leaving
      if (enter?.kind === 'deferred') {
        this.script.helpers.add('motionEnter');
        this.script.motion.add('enter');
        attrs.push(`in:${MOTION_ENTER}`);
      }
      if (enter?.kind === 'differs') this.script.warn('presence-initial', `The initial animation of <motion.${n.tag}> under AnimatePresence initial={false} does not play when React plays it: ${enter.why}.`);
      if (plays) {
        this.script.helpers.add('motionExit');
        attrs.push(`out:${MOTION_EXIT}`);
      }
      if (exit?.kind === 'differs') this.script.warn('motion-exit', `The exit of <motion.${n.tag}> is motion's own animation, as in React, with one difference: ${exit.why}.`);
      if (exit?.kind === 'never' && exit.why) this.script.warn('motion-exit', `The exit of <motion.${n.tag}> is not played: ${exit.why}.`);
    }
    // markup passed only while a test holds: a snippet of the file passed under that test (`art={ink ? art : undefined}`)
    // (one that reads names of a loop row stands in the row, right before the component)
    // the children a use gives only while a test holds, to a component that asks whether it was given some
    const given = component ? childrenWhile(n, this.comp, this.script.childOf(n.tag), this.script.childOfAny) : null;
    const bothWays = component && !given ? givenBothWays(n, this.comp, this.script.childOf(n.tag), this.script.childOfAny) : null;
    if (bothWays) this.script.warn('children-both-ways', bothWays, 'warning', n.children.flatMap((c) => (c.type === 'if' ? [c.branches[0]?.test?.loc?.start.line] : []))[0]);
    const attrNodes = given && !this.forwarded.has(n) ? [...n.attrs, given] : n.attrs;
    const conditional = component ? attrNodes.filter((a): a is Extract<AttrNode, { kind: 'slotProp' }> => a.kind === 'slotProp' && !!a.when && (this.hoistable(a, scope) || (!scope.inComponent && !a.render))) : [];
    for (const s of conditional) {
      const name = this.script.alloc.alloc(`${s.name}Snippet`);
      if (this.hoistable(s, scope)) this.hoisted.push(this.snippetText(name, '', s.children, scope));
      else {
        this.m.breakLine(indent);
        this.m.write(`{#snippet ${name}()}`);
        this.nodes(s.children, indent, { ...scope, inComponent: false });
        this.m.write('{/snippet}');
      }
      attrs.push(`${s.name}={${this.expr(t.conditionalExpression(s.when ?? t.booleanLiteral(true), t.identifier(name), t.identifier('undefined')), true)}}`);
    }
    // markup for a prop the receiving component never renders as markup would be lost
    const receiver = component ? this.script.childOf(n.tag) : null;
    for (const a of n.attrs) if (a.kind === 'slotProp' && receiver && !rendersSlot(receiver, a.name) && !(a.name === SLOT_CHILD && (slotChildProp(receiver) || passesBitsChild(receiver)))) this.script.warn('slot-prop', droppedSlotMessage(n.tag, a.name), 'error');
    const slotProps = n.attrs.filter((a): a is Extract<AttrNode, { kind: 'slotProp' }> => a.kind === 'slotProp' && !conditional.includes(a));
    for (const s of slotProps) {
      if (s.when) this.script.warn('slot-presence', `"${s.name}" on <${n.tag}> is markup React passes only while a test holds; it reads names of a loop or a snippet, so Svelte passes the snippet always and <${n.tag}> sees it as there.`);
    }
    const html = n.attrs.find((a): a is Extract<AttrNode, { kind: 'html' }> => a.kind === 'html');
    let children = this.forwarded.has(n) || (given && conditional.includes(given)) ? [] : n.children;
    // a component whose children React types as text takes them as its `children` prop
    if (receiver && textChildren(receiver) && children.length) {
      const passed = this.textChildrenAttr(n.tag, children);
      if (passed) attrs.push(passed);
      children = [];
    }
    const empty = !children.length && !slotProps.length && !html;
    const inner = indent + '  ';
    this.m.breakLine(indent);
    const long = attrs.join(' ').length > 90;
    this.m.write(`<${tag}`);
    for (const a of attrs) this.m.write(long ? `\n${inner}${a}` : ` ${a}`);
    if (empty && (VOID_TAGS.has(tag) || component || SVG_TAGS.has(n.tag))) {
      this.m.bracket(' />', '/>', long ? indent : null);
      return;
    }
    this.m.bracket('>', '>', long ? indent : null);
    for (const s of slotProps) {
      this.m.breakLine(inner);
      if (s.render) {
        // a render prop: a snippet with the function's parameters, typed as React typed them
        this.m.write(`{#snippet ${s.name}(${this.snippetParams(s.render)})}`);
        const loopNames = new Set([...scope.loopNames, ...s.render.params.flatMap((p) => patternNames(p))]);
        if (s.uiSdkValue && s.uiSdkScope) {
          // a UI SDK part's render given an element a render prop handed over (`render={root}`): its snippet, given the
          // part's props (React typed the value as an element, a snippet taking no props: it takes them here)
          const value = this.expr(s.uiSdkValue, true);
          this.script.typeImports.push({ source: 'svelte', name: 'Snippet' });
          this.typedMarkup = true;
          this.m.write(`{#if typeof ${value} === 'function'}{@render (${value} as Snippet<[Record<string, any>]>)(${s.uiSdkScope})}{/if}`);
        } else this.nodes(s.children, inner, { ...scope, loopNames, inComponent: false });
      } else {
        this.m.write(`{#snippet ${s.name}()}`);
        this.nodes(s.children, inner, { ...scope, inComponent: false });
      }
      this.m.write('{/snippet}');
    }
    if (html) {
      this.script.warn('inner-html', innerHtmlWarning(tag, html.expr, '{@html}'), 'warning', html.expr.loc?.start.line);
      this.m.write(`{@html ${this.expr(html.expr)}}`);
    }
    else this.nodes(children, inner, { ...scope, inComponent: component });
    this.m.breakLine(indent);
    this.m.write(`</${tag}`);
    this.m.bracket('>', '>');
  }

  /** Elements printed inside their Slot test (see asChildElement). */
  private readonly slotted = new Set<ElementNode>();

  /**
   * Radix's Slot (ir/as-child): while the test holds, the caller's `child` snippet renders, given the element's
   * attributes as `props` to spread on its own element (bits-ui's convention); otherwise the element itself.
   */
  private asChildElement(n: ElementNode, test: t.Expression, indent: string, scope: Scope, extra: string[]): void {
    this.slotted.add(n);
    const props = extra.length ? null : attrsObject(n.attrs.flatMap((a) => (a.kind === 'ref' ? (this.slotRef(a.expr) ?? a) : a)));
    const child = !slotChildProp(this.comp) ? null : this.comp.propsStyle === 'object' && this.comp.propsObject ? `${this.comp.propsObject}.${SLOT_CHILD}` : SLOT_CHILD;
    if (!props || !child) {
      this.script.warn('as-child', `<${n.tag}> becomes a Radix Slot when ${printInline(test)} holds; its attributes ${props ? 'have no `child` snippet prop to go to (the component takes a prop of that name, or no props object)' : 'include a style, a ref or markup, which the `child` snippet is not given'}: not converted, the component renders its own <${n.tag}> either way.`, 'error');
      this.element(n, indent, scope, extra);
      return;
    }
    const inner = indent + '  ';
    this.m.breakLine(indent);
    this.m.write(`{#if ${this.expr(test)}}`);
    this.m.breakLine(inner);
    this.m.write(`{@render ${child}?.({ props: ${this.expr(props)} })}`);
    this.m.breakLine(indent);
    this.m.write('{:else}');
    this.element(n, inner, scope, extra);
    this.m.breakLine(indent);
    this.m.write('{/if}');
  }

  /** The ref a caller gives the component, as a prop of the element its `child` snippet draws: an attachment that fills it. */
  private slotRef(ref: t.Expression): AttrNode | null {
    const forward = this.script.forward;
    if (!forward || !t.isIdentifier(unwrap(ref), { name: forward.local })) return null;
    const holder = this.script.alloc.alloc('slotRef');
    const key = this.script.alloc.alloc('createAttachmentKey');
    this.script.imports.named('svelte/attachments', 'createAttachmentKey', key);
    const type = printExpr(this.script.type(forward.type) ?? forward.type);
    this.script.refHolders.push(...parseStatements(`const ${holder} = { [${key}()]: (node: Element) => { ${forward.local} = node as ${type}; return () => { ${forward.local} = null; }; } };`));
    return { kind: 'spread', expr: t.identifier(holder) };
  }

  /**
   * `<Button asChild><a href="/docs" className="link">Docs</a></Button>` where Button renders a Radix Slot: the element
   * becomes Button's `child` snippet, spreading the attributes it is given first so its own win, its class joined after
   * theirs and each of its handlers run before theirs, as Radix merges them. While `asChild` may be false the element
   * stays the children as well (Button then renders it inside its own element).
   */
  private passSlotChild(n: ElementNode): void {
    const receiver = this.script.childOf(n.tag);
    const key = receiver?.asChildProp;
    if (!receiver || !key || !slotChildProp(receiver) || n.attrs.some((a) => a.kind === 'slotProp' && a.name === SLOT_CHILD)) return;
    const flag = n.attrs.find((a) => (a.kind === 'bool' || a.kind === 'expr') && a.name === key);
    const always = flag?.kind === 'bool' || (flag?.kind === 'expr' && t.isBooleanLiteral(unwrap(flag.expr), { value: true }));
    if (!flag || (flag.kind === 'expr' && t.isBooleanLiteral(unwrap(flag.expr), { value: false }))) return;
    const content = n.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
    const only = content[0];
    // M3: a component as the one child: no `child` snippet is written for it, so the Slot (while asChild holds) would
    // render nothing; refused, located, where its props cannot be merged onto the component's element
    if (content.length === 1 && only?.type === 'element' && only.component && !only.portal) {
      const line = [...n.attrs, ...only.attrs].map((a) => (a.kind === 'event' ? a.handler : 'expr' in a ? a.expr : null)?.loc?.start.line).find((l) => l !== undefined);
      this.script.warn('as-child', `<${n.tag} ${key}> merges its attributes (class, handlers, the rest) onto the one element its child <${only.tag}> renders, as Radix's Slot does; a component's element cannot be given them through Svelte's \`child\` snippet, and <${n.tag}> would render nothing in its place. Not converted.`, 'error', line);
      return;
    }
    if (content.length !== 1 || only?.type !== 'element' || only.component || only.portal) return;
    if (only.attrs.some((a) => a.kind === 'style' || a.kind === 'spread' || a.kind === 'html')) {
      this.script.warn('as-child', `<${n.tag} ${key}> merges its attributes onto <${only.tag}>; a style or a spread of <${only.tag}> would need merging with them at run time, which the \`child\` snippet does not do: not converted (Svelte renders <${only.tag}> inside <${n.tag}>'s own element).`, 'error');
      return;
    }
    let local = 'props';
    for (let i = 2; this.comp.bindings.has(local) || this.comp.props.some((p) => p.local === local) || this.comp.propsObject === local; i++) local = `slotProps${i === 2 ? '' : i}`;
    const given = (member: string): t.MemberExpression => t.memberExpression(t.identifier(local), t.identifier(member));
    const attrs: AttrNode[] = [{ kind: 'spread', expr: t.identifier(local) }];
    for (const a of only.attrs) {
      if ((a.kind === 'static' || a.kind === 'expr') && a.name === 'class') {
        const own = a.kind === 'static' ? t.stringLiteral(a.value) : a.expr;
        const joined = t.callExpression(t.memberExpression(t.callExpression(t.memberExpression(t.arrayExpression([given('class'), own]), t.identifier('filter')), [t.identifier('Boolean')]), t.identifier('join')), [t.stringLiteral(' ')]);
        attrs.push({ kind: 'expr', name: 'class', expr: joined });
      } else if (a.kind === 'event') {
        // the element's own handler first, then the one it is given (Radix's order)
        const event = t.identifier('event');
        const theirs = given(`on${a.name}${a.capture ? 'capture' : ''}`);
        const own = unwrap(a.handler);
        // `() => go()` runs as `go()`; a handler that takes nothing is called with nothing (as TypeScript requires), any
        // other with the event
        const first = t.isArrowFunctionExpression(own) && !own.params.length && t.isExpression(own.body) ? own.body : t.callExpression(a.handler, handlerArity(own, this.comp) === 0 ? [] : [event]);
        const body = t.blockStatement([
          t.expressionStatement(first),
          t.ifStatement(t.binaryExpression('===', t.unaryExpression('typeof', theirs), t.stringLiteral('function')), t.expressionStatement(t.callExpression(t.cloneNode(theirs), [event]))),
        ]);
        attrs.push({ ...a, handler: t.arrowFunctionExpression([event], body) });
      } else attrs.push(a);
    }
    const param = t.objectPattern([t.objectProperty(t.identifier('props'), t.identifier(local), false, local === 'props')]);
    param.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral([t.tsPropertySignature(t.identifier('props'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()]))))]));
    const merged: ElementNode = { ...only, attrs };
    n.attrs.push({ kind: 'slotProp', name: SLOT_CHILD, children: [merged], render: t.arrowFunctionExpression([param], t.nullLiteral()) });
    if (always) n.children = [];
  }

  /** Motion values in a motion element's style (`style={{ x }}` with `x = useMotionValue(0)`) bind through the action. */
  private motionStyleValues(n: ElementNode): t.ObjectProperty[] {
    const style = n.attrs.find((a): a is Extract<AttrNode, { kind: 'style' }> => a.kind === 'style');
    const obj = style ? unwrap(style.expr) : null;
    if (!style || !t.isObjectExpression(obj)) return [];
    const moved: t.ObjectProperty[] = [];
    obj.properties = obj.properties.filter((p) => {
      if (!t.isObjectProperty(p) || !t.isIdentifier(p.value)) return true;
      if (holdsMotionValue(this.comp, p.value.name)) {
        moved.push(p);
        return false;
      }
      return true;
    });
    if (!obj.properties.length) n.attrs = n.attrs.filter((a) => a !== style);
    return moved;
  }

  /**
   * A spread onto a DOM element, with the DOM's names (dom-spread.ts). The component's own props and their rest arrive
   * with them already (its callers pass `class` and `onclick`), as does a row's object domSpreadLocal wrote; an object
   * written at the spread is rewritten; any other object is renamed when it arrives, by the helper domProps.
   */
  private domSpread(e: t.Expression, tag: string, attrs: AttrNode[]): string {
    const inner = unwrap(e);
    // an object the conversion wrote itself has no place in the React source (a Radix `child` snippet's props, which
    // bits-ui and the Slot pass already DOM-named): spread as it is
    if (!e.loc) return this.expr(e);
    const name = t.isIdentifier(inner) ? (this.comp.refs.get(inner) ?? inner.name) : null;
    const svg = SVG_TAGS.has(tag);
    // (an SVG element's props still arrive in React's camelCase: a caller passes `strokeWidth` as it was written)
    if (name !== null && (((name === this.comp.rest || name === this.comp.propsObject) && !svg) || this.domLocals.has(name))) return this.expr(e);
    const change = changeEvent(tag, attrs);
    const dropped: string[] = [];
    const styled = (value: t.Expression): t.Expression => {
      this.script.helpers.add('toStyleString');
      return t.callExpression(t.identifier('toStyleString'), [value]);
    };
    // a constant whose literal has only the element's own names (motion props, `role`, `aria-*`) is spread as it is
    const literal = name !== null && t.isIdentifier(inner) ? this.constObject(inner.name) : null;
    if (literal && alreadyDomNamed(literal, svg, change)) return this.expr(e);
    const written = staticDomProps(cloneWithRefs(e, this.comp), svg, change, styled, dropped);
    const lost = [...new Set(dropped)].filter((k) => k !== 'key' && !k.startsWith('suppress'));
    const shown = printInline(e).replace(/\s+/g, ' ');
    if (lost.length) this.script.warn('dom-spread', `{...${shown.length > 60 ? `${shown.slice(0, 57)}...` : shown}} on <${tag}> carries ${lost.join(', ')}, which React applies (a ref attached, children or HTML rendered) and a Svelte spread would set as attributes: left out here.`, 'warning', e.loc?.start.line);
    // React's onChange on a field reads `e.target` as the field, which Svelte types through `currentTarget` (as an
    // onChange written on the element)
    const fieldHandlers = (x: t.Expression): t.Expression => {
      if (t.isConditionalExpression(x)) return t.conditionalExpression(x.test, fieldHandlers(x.consequent), fieldHandlers(x.alternate));
      if (t.isLogicalExpression(x)) return t.logicalExpression(x.operator, x.left, fieldHandlers(x.right));
      if (!t.isObjectExpression(x)) return x;
      for (const p of x.properties) if (t.isObjectProperty(p) && t.isIdentifier(p.key, { name: `on${change}` }) && t.isExpression(p.value)) p.value = changeTargetIsField(p.value);
      return x;
    };
    if (written) return this.expr(written, false, FIELD_TAGS.has(tag) ? fieldHandlers : undefined);
    this.script.helpers.add('domProps');
    this.script.helpers.add('toStyleString');
    if (svg) this.script.helpers.add('domPropsSvg');
    const args = [e, ...(change === 'input' ? [t.stringLiteral('input')] : [])];
    return this.expr(t.callExpression(t.identifier('domProps'), args));
  }

  /** The object literal a `const` of the component or of the module holds (`const ROW = { … }`), else null. */
  private constObject(name: string): t.ObjectExpression | null {
    const literal = (init: t.Expression | null | undefined): t.ObjectExpression | null => {
      const inner = init && (t.isTSAsExpression(init) || t.isTSSatisfiesExpression(init) ? init.expression : init);
      return inner && t.isObjectExpression(inner) ? inner : null;
    };
    for (const item of this.comp.items) {
      if (item.kind === 'derived' && item.declKind === 'const' && t.isIdentifier(item.id, { name })) return literal(item.init);
    }
    if (this.comp.bindings.has(name) || this.comp.props.some((p) => p.local === name)) return null;
    const body = this.script.ctx.moduleOf?.(this.script.ctx.sourceFile)?.moduleBody ?? [];
    for (const s of body) {
      const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (!t.isVariableDeclaration(decl) || decl.kind !== 'const') continue;
      for (const d of decl.declarations) if (t.isIdentifier(d.id, { name })) return literal(d.init);
    }
    return null;
  }

  private attrs(attrs: AttrNode[], tag: string, component: boolean, facts?: ReadonlySet<string>, isListed = false): string[] {
    const out: string[] = [];
    // an attribute passed to a component whose props are an element's attributes takes the attribute's name (dom-spread)
    const receiver = component ? this.script.childOf(tag) : null;
    const html = receiver?.extendsHtml ?? null;
    // (a prop it names itself, declared or destructured, keeps its name: `let { htmlFor, ...rest } = $props()`)
    const own = (key: string): boolean => !!receiver && (receiver.declared.has(key) || receiver.props.some((p) => p.key === key));
    const named = (a: AttrNode): AttrNode => {
      if (!html || !('name' in a) || (a.kind !== 'static' && a.kind !== 'bool' && a.kind !== 'expr') || own(a.name)) return a;
      const name = inheritedAttributeName(a.name, !html.anyElement && SVG_TAGS.has(html.element));
      return name === a.name ? a : { ...a, name };
    };
    for (const a of attrs.map(named)) {
      if (isGiven(a) && startsOn(a, attrs)) {
        const e = this.expr(givenValue(a));
        const name = a.name === 'checked' ? 'defaultChecked' : 'defaultValue';
        out.push(e === name ? `{${e}}` : `${name}={${e}}`);
        // the server writes a textarea's text from `value` only; read once, it is no more than the start
        if (tag === 'textarea' && !attrs.some((x) => x !== a && 'name' in x && x.name === 'value')) out.push(`value={${this.script.api('untrack')}(() => ${e})}`);
        // (a select keeps what was chosen when its default changes, in Svelte as in React)
        if (tag !== 'select') out.push(`{@attach ${this.fieldAttachment(DEFAULT_VALUE_FILE, SVELTE_TOUCHED)}}`);
        continue;
      }
      switch (a.kind) {
        case 'static':
          // (a form that is reset goes back to a textarea's own text, which `value` does not write)
          if (tag === 'textarea' && a.starts) out.push(`defaultValue="${this.quote(a.value)}"`);
          out.push(`${a.name}="${this.quote(a.value)}"`);
          break;
        case 'bool':
          out.push(component ? `${a.name}={true}` : a.name);
          break;
        case 'expr': {
          // `text={children}`: React's children passed on as a value (text). A Svelte component's children are a
          // snippet, which has no text to read: said, not hidden
          const children = this.comp.props.find((p) => p.kind === 'children');
          const inner = unwrap(a.expr);
          if (children && t.isIdentifier(inner, { name: children.local }) && !textChildren(this.comp)) {
            this.script.warn('children-value', `"${children.local}" is passed on as a value (${a.name}); a Svelte component's children are a snippet, which has no text to read. Pass the text as a prop.`);
          }
          const e = this.expr(a.expr);
          out.push(e === a.name ? `{${e}}` : `${a.name}={${e}}`);
          break;
        }
        case 'spread':
          out.push(`{...${component ? this.expr(a.expr) : this.domSpread(a.expr, tag, attrs)}}`);
          break;
        case 'event': {
          // React's onFocus and onBlur bubble (React listens to focusin and focusout); the DOM's focus and blur do not
          const bubbling = !component && (a.react === 'onFocus' || a.react === 'onBlur');
          const dom = bubbling ? (a.name === 'focus' ? 'focusin' : 'focusout') : a.name;
          // (an onChange that reaches a text field with the rest of a component's props is told of each letter)
          const passed = component && a.react === 'onChange' ? passedChange(receiver, attrs, this.script.childOfAny) : null;
          const name = passed ? `on${passed}${a.capture ? 'capture' : ''}` : component ? (isDomEventProp(a.name) ? a.name.toLowerCase() : a.name) : `on${dom}${a.capture ? 'capture' : ''}`;
          if (passed === 'input' && attrs.some((x) => x.kind === 'event' && x.react === 'onInput')) {
            this.script.warn('field-change', `<${tag}> is given onChange and onInput, which on its text field are the same event in Svelte. Call both from one handler.`, 'error', a.handler.loc?.start.line);
          }
          // React's wheel listener is passive (preventDefault there does nothing and the page scrolls); Svelte's
          // onwheel is not (touchstart and touchmove are passive in both): the same only for a handler that never stops it
          if (!component && a.name === 'wheel' && this.mayPreventDefault(a.handler)) {
            this.script.warn('wheel-passive', `<${tag}> onWheel: React listens to wheel passively, so its preventDefault() does nothing and the page still scrolls; Svelte's onwheel is not passive, so here preventDefault() stops the scroll.`);
          }
          const typed = passed ? changeTargetIsField : component ? undefined : a.react === 'onChange' && FIELD_TAGS.has(tag) ? changeTargetIsField : UNTYPED_ELEMENT_EVENTS.has(a.name) && tag !== 'svelte:element' ? currentTargetIs(tag, this.comp) : undefined;
          // React's `e.nativeEvent` is the DOM event itself, which a Svelte element handler is given
          // React's onChange listens to other DOM events (click on a checkbox, input on a text field): its nativeEvent is
          // that event (a click's shiftKey), where Svelte's onchange is given the change event
          if (!component && a.react === 'onChange' && readsNativeEvent(a.handler)) {
            this.script.warn('native-event', `<${tag}> onChange reads e.nativeEvent: React's onChange is fired by another DOM event (a click on a checkbox or radio, input on a text field) and nativeEvent is that event; Svelte's onchange is given the change event, so what is read from it (shiftKey, inputType) differs.`);
          }
          const post = component ? undefined : (x: t.Expression): t.Expression => nativeEventIsEvent(typed ? typed(x) : x, a.react);
          // a handler written inside an {#if} on state reads it as the branch proved it (see the `if` node)
          const fn = unwrap(a.handler);
          let handler = a.handler;
          if (facts?.size && (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn))) {
            const copy = cloneWithRefs(fn, this.comp);
            assertPaths(copy.body, facts);
            handler = copy;
          }
          if (component) handler = this.settingOnly(handler, this.script.childOf(tag), a.react);
          const h = this.expr(handler, false, post);
          out.push(h === name ? `{${h}}` : `${name}={${h}}`);
          break;
        }
        case 'ref':
          out.push(this.ref(a.expr, tag, component, isListed));
          break;
        case 'style':
          // style: directives are for elements; a component receives its style as a string prop
          if (component) {
            this.script.helpers.add('toStyleString');
            out.push(`style={toStyleString(${this.styleArgs(a.expr)})}`);
          } else out.push(...this.style(a.expr));
          break;
        case 'html':
        case 'slotProp':
          break;
      }
    }
    return out.filter(Boolean);
  }

  /**
   * `onSend={() => setNote('sent')}` gives its component nothing; as an assignment it would give the text. Where the
   * component's type says it uses a result (or does not show), the assignment is a statement: `() => { note = 'sent'; }`.
   */
  private settingOnly(handler: t.Expression, child: ComponentIR | null, key: string): t.Expression {
    const fn = unwrap(handler);
    if (!t.isArrowFunctionExpression(fn) || !t.isExpression(fn.body) || !givesNothing(fn.body, this.comp)) return handler;
    const type = child ? (child.declared.get(key)?.type ?? child.props.find((p) => p.key === key)?.type ?? null) : null;
    const shown = t.isTSUnionType(type) ? type.types.map((x) => (t.isTSParenthesizedType(x) ? x.typeAnnotation : x)) : [type];
    const result = shown.find((x) => t.isTSFunctionType(x))?.typeAnnotation;
    if (!type || (t.isTSTypeAnnotation(result) && (t.isTSVoidKeyword(result.typeAnnotation) || t.isTSUndefinedKeyword(result.typeAnnotation)))) return handler;
    const copy = cloneWithRefs(fn, this.comp);
    if (!t.isArrowFunctionExpression(copy) || !t.isExpression(copy.body)) return handler;
    copy.body = t.blockStatement([t.expressionStatement(copy.body)]);
    copy.expression = false;
    return copy;
  }

  /** The local name of an attachment of a field, from the conversion's file of its own (targets/svelte/fields). */
  private fieldAttachment(file: FieldFile, name: string): string {
    const { ctx, alloc, fieldImports } = this.script;
    const known = fieldImports.find((x) => x.name === name);
    if (known) return known.local;
    // one name for the whole file, so none of the components written in it may call something else by it
    for (const comp of this.inline.comps.values()) for (const own of comp.bindings.keys()) if (own.startsWith(name)) alloc.reserve(own);
    const local = alloc.has(name) ? alloc.alloc(`${name}Field`) : name;
    alloc.reserve(local);
    fieldImports.push({ file, name, local });
    useFieldFile(ctx.diagnostics, file);
    return local;
  }

  private ref(e: t.Expression, tag: string, component = false, isListed = false): string {
    const inner = unwrap(e);
    // `ref={undefined}` (a component written in place whose caller passes no ref prop): React attaches no ref, and
    // neither does Svelte without one
    if ((t.isIdentifier(inner, { name: 'undefined' }) && !this.comp.bindings.has('undefined')) || t.isNullLiteral(inner)) return '';
    if (t.isIdentifier(inner)) {
      const b = this.comp.bindings.get(inner.name);
      // a ref on a component that hands it one of its elements: the child's `ref` prop (see forwardOf)
      const child = component && (b?.kind === 'ref' || (b?.kind === 'hook' && !b.hookFunction)) ? this.script.childOf(tag) : null;
      if (child && forwardsElement(child)) return b?.kind === 'ref' && !b.escapes ? `bind:ref={${inner.name}}` : `bind:ref={() => ${inner.name}.current, (el) => (${inner.name}.current = el ?? null)}`;
      if (this.comp.forwardRef === inner.name) {
        if (this.script.forward?.local === inner.name) return `bind:this={${inner.name}}`;
        const passed = component ? this.script.passedHandle(this.comp, tag) : null;
        if (passed) return `bind:this={${passed}}`;
        const branch = component ? this.script.passedBranch(this.comp, tag) : null;
        if (branch) return `bind:this={${branch}}`;
        this.script.warn('forward-ref', `The ref is forwarded to <${tag}>, another component: ${this.script.forwardProblem(tag)}`);
        return '';
      }
      if (b?.kind === 'ref' && b.refKind === 'dom' && !b.escapes) return `bind:this={${inner.name}}`;
      // a function a hook declares (`const { surface } = useGlass()`) is a callback ref, below
      if (b && (b.kind === 'ref' || (b.kind === 'hook' && !b.hookFunction) || b.kind === 'prop')) return `bind:this={${inner.name}.current}`;
    }
    // `ref={glass.surface}`: a member of a hook's result that is a function the hook declares, a callback ref as stable
    // as a name (the hook's own function, not one written here)
    const hookMember = (t.isMemberExpression(inner) || t.isOptionalMemberExpression(inner)) && !inner.computed && t.isIdentifier(inner.object) && t.isIdentifier(inner.property) && !!this.comp.bindings.get(inner.object.name)?.hookFunctions?.includes(inner.property.name);
    if (t.isArrowFunctionExpression(inner) || t.isFunctionExpression(inner) || t.isIdentifier(inner) || hookMember) {
      // a callback ref on a component of the conversion that hands its ref a handle: React calls it with the handle
      // (and, for a function written inline, again with null and the handle after every render of this component);
      // an attachment on a Svelte component reaches an element only, and only one the component spreads its props on
      const handleChild = component ? this.script.childOf(tag) : null;
      if (handleChild && !forwardsElement(handleChild) && reachedMembers(handleChild, (parent, name) => this.script.childOfAny(parent, name))) {
        this.script.warn('component-callback-ref', `The callback ref on <${tag}> receives its imperative handle in React, called again with null and the handle after every render when the function is written inline; a Svelte component has no per-render call and its attachments reach elements only, so the callback is not converted.`);
        return '';
      }
      if (handleChild && forwardsElement(handleChild)) return this.elementCallback(e, tag, handleChild, isListed);
      // written inline, React calls it again (null, then the element) after every render; the attachment re-runs only
      // when a value the call read changes (see ref-callback.ts)
      if (!t.isIdentifier(inner) && !hookMember && !settlesLikeReact(inner as t.ArrowFunctionExpression | t.FunctionExpression)) {
        this.script.warn('ref-callback', `The callback ref on <${tag}> is written inline, so React calls it again after every render of this component (with null, then the element); the Svelte attachment runs it when the element mounts, again only when a reactive value it read changes, and with null when the element goes. Its body does more than store the element, so those extra calls change what it does: keep the callback to storing the element (\`x = el\`, \`map.set(key, el)\` / \`map.delete(key)\`).`);
      }
      const fn = this.expr(e);
      // `useCallback(take, [loading])`: React calls it again for what it lists, and for nothing else that it reads
      const deps = callbackRefDeps(inner, this.comp);
      if (deps) {
        const untrack = this.script.api('untrack');
        return `{@attach (${attachParam(tag)}) => { const set: (el: ${printInline(domElementType(tag))} | null) => void = ${fn}; ${deps.map((dep) => `void ${this.expr(dep)}; `).join('')}${untrack}(() => set(node)); return () => set(null); }}`;
      }
      // typed as React types a callback ref: the element, or null when it goes
      return `{@attach (${attachParam(tag)}) => { const set: (el: ${printInline(domElementType(tag))} | null) => void = ${fn}; set(node); return () => set(null); }}`;
    }
    // a ref given only while a test holds (`ref={after ? afterEl : undefined}`): an attachment while it holds, which
    // fills the ref and empties it when it goes (the test turning false re-creates the attachment, as React re-attaches)
    if (t.isConditionalExpression(inner) && !component) {
      const empty = (x: t.Expression): boolean => t.isNullLiteral(unwrap(x)) || t.isIdentifier(unwrap(x), { name: 'undefined' });
      const target = (x: t.Expression): string | null => {
        const id = unwrap(x);
        const b = t.isIdentifier(id) ? this.comp.bindings.get(id.name) : undefined;
        if (!t.isIdentifier(id) || b?.kind !== 'ref' || this.comp.forwardRef === id.name) return null;
        return b.refKind === 'dom' && !b.escapes ? id.name : `${id.name}.current`;
      };
      const [yes, no] = [target(inner.consequent), target(inner.alternate)];
      const set = yes && empty(inner.alternate) ? yes : no && empty(inner.consequent) ? no : null;
      if (set) {
        const attach = `(${attachParam(tag)}) => { ${set} = node; return () => { ${set} = null; }; }`;
        const test = this.expr(inner.test);
        return `{@attach ${yes === set ? `${test} ? ${attach} : undefined` : `${test} ? undefined : ${attach}`}}`;
      }
    }
    this.script.warn('ref-expression', `An unusual ref on <${tag}> is not converted.`, 'error');
    return '';
  }

  /** `<Field ref={take} />` on a component that hands its ref an element: that arrives through its bindable `ref`, and goes on to the callback. */
  private elementCallback(callback: t.Expression, tag: string, child: ComponentIR, isListed: boolean): string {
    if (isListed || this.asSnippet) {
      this.script.warn('component-callback-ref', `The callback ref on <${tag}>, which a list draws, is not converted: put <${tag}> and its ref in a component of their own.`, 'error');
      return '';
    }
    const element = forwardedElement(child)?.node.tag;
    const holder = this.script.alloc.alloc(`${tag.charAt(0).toLowerCase()}${tag.slice(1).replace(/\W/g, '')}Element`);
    const type = printInline(element ? domElementType(element) : t.tsTypeReference(t.identifier('HTMLElement')));
    this.script.refHolders.push(...parseStatements(`let ${holder} = $state.raw<${type} | null>(null);`));
    this.script.warn('svelte-version', `The callback ref on <${tag}> is a function binding, which needs Svelte 5.9.0 or later.`, 'info');
    return `bind:ref={() => ${holder}, (element) => { ${holder} = element ?? null; (${this.expr(callback)})(${holder}); }}`;
  }

  /** React adds px to numeric style values; Svelte style directives do not. */
  private style(e: t.Expression): string[] {
    const obj = unwrap(e);
    if (t.isObjectExpression(obj) && obj.properties.every((p) => t.isObjectProperty(p) && styleKey(p) !== null)) {
      return (obj.properties as t.ObjectProperty[]).map((p) => {
        const key = styleKey(p) ?? '';
        const num = numericLiteral(p.value);
        let value: string;
        if (num !== null) value = `"${String(reactStyleValue(key, num))}"`;
        else if (t.isStringLiteral(p.value)) value = `"${this.quote(p.value.value)}"`;
        else if (!isUnitless(key) && t.isExpression(p.value) && !isStringy(unwrap(p.value))) {
          this.script.helpers.add('toPx');
          value = `{toPx(${this.expr(p.value)})}`;
        } else value = `{${this.expr(p.value as t.Expression)}}`;
        return `style:${kebabCase(key)}=${value}`;
      });
    }
    this.script.helpers.add('toStyleString');
    return [`style={toStyleString(${this.styleArgs(e)})}`];
  }

  /**
   * The arguments of toStyleString for a style object. A Svelte component receives its `style` as a string (its parent
   * passes toStyleString's result), so a spread of that prop (`{ ...base, ...style }`) becomes a part of its own,
   * in order: `toStyleString({ ...base }, style)`.
   */
  private styleArgs(e: t.Expression): string {
    const obj = unwrap(e);
    if (this.asSnippet || !t.isObjectExpression(obj) || !obj.properties.some((p) => t.isSpreadElement(p) && this.isStyleProp(p.argument))) return this.expr(e);
    const parts: t.Expression[] = [];
    let run: t.ObjectExpression['properties'] = [];
    for (const p of obj.properties) {
      if (t.isSpreadElement(p) && this.isStyleProp(p.argument)) {
        if (run.length) parts.push(t.objectExpression(run));
        run = [];
        parts.push(p.argument);
      } else run.push(p);
    }
    if (run.length) parts.push(t.objectExpression(run));
    return parts.map((p) => this.expr(p)).join(', ');
  }

  /** The component's own `style` prop (`style`, or `props.style`), while it holds the string the parent passed. */
  private isStyleProp(e: t.Expression): boolean {
    if (this.styleObject) return false;
    if (t.isIdentifier(e)) return this.comp.props.some((p) => p.kind === 'style' && p.local === e.name);
    return !!this.comp.propsObject && t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.object, { name: this.comp.propsObject }) && t.isIdentifier(e.property, { name: 'style' });
  }
}

/**
 * `<Child {...rest} />`: React forwards whatever children the rest carries, and the compiler adds a default slot (and an
 * undeclared `children` prop) to say so. A Svelte component's children are a prop like any other, so the rest forwards
 * them itself: when every such slot sits alone in a component that spreads the rest, `children` stays in the rest and
 * the slots are dropped (the child then gets exactly what React's rest gave it, typed by its own props). Returns those
 * component elements, or null.
 */
function restForwardedChildren(comp: ComponentIR, ctx: WebContext): Set<ElementNode> | null {
  const prop = comp.props.find((p) => p.key === 'children' && p.kind === 'children' && p.inherited);
  if (!prop || !comp.rest || comp.propsStyle !== 'destructured') return null;
  const rest = comp.rest;
  const forwarded = new Set<ElementNode>();
  let other = false;
  // (an element whose tag is a value draws its children itself)
  const isComponent = (n: ElementNode): boolean => n.component && !(isValueTag(comp, n.tag) && tagKindOf(comp, ctx, n.tag) !== 'component');
  const spreadsRest = (n: ElementNode): boolean => n.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(unwrap(a.expr), { name: rest }));
  const visit = (n: TNode, parent: ElementNode | null, siblings: number): void => {
    switch (n.type) {
      case 'slot':
        if (n.prop === prop.local) {
          if (parent && isComponent(parent) && siblings === 1 && spreadsRest(parent)) forwarded.add(parent);
          else other = true;
        }
        n.fallback.forEach((c) => visit(c, null, 0));
        return;
      case 'element':
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach((c) => visit(c, null, 0));
        n.children.forEach((c) => visit(c, n, n.children.length));
        return;
      case 'if':
        n.branches.forEach((b) => b.children.forEach((c) => visit(c, null, 0)));
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach((c) => visit(c, null, 0));
        return;
      default:
        return;
    }
  };
  visit(comp.template, null, 0);
  return forwarded.size && !other ? forwarded : null;
}

/**
 * A Svelte component receives `style` as a string (its parent passes `style={toStyleString(...)}`), where React's got an
 * object. When the component's script reads it as one (`{ ...base, ...style }`, `style.width`), the string is read back
 * into the object React had, once, where the props arrive: returns that prop, or null when the markup alone uses it
 * (there `toStyleString` takes the string as it is).
 */
function styleObjectProp(comp: ComponentIR): PropDecl | null {
  if (comp.propsStyle !== 'destructured') return null;
  const p = comp.props.find((x) => x.key === 'style' && x.kind === 'style' && !x.defaultValue);
  if (!p) return null;
  const declared = comp.declared.get('style');
  // a `style` prop of some other type (`style?: 'solid' | 'dashed'`) is not a style object
  const text = (x: t.TSType): boolean => t.isTSStringKeyword(x) || t.isTSLiteralType(x) || t.isTSNumberKeyword(x) || (t.isTSUnionType(x) && x.types.every((y) => text(y) || t.isTSUndefinedKeyword(y)));
  if (declared?.type && text(declared.type)) return null;
  const nodes: t.Node[] = [];
  for (const item of comp.items) {
    if (item.kind === 'state' || item.kind === 'ref') nodes.push(...(item.init ? [item.init] : []));
    else if (item.kind === 'reducer') nodes.push(item.reducer, item.init);
    else if (item.kind === 'derived') nodes.push(item.init);
    else if (item.kind === 'block') nodes.push(...item.statements);
    else if (item.kind === 'function') nodes.push(item.node);
    else if (item.kind === 'effect') nodes.push(item.body, ...(item.deps ?? []));
    else if (item.kind === 'hook') nodes.push(item.call);
    else if (item.kind === 'statement') nodes.push(item.node);
    else if (item.kind === 'expose') nodes.push(item.object);
  }
  if (nodes.some((n) => bindingsUsed(n, comp).has(p.local))) return p;
  // in the markup, a style attribute takes the string as it is (`style={style}`, `{ ...base, ...style }`): any other
  // use (`cardStyle(style)`, `style.width`) wants the object
  const asAttribute = new Set<t.Node>();
  const other: t.Node[] = [];
  const isStyle = (e: t.Node): boolean => t.isIdentifier(e) && comp.refs.get(e) === p.local;
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(walk);
    const node = value as { type?: unknown; kind?: unknown; expr?: unknown };
    // Babel's node types are PascalCase; the template's own nodes and attributes are lower case
    if (typeof node.type === 'string' && /^[A-Z]/.test(node.type)) {
      other.push(value as t.Node);
      return;
    }
    if (node.kind === 'style' && node.expr && typeof node.expr === 'object') {
      const style = unwrap(node.expr as t.Expression);
      if (isStyle(style)) asAttribute.add(style);
      else if (t.isObjectExpression(style)) for (const q of style.properties) if (t.isSpreadElement(q) && isStyle(q.argument)) asAttribute.add(q.argument);
    }
    for (const v of Object.values(value)) walk(v);
  };
  walk(comp.template);
  let read = false;
  for (const n of other) {
    t.traverseFast(n, (x) => {
      if (isStyle(x) && !asAttribute.has(x)) read = true;
    });
  }
  return read ? p : null;
}

/** A render prop's type as a snippet's: `(picked: Row[], count?: number) => ReactNode` is `Snippet<[Row[], number?]>`. */
function snippetType(params: { type: t.TSType | null; optional: boolean }[], script: SvelteScript): t.TSType {
  script.typeImports.push({ source: 'svelte', name: 'Snippet' });
  const members = params.map((p) => {
    const type = script.type(p.type) ?? t.tsUnknownKeyword();
    return p.optional ? t.tsOptionalType(type) : type;
  });
  return t.tsTypeReference(t.identifier('Snippet'), members.length ? t.tsTypeParameterInstantiation([t.tsTupleType(members)]) : null);
}

/**
 * An element's attributes as the object a Slot's `child` snippet receives (`{ 'data-slot': 'button', class: …,
 * onclick: …, ...rest }`), keyed as Svelte writes them on an element; null when one has no place there (a style, a ref,
 * markup).
 */
function attrsObject(attrs: AttrNode[]): t.ObjectExpression | null {
  const out: (t.ObjectProperty | t.SpreadElement)[] = [];
  const key = (name: string): t.Identifier | t.StringLiteral => (/^[A-Za-z_$][\w$]*$/.test(name) ? t.identifier(name) : t.stringLiteral(name));
  for (const a of attrs) {
    switch (a.kind) {
      case 'static':
        out.push(t.objectProperty(key(a.name), t.stringLiteral(a.value)));
        break;
      case 'bool':
        out.push(t.objectProperty(key(a.name), t.booleanLiteral(true)));
        break;
      case 'expr':
        out.push(t.objectProperty(key(a.name), a.expr));
        break;
      case 'spread':
        out.push(t.spreadElement(a.expr));
        break;
      case 'event':
        out.push(t.objectProperty(key(`on${a.name}${a.capture ? 'capture' : ''}`), a.handler));
        break;
      default:
        return null;
    }
  }
  return t.objectExpression(out);
}

/** How many parameters a handler takes, when the component's code says (a function, a prop typed as one); else null. */
function handlerArity(handler: t.Expression, comp: ComponentIR): number | null {
  if (t.isFunction(handler)) return handler.params.length;
  if (!t.isIdentifier(handler)) return null;
  const name = comp.refs.get(handler) ?? handler.name;
  const prop = comp.props.find((p) => p.local === name);
  const declared = prop ? (comp.declared.get(prop.key)?.type ?? prop.type) : null;
  if (declared && t.isTSFunctionType(declared)) return declared.parameters.length;
  for (const item of comp.items) {
    if (item.kind === 'function' && item.name === name) return item.node.params.length;
    if (item.kind === 'derived' && item.names.length === 1 && item.names[0] === name && t.isFunction(unwrap(item.init))) return handlerArity(unwrap(item.init), comp);
  }
  return null;
}

/** The snippet prop a component rendering Radix's Slot takes the element in (bits-ui's name for it). */
const SLOT_CHILD = 'child';

/** Whether a component renders a Radix Slot (ir/as-child) and can take the `child` snippet prop for it. */
function slotChildProp(comp: ComponentIR): boolean {
  if (!asChildElements(comp).length) return false;
  if (comp.props.some((p) => p.key === SLOT_CHILD || p.local === SLOT_CHILD) || comp.declared.has(SLOT_CHILD) || comp.bindings.has(SLOT_CHILD)) return false;
  return comp.propsStyle === 'destructured' || (comp.propsStyle === 'object' && !!comp.propsObject);
}

/** `Snippet<[{ props: Record<string, unknown> }]>`: the snippet receives the attributes to spread on its element. */
function slotChildType(): t.TSType {
  const props = t.tsPropertySignature(t.identifier('props'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()]))));
  return t.tsTypeReference(t.identifier('Snippet'), t.tsTypeParameterInstantiation([t.tsTupleType([t.tsTypeLiteral([props])])]));
}

/** The `$props()` declaration and the Props type, Svelte-style (`class` and lower-case DOM events). */
function propsDeclaration(comp: ComponentIR, script: SvelteScript, restChildren = false, styleAttr: string | null = null): t.Statement[] {
  const members: t.TSPropertySignature[] = [];
  const add = (key: string, type: t.TSType | null, optional: boolean): void => {
    const sig = t.tsPropertySignature(/^[A-Za-z_$][\w$]*$/.test(key) ? t.identifier(key) : t.stringLiteral(key), t.tsTypeAnnotation(type ?? t.tsUnknownKeyword()));
    sig.optional = optional;
    members.push(sig);
  };
  const outKey = (key: string): string => (key === 'className' ? 'class' : isDomEventProp(key) ? key.toLowerCase() : key);
  const kinds = new Map(comp.props.map((p) => [p.key, p.kind]));
  // `ComponentProps<'input'>`: the tag's own attributes (Svelte's SvelteHTMLElements['input']), whatever the tag
  const byTag = !!comp.extendsHtml && !comp.extendsHtml.anyElement && /^(ComponentProps\w*|DetailedHTMLProps)$/.test(comp.extendsHtml.react);
  // the rest lands on the element it is spread onto (`ComponentProps<'div'>` spread on a <kbd>): Svelte types each
  // element's attributes, handlers included, so they are that element's
  const spreadTag = byTag ? restElementTag(comp) : null;
  // (an SVG tag's element is the DOM's SVG one: `SVGProps<SVGSVGElement>` is SVGAttributes<SVGSVGElement>)
  const elementParam = (html: NonNullable<ComponentIR['extendsHtml']>): t.TSType =>
    byTag ? t.tsLiteralType(t.stringLiteral(spreadTag ?? html.element)) : !html.anyElement && SVG_TAGS.has(html.element) ? domElementType(html.element) : t.tsTypeReference(t.identifier(html.anyElement ? 'HTMLElement' : `HTML${elementTypeName(html.element)}Element`));
  const htmlType = comp.extendsHtml ? mapReactTypes(t.tsTypeReference(t.tsQualifiedName(t.identifier('React'), t.identifier(byTag ? 'ComponentProps' : comp.extendsHtml.react)), comp.extendsHtml.element ? t.tsTypeParameterInstantiation([elementParam(comp.extendsHtml)]) : null), 'svelte', new Set(), script.typeImports) : null;
  const seen = new Set<string>();
  for (const [key, m] of comp.declared) {
    if (key === 'ref' || key === 'key') continue;
    seen.add(key);
    if (key === 'children' && textChildren(comp)) {
      // children React types as text: a prop holding the text, as the parent passes it
      add('children', script.type(m.type), m.optional);
      continue;
    }
    if (key === 'children') {
      // children as a render function (`(close) => ReactNode`) is a snippet taking its values
      const render = renderSignature(m.type);
      script.typeImports.push({ source: 'svelte', name: 'Snippet' });
      add('children', render ? snippetType(render, script) : t.tsTypeReference(t.identifier('Snippet')), render ? m.optional : true);
      continue;
    }
    const render = renderSignature(m.type);
    const type = render
      ? snippetType(render, script)
      : kinds.get(key) === 'node' && !m.type
        ? (script.typeImports.push({ source: 'svelte', name: 'Snippet' }), t.tsUnionType([t.tsTypeReference(t.identifier('Snippet')), t.tsStringKeyword(), t.tsNumberKeyword()]))
        : script.type(m.type);
    // a style object arrives as the string its parent's toStyleString made
    add(outKey(key), key === 'style' && isStyleObjectType(type) ? t.tsStringKeyword() : type, m.optional);
  }
  // the members the interface's own `extends` give (`extends Omit<CpuCanvasProps, 'layers'>`): the Props type keeps
  // them through the heritage it intersects, typed as written there
  let inheritedKeys: Map<string, t.TSType> | null = null;
  const heritageOf = (key: string): t.TSType | null => {
    if (!inheritedKeys) {
      inheritedKeys = new Map();
      for (const h of comp.propsHeritage) {
        const printed = script.type(h);
        if (!printed) continue;
        for (const k of script.ctx.types.members(h, script.ctx.sourceFile)?.keys() ?? []) if (!inheritedKeys.has(k)) inheritedKeys.set(k, printed);
      }
    }
    return inheritedKeys.get(key) ?? null;
  };
  const fromHeritage = (key: string): boolean => heritageOf(key) !== null;
  for (const p of comp.props) {
    if (seen.has(p.key) || p.key === 'ref' || p.key === 'key') continue;
    if (htmlType && p.inherited) continue;
    // (children stay a snippet here: the heritage types them as React's node)
    if (p.inherited && p.key !== 'children' && outKey(p.key) === p.key && fromHeritage(p.key)) continue;
    if (p.key === 'children') {
      script.typeImports.push({ source: 'svelte', name: 'Snippet' });
      add('children', t.tsTypeReference(t.identifier('Snippet')), true);
    } else if (p.key === 'style') add('style', t.tsStringKeyword(), true);
    else {
      // a handler the heritage declares under React's name (`onChange?: (id, tier, index) => void`) arrives under
      // Svelte's lower-case one, typed as the heritage types it: `onchange?: BuildTierCardProps['onChange']`
      const inherited = p.inherited && outKey(p.key) !== p.key && isDomEventProp(p.key) ? heritageOf(p.key) : null;
      add(outKey(p.key), inherited ? t.tsIndexedAccessType(t.cloneNode(inherited, true), t.tsLiteralType(t.stringLiteral(p.key))) : inheritedAttrType(p.key, p.defaultValue), true);
    }
  }
  // Radix's Slot (ir/as-child): the caller passes the element to merge onto as the `child` snippet, given the attributes
  if (slotChildProp(comp)) {
    script.typeImports.push({ source: 'svelte', name: 'Snippet' });
    add(SLOT_CHILD, slotChildType(), true);
  }
  // props read off the object (`props.className` reads `props.class`): the heritage's React-named members arrive under
  // Svelte's names, typed as the heritage types them (`class?: EditorSliderProps['className']`)
  if (comp.propsStyle === 'object' && comp.propsObject) {
    const named = new Set(members.map((m) => (t.isIdentifier(m.key) ? m.key.name : t.isStringLiteral(m.key) ? m.key.value : '')));
    for (const h of comp.propsHeritage) {
      for (const k of script.ctx.types.members(h, script.ctx.sourceFile)?.keys() ?? []) {
        const out = outKey(k);
        const holder = heritageOf(k);
        if (out === k || named.has(out) || !holder || (k !== 'className' && !isDomEventProp(k))) continue;
        named.add(out);
        add(out, t.tsIndexedAccessType(t.cloneNode(holder, true), t.tsLiteralType(t.stringLiteral(k))), true);
      }
    }
  }
  const forward = script.forward;
  if (forward) add('ref', orNull(forward.type), true);
  // (`ComponentProps<T>`: whatever the tag that is given takes)
  const ofAnyTag = comp.extendsHtml?.anyTag ? [t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsAnyKeyword()]))] : [];
  const heritage = comp.propsHeritage.map((h) => script.type(h) ?? t.tsUnknownKeyword());
  const parts = [...(htmlType ? [htmlType] : []), ...ofAnyTag, ...heritage, t.tsTypeLiteral(members)];
  const statements: t.Statement[] = [t.tsTypeAliasDeclaration(t.identifier('Props'), null, parts.length > 1 ? t.tsIntersectionType(parts) : (parts[0] ?? t.tsTypeLiteral([])))];
  const propsCall = t.callExpression(t.identifier('$props'), []);
  if (comp.propsStyle === 'object' && comp.propsObject) {
    const id = t.identifier(comp.propsObject);
    id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Props')));
    statements.push(t.variableDeclaration('let', [t.variableDeclarator(id, propsCall)]));
    script.propRenames.set('className', 'class');
    for (const p of comp.props) if (isDomEventProp(p.key)) script.propRenames.set(p.key, p.key.toLowerCase());
    for (const [key] of comp.declared) if (isDomEventProp(key)) script.propRenames.set(key, key.toLowerCase());
    return statements;
  }
  if (comp.propsStyle !== 'destructured' && !forward) return statements;
  const props: (t.ObjectProperty | t.RestElement)[] = [];
  const text = textChildren(comp);
  for (const p of comp.props) {
    if (p.key === 'ref' || p.key === 'key') continue;
    // left in the rest, which forwards it (see restForwardedChildren)
    if (restChildren && p.key === 'children' && p.inherited) continue;
    const key = outKey(p.key);
    const keyNode = /^[A-Za-z_$][\w$]*$/.test(key) ? t.identifier(key) : t.stringLiteral(key);
    // the style string arrives under its own name; the component's own name holds it as an object (styleObjectProp)
    const local = styleAttr && p.kind === 'style' ? styleAttr : p.local;
    // a snippet's default is markup (the slot's fallback); text children default as any prop does
    const defaulted = !!p.defaultValue && (p.kind !== 'children' || text);
    const value = defaulted && p.defaultValue ? t.assignmentPattern(t.identifier(local), t.cloneNode(p.defaultValue, true)) : t.identifier(local);
    props.push(t.objectProperty(keyNode, value, false, t.isIdentifier(keyNode) && keyNode.name === local && !defaulted));
  }
  if (forward) {
    props.push(t.objectProperty(t.identifier('ref'), t.assignmentPattern(t.identifier(forward.local), t.callExpression(t.identifier('$bindable'), [t.nullLiteral()])), false, forward.local === 'ref'));
  }
  if (slotChildProp(comp)) props.push(t.objectProperty(t.identifier(SLOT_CHILD), t.identifier(SLOT_CHILD), false, true));
  if (comp.rest) {
    props.push(t.restElement(t.identifier(comp.rest)));
    // `rest.className` reads the rest's `class`
    script.propRenames.set('className', 'class');
  }
  const pattern = t.objectPattern(props);
  pattern.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Props')));
  statements.push(t.variableDeclaration('let', [t.variableDeclarator(pattern, propsCall)]));
  return statements;
}

/**
 * The element a parent's ref reaches, bound to a `ref = $bindable()` prop: the one `ref={ref}` forwards to, or the
 * element ref a handle hands over (`() => inputRef.current!`, then `inputRef` is the prop's own name).
 */
function forwardOf(comp: ComponentIR, script: SvelteScript): { local: string; type: t.TSType } | null {
  const handed = comp.items.find((i): i is Extract<ScriptItem, { kind: 'forward' }> => i.kind === 'forward');
  if (handed) {
    const b = comp.bindings.get(handed.ref);
    const item = comp.items.find((i): i is Extract<ScriptItem, { kind: 'ref' }> => i.kind === 'ref' && i.name === handed.ref);
    if (b?.refKind !== 'dom' || b.escapes || !item) {
      script.warn('imperative-handle', `The handle is ${handed.ref}.current, which is not an element ref the markup binds: not exposed.`, 'error');
      return null;
    }
    return { local: handed.ref, type: script.type(item.type) ?? t.tsTypeReference(t.identifier('HTMLElement')) };
  }
  const el = forwardedElement(comp);
  if (!comp.forwardRef || el?.node.component || comp.propsStyle !== 'destructured') return null;
  if (el) return { local: comp.forwardRef, type: tagElementType(el.node.tag) };
  // a handle is reached through the component's exports (bind:this); a ref put nowhere stays bindable and empty, as
  // React leaves the parent's ref empty
  if (comp.items.some((i) => i.kind === 'expose' || i.kind === 'handle')) return null;
  return { local: comp.forwardRef, type: t.tsTypeReference(t.identifier(comp.extendsHtml && !comp.extendsHtml.anyElement ? `HTML${elementTypeName(comp.extendsHtml.element)}Element` : 'HTMLElement')) };
}

/** The DOM's type for an element of a tag (`HTMLDivElement`), as lib.dom names it. */
function domElementType(tag: string): t.TSType {
  const named: Record<string, string> = {
    div: 'HTMLDivElement', span: 'HTMLSpanElement', button: 'HTMLButtonElement', input: 'HTMLInputElement', canvas: 'HTMLCanvasElement',
    img: 'HTMLImageElement', a: 'HTMLAnchorElement', ul: 'HTMLUListElement', ol: 'HTMLOListElement', li: 'HTMLLIElement', p: 'HTMLParagraphElement',
    textarea: 'HTMLTextAreaElement', select: 'HTMLSelectElement', label: 'HTMLLabelElement', form: 'HTMLFormElement', video: 'HTMLVideoElement',
    audio: 'HTMLAudioElement', iframe: 'HTMLIFrameElement', svg: 'SVGSVGElement', g: 'SVGGElement', path: 'SVGPathElement',
    circle: 'SVGCircleElement', rect: 'SVGRectElement',
  };
  const name = named[tag];
  if (name) return t.tsTypeReference(t.identifier(name));
  const map = SVG_TAGS.has(tag) ? 'SVGElementTagNameMap' : /^[a-z][a-z0-9]*$/.test(tag) ? 'HTMLElementTagNameMap' : null;
  return map ? t.tsIndexedAccessType(t.tsTypeReference(t.identifier(map)), t.tsLiteralType(t.stringLiteral(tag))) : t.tsTypeReference(t.identifier('HTMLElement'));
}

/**
 * The parameter of an attachment on an element. svelte/elements types attachments (`[key: symbol]: Attachment<T>`) on
 * HTML attributes only, so on an SVG element the node has no type from context: it is named there.
 */
function attachParam(tag: string): string {
  return SVG_TAGS.has(tag) ? `node: ${printInline(domElementType(tag))}` : 'node';
}

/** Events whose handler svelte/elements types for any Element, not for the element it is on. */
const UNTYPED_ELEMENT_EVENTS = new Set(['load', 'error']);

/**
 * React types an `onLoad` / `onError` handler's `currentTarget` as its element (`ReactEventHandler<HTMLImageElement>`);
 * svelte/elements says only `Element`. An inline handler's `e.currentTarget` is cast to the element it is on: a narrow
 * cast that states what React's types knew. A handler under a name is given the event so.
 */
function currentTargetIs(tag: string, comp: ComponentIR): (handler: t.Expression) => t.Expression {
  return (handler) => {
    const fn = unwrap(handler);
    if (t.isIdentifier(fn)) {
      const made = comp.items.find((item) => item.kind === 'function' && item.name === fn.name);
      if (made?.kind === 'function' && !made.node.params.length) return handler;
      const event = t.tsAsExpression(t.identifier('event'), t.tsIntersectionType([t.tsTypeReference(t.identifier('Event')), t.tsTypeLiteral([t.tsPropertySignature(t.identifier('currentTarget'), t.tsTypeAnnotation(domElementType(tag)))])]));
      return t.arrowFunctionExpression([t.identifier('event')], made ? t.callExpression(fn, [event]) : t.optionalCallExpression(fn, [event], true));
    }
    if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) || !t.isIdentifier(fn.params[0])) return handler;
    const name = fn.params[0].name;
    return transform(t.cloneNode(fn, true), (n, parent) => {
      if (!t.isMemberExpression(n) || n.computed || !t.isIdentifier(n.object, { name }) || !t.isIdentifier(n.property, { name: 'currentTarget' })) return null;
      // `e.currentTarget.x = ...` stays a member of the cast value; the cast is never an assignment target itself
      if ((t.isAssignmentExpression(parent) && parent.left === n) || t.isTSAsExpression(parent)) return null;
      return t.tsAsExpression(n, domElementType(tag));
    }) as t.Expression;
  };
}

function elementTypeName(tag: string): string {
  const map: Record<string, string> = { a: 'Anchor', img: 'Image', p: 'Paragraph', textarea: 'TextArea', ul: 'UList', ol: 'OList', li: 'LI', svg: '', h1: 'Heading', h2: 'Heading', h3: 'Heading' };
  if (tag in map) return map[tag] ?? '';
  return tag.charAt(0).toUpperCase() + tag.slice(1);
}

/** A custom hook as a rune function in a .svelte.ts module: reactive results are returned through getters. */
function emitHook(hook: HookIR, script: SvelteScript): t.Statement {
  const items = script.items();
  const cut = cutLeftoverJsx(items);
  const params = hook.params.filter((p): p is t.FunctionParameter => !t.isTSParameterProperty(p)).map((p) => script.r(mapReactTypes(t.cloneNode(p, true), 'svelte', script.facts.reactNames, script.typeImports)) as t.FunctionParameter);
  const body: t.Statement[] = [...items];
  if (hook.returns) body.push(t.returnStatement(runeReturn(hook, script, hook.returns)));
  if (cutLeftoverJsx(body) + cut) script.warn('jsx-in-script', `${hook.name} returns or builds elements, which have no form outside a template.`, 'error');
  const fn = t.functionDeclaration(t.identifier(hook.name), params, t.blockStatement(body));
  if (hook.typeParams) fn.typeParameters = mapReactTypes(t.cloneNode(hook.typeParams, true), 'svelte', script.facts.reactNames, script.typeImports);
  return hook.exported ? t.exportNamedDeclaration(fn) : fn;
}

/**
 * A live argument (a hook parameter read through its getter, `size()`) read more than once in one getter is read once
 * into a local first: one read per evaluation, as React's one value per render, and TypeScript narrows the local
 * (`urls && urls.length ? [...urls] : []`, where `urls() && urls().length` narrows nothing). Replaces the calls in
 * `value` and returns the declarations to put before it.
 */
function readOnce(hook: HookIR, script: SvelteScript, value: t.Expression): t.Statement[] {
  const params = new Set(hook.params.flatMap((p) => (t.isIdentifier(p) ? [p.name] : [])));
  const calls = new Map<string, Set<t.Node>>();
  t.traverse(value, (n, ancestors) => {
    if (!t.isCallExpression(n) || !t.isIdentifier(n.callee) || n.arguments.length || !params.has(n.callee.name)) return;
    // a nested function may run later, or more than once: its reads stay its own
    if (ancestors.some(({ node }) => t.isFunction(node))) return;
    const set = calls.get(n.callee.name) ?? new Set<t.Node>();
    set.add(n);
    calls.set(n.callee.name, set);
  });
  const out: t.Statement[] = [];
  const locals = new Map<t.Node, string>();
  for (const [name, set] of calls) {
    if (set.size < 2) continue;
    const local = script.alloc.alloc(`${name}Value`);
    out.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), t.callExpression(t.identifier(name), []))]));
    for (const call of set) locals.set(call, local);
  }
  if (locals.size) transform(value, (n) => (locals.has(n) ? t.identifier(locals.get(n) ?? '') : null));
  return out;
}

function runeReturn(hook: HookIR, script: SvelteScript, ret: t.Expression): t.Expression {
  const getter = (key: string | number, value: t.Expression): t.ObjectMethod =>
    t.objectMethod('get', typeof key === 'number' ? t.numericLiteral(key) : t.identifier(key), [], t.blockStatement([...readOnce(hook, script, value), t.returnStatement(value)]));
  const r = unwrap(ret);
  const members = hook.returnShape.members;
  if (t.isObjectExpression(r)) {
    r.properties = r.properties.map((p) => {
      if (!t.isObjectProperty(p) || !t.isIdentifier(p.key) || !t.isExpression(p.value)) return p;
      const member = members.find((m) => m.name === (p.key as t.Identifier).name);
      const value = script.r(p.value);
      return member?.reactive ? getter(p.key.name, value) : t.objectProperty(t.identifier(p.key.name), value, false, t.isIdentifier(value) && value.name === p.key.name);
    });
    return r;
  }
  if (t.isArrayExpression(r)) {
    if (!members.some((m) => m.reactive)) return asTuple(script.r(r));
    // an array cannot carry getters: return an indexed object, read as result[0], result[1]
    return t.objectExpression(r.elements.map((el, i) => (el && t.isExpression(el) ? (members[i]?.reactive ? getter(i, script.r(el)) : t.objectProperty(t.numericLiteral(i), script.r(el))) : t.objectProperty(t.numericLiteral(i), t.identifier('undefined')))));
  }
  // React's array or object, held in a name by the time it is returned (a pass kept the returned literal as a derived
  // value, `const v = $derived.by(() => [x, set] as const)`): the callers read it as lowering's return shape says
  // (`result[0]`, `result.name`), so each member is a getter that reads the name, never `{ value }`
  if ((hook.returnShape.kind === 'array' || hook.returnShape.kind === 'object') && members.length && t.isIdentifier(r)) {
    const held = script.r(r);
    return t.objectExpression(
      members.map((m, i) => {
        const key = hook.returnShape.kind === 'array' ? i : m.name;
        const read = typeof key === 'number' ? t.memberExpression(t.cloneNode(held, true), t.numericLiteral(key), true) : t.memberExpression(t.cloneNode(held, true), t.identifier(key));
        return t.objectMethod('get', typeof key === 'number' ? t.numericLiteral(key) : t.identifier(key), [], t.blockStatement([t.returnStatement(read)]));
      }),
    );
  }
  const member = members[0];
  // a context the hook checked is there: returned as React's types see it after the check
  const read = guardedContext(hook, r) && t.isIdentifier(r) ? t.tsAsExpression(t.identifier(r.name), t.tsTypeReference(t.identifier('NonNullable'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(r.name))]))) : script.r(r);
  return member?.reactive ? t.objectExpression([getter('value', read)]) : read;
}

const NL = String.fromCharCode(10);


/**
 * Emits one lowered module as Svelte files. A file with components becomes one main component holding the file's own
 * code (types, constants, rune hooks, canvas loops) in `<script module>` and its stylesheet in `<style>`; small private
 * components become snippets; only components that must stand alone get a file beside it.
 */
export function emitSvelte(mod: ModuleIR, layout: ModuleLayout, ctx: WebContext): EmittedFile[] {
  // Radix parts claimed by ir/radix become bits-ui's (see ./radix)
  prepareSvelteRadix(mod, ctx);
  // `motionElements[Component]` over a table of motion elements keyed by their tags: a motion element of that tag
  resolveMotionTables(mod);
  // `{...selected}` of a table of Framer props on a motion element: those props written on it
  resolveMotionSpreads(mod);
  for (const [alias, name] of mod.aliases) {
    if (!mod.exportedNames.has(alias) || !layout.components.has(alias)) continue;
    ctx.diagnostics.push({ code: 'component-alias', severity: 'info', message: `${alias} is another name for ${name}: a component file exports only its component, so ${alias} is ${name}'s file, imported under that name.`, file: ctx.sourceRel, target: ctx.target });
  }
  const facts = moduleFacts(mod);
  // contexts: reads and providers linked to their declarations, each declaration a typed Svelte context (see shared/context)
  linkContexts(mod, ctx);
  keepProvidersFiled(mod, layout, ctx.target);
  const contexts = contextModuleBody(mod, 'svelte');
  mod.moduleBody = contexts.body;
  const contextImports = new ImportSet();
  for (const name of contexts.imports.values) contextImports.named('svelte', name);
  const taken = new Set([...mod.moduleJsx.moduleNames, ...mod.components.map((c) => c.name), ...mod.hooks.map((h) => h.name)]);
  // React's element test is Svelte's (an element value is a snippet, a function); other React runtime values are reported
  const rv = reactValues(mod);
  for (const fn of [...mod.components, ...mod.hooks]) {
    avoidRuneNames(fn, taken);
    replaceElementTests(fn, rv, (arg) => t.binaryExpression('===', t.unaryExpression('typeof', arg), t.stringLiteral('function')));
    reportReactRuntime(fn, rv, ctx);
  }
  // the module's render helpers declared as snippets (ir/helper-snippets) test elements the same way
  const helperDefs = mod.snippetHelpers?.defs ?? [];
  if (helperDefs.length) replaceElementTests(snippetHelperHolder(mod), rv, (arg) => t.binaryExpression('===', t.unaryExpression('typeof', arg), t.stringLiteral('function')));
  reportMotionValues(mod, ctx);
  reportMotionTemplates(mod, ctx);
  for (const c of mod.components) reportChildrenText(c, ctx);
  const files: EmittedFile[] = [];
  const moduleTypeImports: TypeImport[] = [];
  // elements module code builds, held as data: the code written with records, the sites a file of snippets of their own
  const dataPlan = moduleDataFor(mod, layout, ctx, facts);
  if (dataPlan) files.push(dataPlan.file);
  // `Pick<HtmlProps, 'className'>`: Svelte's attribute types name it `class` (see html-keys.ts)
  const moduleStatements = transformModuleBody(mod.moduleBody, ctx, facts, moduleTypeImports).map((s) => svelteHtmlKeys(s, ctx));
  // the helper the context declarations call, written once, above them
  if (contexts.imports.helper) moduleStatements.unshift(...svelteContextHelper());
  // snippets take their props as they are given: only the components that stay components
  svelteProps(moduleStatements, mod.components.filter((c) => !layout.inlined.has(c.name)));
  // every name the module body declares, its types too (Babel lists no binding for an interface or a type alias):
  // a component file of the module that reads one imports it from the main file, which exports it
  const moduleLocal = new Set(mod.moduleBody.flatMap((s) => {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    return t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl) || t.isTSEnumDeclaration(decl) ? [decl.id.name] : Object.keys(t.getOuterBindingIdentifiers(s));
  }));
  const importedLocals = mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name));
  const mutableModuleNames = moduleLets(mod.moduleBody);
  // interfaces and type aliases of the file: imported with `import type`
  const moduleTypes = new Set<string>();
  for (const s of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl)) moduleTypes.add(decl.id.name);
  }
  for (const s of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (decl && !t.isTSInterfaceDeclaration(decl) && !t.isTSTypeAliasDeclaration(decl)) for (const n of Object.keys(t.getOuterBindingIdentifiers(decl))) moduleTypes.delete(n);
  }
  // the render helpers declared as snippets of the main file: another component file of the module imports them
  for (const def of helperDefs) moduleLocal.add(def.name);
  const writtenModuleNames = new Set<string>();
  for (const s of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl) || t.isTSEnumDeclaration(decl)) moduleLocal.add(decl.id.name);
  }
  const addTypeImports = (set: ImportSet, list: TypeImport[]): void => {
    for (const ti of list) set.type(ti.source, ti.name);
  };
  const svelteImport = (set: ImportSet, apis: Iterable<[SvelteApi, string]>): void => {
    for (const [api, local] of apis) set.named('svelte', api, local);
  };
  const hookStatements = (exportNames: Set<string>): { statements: t.Statement[]; apis: [SvelteApi, string][]; typeImports: TypeImport[]; imports: ImportSet[] } => {
    const statements: t.Statement[] = [];
    const apis: [SvelteApi, string][] = [];
    const typeImports: TypeImport[] = [];
    const imports: ImportSet[] = [contextImports];
    // the counter hooks' ids are taken from (`$props.id()` is a component's alone)
    const idCounter = moduleLocal.has('nextId') ? 'morphNextId' : 'nextId';
    let countsIds = false;
    for (const hook of mod.hooks) {
      const alloc = new NameAllocator([...hook.bindings.keys(), ...moduleLocal, ...importedLocals, ...mod.hooks.map((h) => h.name)]);
      const script = new SvelteScript(hook, alloc, ctx, facts);
      const stmt = rewriteImportTypes(emitHook(hook, script), ctx);
      if (script.idCounter) {
        countsIds = true;
        if (idCounter !== 'nextId') t.traverseFast(stmt, (n) => { if (t.isUpdateExpression(n) && t.isIdentifier(n.argument, { name: 'nextId' })) n.argument = t.identifier(idCounter); });
      }
      statements.push(exportNames.has(hook.name) && !t.isExportNamedDeclaration(stmt) ? t.exportNamedDeclaration(stmt as t.Declaration) : stmt);
      for (const pair of script.svelte) apis.push(pair);
      typeImports.push(...script.typeImports);
      imports.push(script.imports);
    }
    if (countsIds) statements.unshift(t.variableDeclaration('let', [t.variableDeclarator(t.identifier(idCounter), t.numericLiteral(0))]));
    return { statements, apis, typeImports, imports };
  };

  if (layout.kind === 'module') {
    const hooks = hookStatements(new Set());
    const outPath = layout.modulePath;
    const set = new ImportSet();
    for (const decl of mod.imports) addOriginalImport(decl, set, outPath, ctx);
    for (const s of hooks.imports) for (const d of s.declarations()) addDeclarationTo(set, d);
    svelteImport(set, hooks.apis);
    addTypeImports(set, [...moduleTypeImports, ...hooks.typeImports]);
    const reexports = mod.reexports.flatMap((r) => rewriteReexport(r, outPath, ctx));
    const body = [...moduleStatements, ...hooks.statements, ...reexports];
    const used = namesIn(body);
    for (const ti of [...moduleTypeImports, ...hooks.typeImports]) used.add(ti.name);
    files.push({ path: outPath, contents: printProgram([...set.declarations(used), ...body]), kind: 'module' });
    return files;
  }

  const inlineComps = new Map(mod.components.filter((c) => layout.inlined.has(c.name)).map((c) => [c.name, c]));
  // when each motion element's exit plays: where it sits, in its component and in the components that render that one
  const exits = exitPlacements(mod);
  // when the initial animations AnimatePresence initial={false} holds back play, worked out the same way
  const enters = enterPlacements(mod);
  // a component another file declares, which may animate in: a local import whose module holds such an element
  const animatesIn = (tag: string): boolean => {
    const decl = mod.imports.find((d) => d.specifiers.some((s) => s.local.name === tag));
    const file = decl ? resolveLocal(ctx.sourceFile, decl.source.value, ctx.project) : null;
    if (!file) return false;
    const other = ctx.moduleOf?.(file) ?? null;
    return !other || other.reexports.length > 0 || moduleAnimatesIn(other);
  };
  const unfollowed = (presence: Extract<TNode, { type: 'presence' }>): string[] => unfollowedEnters(presence, mod, animatesIn);
  /** names the other component files read from the main file, which it therefore exports */
  const fromMain = new Set<string>(layout.defaultValue ? [layout.defaultValue] : []);

  /** the components whose own markup has their tag in it: Svelte knows a file's component by an import alone */
  const drawsItself = new Set<string>();
  for (const comp of mod.components) forEachElement(comp, (el) => void (el.tag === comp.name && drawsItself.add(comp.name)));
  const importsFor = (outPath: string, used: Set<string>, self: string, isMain: boolean): ImportSet => {
    const set = new ImportSet();
    for (const decl of mod.imports) addOriginalImport(decl, set, outPath, ctx);
    for (const [name, file] of layout.components) if (used.has(name) && (name !== self || drawsItself.has(name))) set.defaultImport(importPath(outPath, file), name);
    if (isMain) {
      if (used.has(self) && !layout.components.has(self)) set.defaultImport(importPath(outPath, outPath), self);
      return set;
    }
    const main = importPath(outPath, layout.modulePath);
    for (const name of moduleLocal) {
      if (!used.has(name)) continue;
      fromMain.add(name);
      if (moduleTypes.has(name)) set.type(main, name);
      else set.named(main, name);
    }
    for (const name of writtenModuleNames) {
      const setterName = `set${name.charAt(0).toUpperCase()}${name.slice(1)}`;
      if (!used.has(setterName)) continue;
      fromMain.add(setterName);
      set.named(main, setterName);
    }
    for (const h of mod.hooks) {
      if (!used.has(h.name)) continue;
      fromMain.add(h.name);
      set.named(main, h.name);
    }
    return set;
  };

  /** The main file's module script: the file's own code, exporting what the other component files read. */
  const mainModuleScript = (outPath: string): { statements: t.Statement[]; apis: [SvelteApi, string][]; typeImports: TypeImport[]; imports: ImportSet[] } => {
    const listed = new Set<string>();
    for (const s of moduleStatements) {
      if (t.isExportNamedDeclaration(s) && !s.declaration && !s.source) for (const sp of s.specifiers) if (t.isExportSpecifier(sp)) listed.add(sp.local.name);
    }
    const statements: t.Statement[] = [];
    for (const s of moduleStatements) {
      // a component file's default export is the component: a plain default value is exported by name instead
      if (t.isExportDefaultDeclaration(s)) {
        if (t.isIdentifier(s.declaration)) continue;
        if (t.isExpression(s.declaration) && layout.defaultValue) {
          statements.push(t.exportNamedDeclaration(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(layout.defaultValue), s.declaration)])));
          continue;
        }
      }
      // an interface or type alias binds no value, so Babel lists no names for it: its own name, for the type imports
      const names = t.isTSInterfaceDeclaration(s) || t.isTSTypeAliasDeclaration(s) || t.isTSEnumDeclaration(s) ? [s.id.name] : Object.keys(t.getOuterBindingIdentifiers(s));
      const exported = t.isExportNamedDeclaration(s) || names.some((n) => listed.has(n));
      statements.push(!exported && names.some((n) => fromMain.has(n)) ? exportIfLocal(s) : s);
    }
    const hooks = hookStatements(fromMain);
    statements.push(...hooks.statements, ...moduleSetters(writtenModuleNames), ...mod.reexports.flatMap((r) => rewriteReexport(r, outPath, ctx)));
    return { statements, apis: hooks.apis, typeImports: hooks.typeImports, imports: hooks.imports };
  };

  /**
   * The module's markup values (ModuleIR.markupValues) as snippets of a file of their own, `<Main>Markup.svelte`, with
   * only a module script that exports them (Svelte 5.5.0 or later): the main file's module script imports them, so its data holds
   * them from the start. In the main file itself a snippet would come after the module code that reads it.
   */
  const markupValuesFile = (comp: ComponentIR): EmittedFile | null => {
    const path = layout.modulePath.replace(/\.svelte$/, 'Markup.svelte');
    const alloc = new NameAllocator([...moduleLocal, ...importedLocals, ...mod.components.map((c) => c.name)]);
    const script = new SvelteScript(comp, alloc, ctx, facts);
    const template = new SvelteTemplate(comp, script, facts, null, { comps: new Map(), snippets: new Set(), used: new Set() });
    const values = mod.markupValues ?? [];
    const markup = values.map((v) => template.markupValue(v.name, v.template)).join(`${NL}${NL}`);
    const names = markupNames(markup, 'svelte');
    // a snippet that reads the file's own names, or needs a helper of its own, stays reported
    const local = [...names].filter((n) => moduleLocal.has(n));
    if (local.length || script.helpers.size) {
      ctx.diagnostics.push({ code: 'module-jsx', severity: 'error', message: `The markup the file's data holds (${values.map((v) => v.name).join(', ')}) reads ${local.length ? `the file's own ${local.join(', ')}` : 'a helper of the component'}: as snippets of their own file they cannot, so it is not converted.`, file: ctx.sourceRel, target: 'svelte' });
      return null;
    }
    const imports = new ImportSet();
    for (const decl of mod.imports) addOriginalImport(decl, imports, path, ctx);
    for (const [name, file] of layout.components) if (names.has(name)) imports.defaultImport(importPath(path, file), name);
    for (const d of script.imports.declarations()) addDeclarationTo(imports, d);
    svelteImport(imports, script.svelte);
    addTypeImports(imports, script.typeImports);
    const head = [...imports.declarations(names), t.exportNamedDeclaration(null, values.map((v) => t.exportSpecifier(t.identifier(v.name), t.identifier(v.name))))];
    ctx.diagnostics.push({ code: 'svelte-version', severity: 'info', message: `${path} exports snippets from its module script (the markup the file's data holds), which needs Svelte 5.5.0 or later.`, file: ctx.sourceRel, target: 'svelte' });
    return { path, contents: `<script module lang="ts">${NL}${printProgram(head)}${NL}</script>${NL}${NL}${markup}${NL}`, kind: 'component' };
  };

  const emitComponent = (source: ComponentIR, outPath: string, isMain: boolean): EmittedFile => {
    const comp = waitsWhileRendering(source) ? asyncShell(source) : source;
    const alloc = new NameAllocator([...comp.bindings.keys(), ...moduleLocal, ...importedLocals, ...mod.components.map((c) => c.name), ...mod.hooks.map((h) => h.name), 'motionAction', 'motionEnter', 'motionExit', 'toPx', 'toStyleString', 'toStyleObject', 'UNITLESS']);
    const script = new SvelteScript(comp, alloc, ctx, facts);
    const forwarded = restForwardedChildren(comp, ctx);
    const styleProp = styleObjectProp(comp);
    const styleAttr = styleProp ? alloc.alloc('styleAttribute') : null;
    script.forward = forwardOf(comp, script);
    script.childOf = (tag) => childComponent(mod, tag, ctx);
    script.childOfAny = (parent, tag) => {
      const own = parent.file === ctx.sourceFile ? mod : (ctx.moduleOf?.(parent.file) ?? null);
      return own ? childComponent(own, tag, { ...ctx, sourceFile: parent.file }) : null;
    };
    for (const w of propWrites(comp)) {
      script.warn('prop-write', `${comp.name} assigns to its prop "${w.name}", which React recomputes on every render; Svelte runs that code once, so a later value from the parent is used as passed, without it. Compute a new name from the prop instead (\`const shown = $derived(typeof ${w.name} === 'string' ? … : ${w.name})\`).`, 'warning', w.line);
    }
    const props = propsDeclaration(comp, script, !!forwarded, styleAttr);
    if (styleProp && styleAttr) {
      script.helpers.add('toStyleObject');
      props.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(styleProp.local), t.callExpression(t.identifier('$derived'), [t.callExpression(t.identifier('toStyleObject'), [t.identifier(styleAttr)])]))]));
    }
    script.markup = new MarkupData(mod, comp, ctx, (n) => !alloc.has(n), (n) => alloc.reserve(n));
    const items = script.items();
    if (cutLeftoverJsx(items)) script.warn('jsx-in-script', `${comp.name} builds elements in script code, which have no form outside a template.`, 'error');
    const inline: InlineContext = { comps: inlineComps, snippets: new Set(), used: new Set(), exits, enters, unfollowed };
    const moduleWrites = isMain ? null : { names: mutableModuleNames, written: writtenModuleNames };
    const template = new SvelteTemplate(comp, script, facts, moduleWrites, inline);
    if (forwarded) template.forwarded = forwarded;
    template.styleObject = !!styleProp;
    template.node(comp.template, '', { loopNames: new Set() });
    let markup = template.m.done();
    // render helpers, as snippets beside the markup (a snippet may render another, or itself)
    const fragmentsPrinted = new Set<string>();
    for (let name = [...template.fragmentsUsed].find((n) => !fragmentsPrinted.has(n)); name; name = [...template.fragmentsUsed].find((n) => !fragmentsPrinted.has(n))) {
      fragmentsPrinted.add(name);
      const def = comp.fragments.find((f) => f.name === name);
      if (!def) continue;
      template.fragment(def);
      markup += `${NL}${NL}${template.m.done()}`;
    }
    // elements built by script code: each site a snippet that draws its record (markup-data)
    for (const def of script.markup?.sites ?? []) {
      template.fragment(def);
      markup += `${NL}${NL}${template.m.done()}`;
    }
    for (const text of template.hoisted) markup += `${NL}${NL}${text}`;
    // markup a prop's data holds (ComponentIR.markupValues): snippets of the markup, values in the component's scope
    for (const v of comp.markupValues ?? []) markup += `${NL}${NL}${template.markupValue(v.name, v.template)}`;
    const snippetScripts: SvelteScript[] = [];
    // the module's render helpers (ModuleIR.snippetHelpers): top-level snippets of the main file, which read nothing of
    // its component, printed as such (no names of its own)
    if (isMain && helperDefs.length) {
      const holder: ComponentIR = { ...comp, bindings: new Map(), refs: new WeakMap(), items: [], props: [], propsObject: null, fragments: [], markupValues: [] };
      const helperScript = new SvelteScript(holder, alloc, ctx, facts);
      helperScript.portalName = script.portalName;
      helperScript.fieldImports = script.fieldImports;
      helperScript.svelte = script.svelte;
      const helperTemplate = new SvelteTemplate(holder, helperScript, facts, null, inline);
      for (const def of helperDefs) {
        helperTemplate.fragment(def);
        markup += `${NL}${NL}${helperTemplate.m.done()}`;
      }
      script.portalName = helperScript.portalName;
      if (helperTemplate.typedMarkup) template.typedMarkup = true;
      if (helperTemplate.drewData) template.drewData = true;
      snippetScripts.push(helperScript);
    }
    // each snippet is printed once, in the file of every component that renders it (a snippet may render others)
    const printed = new Set<string>();
    for (let name = [...inline.snippets].find((n) => !printed.has(n)); name; name = [...inline.snippets].find((n) => !printed.has(n))) {
      printed.add(name);
      const snippetComp = inlineComps.get(name);
      if (!snippetComp) continue;
      const snippetScript = new SvelteScript(snippetComp, alloc, ctx, facts);
      // one portal attachment per file, whichever markup asks for it first; so for a field's attachments and Svelte's names
      snippetScript.portalName = script.portalName;
      snippetScript.fieldImports = script.fieldImports;
      snippetScript.svelte = script.svelte;
      const snippetTemplate = new SvelteTemplate(snippetComp, snippetScript, facts, moduleWrites, inline);
      snippetTemplate.snippet(snippetComp);
      script.portalName = snippetScript.portalName;
      if (snippetTemplate.typedMarkup) template.typedMarkup = true;
      if (snippetTemplate.drewData) template.drewData = true;
      markup += `${NL}${NL}${snippetTemplate.m.done()}`;
      snippetScripts.push(snippetScript);
    }
    for (const s of snippetScripts) {
      for (const h of s.helpers) script.helpers.add(h);
      for (const f of s.motion) script.motion.add(f);
      for (const d of s.imports.declarations()) addDeclarationTo(script.imports, d);
      script.typeImports.push(...s.typeImports);
    }
    // elements module code holds as data, drawn by the conversion's MarkupView
    if (template.drewData) {
      script.imports.defaultImport(importPath(outPath, ctx.helperPath?.(MARKUP_VIEW_FILE) ?? MARKUP_VIEW_FILE), MARKUP_VIEW);
      useMarkupHelper(ctx.diagnostics);
    }
    const helpers = script.helperStatements(outPath);
    // types the checker wrote inline (`import('@/x/types').Point`) point at the output files
    let body =[...props, ...helpers, ...script.passStatements(), ...items, ...script.provides(comp), ...script.refHolders].map((st) => rewriteImportTypes(st, ctx));
    if (!isMain) for (const name of routeModuleWrites(body, mutableModuleNames, new Set(comp.bindings.keys()))) writtenModuleNames.add(name);
    const moduleScript: t.Statement[] = [];
    const moduleTypes: TypeImport[] = [];
    const moduleSets: ImportSet[] = [];
    let moduleApis: [SvelteApi, string][] = [];
    if (isMain) {
      const main = mainModuleScript(outPath);
      moduleScript.push(...main.statements);
      moduleApis = main.apis;
      moduleTypes.push(...moduleTypeImports, ...main.typeImports);
      moduleSets.push(...main.imports);
      // the sites of the elements module code holds as data, and the type it names, for the module code
      if (dataPlan) {
        const set = new ImportSet();
        for (const def of dataPlan.plan.sites) set.named(importPath(outPath, dataPlan.file.path), def.name);
        if (dataPlan.plan.type()) set.type(importPath(outPath, ctx.helperPath?.(MARKUP_MODULE_FILE) ?? MARKUP_MODULE_FILE), MARKUP_TYPE);
        moduleSets.push(set);
      }
      // the render helpers declared as snippets, exported as the file exported them or as its other files read them
      const exportedHelpers = helperDefs.filter((d) => mod.snippetHelpers?.exported.has(d.name) || fromMain.has(d.name)).map((d) => d.name);
      if (exportedHelpers.length) {
        moduleScript.push(t.exportNamedDeclaration(null, exportedHelpers.map((n) => t.exportSpecifier(t.identifier(n), t.identifier(n)))));
        ctx.diagnostics.push({ code: 'svelte-version', severity: 'info', message: `${outPath.split('/').pop() ?? outPath} exports snippets from its module script (${exportedHelpers.join(', ')}, the file's render helpers), which needs Svelte 5.5.0 or later.`, file: ctx.sourceRel, target: 'svelte' });
      }
      // the module's markup values, exported snippets of the file beside it (see markupValuesFile)
      if (markupFile) {
        const set = new ImportSet();
        for (const v of mod.markupValues ?? []) set.named(importPath(outPath, markupFile.path), v.name);
        moduleSets.push(set);
      }
    }
    // canvas and animation loops, framework-free, at the top of the file that runs them
    for (const core of script.cores) moduleScript.push(...core.module.statements.map((st) => rewriteImportTypes(mapReactTypes(st, 'svelte', facts.reactNames, moduleTypes), ctx)));
    const generics = comp.typeParams ? ` generics="${genericsAttr(comp.typeParams, (type) => mapReactTypes(type, 'svelte', facts.reactNames, script.typeImports))}"` : '';
    // nothing the file declares stays unless the script or the markup reads it
    const templateNames = wordsIn(generics, markupNames(markup, 'svelte'));
    const [prunedModule = [], prunedBody = []] = pruneUnused([moduleScript, body], templateNames, { calls: PURE_RUNES, lazy: new Set(['$derived']), props: { calls: new Set(['$props']), whenUnread: 'empty', declares: new Set(['$bindable']) } });
    moduleScript.splice(0, moduleScript.length, ...prunedModule);
    body = prunedBody;
    // a name the component declares itself shadows the module's: never import it into the component
    const used = namesIn(body);
    namesIn(moduleScript, used);
    // names only the markup reads (components, actions, snippets) appear in no script statement
    for (const name of templateNames) used.add(name);
    // (the markup reads the component's own names too: a prop or a local of a module function's name, `text`, is the
    // component's, in its script and in its markup)
    for (const name of [...comp.bindings.keys(), ...(comp.props ?? []).map((p) => p.local)]) if (!comp.moduleNames.has(name)) used.delete(name);
    const imports = importsFor(outPath, used, comp.name, isMain);
    for (const d of script.imports.declarations()) addDeclarationTo(imports, d);
    svelteImport(imports, script.svelte);
    addTypeImports(imports, script.typeImports);
    const parts: string[] = [];
    if (moduleScript.length) {
      // the module script sees only its own imports; the instance script sees those too, and imports the rest
      const moduleUsed = namesIn(moduleScript);
      const moduleSet = importsFor(outPath, moduleUsed, comp.name, isMain);
      for (const s of moduleSets) for (const d of s.declarations()) addDeclarationTo(moduleSet, d);
      svelteImport(moduleSet, moduleApis);
      addTypeImports(moduleSet, moduleTypes);
      const moduleDeclarations = moduleSet.declarations(moduleUsed);
      const provided = new Set(moduleDeclarations.flatMap((d) => d.specifiers.map((s) => s.local.name)));
      const sides = new Set(moduleDeclarations.filter((d) => !d.specifiers.length).map((d) => d.source.value));
      const instanceDeclarations = imports.declarations(new Set([...used].filter((n) => !provided.has(n)))).filter((d) => d.specifiers.length || !sides.has(d.source.value));
      parts.push(`<script module lang="ts">${NL}${printProgram([...moduleDeclarations, ...moduleScript])}${NL}</script>${NL}`);
      if (instanceDeclarations.length || body.length) parts.push(`<script lang="ts"${generics}>${NL}${printProgram([...instanceDeclarations, ...body])}${NL}</script>${NL}`);
    } else {
      const declarations = imports.declarations(used);
      if (declarations.length || body.length) parts.push(`<script lang="ts"${generics}>${NL}${printProgram([...declarations, ...body])}${NL}</script>${NL}`);
      // TypeScript in the markup parses only in a file whose script is TypeScript
      else if (template.typedMarkup || generics) parts.push(`<script lang="ts"${generics}></script>${NL}`);
    }
    parts.push(markup + NL);
    if (isMain) {
      const style = componentStyle('svelte', layout.styles);
      if (style) parts.push(style);
    }
    return { path: outPath, contents: parts.join(NL), kind: 'component' };
  };

  // the other component files first: the main file then knows which of its names they read
  const main = mod.components.find((c) => c.name === layout.mainComponent);
  const markupFile = main && mod.markupValues?.length ? markupValuesFile(main) : null;
  if (markupFile) files.push(markupFile);
  for (const comp of mod.components) {
    const outPath = layout.components.get(comp.name);
    if (outPath && comp !== main) files.push(emitComponent(comp, outPath, false));
  }
  if (main) files.unshift(emitComponent(main, layout.modulePath, true));
  else if (helperDefs.length) ctx.diagnostics.push({ code: 'module-jsx', severity: 'error', message: `The file's render helpers (${helperDefs.map((d) => d.name).join(', ')}) are snippets of its main component, and it has no main component file to declare them in: not converted.`, file: ctx.sourceRel, target: 'svelte' });
  else if (mod.markupValues?.length) ctx.diagnostics.push({ code: 'module-jsx', severity: 'error', message: `The file's data holds markup (${mod.markupValues.map((v) => v.name).join(', ')}) but it has no component file to declare it in as snippets: not converted.`, file: ctx.sourceRel, target: 'svelte' });
  // a module-level name like a rune is the file's to keep (others may import it): said where the rune is used
  for (const name of moduleLocal) {
    if (!RUNE_NAMES.has(name) || !files.some((f) => f.contents.includes(`$${name}`))) continue;
    ctx.diagnostics.push({ code: 'svelte-rune-name', severity: 'error', message: `The file declares "${name}" at module level, so Svelte reads the $${name} rune in its components as a store subscription to it: rename it to convert this file.`, file: ctx.sourceRel, target: 'svelte' });
  }
  // a binding mayUseRune kept whose rune the component calls after all
  for (const comp of mod.components) {
    const path = comp === main ? layout.modulePath : layout.components.get(comp.name);
    const out = files.find((f) => f.path === path);
    for (const name of comp.bindings.keys()) {
      if (!RUNE_NAMES.has(name) || isPropsRune(comp, name) || !out?.contents.includes(`$${name}`)) continue;
      ctx.diagnostics.push({ code: 'svelte-rune-name', severity: 'error', message: `${comp.name} declares "${name}", so Svelte reads its $${name} rune as a store subscription to it: rename it to convert this component.`, file: ctx.sourceRel, target: 'svelte' });
    }
  }
  return files;
}

/**
 * The elements the module's code builds, held as data (markup-data/module-data): the plan, and the file of its sites,
 * `<Main>Elements.svelte`, whose module script exports them as snippets. The plan is committed only once that file can
 * be written: its snippets read only their record and the file's imports (a name of the module's own, a helper, motion
 * or a portal would need the main file, which imports this one), so otherwise nothing changes and the code keeps its
 * module-jsx error.
 */
function moduleDataFor(mod: ModuleIR, layout: ModuleLayout, ctx: WebContext, facts: ModuleFacts): { plan: ModuleDataPlan; file: EmittedFile } | null {
  if (layout.kind === 'module') return null;
  const main = mod.components.find((c) => c.name === layout.mainComponent);
  if (!main || layout.inlined.has(main.name)) return null;
  const path = layout.modulePath.replace(/\.svelte$/, 'Elements.svelte');
  if (path === layout.modulePath || [...layout.components.values()].includes(path)) return null;
  const taken = namesIn([...mod.moduleBody, ...mod.imports]);
  for (const c of mod.components) {
    taken.add(c.name);
    for (const n of c.bindings.keys()) taken.add(n);
  }
  for (const h of mod.hooks) taken.add(h.name);
  for (const n of mod.moduleJsx.moduleNames) taken.add(n);
  const plan = planModuleData(mod, ctx, facts.reactNames, taken);
  if (!plan) return null;
  const holder: ComponentIR = { ...main, bindings: new Map(), refs: new WeakMap(), items: [], props: [], propsObject: null, fragments: [], markupValues: [], keptMarkup: [] };
  const script = new SvelteScript(holder, new NameAllocator(taken), ctx, facts);
  const template = new SvelteTemplate(holder, script, facts, null);
  const parts: string[] = [];
  for (const def of plan.sites) {
    template.fragment(def);
    parts.push(template.m.done());
  }
  const markup = parts.join(`${NL}${NL}`);
  // the names the snippets read: their markup's, and their parameters' types
  const used = markupNames(markup, 'svelte');
  for (const header of markup.match(/\{#snippet [^\n]*/g) ?? []) for (const word of header.match(/[A-Za-z_$][\w$]*/g) ?? []) used.add(word);
  const local = new Set(mod.components.map((c) => c.name));
  for (const s of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl) || t.isTSEnumDeclaration(decl)) local.add(decl.id.name);
    else for (const n of Object.keys(t.getOuterBindingIdentifiers(s))) local.add(n);
  }
  // the style and DOM-prop helpers are code of their own, declared in this file's module script beside the snippets
  const ownHelpers = new Set(['toStyleString', 'toPx', 'toStyleObject', 'domProps', 'domPropsSvg']);
  if ([...used].some((n) => local.has(n)) || [...script.helpers].some((h) => !ownHelpers.has(h)) || script.motion.size || script.svelte.size || script.portalName || template.drewData) return null;
  const imports = new ImportSet();
  for (const decl of mod.imports) addOriginalImport(decl, imports, path, ctx);
  for (const d of script.imports.declarations()) addDeclarationTo(imports, d);
  for (const ti of script.typeImports) imports.type(ti.source, ti.name);
  const helper = importPath(path, ctx.helperPath?.(MARKUP_MODULE_FILE) ?? MARKUP_MODULE_FILE);
  imports.type(helper, MARKUP_ELEMENT_TYPE);
  if (plan.view) {
    imports.type(helper, MARKUP_TYPE);
    imports.defaultImport(importPath(path, ctx.helperPath?.(MARKUP_VIEW_FILE) ?? MARKUP_VIEW_FILE), MARKUP_VIEW);
  }
  plan.commit();
  useMarkupHelper(ctx.diagnostics);
  // (a side-effect import, a stylesheet, stays with the main file)
  const head = [...imports.declarations(used).filter((d) => d.specifiers.length), ...script.helperStatements(path), t.exportNamedDeclaration(null, plan.sites.map((d) => t.exportSpecifier(t.identifier(d.name), t.identifier(d.name))))];
  ctx.diagnostics.push({ code: 'svelte-version', severity: 'info', message: `${path.split('/').pop() ?? path} exports snippets from its module script (the elements the file's module code builds: ${plan.names.join(', ')}), which needs Svelte 5.5.0 or later.`, file: ctx.sourceRel, target: 'svelte' });
  return { plan, file: { path, contents: `<script module lang="ts">${NL}${printProgram(head)}${NL}</script>${NL}${NL}${markup}${NL}`, kind: 'component' } };
}

/**
 * The props and state (and values derived from them) an expression reads, functions included, by name in order: what
 * changes over a component's life and React reads again on each render.
 */
function reactiveReads(node: t.Node, ir: FunctionIR): string[] {
  const names = new Set<string>();
  t.traverseFast(node, (n) => {
    if (!t.isIdentifier(n)) return;
    const name = ir.refs.get(n);
    const b = name ? ir.bindings.get(name) : undefined;
    if (!name || !b) return;
    if (b.kind === 'prop' || b.kind === 'propsObject' || b.kind === 'rest' || b.kind === 'state' || b.kind === 'reducer' || (b.kind === 'derived' && b.reactive)) names.add(name);
  });
  return [...names];
}

/**
 * The tags of the DOM elements these nodes spread `name` onto (`<button {...props}>`), or null when the nodes read it any
 * other way (a component's prop, an expression, a handler) or not at all.
 */
function domSpreadTags(nodes: TNode[], name: string): Set<string> | null {
  const tags = new Set<string>();
  let other = false;
  const reads = (n: t.Node): boolean => {
    let found = false;
    t.traverseFast(n, (x) => {
      if (t.isIdentifier(x, { name })) found = true;
    });
    return found;
  };
  const visit = (value: unknown): void => {
    if (other || typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      for (const v of value) visit(v);
      return;
    }
    if (t.isNode(value)) {
      if (reads(value)) other = true;
      return;
    }
    if (Reflect.get(value, 'type') === 'element') {
      const tag: unknown = Reflect.get(value, 'tag');
      const component: unknown = Reflect.get(value, 'component');
      const attrs: unknown = Reflect.get(value, 'attrs');
      for (const a of Array.isArray(attrs) ? attrs : []) {
        if (typeof a !== 'object' || a === null) continue;
        const expr: unknown = Reflect.get(a, 'expr');
        if (Reflect.get(a, 'kind') === 'spread' && t.isNode(expr) && t.isIdentifier(expr, { name })) {
          if (component === true || typeof tag !== 'string' || !/^[a-z][a-z0-9]*$/.test(tag)) other = true;
          else tags.add(tag);
        } else visit(a);
      }
      visit(Reflect.get(value, 'children'));
      visit(Reflect.get(value, 'motion'));
      return;
    }
    for (const v of Object.values(value)) visit(v);
  };
  visit(nodes);
  return other ? null : tags;
}

/** The component is async (a React Server Component): lowering reported it (async-component). */
function waitsWhileRendering(comp: ComponentIR): boolean {
  return comp.diagnostics.some((d) => d.code === 'async-component');
}

/**
 * An async component, as its file is written: no props, script or markup of its own (Svelte rejects `await` at the top
 * of a component, and a component that waits has no Svelte form), only a comment where its markup would be. The file
 * stays because it may hold the module's code that the file's other components import; the async-component error (or,
 * where the converted file does not use the component, the warning it became) says the component is not converted.
 */
function asyncShell(comp: ComponentIR): ComponentIR {
  return {
    ...comp,
    items: [],
    bindings: new Map(),
    props: [],
    propsObject: null,
    propsStyle: 'none',
    rest: null,
    declared: new Map(),
    propsType: null,
    propsTypeName: null,
    propsHeritage: [],
    extendsHtml: null,
    forwardRef: null,
    typeParams: null,
    template: { type: 'unconverted', reason: `${comp.name} is an async component (see the async-component diagnostic)` },
    fragments: [],
    provides: [],
    handleType: null,
    keptMarkup: [],
    markupValues: [],
  };
}

/** A React style object as the Svelte emitter types it (CSSProperties maps to `Record<string, ...>`). */
function isStyleObjectType(type: t.TSType | null): boolean {
  return !!type && t.isTSTypeReference(type) && t.isIdentifier(type.typeName, { name: 'Record' }) && t.isTSStringKeyword(type.typeParameters?.params[0]);
}

/**
 * The file's props interfaces (each component's, and the local ones they extend) as a Svelte component receives them,
 * as svelte/elements types them too: `children: ReactNode` is the snippet of its content (`{@render children()}`), never
 * a string, and a `style` object arrives as a string (a parent passes `style={toStyleString(...)}`).
 */
function svelteProps(statements: t.Statement[], components: ComponentIR[]): void {
  const decls = new Map<string, t.TSInterfaceDeclaration | t.TSTypeAliasDeclaration>();
  for (const s of statements) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl)) decls.set(decl.id.name, decl);
  }
  const names = components.flatMap((c) => (c.propsTypeName ? [c.propsTypeName] : []));
  const seen = new Set<string>();
  const isSnippet = (x: t.TSType): boolean => t.isTSTypeReference(x) && t.isIdentifier(x.typeName, { name: 'Snippet' });
  const fix = (members: t.TSTypeElement[]): void => {
    for (const m of members) {
      if (!t.isTSPropertySignature(m) || !t.isIdentifier(m.key) || !m.typeAnnotation) continue;
      const type = m.typeAnnotation.typeAnnotation;
      if (m.key.name === 'children' && t.isTSUnionType(type) && type.types.some(isSnippet)) m.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Snippet')));
      if (m.key.name === 'style' && isStyleObjectType(type)) m.typeAnnotation = t.tsTypeAnnotation(t.tsStringKeyword());
    }
  };
  const visit = (type: t.TSType): void => {
    if (t.isTSTypeLiteral(type)) fix(type.members);
    else if (t.isTSIntersectionType(type)) type.types.forEach(visit);
    else if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName)) {
      visitName(type.typeName.name);
      // Omit<BaseProps, 'x'>, Partial<BaseProps>
      type.typeParameters?.params.forEach(visit);
    }
  };
  const visitName = (name: string): void => {
    const decl = decls.get(name);
    if (!decl || seen.has(name)) return;
    seen.add(name);
    if (t.isTSTypeAliasDeclaration(decl)) return visit(decl.typeAnnotation);
    fix(decl.body.body);
    for (const h of decl.extends ?? []) {
      if (t.isIdentifier(h.expression)) visitName(h.expression.name);
      h.typeParameters?.params.forEach(visit);
    }
  };
  names.forEach(visitName);
}

/** Exports a declaration that another component file of the same source imports. */
function exportIfLocal(s: t.Statement): t.Statement {
  if (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) return s;
  if (t.isVariableDeclaration(s) || t.isFunctionDeclaration(s) || t.isClassDeclaration(s) || t.isTSInterfaceDeclaration(s) || t.isTSTypeAliasDeclaration(s) || t.isTSEnumDeclaration(s)) return t.exportNamedDeclaration(s);
  return s;
}

function addDeclarationTo(set: ImportSet, d: t.ImportDeclaration): void {
  const source = d.source.value;
  if (!d.specifiers.length) set.side(source);
  for (const s of d.specifiers) {
    if (t.isImportDefaultSpecifier(s)) set.defaultImport(source, s.local.name);
    else if (t.isImportNamespaceSpecifier(s)) set.namespace(source, s.local.name);
    else {
      const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      if (d.importKind === 'type' || s.importKind === 'type') set.type(source, imported, s.local.name);
      else set.named(source, imported, s.local.name);
    }
  }
}

/** The plain element the component's props rest is spread onto (`<kbd {...props}>`), when there is exactly one. */
function restElementTag(comp: ComponentIR): string | null {
  const rest = comp.rest;
  if (!rest) return null;
  const tags = new Set<string>();
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(visit);
    if (t.isNode(value)) return;
    const isElement = (v: object): v is ElementNode => Reflect.get(v, 'type') === 'element';
    if (isElement(value)) {
      const node = value;
      if (!node.component && /^[a-z][a-z0-9]*$/.test(node.tag) && node.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(a.expr) && comp.refs.get(a.expr) === rest)) tags.add(node.tag);
    }
    Object.values(value).forEach(visit);
  };
  visit(comp.template);
  return tags.size === 1 ? ([...tags][0] ?? null) : null;
}

/**
 * A Framer Motion element held as a value (`const tags = { div: motion.div }`, `const Tag = big ? motion.h1 : motion.p`)
 * has no Svelte form: motion in Svelte is an action on an element the markup names (`use:motionAction`), so an element
 * picked at run time from such a value would render with its motion props as plain attributes and never animate.
 * Reported as an error at the first read, rather than emitted silently wrong.
 */
function reportMotionValues(mod: ModuleIR, ctx: WebContext): void {
  if (!mod.motionNames.size) return;
  const roots: t.Node[] = [...mod.moduleBody];
  for (const fn of [...mod.components, ...mod.hooks]) for (const item of fn.items) if ('node' in item && t.isNode(item.node)) roots.push(item.node);
  for (const root of roots) {
    const reads: t.Identifier[] = [];
    t.traverse(root, (n, ancestors) => {
      if (!t.isIdentifier(n) || !mod.motionNames.has(n.name)) return;
      const parent = ancestors[ancestors.length - 1];
      const keyOf = parent && (t.isObjectProperty(parent.node) || t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && !parent.node.computed && (parent.key === 'key' || parent.key === 'property');
      if (!keyOf) reads.push(n);
    });
    const found = reads[0];
    if (!found) continue;
    ctx.diagnostics.push({
      code: 'motion-value',
      severity: 'error',
      message: `${found.name} (Framer Motion) is held as a value here; in Svelte motion is an action on an element the markup names, so an element picked at run time from a value would not animate. Not converted: write the choice in the markup (\`{as === 'div' ? <${found.name}.div …/> : <${found.name}.span …/>}\`).`,
      file: ctx.sourceRel,
      target: ctx.target,
      ...(found.loc ? { line: found.loc.start.line } : {}),
    });
    return;
  }
}

/**
 * Framer's useMotionTemplate is a tag (`useMotionTemplate\`blur(${x}px)\``); kept in a name it is converted (see
 * SvelteScript.motionTemplate); written inline, `motion` has no tag of that kind (its transformValue takes a function
 * and makes one value at setup), so the tag mapped as it is would call transformValue with the template's parts: an
 * error.
 */
function reportMotionTemplates(mod: ModuleIR, ctx: WebContext): void {
  const tags = new Set<string>();
  for (const decl of mod.imports) {
    if (!MOTION_PACKAGES.has(decl.source.value)) continue;
    for (const s of decl.specifiers) if (t.isImportSpecifier(s) && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'useMotionTemplate') tags.add(s.local.name);
  }
  if (!tags.size) return;
  const roots: t.Node[] = [];
  for (const comp of mod.components) {
    templateExpressions(comp.template, roots);
    for (const f of comp.fragments) templateExpressions(f.template, roots);
  }
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of fn.items) {
      // `const bg = useMotionTemplate\`…\`` is converted (SvelteScript.motionTemplate): only its parts are searched
      if (item.kind === 'derived' && t.isIdentifier(item.id) && isMotionTemplate(item.init)) roots.push(item.init.quasi);
      else for (const v of Object.values(item)) if (t.isNode(v)) roots.push(v);
    }
  }
  for (const root of roots) {
    let found: t.TaggedTemplateExpression | null = null;
    t.traverseFast(root, (n) => {
      if (!found && t.isTaggedTemplateExpression(n) && t.isIdentifier(n.tag) && tags.has(n.tag.name)) found = n;
    });
    if (!found) continue;
    ctx.diagnostics.push({ code: 'motion-hook', severity: 'error', message: 'useMotionTemplate is written inline (in the markup or an expression), not kept in a name: its motion form, transformValue(() => `…${x.get()}…`), makes one motion value at setup, which needs a name of its own (`const bg = useMotionTemplate`…``). Not converted.', file: ctx.sourceRel, target: ctx.target });
    return;
  }
}

/** A type that is text only:`string`, `number`, literals of them, and unions of those (with `undefined` / `null`). */
function isTextType(type: t.TSType): boolean {
  if (t.isTSParenthesizedType(type)) return isTextType(type.typeAnnotation);
  if (t.isTSUnionType(type)) return type.types.some((x) => !t.isTSUndefinedKeyword(x) && !t.isTSNullKeyword(x)) && type.types.every((x) => t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x) || isTextType(x));
  return t.isTSStringKeyword(type) || t.isTSNumberKeyword(type) || (t.isTSLiteralType(type) && (t.isStringLiteral(type.literal) || t.isNumericLiteral(type.literal) || t.isTemplateLiteral(type.literal)));
}

/**
 * Whether React types the component's children as text only (`children: string`): Svelte's form is then a prop named
 * `children` holding that text (the parent passes `children="…"`), not a snippet; the component reads it as React does.
 */
export function textChildren(comp: ComponentIR): boolean {
  const type = comp.declared.get('children')?.type;
  return comp.props.some((p) => p.kind === 'children') && !!type && isTextType(type);
}

/**
 * Children read as text or data (`children.split('')`, `children.length`): React's children may be a string, a Svelte
 * component's are a snippet (a function), so the read would fail or mean something else at run time. Reported as an
 * error where it is read; the fix is the caller's: pass the text as a prop.
 */
function reportChildrenText(comp: ComponentIR, ctx: WebContext): void {
  // the forwarded ref read as a value in script code: Svelte's is the element a parent binds, not a ref object or callback
  const forwardedRead = forwardedRefRead(comp);
  if (forwardedRead) ctx.diagnostics.push({ code: 'forward-ref', severity: 'error', message: `${comp.name} reads its forwarded ref (${comp.forwardRef}) as a value in script code; a Svelte parent's bind:this reaches this component's exports or the element it binds, and no ref object or callback is passed in to write: not converted.`, file: ctx.sourceRel, target: ctx.target, ...(forwardedRead.loc ? { line: forwardedRead.loc.start.line } : {}) });
  const children = comp.props.find((p) => p.kind === 'children');
  if (!children || textChildren(comp)) return;
  // children handed to a function (`labelFrom(children)`): it gets the snippet, not React's text or element
  const passed = childrenPassedOn(comp, children.local);
  if (passed) {
    ctx.diagnostics.push({ code: 'children-value', severity: 'error', message: `${comp.name} hands its children to a function in script code (${children.local} as an argument); a Svelte component's children are a snippet, so the function gets a snippet, not the text or element React passes. Not converted: take the text as a prop instead of children.`, file: ctx.sourceRel, target: ctx.target, ...(passed.loc ? { line: passed.loc.start.line } : {}) });
    return;
  }
  const roots: t.Node[] = templateExpressions(comp.template);
  for (const f of comp.fragments) templateExpressions(f.template, roots);
  for (const item of comp.items) if ('node' in item && t.isNode(item.node)) roots.push(item.node);
  for (const root of roots) {
    const reads: t.MemberExpression[] = [];
    t.traverseFast(root, (n) => {
      if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.object, { name: children.local })) reads.push(t.memberExpression(n.object, n.property, n.computed));
    });
    const found = reads[0];
    if (!found) continue;
    const what = t.isIdentifier(found.property) && !found.computed ? `${children.local}.${found.property.name}` : `${children.local}[…]`;
    ctx.diagnostics.push({
      code: 'children-value',
      severity: 'error',
      message: `${comp.name} reads its children as a value (${what}); a Svelte component's children are a snippet, which has no text or members to read. Not converted: take the text as a prop (\`text="…"\`) instead of children.`,
      file: ctx.sourceRel,
      target: ctx.target,
      ...(found.object.loc ? { line: found.object.loc.start.line } : {}),
    });
    return;
  }
}
