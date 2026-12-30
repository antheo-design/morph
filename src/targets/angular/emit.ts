import * as t from '@babel/types';
import type { EmittedFile } from '../../types.js';
import type { AttrNode, ComponentIR, ElementNode, FunctionIR, HookIR, MarkupValue, ModuleIR, ScriptItem, TNode } from '../../ir/model.js';
import { isNodeType, patternNames, ROW_HELPERS, unwrap } from '../../ir/lower.js';
import { stripTypes, transform } from '../../ir/rewrite.js';
import { isUnitless, kebabCase, numericLiteral, reactStyleValue, styleKey } from '../../ir/style.js';
import { textForm } from '../shared/text-form.js';
import { classifyImport, resolveLocal } from '../../analyzer/deps.js';
import { isPageGlobal, moduleNames, throughWindow } from '../shared/page-globals.js';
import { angularNames, pruneMembers, pruneUnused } from '../shared/prune.js';
import { dispatchParams, reducerArguments, reducerTypes } from '../shared/reducer.js';
import { reactRuntimeReads, reactValues, replaceElementTests, reportReactRuntime } from '../shared/react-values.js';
import { FOLLOWED_FNS, TEMPLATE_VALUES, brandTestsAsTemplateTests, markupValuesPrinted, moduleFnIn, namesReactNode, rendersDerivedMarkup, takesMarkupTemplates, templateParams, withTemplateNodes, withTemplateType, withoutMarkupValues } from './markup-values.js';
import { ImportSet, importPath, keepProvidersFiled, type ModuleLayout } from '../shared/layout.js';
import { childrenTests } from '../shared/markup-tests.js';
import { childrenWhile, givenBothWays, givenBy, handsChildrenTo, markupChildren, questions } from '../shared/given-children.js';
import { expandUse, templateExpressions } from '../shared/inline.js';
import { addOriginalImport, moduleFacts, namesIn, NEXT_IMAGE_ONLY, rewriteImportTypes, rewriteReexport, transformModuleBody, type ModuleFacts, type WebContext } from '../shared/module.js';
import { angularMarkupNode, inheritedAttrType, mapReactTypes, type TypeImport } from '../shared/react-types.js';
import { writeFragmentsInPlace } from '../shared/fragments.js';
import { callsReadingContexts, contextLookup, contextModuleBody, guardedContext } from '../shared/context.js';
import { resolveContexts } from '../../ir/contexts.js';
import { contextOfRead } from '../../ir/contexts.js';
import { annotateIn } from '../../ir/annotate.js';
import { childComponent, domElementType, forwardedElement, forwardsElement, handleMembers, handleType, handleValue, readsReactive } from '../shared/handles.js';
import { NameAllocator, asTuple, buildCore, cutLeftoverJsx, dependencyName, namesBeside, reactiveDeps, replaceReturns, returnsValue, trimTrailingReturn } from '../shared/script.js';
import { SVG_TAGS, VOID_TAGS, escapeAttr, innerHtmlWarning, nameSpaces, printExpr, printProgram } from '../shared/markup.js';
import { sourceTypes } from './source-types.js';
// R3 (Radix on Angular): the radix-ng bindings of claimed Radix parts (targets/angular/radix)
import { angularRadixBindings, angularRadixImports } from './radix/template.js';
import { angularUiSdkBindings, angularUiSdkDirectives, angularUiSdkImports, angularUiSdkMarkupPart } from './ui-sdk.js';
// M3 (headless Radix cores): where a core's directive is imported from (targets/angular/radix/cores)
import { angularRadixSource } from './radix/cores/index.js';
// H6 (host form): a component whose root is a Radix part is that element (host-form.ts)
import { applyHostedClass, hostAttribute, hostedClass, hostFormCaller, hostFormOf, injectedMembers, nameRead, plainHostFor, radixNeedsAt, withoutIgnoredAttrs, type HostForm, type PlainHost } from './host-form.js';
import { libraryNeeds } from './ngc.js';
import { DECORATOR_NAMES, exportedComponent, exportedImports, foreignTypeSource, leftoverReactValues, renameDecoratorNamedClasses, renameTypesNamedLikeClasses, withoutDoubleExports } from './exports.js';
import { arrowFunctionsReadingThis, promisedEventMembers, snapshotCalls } from './narrowing.js';
import { isCallbackKey } from '../../ir/named-callbacks.js';
import { assertsType, functionShape, isConstant, memberName, printTemplate, templateTypes, narrowedBindings, signalRead, templateNames, tracksAll } from './template-expr.js';
import { HTML_INPUTS, SPREAD, constObjectKeys, htmlInputType, inheritsHtml, restAtRoot, restComponents, restElement } from './spread.js';
import { DRAWN } from './drawn.js';
import { SLOTTED } from './slotted.js';
import { HELPER_DIRECTIVES, helperFiles } from './helpers.js';
import { isValueTag, tagKindOf } from '../shared/tag-kind.js';
import { ICON_TYPES } from '../../written/icons.js';
import { asBank, bankMembers, bankName, markupValue, templateLiteral } from './bank/bank.js';
import { BANKED, BANK_READS, BANK_RECEIVERS } from './bank/plan.js';
import { BANK_HELPERS, HELPER_REFUSALS } from './bank/plan-helpers.js';
import { declaredFunction, elementTests, withBankValues, type HelperFn } from './bank/helpers.js';
// M4: keepTreeHelpers added
import { keepTreeHelpers, planKeptValues, writeKeptValues } from './bank/kept.js';
import { slotGuardedByProp } from './projected.js';
import { forwardRefusal, propsObjectDefault, setBeforeSpread } from './spread-forward.js';
import { MARKUP_NODE, MARKUP_NODE_PATH, MARKUP_NODE_TYPE } from './bank/runtime.js';
import { MOTION, MOTION_PRESENCE } from './motion-directive.js';
import { CONTROL_FIELD, CONTROLLED, DEFAULT_VALUE, isControlledField } from './controlled.js';
import { givenValue, isGiven, passedChange, startsOn } from '../shared/fields.js';
import { handlerMayBeFalse, neverFalse, type Results } from './listener-result.js';
import { renderTemplateType, templateLets, withTemplate } from './slots.js';
import { renderProp } from '../../ir/render-props.js';
import { dedupeUnions, insteadOfUndefined, literalOfType, mergeTypeImports, withoutUndefined } from './types.js';
import { MOTION_PROPS, MOTION_UNCONVERTED, MOTION_VALUE_HOOKS, motionHeritage, motionImports, motionParams, motionSpreads, presenceGaps, presenceMode, restOnMotion } from './motion.js';
// M2: layout / layoutId / drag directives
import { MOTION_DRAG, MOTION_LAYOUT } from './motion-layout.js';
import { layoutDragParams, playsLayoutOrDrag } from '../shared/motion-layout.js';
import { BIND_REF, type CalleeCode, escapesOnlyToReaders, boxValueType, foldRef, helperStatements, readAtSetup, readsBinding, readThrough, refCallbackName, withoutForwarding, FORWARDING_REFS, forwardingCallbacks } from './refs.js';
import { childNodes } from './walk.js';
import { asTagElement, motionTablesAsTags, tagChoice, type TagChoice } from './dynamic-tags.js';
import { hookEffects, hookMembers, motionHookPlan, type HookScope, type MotionHookPlan } from './motion-hooks.js';
import { reportInlineMotionTemplates } from './motion-templates.js';
import { hostBoundaryGaps } from './host-boundary.js';
import { childOfAnyIn, passedHandle, type PassedHandle } from './passed-handle.js';
import { callbackRefDeps, settlesLikeReact } from '../shared/ref-callback.js';
import { svgHostAttribute, svgHosts, type SvgHosts } from './svg-hosts.js';
import { forEachElement } from '../../ir/radix.js';
import { childAt, isBlankText, setChildAt } from '../../ir/walk.js';
import { generate } from '../../analyzer/parse.js';
import { isSheet } from '../../analyzer/sheets.js';


/**
 * Angular output: one standalone, OnPush component class per React component, every component of a file in one .ts
 * file (Angular allows several), signals throughout. Props are `input()`, callbacks `output()`, state `signal()`,
 * derived values `computed()`, DOM refs `viewChild()`, effects `afterNextRender` / `afterRenderEffect`. Templates use
 * the built-in control flow (`@if`, `@for` with `track`, `@let`). The host element gets `display: contents`, so the
 * markup lays out as React's does (React renders no wrapper element); a component drawn inside <svg> is hosted by an
 * SVG `<g>` instead (see svg-hosts.ts).
 */

/** DOM event names: an output named like one would also catch that DOM event bubbling to the host. */
const DOM_EVENT_NAMES = new Set([
  'click', 'dblclick', 'mousedown', 'mouseup', 'mousemove', 'mouseenter', 'mouseleave', 'mouseover', 'mouseout', 'contextmenu',
  'pointerdown', 'pointerup', 'pointermove', 'pointerenter', 'pointerleave', 'pointerover', 'pointerout', 'pointercancel',
  'keydown', 'keyup', 'keypress', 'focus', 'blur', 'focusin', 'focusout', 'input', 'change', 'submit', 'reset', 'scroll', 'wheel',
  'select', 'toggle', 'load', 'error', 'drag', 'dragstart', 'dragend', 'dragover', 'dragenter', 'dragleave', 'drop',
  'touchstart', 'touchend', 'touchmove', 'touchcancel', 'animationstart', 'animationend', 'transitionend', 'copy', 'cut', 'paste', 'resize',
]);

/** DOM events that do not bubble: a listener on an ancestor (a component's host) never hears them. */
/** SVG tag names HTML has too: written bare, they stay HTML outside an <svg>. */
const HTML_TOO = new Set(['a', 'title', 'image', 'style', 'script', 'foreignObject']);

const NON_BUBBLING = new Set(['mouseenter', 'mouseleave', 'pointerenter', 'pointerleave', 'scroll', 'load', 'error', 'toggle', 'resize', 'focus', 'blur']);

/** Elements with no focusable descendant: their focus and focusin are the same event. */
const FOCUS_LEAVES = new Set(['input', 'textarea', 'select']);

/** What a type can be, `null` and `undefined` left out. */
function partsOfUnion(type: t.TSType): t.TSType[] {
  if (t.isTSParenthesizedType(type)) return partsOfUnion(type.typeAnnotation);
  if (t.isTSUnionType(type)) return type.types.flatMap(partsOfUnion);
  return t.isTSNullKeyword(type) || t.isTSUndefinedKeyword(type) ? [] : [type];
}

/** The name a type is known by: `LucideIcon`, `React.FC`, `import('react').FC`. */
const nameOfType = (x: t.TSType): string | null => {
  const word = t.isTSTypeReference(x) ? (t.isIdentifier(x.typeName) ? x.typeName : x.typeName.right) : t.isTSImportType(x) ? (t.isTSQualifiedName(x.qualifier) ? x.qualifier.right : x.qualifier) : null;
  return word?.name ?? null;
};

/** Whether a type is that of Lucide's icons, or has it somewhere in it. */
function namesLucide(type: t.TSType): boolean {
  let found = false;
  t.traverseFast(type, (x) => void (t.isTSType(x) && nameOfType(x) === 'LucideIcon' && (found = true)));
  return found;
}

/** Whether a type is that of a component. */
function isComponentType(type: t.TSType): boolean {
  if (t.isTSFunctionType(type)) return type.parameters.length < 2 && t.isTSTypeAnnotation(type.typeAnnotation) && /(?:^|\.)(?:Element|ReactElement|ReactNode)\b/.test(printExpr(type.typeAnnotation.typeAnnotation));
  const name = nameOfType(type);
  // (`Type<unknown>` is what React's component types are here, targets/shared/react-types)
  return !!name && ((name !== 'ElementType' && COMPONENT_TYPES.has(name)) || ICON_TYPES.has(name) || (name === 'Type' && t.isTSTypeReference(type) && !!type.typeParameters));
}

/** The events React listens to passively. */
const PASSIVE_EVENTS = new Set(['wheel', 'touchstart', 'touchmove']);

/** A file's statements in two: those that read a class as they run (`const icons = { star: Star }`), or what these declare, come after the classes. */
function aroundClasses(statements: readonly t.Statement[], classes: readonly string[]): [t.Statement[], t.Statement[]] {
  const late = new Set(classes);
  const reads = (n: t.Node): boolean => {
    if (t.isFunction(n) || t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSInterfaceDeclaration(n) || t.isTSTypeAliasDeclaration(n)) return false;
    if (t.isIdentifier(n)) return late.has(n.name);
    if (t.isMemberExpression(n) && !n.computed) return reads(n.object);
    if (t.isObjectProperty(n) && !n.computed) return reads(n.value);
    return childNodes(n).some(({ node }) => reads(node));
  };
  const parts: [t.Statement[], t.Statement[]] = [[], []];
  for (const s of statements) {
    const isLate = !t.isImportDeclaration(s) && reads(s);
    if (isLate) for (const name of Object.keys(t.getOuterBindingIdentifiers(s))) late.add(name);
    parts[isLate ? 1 : 0].push(s);
  }
  return parts;
}

/** The type of a member of a value of this type, where the type is written out or declared in the file. */
function memberType(type: t.TSType, key: string, mod: ModuleIR, depth = 0): t.TSType | null {
  const memberIn = (members: readonly t.TSTypeElement[]): t.TSType | null => {
    const found = members.find((m) => t.isTSPropertySignature(m) && t.isIdentifier(m.key, { name: key }));
    return t.isTSPropertySignature(found) ? (found.typeAnnotation?.typeAnnotation ?? null) : null;
  };
  if (t.isTSTypeLiteral(type)) return memberIn(type.members);
  if (!t.isTSTypeReference(type) || !t.isIdentifier(type.typeName) || depth > 4) return null;
  for (const s of mod.moduleBody) {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(d) && d.id.name === type.typeName.name) return memberIn(d.body.body);
    if (t.isTSTypeAliasDeclaration(d) && d.id.name === type.typeName.name) return memberType(d.typeAnnotation, key, mod, depth + 1);
  }
  return null;
}

/** Whether a component is asked to draw the element it is given instead of its own (Radix's `asChild`). */
function drawsGiven(child: ComponentIR | null, attrs: readonly AttrNode[]): boolean {
  const key = child?.asChildProp;
  return !!key && attrs.some((a) => (a.kind === 'bool' && a.name === key) || (a.kind === 'expr' && a.name === key && !t.isBooleanLiteral(unwrap(a.expr), { value: false })));
}

/** Whether a handler (inline, or a function of the component it names) calls `preventDefault()`. */
function callsPreventDefault(handler: t.Node, comp: ComponentIR): boolean {
  const named = t.isIdentifier(handler) ? comp.items.find((i) => i.kind === 'function' && i.name === handler.name) : undefined;
  const code: t.Node | null = named && named.kind === 'function' ? named.node : t.isFunction(handler) ? handler : null;
  let found = false;
  if (code)
    t.traverseFast(code, (x) => {
      if (t.isCallExpression(x) && (t.isMemberExpression(x.callee) || t.isOptionalMemberExpression(x.callee)) && t.isIdentifier(x.callee.property, { name: 'preventDefault' })) found = true;
    });
  return found;
}

/** DOM properties a React prop sets: bound as properties, so `false` removes them as React does. */
const DOM_PROPERTIES: Record<string, string> = {
  disabled: 'disabled', checked: 'checked', hidden: 'hidden', readonly: 'readOnly', readOnly: 'readOnly', required: 'required',
  multiple: 'multiple', selected: 'selected', value: 'value', muted: 'muted', indeterminate: 'indeterminate', open: 'open',
  autofocus: 'autofocus', autoplay: 'autoplay', loop: 'loop', controls: 'controls', playsinline: 'playsInline', playsInline: 'playsInline',
};

/** The inputs of `@lucide/angular`'s icon directives: any other prop of an icon is an attribute of its `<svg>`. */
const LUCIDE_INPUTS = new Set(['title', 'class', 'size', 'width', 'height', 'color', 'strokeWidth', 'absoluteStrokeWidth', 'nonScalingStroke', 'lucideIcon']);

/** Type names that need no import. */
const GLOBAL_TYPES = new Set(['Record', 'Partial', 'Required', 'Readonly', 'Pick', 'Omit', 'Array', 'ReadonlyArray', 'Promise', 'Map', 'Set', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'FocusEvent', 'Event', 'WheelEvent', 'TouchEvent', 'DragEvent', 'Element', 'SVGElement', 'HTMLDivElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLCanvasElement', 'HTMLImageElement', 'HTMLSpanElement', 'Date', 'RegExp', 'Function', 'ReturnType', 'Parameters', 'NonNullable', 'Exclude', 'Extract']);


/** Names a template knows without the class. */
const TEMPLATE_KEYWORDS = new Set(['undefined', 'null', 'true', 'false', 'this', '$event', '$index', '$count', '$first', '$last', '$even', '$odd', '$any']);

export function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();
}

/**
 * The element selector of a converted component: one prefix for every component, as Angular's style guide asks
 * (`Card` → `ui-card`, `CardHeader` → `ui-card-header`), so the components of a conversion read as one set and none
 * takes a name a browser's own or another library's element may have.
 */
export function selectorOf(name: string): string {
  const k = kebab(name);
  return k.startsWith('ui-') ? k : `ui-${k}`;
}

/** The output a callback prop becomes: `onValueChange` → `valueChange`; DOM event names keep `on` (see above). */
export function outputName(key: string): string {
  const bare = key.charAt(2).toLowerCase() + key.slice(3);
  return DOM_EVENT_NAMES.has(bare.toLowerCase()) ? key : bare;
}

/** React's types of a component value, which an Angular input holds as a component class (`Type<unknown>`). */
const COMPONENT_TYPES = new Set(['ComponentType', 'FC', 'FunctionComponent', 'ElementType', 'ComponentClass']);
const lucideClass = (name: string): string => `Lucide${name.replace(/^Lucide/, '').replace(/Icon$/, '')}`;
const lucideAttr = (name: string): string => {
  const c = lucideClass(name);
  return c.charAt(0).toLowerCase() + c.slice(1);
};

/** How a component binding is read and written in Angular. */
type Access =
  | { kind: 'signal'; member: string }
  | { kind: 'field'; member: string }
  | { kind: 'output'; member: string; carries?: boolean; type?: t.TSType | null }
  | { kind: 'setter'; member: string; type?: t.TSType | null }
  /** `templateRef`: the template variable the query finds (the member's name unless the template reads the member) */
  | { kind: 'viewChild'; member: string; templateRef?: string }
  /** a ref on a child component: its instance (`element`: the child hands over its element, `el`) */
  | { kind: 'component'; member: string; element: boolean; templateRef: string }
  | { kind: 'holder'; member: string; key: string | null };

/** Member groups. Values from the React body (state, refs, derived) share one group and keep their source order: a
 * field initializer may read the fields above it, as the React body reads the values computed before. */
/** Calls that only build or read a value (Angular reactive primitives, a media query): a member nobody reads can go. */
const PURE_CALLS: ReadonlySet<string> = new Set(['signal', 'computed', 'linkedSignal', 'viewChild', 'viewChildren', 'contentChild', 'contentChildren', 'matchMedia']);

/** The unique id the emitter gives `useId()`: `` `ng-${nextId++}` ``, which costs nothing when nobody reads it. */
const isIdCounter = (e: t.Node): boolean => t.isTemplateLiteral(e) && e.expressions.length === 1 && t.isUpdateExpression(e.expressions[0]) && t.isIdentifier(e.expressions[0].argument, { name: 'nextId' });

const ORDER = { input: 0, output: 1, query: 2, inject: 3, function: 4, state: 5, field: 5, derived: 5, handler: 8, expose: 9, exposed: 10 } as const;

interface Member {
  node: t.ClassProperty | t.ClassMethod;
  order: number;
  /** values taken from the React source still need the class rewrite */
  raw: boolean;
  /** a block value's own local, which shares the binding's name */
  skip?: string;
}

type Severity = 'error' | 'warning' | 'info';

/** Whether a component may call one of its callbacks with a function: `onStep: Dispatch<SetStateAction<number>>`. */
function handsFunctions(child: ComponentIR, key: string): boolean {
  const type = child.declared.get(key)?.type ?? child.props.find((p) => p.key === key)?.type;
  if (!type) return false;
  if (/\bSetStateAction\b/.test(printExpr(type))) return true;
  const fn = t.isTSUnionType(type) ? type.types.map((one) => (t.isTSParenthesizedType(one) ? one.typeAnnotation : one)).find((one) => t.isTSFunctionType(one)) : type;
  const given = t.isTSFunctionType(fn) ? fn.parameters[0] : undefined;
  let holds = false;
  if (given) t.traverseFast(given, (n) => void (holds ||= t.isTSFunctionType(n)));
  return holds;
}

/**
 * A state's setter as a value, handed to other code: `(value: T | ((previous: T) => T)) => …`, which takes a value or a
 * function of the one before, as React's does.
 */
function setterOf(signal: t.Expression, type: t.TSType | null, generic = false): t.Expression {
  // the parameters never shadow the signal it sets (a hook's state named `value`)
  const named = (name: string, other: string): t.Identifier => t.identifier(t.isIdentifier(signal, { name }) ? other : name);
  const value = named('value', 'next');
  const previous = named('previous', 'prior');
  const typed = (): t.TSType => (type ? t.cloneNode(type, true) : t.tsAnyKeyword());
  const change = t.tsParenthesizedType(t.tsFunctionType(null, [Object.assign(t.cloneNode(previous), { typeAnnotation: t.tsTypeAnnotation(typed()) })], t.tsTypeAnnotation(typed())));
  // a state that holds functions: which of the two a function is, the types cannot tell apart
  // (and a value typed by the hook's own `T` may be one)
  let holdsFunctions = generic && !!type;
  if (type) t.traverseFast(type, (n) => void (holdsFunctions ||= t.isTSFunctionType(n)));
  const param = Object.assign(t.cloneNode(value), { typeAnnotation: t.tsTypeAnnotation(type ? t.tsUnionType([t.isTSFunctionType(type) ? t.tsParenthesizedType(typed()) : typed(), change]) : typed()) });
  const called = holdsFunctions ? t.parenthesizedExpression(t.tsAsExpression(value, change)) : value;
  const next = t.conditionalExpression(t.binaryExpression('===', t.unaryExpression('typeof', value), t.stringLiteral('function')), t.callExpression(called, [previous]), generic && type ? t.tsAsExpression(t.cloneNode(value), typed()) : value);
  return t.arrowFunctionExpression([param], t.callExpression(t.memberExpression(signal, t.identifier('update')), [t.arrowFunctionExpression([previous], next)]));
}

/** One component class (or, with `self` off, one hook function): its members and how bindings are reached. */
class AngularScope {
  readonly access = new Map<string, Access>();
  readonly members: Member[] = [];
  readonly ctor: t.Statement[] = [];
  /** ngOnInit statements (taken from the React source, still to be rewritten) */
  readonly init: t.Statement[] = [];
  readonly exposed = new Set<string>();
  /** CSS for the decorator's `styles` (from `<style>` elements) */
  readonly styles: t.Expression[] = [];
  readonly typeImports: TypeImport[] = [];
  readonly uses = new Set<string>();
  /** the component's own element is a field React controls, which its constructor keeps at what it holds */
  controlsHost = false;
  /** components of this conversion the class reads as values (an NgComponentOutlet creates them): their classes stay */
  readonly values = new Set<string>();
  /** fields set in ngOnInit (see lazyMember) */
  readonly lazy = new Set<string>();
  /** ngOnInit statements that are class code already */
  readonly writtenInit = new WeakSet<t.Statement>();
  readonly cores: t.Statement[][] = [];
  /** prop types copied from other files: their names are imported from there */
  readonly foreign: { type: t.TSType; file: string }[] = [];
  /** prop keys whose input has a default (never undefined unless bound so) */
  readonly defaulted = new Set<string>();
  /** whether an element ref passed on whole only goes to code that reads it (see escapesOnlyToReaders) */
  escapesToReaders: (name: string) => boolean = () => false;
  /** whether what a `[a, b]` pattern takes apart is a list, whose members stand at their places */
  isList: (pattern: t.ArrayPattern) => boolean = () => false;
  /** the class names the motion directive's props type */
  motionType = false;
  /** the class takes `hasChildren` (see asksForChildren) */
  asksForChildren = false;
  /** the rest props are Framer's MotionProps, spread on a motion element (see declareProps) */
  motionRest = false;
  /** functions of `motion` the class calls (Framer's value hooks) */
  readonly motionImports = new Set<string>();
  /** members made from useMotionTemplate: motion values, as Framer's value hooks' are */
  readonly motionTemplates = new Set<string>();
  /** the element the rest props are spread on, when the props inherit its attributes */
  htmlRest: string | null = null;
  /** the input that carries the rest props a parent writes beyond the common attributes (see restTarget) */
  restInput: string | null = null;
  /** prop keys whose input has no default and may be left unbound (it holds undefined then) */
  readonly optionalInputs = new Set<string>();
  /** script items already declared another way (props destructured from the props object) */
  readonly handled = new Set<ScriptItem>();
  private destroyName: string | null = null;
  /** the element ref a handle hands over (`() => inputRef.current!`): its query is the public `el` a parent reads */
  forwardEl: string | null = null;
  /** `useReducedMotion` is Framer Motion's here (a local hook of that name stays a call) */
  framerReducedMotion = false;
  /** refs put on a child component (`<Player ref={player} />`): the child's class and whether it hands over an element */
  readonly componentRefs = new Map<string, { tag: string; element: boolean }>();
  /** the forwarded ref passed on to child components' handles (passed-handle.ts): each target's template variable */
  passed: { plan: PassedHandle; refs: Map<ElementNode, string>; printed: Set<ElementNode> } | null = null;

  constructor(
    readonly ir: FunctionIR,
    readonly alloc: NameAllocator,
    readonly facts: ModuleFacts,
    readonly self: boolean,
    readonly api: (name: string) => string,
    readonly warn: (code: string, message: string, severity?: Severity, line?: number) => void,
    /** TypeScript's type for a binding the React code leaves to inference */
    readonly infer: (name: string) => t.TSType | null = () => null,
  ) {}

  type(type: t.TSType | null): t.TSType | null {
    return type ? mapReactTypes(t.cloneNode(type, true), 'angular', this.facts.reactNames, this.typeImports) : null;
  }

  ref(member: string): t.Expression {
    return this.self ? t.memberExpression(t.thisExpression(), t.identifier(member)) : t.identifier(member);
  }

  member(order: number, name: string, value: t.Expression | null, opts: { access?: 'protected' | 'private' | 'public'; readonly?: boolean; type?: t.TSType | null; raw?: boolean; skip?: string } = {}): void {
    const prop = t.classProperty(t.identifier(name), value);
    prop.accessibility = opts.access ?? 'protected';
    prop.readonly = opts.readonly !== false;
    if (opts.type) prop.typeAnnotation = t.tsTypeAnnotation(opts.type);
    // the body's values keep the order they are declared in (sort is stable, so equal groups keep insertion order)
    this.members.push({ node: prop, order, raw: opts.raw ?? true, ...(opts.skip ? { skip: opts.skip } : {}) });
  }

  /** `artTemplate`: the template a node prop holds, when a parent passed markup (else null). */
  templateOf(member: string): string {
    const name = `${member}Template`;
    if (!this.has(name)) {
      this.alloc.reserve(name);
      const value = t.identifier('value');
      const read = t.blockStatement([
        t.variableDeclaration('const', [t.variableDeclarator(value, t.callExpression(this.ref(member), []))]),
        t.returnStatement(t.conditionalExpression(t.binaryExpression('instanceof', value, t.identifier(this.api('TemplateRef'))), value, t.nullLiteral())),
      ]);
      this.member(ORDER.derived, name, t.callExpression(t.identifier(this.api('computed')), [t.arrowFunctionExpression([], read)]), { raw: false });
    }
    return name;
  }

  /**
   * A field whose first value reads inputs: declared here, set in ngOnInit (`init`), in source order. `written`: the
   * value is class code already (not React code to rewrite).
   */
  lazyMember(name: string, type: t.TSType, value: t.Expression, opts: { access?: 'private' | 'protected'; written?: boolean } = {}): void {
    this.lazy.add(name);
    const prop = t.classProperty(t.identifier(name));
    prop.accessibility = opts.access ?? 'private';
    prop.definite = true;
    prop.typeAnnotation = t.tsTypeAnnotation(type);
    this.members.push({ node: prop, order: ORDER.field, raw: false });
    const set = t.expressionStatement(t.assignmentExpression('=', t.memberExpression(t.thisExpression(), t.identifier(name)), value));
    if (opts.written) this.writtenInit.add(set);
    this.init.push(set);
  }

  /** React types left in script code (`React.CSSProperties`) as their Angular-side types. */
  types<T extends t.Node>(node: T): T {
    // `typeof step` for a value of the component (now a member): the type TypeScript gave it
    t.traverseFast(node, (n) => {
      for (const c of childNodes(n)) {
        const q = c.node;
        if (!t.isTSTypeQuery(q) || !t.isIdentifier(q.exprName) || !this.access.has(q.exprName.name)) continue;
        const type = this.infer(q.exprName.name);
        if (!type) continue;
        const value: unknown = Reflect.get(n, c.key);
        if (c.index !== null && Array.isArray(value)) value[c.index] = t.cloneNode(type, true);
        else Reflect.set(n, c.key, t.cloneNode(type, true));
      }
    });
    return mapReactTypes(node, 'angular', this.facts.reactNames, this.typeImports);
  }

  has(name: string): boolean {
    return this.members.some((m) => t.isIdentifier(m.node.key, { name }));
  }

  destroyRef(): t.Expression {
    if (!this.destroyName) {
      this.destroyName = this.alloc.alloc('destroyRef');
      this.alloc.reserve(this.destroyName);
      this.member(ORDER.inject, this.destroyName, t.callExpression(t.identifier(this.api('inject')), [t.identifier(this.api('DestroyRef'))]), { access: 'private', raw: false });
    }
    return this.ref(this.destroyName);
  }

  /** Reads a binding in script code: `this.count()`, `this.label`, `this.canvas()?.nativeElement`. */
  read(name: string): t.Expression {
    const a = this.access.get(name);
    if (!a && this.ir.bindings.get(name)?.kind === 'propsObject' && this.self) return t.callExpression(this.ref(this.propsValue(name)), []);
    if (!a) return t.identifier(name);
    switch (a.kind) {
      case 'signal':
        return t.callExpression(this.ref(a.member), []);
      case 'viewChild':
        return t.optionalMemberExpression(t.callExpression(this.ref(a.member), []), t.identifier('nativeElement'), false, true);
      case 'component': {
        const instance = t.callExpression(this.ref(a.member), []);
        if (!a.element) return instance;
        return t.optionalMemberExpression(t.optionalCallExpression(t.optionalMemberExpression(instance, t.identifier('el'), false, true), [], false), t.identifier('nativeElement'), false, true);
      }
      case 'holder': {
        return a.key === null ? this.ref(a.member) : /^\d+$/.test(a.key) ? t.memberExpression(this.ref(a.member), t.numericLiteral(Number(a.key)), true) : t.memberExpression(this.ref(a.member), t.identifier(a.key));
      }
      case 'setter':
        return setterOf(this.ref(a.member), a.type ?? this.heldBy(a.member), 'typeParams' in this.ir && !!this.ir.typeParams);
      case 'output':
        if (a.carries === false) return t.arrowFunctionExpression([], t.callExpression(t.memberExpression(this.ref(a.member), t.identifier('emit')), []));
        return t.arrowFunctionExpression([Object.assign(t.identifier('value'), a.type ? { typeAnnotation: t.tsTypeAnnotation(t.cloneNode(a.type, true)) } : {})], t.callExpression(t.memberExpression(this.ref(a.member), t.identifier('emit')), [t.identifier('value')]));
      default:
        return this.ref(a.member);
    }
  }

  /** What a signal of a hook holds, by its name, where nothing says its type: `ReturnType<typeof v>`. */
  private heldBy(member: string): t.TSType | null {
    const signal = this.ref(member);
    return t.isIdentifier(signal) ? t.tsTypeReference(t.identifier('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(signal.name))])) : null;
  }

  /** Members holding an optional callback prop (a function input that may be unbound). */
  optionalFunctions(): Set<string> {
    const out = new Set<string>();
    for (const [key, a] of this.propsKeys) if (a.kind === 'signal' && isCallbackKey(key) && this.optionalInputs.has(key)) out.add(a.member);
    return out;
  }

  /** Rewrites React script code in place: bindings through their access, setters as `.set` / `.update`, callbacks as `.emit`. */
  /** Members read as signals (inputs, state, computed values), for snapshots. */
  signals(): Set<string> {
    // the props gathered into one computed (`this.props()`) are a signal too
    return new Set([...[...this.access.values(), ...this.propsKeys.values()].filter((a) => a.kind === 'signal').map((a) => a.member), ...this.propsObjects]);
  }

  /** members that gather the props into one object (see propsValue) */
  readonly propsObjects = new Set<string>();

  /** The props as one object (inputs read, callbacks as functions that emit), for code that takes the props whole. */
  propsValue(name: string, restOnly = false): string {
    this.propsObjects.add(name);
    if (!this.has(name)) {
      const props: t.ObjectProperty[] = [];
      // an input with no value of its own that the parent left out is no key, as a prop React was not passed (so
      // `{ ...DEFAULTS, ...props }` keeps the default): those go through `given`
      const unset: t.ObjectProperty[] = [];
      const destructured = new Set('props' in this.ir ? (this.ir as ComponentIR).props.map((p) => p.key) : []);
      for (const [key, a] of this.propsKeys) {
        if (restOnly && destructured.has(key)) continue;
        const k = /^[A-Za-z_$][\w$]*$/.test(key) ? t.identifier(key) : t.stringLiteral(key);
        if (a.kind === 'signal') (this.inputMayBeUnset(a.member) ? unset : props).push(t.objectProperty(k, t.callExpression(this.ref(a.member), [])));
        else if (a.kind === 'output') {
          const args = a.carries === false ? [] : [Object.assign(t.identifier('value'), a.type ? { typeAnnotation: t.tsTypeAnnotation(t.cloneNode(a.type, true)) } : {})];
          props.push(t.objectProperty(k, t.arrowFunctionExpression(args, t.callExpression(t.memberExpression(this.ref(a.member), t.identifier('emit')), args.map((x) => t.identifier(x.name))))));
        }
      }
      this.alloc.reserve(name);
      const all: (t.ObjectProperty | t.SpreadElement)[] = [...props];
      if (unset.length) {
        this.uses.add('__given');
        all.push(t.spreadElement(t.callExpression(t.identifier('given'), [t.objectExpression(unset)])));
      }
      if (restOnly && this.restInput) all.push(t.spreadElement(t.callExpression(this.ref(this.restInput), [])));
      // lazy, so it can sit before the fields whose initializers read it
      this.member(ORDER.inject, name, t.callExpression(t.identifier(this.api('computed')), [t.arrowFunctionExpression([], t.objectExpression(all))]), { raw: false });
    }
    return name;
  }

  /** Whether an input member has no value of its own (`input<T>()`): unset, it reads undefined. */
  private inputMayBeUnset(member: string): boolean {
    const m = this.members.find((x) => t.isClassProperty(x.node) && t.isIdentifier(x.node.key, { name: member }));
    const value = m && t.isClassProperty(m.node) ? m.node.value : null;
    if (!t.isCallExpression(value) || !t.isIdentifier(value.callee, { name: this.api('input') })) return false;
    const first = value.arguments[0];
    return !first || t.isIdentifier(first, { name: 'undefined' });
  }

  /** A live `{ current }` view of an element query, for code that takes a React ref object. */
  box(member: string): t.Expression {
    const name = `${member}Box`;
    if (!this.has(name)) {
      this.uses.add('__elementBox');
      const read = t.arrowFunctionExpression([], t.optionalMemberExpression(t.callExpression(this.ref(member), []), t.identifier('nativeElement'), false, true));
      this.member(ORDER.query, name, t.callExpression(t.identifier('elementBox'), [read]), { access: 'private', raw: false });
    }
    return this.ref(name);
  }

  /** A live `{ current }` view of a child component's ref (its instance, or the element it forwards), for code that takes a React ref object. */
  componentBox(name: string, member: string): t.Expression {
    const box = `${member}Box`;
    if (!this.has(box)) {
      this.uses.add('__elementBox');
      this.member(ORDER.query, box, t.callExpression(t.identifier('elementBox'), [t.arrowFunctionExpression([], this.read(name))]), { access: 'protected', raw: false });
    }
    return this.ref(box);
  }

  /** Element queries (viewChild), for snapshots. */
  queries(): Set<string> {
    return new Set([...this.access.values()].filter((a) => a.kind === 'viewChild').map((a) => a.member));
  }

  /** Props reached through a props object (`props.size`), by key. */
  readonly propsKeys = new Map<string, Access>();

  /** (A6) Refs of a hook made at their first read: `ref.current` is `ref()` (see declareItem, case 'ref'). */
  readonly lazyRefs = new Set<string>();
  /** a hook's refs that stay `{ current }` boxes (made by `lazyBox`, see declareItem's A6): `x.current` is read as it is */
  readonly boxRefs = new Set<string>();
  /** context reads whose member has the type they have after the test that a provider is there (see declareItem, case 'context') */
  readonly narrowed = new Set<string>();

  rewrite<T extends t.Node>(node: T, skip: Set<string> = new Set()): T {
    const ir = this.ir;
    // names the compiler made up (a hoisted useId) have no binding link: free uses are matched by name
    const { free, shadowed } = freeIdentifiers(node, this.access);
    const hit = (n: t.Node): [string, Access] | null => {
      if (!t.isIdentifier(n) || shadowed.has(n)) return null;
      const name = ir.refs.get(n) ?? (free.has(n) ? n.name : undefined);
      const a = name && !skip.has(name) ? this.access.get(name) : undefined;
      return name && a ? [name, a] : null;
    };
    const propsObject = (n: t.Node): boolean => {
      if (!t.isIdentifier(n)) return false;
      const name = ir.refs.get(n);
      return !!name && ir.bindings.get(name)?.kind === 'propsObject';
    };
    // first `x.current` and `props.x`, whose object must still be the original identifier
    const first = transform(node, (n, parent) => {
      // `typeof step` in a type: what the signal gives
      if (t.isTSTypeQuery(n) && t.isIdentifier(n.exprName)) {
        const of = hit(n.exprName);
        if (of?.[1].kind !== 'signal') return null;
        const type = this.infer(of[0]);
        return type ? t.cloneNode(type, true) : t.tsTypeReference(t.identifier('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.tsQualifiedName(t.identifier('this'), t.identifier(of[1].member)))]));
      }
      // a callback passed on through a wrapper (`(...args) => onChange?.(...args)`): an output emits one value, so the
      // wrapper is the output's own function, `(value) => this.change.emit(value)`
      if (t.isArrowFunctionExpression(n) && n.params.length === 1 && t.isRestElement(n.params[0]) && t.isIdentifier(n.params[0].argument) && (t.isCallExpression(n.body) || t.isOptionalCallExpression(n.body)) && n.body.arguments.length === 1) {
        const spread = n.body.arguments[0];
        const h = hit(n.body.callee);
        if (h?.[1].kind === 'output' && t.isSpreadElement(spread) && t.isIdentifier(spread.argument, { name: n.params[0].argument.name })) return this.read(h[0]);
      }
      if (!(t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) || n.computed || !t.isIdentifier(n.property)) return null;
      if (n.property.name === 'current') {
        const h = hit(n.object);
        if (h) {
          const b = ir.bindings.get(h[0]);
          // React's `ref.current` is null when there is no element; a query reads undefined then: where the value is
          // kept or compared (not only tested or read through), it is null again
          if (h[1].kind === 'viewChild' || h[1].kind === 'component') return readThrough(n, parent) ? this.read(h[0]) : t.logicalExpression('??', this.read(h[0]), t.nullLiteral());
          if (b?.kind === 'ref' && !b.escapes && !this.boxRefs.has(h[1].member)) return this.lazyRefs.has(h[1].member) ? t.callExpression(this.ref(h[1].member), []) : this.ref(h[1].member);
        }
      }
      if (propsObject(n.object)) {
        const a = this.propsKeys.get(n.property.name);
        if (a?.kind === 'signal') return t.callExpression(this.ref(a.member), []);
        if (a?.kind === 'output') return t.memberExpression(this.ref(a.member), t.identifier('emit'));
      }
      return null;
    });
    const optionalFns = this.optionalFunctions();
    return transform(first, (n, parent) => {
      // an optional callback prop called where React's code had made sure it was given (`{onSave && <b onClick={() =>
      // onSave(x)} />}`): the class cannot see that guard, so the call is optional
      if (t.isCallExpression(n) && t.isCallExpression(n.callee) && !n.callee.arguments.length && t.isMemberExpression(n.callee.callee) && t.isThisExpression(n.callee.callee.object) && t.isIdentifier(n.callee.callee.property) && optionalFns.has(n.callee.callee.property.name)) {
        return t.optionalCallExpression(n.callee, n.arguments, true);
      }
      // Framer's useReducedMotion() is the media query it reads
      if (t.isCallExpression(n) && t.isIdentifier(n.callee, { name: 'useReducedMotion' }) && !n.arguments.length && !hit(n.callee) && this.framerReducedMotion) {
        return t.memberExpression(t.callExpression(t.memberExpression(t.identifier('window'), t.identifier('matchMedia')), [t.stringLiteral('(prefers-reduced-motion: reduce)')]), t.identifier('matches'));
      }
      if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && t.isIdentifier(n.callee)) {
        const h = hit(n.callee);
        if (h?.[1].kind === 'setter') {
          const arg = n.arguments[0];
          const updater = !!arg && (t.isArrowFunctionExpression(arg) || t.isFunctionExpression(arg));
          return t.callExpression(t.memberExpression(this.ref(h[1].member), t.identifier(updater ? 'update' : 'set')), arg && t.isExpression(arg) ? [arg] : [t.identifier('undefined')]);
        }
        if (h?.[1].kind === 'output') {
          if (n.arguments.length > 1) this.warn('angular-output-args', `${h[0]}() is called with ${n.arguments.length} arguments; an Angular output emits one value, so only the first is sent.`);
          const sent = n.arguments.slice(0, 1).filter((a): a is t.Expression => t.isExpression(a));
          // a callback whose value is optional (`onDone: (restore?: boolean) => void`) called with none sends undefined
          return t.callExpression(t.memberExpression(this.ref(h[1].member), t.identifier('emit')), sent.length || !h[1].carries ? sent : [t.identifier('undefined')]);
        }
      }
      if (t.isIdentifier(n)) {
        // the props object passed on whole (`resolvePalette(props)`): every prop, gathered into one computed value
        if (propsObject(n) && !skip.has(n.name)) return t.callExpression(this.ref(this.propsValue(n.name)), []);
        // rest props used as a value (`{ ...props }`): the props the component did not destructure, gathered
        const restName = ir.refs.get(n);
        if (restName && ir.bindings.get(restName)?.kind === 'rest' && !skip.has(restName) && this.self) return t.callExpression(this.ref(this.propsValue(restName, true)), []);
        const h = hit(n);
        if (!h) return null;
        if (h[1].kind === 'viewChild') return this.box(h[1].member);
        // a ref on a child component passed on whole (`zone={main}`): React hands over the ref object, whose `current`
        // its reader reads, so a live box of the instance (or the element it forwards)
        if (h[1].kind === 'component') return this.componentBox(h[0], h[1].member);
        if (parent && (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && parent.callee === n && (h[1].kind === 'setter' || h[1].kind === 'output')) return null;
        return this.read(h[0]);
      }
      if (t.isObjectProperty(n) && n.shorthand && !(t.isIdentifier(n.value) && t.isIdentifier(n.key) && n.value.name === n.key.name)) n.shorthand = false;
      return null;
    }) as T;
  }
}

/**
 * Identifiers in `node` named like a binding and not re-declared by anything inside `node` (parameters, locals), and
 * those that are: a local of a function inside (`valueText={(ms) => { const range = …; return range; }}` beside a
 * component's own `range`) stays the local, whatever link the name has.
 */
function freeIdentifiers(node: t.Node, access: Map<string, Access>): { free: Set<t.Identifier>; shadowed: Set<t.Identifier> } {
  const out = new Set<t.Identifier>();
  const shadowed = new Set<t.Identifier>();
  const visit = (n: t.Node, parent: t.Node | null, shadow: Set<string>): void => {
    // a type names members and types, never a binding: `{ id: string; answer: Kind }` keeps its `answer`
    if (t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n) || t.isTSTypeParameterDeclaration(n) || t.isTSInterfaceBody(n)) return;
    if (t.isIdentifier(n)) {
      if (!access.has(n.name)) return;
      if (shadow.has(n.name)) {
        shadowed.add(n);
        return;
      }
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return;
      if (parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent) || t.isClassProperty(parent) || t.isClassMethod(parent)) && parent.key === n && !parent.computed) return;
      if (parent && (t.isVariableDeclarator(parent) && parent.id === n)) return;
      out.add(n);
      return;
    }
    let inner = shadow;
    if (t.isFunction(n) || t.isBlockStatement(n) || t.isCatchClause(n)) {
      inner = new Set(shadow);
      if (t.isFunction(n)) for (const p of n.params) for (const name of Object.keys(t.getBindingIdentifiers(p, false))) inner.add(name);
      if (t.isCatchClause(n) && n.param) for (const name of Object.keys(t.getBindingIdentifiers(n.param, false))) inner.add(name);
      const body = t.isFunction(n) ? (t.isBlockStatement(n.body) ? n.body.body : []) : t.isBlockStatement(n) ? n.body : [];
      for (const s of body) for (const name of Object.keys(t.getOuterBindingIdentifiers(s))) inner.add(name);
    }
    for (const c of childNodes(n)) visit(c.node, n, inner);
  };
  visit(node, null, new Set());
  return { free: out, shadowed };
}

/**
 * A signal read more than once in a function is read once into a local at its top (`const color = this.color();`):
 * React code reads a value once per render, and TypeScript narrows a local but not a repeated call.
 */
function snapshotReads(fn: t.Function, signals: Set<string>, queries: Set<string> = new Set()): void {
  /** `this.m()` for a signal, `this.m()?.nativeElement` for an element query: the member read, or null */
  const readOf = (n: t.Node): string | null => {
    const call = (c: t.Node, set: Set<string>): string | null =>
      t.isCallExpression(c) && !c.arguments.length && t.isMemberExpression(c.callee) && t.isThisExpression(c.callee.object) && !c.callee.computed && t.isIdentifier(c.callee.property) && set.has(c.callee.property.name) ? c.callee.property.name : null;
    if ((t.isOptionalMemberExpression(n) || t.isMemberExpression(n)) && !n.computed && t.isIdentifier(n.property, { name: 'nativeElement' })) return call(n.object, queries);
    return call(n, signals);
  };
  const counts = new Map<string, number>();
  t.traverseFast(fn.body, (n) => {
    const name = readOf(n);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  });
  // names the function already uses for something else (declarations and plain references, not property names)
  const taken = new Set<string>();
  transform(t.cloneNode(fn, true), (n, parent) => {
    if (!t.isIdentifier(n)) return null;
    if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
    if (parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed && !(t.isObjectProperty(parent) && parent.shorthand)) return null;
    taken.add(n.name);
    return null;
  });
  const names = [...counts].filter(([, count]) => count > 1).map(([name]) => name);
  if (!names.length) return;
  // the local takes the member's name, or `<name>Value` when the function already uses that name
  const locals = new Map<string, string>();
  for (const name of names) {
    let local = name;
    for (let i = 1; taken.has(local); i++) local = i === 1 ? `${name}Value` : `${name}Value${i}`;
    taken.add(local);
    locals.set(name, local);
  }
  const original = new Map<string, t.Expression>();
  transform(fn.body, (n) => {
    const name = readOf(n);
    const local = name ? locals.get(name) : undefined;
    if (!name || !local) return null;
    if (!original.has(name)) original.set(name, t.cloneNode(n as t.Expression, true));
    return t.identifier(local);
  });
  const reads = names.map((name) => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(locals.get(name) ?? name), original.get(name) ?? t.identifier('undefined'))]));
  if (t.isBlockStatement(fn.body)) fn.body.body.unshift(...reads);
  else fn.body = t.blockStatement([...reads, t.returnStatement(fn.body)]);
}

/** Applies `snapshotReads` to the functions a member or constructor statement holds (an effect's untracked body, not its tracked reads). */
function snapshotIn(node: t.Node, signals: Set<string>, queries: Set<string>): void {
  const visit = (n: t.Node): void => {
    if (t.isFunction(n)) {
      let untrackedBody: t.Function | null = null;
      t.traverseFast(n.body, (c) => {
        if (t.isCallExpression(c) && t.isIdentifier(c.callee, { name: 'untracked' }) && t.isFunction(c.arguments[0])) untrackedBody = c.arguments[0] as t.Function;
      });
      if (untrackedBody) snapshotReads(untrackedBody, signals, queries);
      else snapshotReads(n, signals, queries);
      return;
    }
    for (const c of childNodes(n)) visit(c.node);
  };
  visit(node);
}

/**
 * React types a drag's `dataTransfer` and a clipboard event's `clipboardData` as always there; the DOM's may be null
 * (an event made by script). In a handler of a real event they are there: `event.dataTransfer!`.
 */
function eventDataPresent(node: t.Node, name: string): void {
  t.traverseFast(node, (n) => {
    // `event.dataTransfer.setData(…)`: the member read through is the one asserted
    if (!t.isMemberExpression(n) && !t.isOptionalMemberExpression(n)) return;
    const inner = n.object;
    if (t.isMemberExpression(inner) && !inner.computed && t.isIdentifier(inner.object, { name }) && t.isIdentifier(inner.property) && /^(dataTransfer|clipboardData)$/.test(inner.property.name)) n.object = t.tsNonNullExpression(inner);
  });
}

/** What a parent is told through: an input's value (`this.onPick()`, or a name that holds it), one of two (`this.onPick() ?? own`), or an output's `emit`. */
function isGivenFunction(callee: t.Node, held: ReadonlySet<string>): boolean {
  const e = t.isParenthesizedExpression(callee) || t.isTSNonNullExpression(callee) ? callee.expression : callee;
  if (e !== callee) return isGivenFunction(e, held);
  if (t.isIdentifier(e)) return held.has(e.name);
  if (t.isLogicalExpression(e)) return isGivenFunction(e.left, held) || isGivenFunction(e.right, held);
  if (t.isMemberExpression(e)) return t.isIdentifier(e.property, { name: 'emit' }) && t.isMemberExpression(e.object) && t.isThisExpression(e.object.object);
  return t.isCallExpression(e) && !e.arguments.length && t.isMemberExpression(e.callee) && t.isThisExpression(e.callee.object);
}

/**
 * React's `KeyboardEvent<HTMLButtonElement>` maps to `KeyboardEvent & { currentTarget: HTMLButtonElement }`, which the
 * `$event` of an Angular template is not. Handler parameters take the plain DOM event, and each read of
 * `event.currentTarget` (or `event.target`, for change events) states the element: `(event.currentTarget as HTMLButtonElement)`.
 */
export function plainEventParams(node: t.Node): void {
  t.traverseFast(node, (fn) => {
    if (!t.isFunction(fn)) return;
    for (const p of fn.params) {
      if (!t.isIdentifier(p) || !p.typeAnnotation || !t.isTSTypeAnnotation(p.typeAnnotation)) continue;
      const type = p.typeAnnotation.typeAnnotation;
      // `PointerEvent<El> | MouseEvent<El>` too: each member is the DOM event with the element promised
      const parts = t.isTSUnionType(type) ? type.types : [type];
      const events: t.TSTypeReference[] = [];
      const promised = new Map<string, t.TSType>();
      for (const part of parts) {
        // `KeyboardEvent & { currentTarget: Element } & { currentTarget: HTMLButtonElement }`: the last promise is the
        // narrowest (React's default element, then the one the handler sits on)
        if (!t.isTSIntersectionType(part)) break;
        const flat = (x: t.TSType): t.TSType[] => (t.isTSIntersectionType(x) ? x.types.flatMap(flat) : t.isTSParenthesizedType(x) ? flat(x.typeAnnotation) : [x]);
        const [event, ...extras] = flat(part);
        if (!event || !t.isTSTypeReference(event) || !t.isIdentifier(event.typeName) || !/Event$/.test(event.typeName.name) || !extras.every((x) => t.isTSTypeLiteral(x))) break;
        events.push(event);
        const own = new Map<string, t.TSType>();
        for (const extra of extras) if (t.isTSTypeLiteral(extra)) for (const m of extra.members) if (t.isTSPropertySignature(m) && t.isIdentifier(m.key) && m.typeAnnotation) own.set(m.key.name, m.typeAnnotation.typeAnnotation);
        for (const [key, value] of own) if (!promised.has(key)) promised.set(key, value);
      }
      if (events.length !== parts.length || !promised.has('currentTarget')) continue;
      p.typeAnnotation = t.tsTypeAnnotation(events.length === 1 ? (events[0] as t.TSTypeReference) : t.tsUnionType(events));
      const name = p.name;
      // handed on to a function a parent gave (`this.onPick()?.(event)`), whose type may ask for that element
      const whole = events.length === 1 ? t.tsIntersectionType([events[0] as t.TSTypeReference, t.tsTypeLiteral([...promised].map(([key, value]) => t.tsPropertySignature(t.identifier(key), t.tsTypeAnnotation(value))))]) : null;
      const held = new Set<string>();
      t.traverseFast(fn.body, (n) => {
        if (t.isVariableDeclarator(n) && t.isIdentifier(n.id) && n.init && isGivenFunction(n.init, held)) held.add(n.id.name);
      });
      transform(fn.body, (n, parent) => {
        if (whole && t.isIdentifier(n, { name }) && (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && parent.arguments.includes(n) && isGivenFunction(parent.callee, held)) return t.tsAsExpression(t.identifier(name), t.cloneNode(whole, true));
        if (!t.isMemberExpression(n) || n.computed || !t.isIdentifier(n.object, { name }) || !t.isIdentifier(n.property)) return null;
        const element = promised.get(n.property.name);
        return element ? t.parenthesizedExpression(t.tsAsExpression(t.memberExpression(t.identifier(name), t.identifier(n.property.name)), t.cloneNode(element, true))) : null;
      });
    }
    // React's `event.nativeEvent` is the DOM event itself, which an Angular handler already holds
    for (const p of fn.params) {
      if (!t.isIdentifier(p) || !p.typeAnnotation || !t.isTSTypeAnnotation(p.typeAnnotation)) continue;
      const type = p.typeAnnotation.typeAnnotation;
      const domEvent = (x: t.TSType): boolean => t.isTSTypeReference(x) && t.isIdentifier(x.typeName) && /Event$/.test(x.typeName.name);
      if (!(t.isTSUnionType(type) ? type.types.every(domEvent) : domEvent(type))) continue;
      const name = p.name;
      transform(fn.body, (n) => ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.object, { name }) && t.isIdentifier(n.property, { name: 'nativeEvent' }) ? t.identifier(name) : null));
      eventDataPresent(fn.body, name);
    }
  });
}

/**
 * A hook's options passed live (`{ get size() { return size; } }` from ir/live-args): in class code a getter's `this` is
 * the object, not the component, so the object becomes `live(() => ({ size: this.size() }))`, read fresh on each access.
 * Returns whether the helper is needed.
 */
function liveObjects(node: t.Node): boolean {
  let used = false;
  transform(node, (n) => {
    if (!t.isObjectExpression(n) || !n.properties.some((p) => t.isObjectMethod(p) && p.kind === 'get')) return null;
    let readsThis = false;
    t.traverseFast(n, (x) => {
      if (t.isThisExpression(x)) readsThis = true;
    });
    if (!readsThis) return null;
    used = true;
    // each value read when it is asked for (a hook reading one option at setup reads no other input then)
    const props = n.properties.map((p) => {
      if (t.isObjectMethod(p) && p.kind === 'get') {
        const ret = p.body.body.length === 1 && t.isReturnStatement(p.body.body[0]) ? p.body.body[0].argument : null;
        return t.objectProperty(p.key, t.arrowFunctionExpression([], ret ?? p.body), p.computed);
      }
      return t.isObjectProperty(p) && t.isExpression(p.value) ? t.objectProperty(p.key, t.arrowFunctionExpression([], p.value), p.computed) : p;
    });
    return t.callExpression(t.identifier('live'), [t.objectExpression(props)]);
  });
  return used;
}

/** Copies the binding links of `from` onto a deep copy of it (the class rewrite finds bindings by node identity). */
function cloneLinked<T extends t.Node>(from: T, refs: WeakMap<t.Node, string>): T {
  const copy = t.cloneNode(from, true);
  const pair = (a: t.Node, b: t.Node): void => {
    const name = refs.get(a);
    if (name) refs.set(b, name);
    // a deep copy has the same shape: the children pair up in order
    const theirs = childNodes(b);
    childNodes(a).forEach((c, i) => {
      const other = theirs[i];
      if (other) pair(c.node, other.node);
    });
  };
  pair(from, copy);
  return copy;
}

/** Template syntax Angular parses: a computed key that is a plain string (`['--x']: v`) is written as a string key. */
function templateForm(e: t.Expression): t.Expression {
  return transform(e, (n) => {
    if ((t.isObjectProperty(n) || t.isObjectMethod(n)) && n.computed && (t.isStringLiteral(n.key) || t.isNumericLiteral(n.key))) n.computed = false;
    return null;
  }) as t.Expression;
}

/** Class code as the template writes it: `this.` dropped, types stripped, string keys plain. */
function dropThis(e: t.Expression): t.Expression {
  return templateForm(templateTypes(transform(e, (n) => (t.isMemberExpression(n) && t.isThisExpression(n.object) && !n.computed && !(t.isIdentifier(n.property) && EXPRESSION_KEYWORDS.has(n.property.name)) ? n.property : null)) as t.Expression));
}

/**
 * The motion directive's own `MotionProps` type, as the class names it: not the React package's type of the same name
 * (a file importing `MotionProps` from Framer Motion has that one read as `unknown`).
 */
const DIRECTIVE_TYPES = new WeakSet<t.Node>();

/** Words Angular's expression lexer reads as keywords: a member named one (an `as` prop) is read through `this`. */
const EXPRESSION_KEYWORDS: ReadonlySet<string> = new Set(['as', 'var', 'let', 'if', 'else', 'in', 'typeof', 'void']);

/** Whether an Angular template takes the expression as it is (no `new`, `++`, bitwise, `delete`, statement bodies). */
function templateSafe(e: t.Node, statement: boolean): boolean {
  let ok = true;
  t.traverseFast(e, (n) => {
    if (t.isNewExpression(n) || t.isUpdateExpression(n) || t.isSequenceExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isClass(n)) ok = false;
    if (t.isBinaryExpression(n) && ['|', '&', '^', '<<', '>>', '>>>'].includes(n.operator)) ok = false;
    if (t.isUnaryExpression(n) && (n.operator === '~' || n.operator === 'delete')) ok = false;
    if (t.isAssignmentExpression(n) && (!statement || n.operator !== '=')) ok = false;
    if (t.isFunction(n) && t.isBlockStatement(n.body)) ok = false;
    // the template parser takes arrows with plain parameters only, no `function`, no computed keys, no regex
    if (t.isFunctionExpression(n) || (t.isArrowFunctionExpression(n) && !n.params.every((p) => t.isIdentifier(p)))) ok = false;
    if ((t.isObjectProperty(n) || t.isObjectMethod(n)) && n.computed && !t.isStringLiteral(n.key) && !t.isNumericLiteral(n.key)) ok = false;
    if (t.isObjectMethod(n) || t.isRegExpLiteral(n) || t.isTaggedTemplateExpression(n)) ok = false;
  });
  return ok;
}

/** Whether a function in the expression reads `target` or `currentTarget` of its first parameter (an event). */
function readsEventElement(e: t.Node): boolean {
  let found = false;
  t.traverseFast(e, (fn) => {
    if (!t.isFunction(fn) || !t.isIdentifier(fn.params[0])) return;
    const param = fn.params[0].name;
    t.traverseFast(fn.body, (n) => {
      if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.object, { name: param }) && t.isIdentifier(n.property) && /^(target|currentTarget)$/.test(n.property.name)) found = true;
    });
  });
  return found;
}

/** Whether evaluating an expression changes nothing (no call, assignment, update, construction, await or yield). */
function isPure(e: t.Expression): boolean {
  let pure = true;
  t.traverseFast(e, (n) => {
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isTaggedTemplateExpression(n)) pure = false;
  });
  return pure;
}

/** Whether a test is a constant, and which: `undefined`, `null`, a literal, `!` of one; null when it reads anything. */
function constantTruth(e: t.Expression): boolean | null {
  if (t.isIdentifier(e, { name: 'undefined' }) || t.isNullLiteral(e)) return false;
  if (t.isUnaryExpression(e, { operator: 'void' }) && (t.isLiteral(e.argument) || t.isIdentifier(e.argument, { name: 'undefined' }))) return false;
  if (t.isBooleanLiteral(e)) return e.value;
  if (t.isNumericLiteral(e)) return e.value !== 0 && !Number.isNaN(e.value);
  if (t.isStringLiteral(e)) return e.value !== '';
  if (t.isUnaryExpression(e, { operator: '!' })) {
    const inner = constantTruth(e.argument);
    return inner === null ? null : !inner;
  }
  if (t.isParenthesizedExpression(e) || t.isTSAsExpression(e) || t.isTSNonNullExpression(e)) return constantTruth(e.expression);
  // a literal compared with null or undefined (`true != null`, a children test read as given)
  if (t.isBinaryExpression(e) && ['==', '!=', '===', '!=='].includes(e.operator) && (t.isBooleanLiteral(e.left) || t.isNumericLiteral(e.left) || t.isStringLiteral(e.left)) && (t.isNullLiteral(e.right) || t.isIdentifier(e.right, { name: 'undefined' }))) {
    return e.operator.startsWith('!');
  }
  return null;
}

/**
 * A test whose value is known (a parameter left out of an inlined render helper: `slat ? '' : image.alt` with no
 * `slat` reads `undefined ? '' : image.alt`) is decided: the strict template check rejects a test that is always falsy.
 */
function foldConstantTests(e: t.Expression): t.Expression {
  const out = foldConstantNodes(e);
  return t.isExpression(out) ? out : e;
}

/** foldConstantTests over any node (a statement, a function). */
function foldConstantNodes(e: t.Node): t.Node {
  const fold = (n: t.Expression): t.Expression | null => {
    if (t.isConditionalExpression(n)) {
      const known = constantTruth(n.test);
      return known === null ? null : known ? n.consequent : n.alternate;
    }
    if (t.isLogicalExpression(n) && n.operator !== '??') {
      const known = constantTruth(n.left);
      if (known === null) return null;
      return (n.operator === '&&') === known ? n.right : n.left;
    }
    // `!undefined`, `!!undefined`: what a part left out answers, said as itself
    if (t.isUnaryExpression(n, { operator: '!' }) && !t.isBooleanLiteral(n.argument)) {
      const known = constantTruth(n.argument);
      return known === null ? null : t.booleanLiteral(!known);
    }
    return null;
  };
  // children first (transform visits them before the node), so a chosen branch is already folded
  return transform(e, (n) => {
    if (!t.isExpression(n)) return null;
    let folded: t.Expression | null = null;
    for (let next = fold(n); next; next = fold(next)) folded = next;
    return folded;
  });
}

/** The wider spaces of Unicode Angular takes for white space of the file: a run of them becomes one ordinary space, a text of nothing else goes. */
const WIDE_SPACES = /^[\u1680\u180e\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$|[ \t\n\r\f\v]*[\u1680\u180e\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff][\s\ufeff]+|[ \t\n\r\f\v]+[\u1680\u180e\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/g;

/** Spaces as a value, which Angular leaves as they are (`{{ '\u2003' }}`); all but the ordinary one are written by number. */
const spaceValue = (s: string): string => `{{ '${s.replace(/[\n\r]/g, ' ').replace(/[^ ]/g, (x) => `\\u${x.charCodeAt(0).toString(16).padStart(4, '0')}`)}' }}`;

/**
 * Text in an Angular template: `{`, `}` and `@` start syntax; a space between elements must say so (`&ngsp;`). A no-break
 * space is text, and written by its name; other spaces Angular would take out stay in a value.
 */
function escapeNgText(s: string): string {
  if (isBlankText(s)) return s.length ? '&ngsp;' : '';
  const plain = (x: string): string => nameSpaces(x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\{/g, '&#123;').replace(/\}/g, '&#125;').replace(/@/g, '&#64;'));
  let out = '';
  let at = 0;
  for (const m of s.matchAll(WIDE_SPACES)) {
    out += plain(s.slice(at, m.index)) + spaceValue(m[0]);
    at = m.index + m[0].length;
  }
  return out + plain(s.slice(at));
}

interface TemplateDeps {
  mod: ModuleIR;
  inline: Map<string, ComponentIR>;
  /** component names that are classes (this file's or imported) */
  components: Set<string>;
  icons: ReadonlyMap<string, string>;
  /** a rendered component's IR (this file's or an imported one), to bind its callbacks the way it declares them */
  childOf: (tag: string) => ComponentIR | null;
  /** A component another one renders, found from that one's own file. */
  childOfAny: (parent: ComponentIR, tag: string) => ComponentIR | null;
  /** whether a component takes a parent's markup for a prop as a template it tells apart itself, or why not */
  receivesMarkup: (tag: string, prop: string) => string | null;
  /** the prop keys a component of this file takes, with their defaults (null for imported ones) */
  propsOf: (name: string) => Map<string, t.Expression | null> | null;
  /** TypeScript's type for an identifier of the React source (a loop row's name), as the Angular file writes it */
  typeOf: (id: t.Identifier) => t.TSType | null;
  /** TypeScript's type for a parameter of a function the React source passes (by position), as the Angular file writes it */
  paramType: (fn: t.ArrowFunctionExpression | t.FunctionExpression, index: number) => t.TSType | null;
  /** whether a module name is a constant string (a CSS text a decorator can name) */
  constantText: (name: string) => boolean;
  /** whether a component is its root element (host-form.ts plainHostFor), and what the file calls `controlField` */
  isHostless: (comp: ComponentIR) => boolean;
  controlField: string;
  /**
   * The keys of an object a spread passes (`<Row {...item} />`), from the type React's checker gives it, each optional
   * or not; null when that type is not a plain object type this conversion can see into (a union, an index signature,
   * HTML attributes)
   */
  spreadKeys: (e: t.Expression) => Map<string, boolean> | null;
  /** whether a value of a component that is used as a tag names an element or is a component */
  tagKind: (comp: ComponentIR, name: string) => ReturnType<typeof tagKindOf>;
  /** the type React's checker gives a source expression (null when unknown) */
  exprType: (e: t.Expression) => t.TSType | null;
  /** whether React's checker says every value of a source expression can be called (a component) */
  callable: (e: t.Expression) => boolean;
  /** the components whose host is an SVG `<g>`, and why the others rendered inside SVG keep their element host */
  svg: SvgHosts;
}

/** Prints one component's template: class reads without `this`, handlers as statements or methods. */
class AngularTemplate {
  private scope: Set<string>[] = [new Set()];
  /** the names of a scope (a render function's `let-` names) that hold markup a render prop hands over, by scope */
  private readonly markupScopes = new WeakMap<Set<string>, Set<string>>();
  /** Whether a name the template reads is a render function's parameter that holds markup (MarkupArg). */
  private holdsHandedMarkup(name: string): boolean {
    for (let i = this.scope.length - 1; i >= 0; i--) {
      const s = this.scope[i];
      if (s?.has(name)) return this.markupScopes.get(s)?.has(name) ?? false;
    }
    return false;
  }
  /** the identifier that declares each name the template declares (null: a loop index) */
  private readonly declaredAt = new Map<string, t.Identifier | null>();
  /** the value a row's `@let` takes, by name */
  private readonly localInit = new Map<string, t.Expression>();
  /** signal member → the `@let` that reads it once per render (see prepareLets) */
  private readonly lets = new Map<string, string>();
  private readonly usedLets = new Set<string>();
  /** off where Angular reads only the class (a loop's `track`) */
  private letsOn = true;
  /** the display a child component's host takes inside the element being printed (one that spaces its children) */
  private hostDisplay: 'block' | 'inline-block' | null = null;
  /** whether the markup being printed is SVG content (inside an <svg>, outside a <foreignObject>) */
  private inSvg: boolean;
  /** the component's host is an SVG `<g>` (see svg-hosts.ts): its whole template is SVG content */
  private readonly svgRoot: boolean;
  /** whether the markup being printed sits inside an element of this template, whose namespace Angular's parser passes on */
  private underElement = false;
  /** `<ng-content>` places printed, by their select: the @if branches each sits in (`<if>:<branch>`) */
  private readonly slotsSeen = new Map<string, string[][]>();
  private readonly slotsWarned = new Set<string>();
  /** (A6) the places of a slot printed once, as an `<ng-template>` each place renders (see slot) */
  private readonly sharedSlots = new Map<string, { name: string; markup: string }>();
  private slotCounts: Map<string, number> | null = null;
  /** the @if branches being printed, outermost first */
  private readonly branches: string[] = [];
  /** the tests of the @if branches around the markup being printed (a branch's own, and the earlier ones that failed) */
  private readonly testsAround: t.Expression[] = [];
  private ifCount = 0;
  /** the elements of a tag switch's branches (see tagSwitch), with the `[motion]` value they share once printed */
  private readonly switchMotion = new Map<ElementNode, { value: string | null; hint: string }>();
  /** spreads of Framer's MotionProps that `[motion]` takes (see motionSpreads) */
  private readonly motionSpread = new WeakSet<AttrNode>();
  /** why the last spread on a component could not be bound key by key (see spreadTyped) */
  private spreadWhy: string | null = null;
  /** a loop's `@let` lines written at the top of the one branch that reads them (see sinkLoopLets), by branch */
  private readonly branchLets = new Map<TNode[], string[]>();
  private readonly moduleNames: ReadonlySet<string>;

  constructor(
    readonly comp: ComponentIR,
    readonly cls: AngularScope,
    readonly deps: TemplateDeps,
  ) {
    this.svgRoot = deps.svg.hosts.has(comp.name);
    this.inSvg = this.svgRoot;
    this.moduleNames = moduleNames(deps.mod);
  }

  private inScope(name: string): boolean {
    return this.scope.some((s) => s.has(name));
  }

  /**
   * Markup the component's markup holds in a prop's data (see markup-values.ts): each name a template variable of the
   * whole template, read by name where the data passes it; returns the `<ng-template>`s to write after the markup.
   */
  markupValues(values: MarkupValue[]): () => string {
    for (const v of values) {
      this.cls.alloc.reserve(v.name);
      this.scope[0]?.add(v.name);
    }
    // (no line break before a template: it would end the preceding text with a space Angular keeps)
    return () => values.map((v) => `<ng-template #${v.name}>${this.children([v.template], '')}</ng-template>`).join('');
  }

  /**
   * The bank's templates for the elements render helpers return (bank/helpers.ts): `<ng-template #renderIcon_1
   * let-Icon="Icon" let-size="size">`, each `let-` variable read where the helper declared it (its type, and an icon
   * picked from a map of Lucide icons, as for a loop's locals).
   */
  bankPieces(pieces: { name: string; params: string[]; template: TNode; inits: Map<string, { id: t.Identifier; init: t.Expression | null }> }[]): () => string {
    for (const p of pieces) {
      this.cls.alloc.reserve(p.name);
      this.scope[0]?.add(p.name);
    }
    return () =>
      pieces
        .map((p) => {
          this.scope.push(new Set(p.params));
          for (const name of p.params) {
            const at = p.inits.get(name);
            this.declaredAt.set(name, at?.id ?? null);
            if (at?.init) this.localInit.set(name, at.init);
            else this.localInit.delete(name);
          }
          try {
            return `<ng-template #${p.name}${p.params.map((x) => ` let-${x}="${x}"`).join('')}>${this.children([p.template], '')}</ng-template>`;
          } finally {
            this.scope.pop();
            for (const name of p.params) {
              this.declaredAt.delete(name);
              this.localInit.delete(name);
            }
          }
        })
        .join('');
  }

  /** Signals the template tests and reads again, each read once per render into a `@let` (see template-expr). */
  prepareLets(): void {
    const inPlace = (n: ElementNode): TNode[] | null => {
      const child = n.component ? this.deps.inline.get(n.tag) : undefined;
      return child ? expandUse(n, child, this.comp.refs, (e) => this.deps.exprType(e)) : null;
    };
    for (const [name, how] of narrowedBindings(this.comp, inPlace)) {
      // the rest props read through a test (`props.titles && props.titles[i]`) are the computed object of them
      const rest = this.comp.bindings.get(name)?.kind === 'rest' && !this.cls.access.has(name);
      const a: Access | undefined = rest ? { kind: 'signal', member: this.cls.propsValue(name, true) } : this.cls.access.get(name);
      if (a?.kind !== 'signal' || this.lets.has(a.member)) continue;
      // only a value a test can narrow (a union: optional, nullable, one of several shapes) needs it
      // the type at the declaration itself (a name search can land on a same-named local of a nested function)
      const declared = this.comp.items.find((i): i is Extract<ScriptItem, { kind: 'derived' }> => i.kind === 'derived' && t.isIdentifier(i.id, { name }));
      // (`useState<Result>({ status: 'idle' })` holds what is written there, not what it starts with)
      const state = this.comp.items.find((i): i is Extract<ScriptItem, { kind: 'state' }> => i.kind === 'state' && i.name === name)?.type;
      const type = state ?? (declared && t.isIdentifier(declared.id) ? this.deps.typeOf(declared.id) : null) ?? this.cls.infer(name);
      // a named type may stand for a union (`Shape`): only a type that plainly is one value kind is left out
      if (how === 'self' && type && (t.isTSBooleanKeyword(type) || t.isTSNumberKeyword(type) || t.isTSStringKeyword(type) || t.isTSArrayType(type) || t.isTSTypeLiteral(type) || t.isTSLiteralType(type))) continue;
      const local = this.cls.alloc.alloc(`${a.member}Value`);
      this.cls.alloc.reserve(local);
      this.lets.set(a.member, local);
      this.scope[0]?.add(local);
    }
  }

  /** Template code with each snapshotted signal read as its `@let` (a handler reads the value its render showed, as in React). */
  private withLets(e: t.Expression): t.Expression {
    if (!this.lets.size || !this.letsOn) return e;
    return transform(e, (n) => {
      const member = signalRead(n, this.lets);
      const local = member ? this.lets.get(member) : undefined;
      if (!local) return null;
      this.usedLets.add(local);
      return t.identifier(local);
    }) as t.Expression;
  }

  /** The `@let` lines for the snapshots the template used, to go before its markup. */
  letBlock(): string {
    return [...this.lets].filter(([, local]) => this.usedLets.has(local)).map(([member, local]) => `@let ${local} = ${member}();`).join('');
  }

  /**
   * A template expression: the class rewrite, then `this.` dropped; free names are exposed by the class. One the template
   * parser does not take (`new`, `++`, a statement body, a computed key) moves into the class (see `lift`); `hint`
   * names it there.
   */
  expr(e: t.Expression, hint = 'value'): string {
    // a value the render itself changes (`style={{ '--i': i++ }}` on a `let i = 0` of the body): React starts it again
    // each render; Angular templates re-read bindings in no fixed order and never reset a field
    const written: string[] = [];
    if (!t.isFunction(e))
      t.traverseFast(e, (n) => {
        const target = t.isUpdateExpression(n) ? n.argument : t.isAssignmentExpression(n) ? n.left : null;
        const binding = t.isIdentifier(target) ? this.comp.refs.get(target) : undefined;
        if (binding && this.comp.bindings.has(binding)) written.push(binding);
      });
    const name = written[0];
    if (name) {
      this.cls.warn('angular-render-write', `the markup changes "${name}" while it renders (a counter of the component body); an Angular template has no render pass that starts it again: not converted.`, 'error', e.loc?.start.line);
      return 'undefined';
    }
    const handed = this.setterField(unwrap(e));
    if (handed) return handed;
    const free = templateNames(e, (x) => this.inScope(x));
    const typed = foldConstantTests(this.cls.rewrite(this.childrenTests(cloneLinked(e, this.comp.refs), hint === 'shown'), new Set(free)));
    // a literal whose type an assertion gives (`(['best', 'newest'] as const)`): a template drops the assertion, so
    // the literal is a field of the class, typed as React typed it
    const read = transform(typed, (n) => {
      if (!(t.isTSAsExpression(n) || t.isTSSatisfiesExpression(n)) || !isConstant(n.expression) || !(t.isArrayExpression(n.expression) || t.isObjectExpression(n.expression))) return null;
      const field = this.cls.alloc.alloc(memberName(hint));
      this.cls.alloc.reserve(field);
      this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(field), this.cls.types(n)), { accessibility: 'protected' as const, readonly: true }), order: ORDER.exposed, raw: false });
      return t.memberExpression(t.thisExpression(), t.identifier(field));
    }) as t.Expression;
    // a type assertion React needed (`col.key as SortKey`) has no template form: the class keeps it
    // (and a function value reading the element its event comes from, `(e) => set(e.target.value)`: React typed the
    // element, a template's arrow cannot say it, a member of the class can)
    if (!templateSafe(dropThis(t.cloneNode(read, true)), false) || assertsType(read) || (t.isFunction(unwrap(read)) && readsEventElement(read))) {
      const inlined = this.rowAliasesInlined(e, free);
      if (inlined) return this.expr(inlined, hint);
      const source = unwrap(e);
      if (t.isFunction(source)) this.typeParams(source, read);
      return this.lift(read, free, hint, t.isFunction(source) ? [] : this.narrowedReads(e));
    }
    const rewritten = this.withLets(read);
    const bare = this.exposed(dropThis(rewritten as t.Expression));
    return printTemplate(templateTypes(bare));
  }

  /**
   * An expression moved into the class takes the row's values as parameters, and a parameter no longer narrows another:
   * with `const carousel = !!slot && rows[slot.row].wide`, React's `carousel ? slot.row : 0` knows `slot` is there, a
   * method `(carousel, slot) => carousel ? slot.row : 0` does not. Such a condition (a narrowing test, or one and-ed with
   * plain reads) is written in place of its name where the expression also takes a name it narrows; null when none is.
   */
  private rowAliasesInlined(e: t.Expression, free: string[]): t.Expression | null {
    const calls = (x: t.Node): boolean => {
      let found = false;
      t.traverseFast(x, (n) => {
        if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n)) found = true;
      });
      return found;
    };
    const aliases = new Map<string, t.Expression>();
    for (const name of free) {
      const init = this.localInit.get(name);
      if (!init || calls(init)) continue;
      if (!narrowingTest(init) && !(t.isLogicalExpression(init, { operator: '&&' }) && narrowingTest(init.left))) continue;
      const reads = templateNames(init, (x) => this.inScope(x));
      if (reads.some((r) => r !== name && free.includes(r))) aliases.set(name, init);
    }
    if (!aliases.size) return null;
    return transform(cloneLinked(e, this.comp.refs), (n, parent) => {
      if (!t.isIdentifier(n) || this.comp.refs.get(n)) return null;
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
      if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) return null;
      const init = aliases.get(n.name);
      return init ? t.parenthesizedExpression(cloneLinked(init, this.comp.refs)) : null;
    }) as t.Expression;
  }

  /**
   * A function moved into the class loses the type the child's prop gave its parameters (`onSend={(email) => …}`,
   * `valueText={(ms) => …}`): each untyped one is written out, as TypeScript typed it in the React code.
   */
  private typeParams(source: t.Function, copy: t.Node): void {
    if (!t.isArrowFunctionExpression(copy) && !t.isFunctionExpression(copy)) return;
    copy.params.forEach((p, i) => {
      const from = source.params[i];
      // `({ email, topics }) => …`: a pattern has no name to ask for, the function's own type gives the parameter's
      if ((t.isObjectPattern(p) || t.isArrayPattern(p)) && !p.typeAnnotation && (t.isArrowFunctionExpression(source) || t.isFunctionExpression(source))) {
        const type = this.deps.paramType(source, i);
        if (type) p.typeAnnotation = t.tsTypeAnnotation(type);
        return;
      }
      if (!t.isIdentifier(p) || p.typeAnnotation || !from || !t.isIdentifier(from)) return;
      const type = this.deps.typeOf(from);
      if (type) p.typeAnnotation = t.tsTypeAnnotation(type);
    });
  }

  /**
   * An expression the template cannot hold, as a member of the class the template calls: a `computed()` when it reads
   * signals and nothing a signal does not track (a ref, the clock, the DOM), else a method, which runs on every check
   * as React's render did; a method that takes the loop values it reads (`rowLabel(row, i)`).
   */
  /**
   * The rest props a Lucide icon spreads on its `<svg>`, as React's icon reads them: `color` is drawn as the stroke
   * (`{ ...attributes, stroke: color }`), every other prop is an attribute. A computed member; returns its name.
   */
  private iconAttributes(rest: t.Expression): string {
    const name = this.cls.alloc.alloc('iconAttributes');
    this.cls.alloc.reserve(name);
    const color = t.identifier('color');
    const attributes = t.identifier('attributes');
    const value = this.cls.types(this.cls.rewrite(cloneLinked(rest, this.comp.refs)));
    const body = t.blockStatement([
      t.variableDeclaration('const', [t.variableDeclarator(t.objectPattern([t.objectProperty(color, color, false, true), t.restElement(attributes)]), value)]),
      t.returnStatement(t.conditionalExpression(t.binaryExpression('===', color, t.identifier('undefined')), attributes, t.objectExpression([t.spreadElement(attributes), t.objectProperty(t.identifier('stroke'), color)]))),
    ]);
    const call = t.callExpression(t.identifier(this.cls.api('computed')), [t.arrowFunctionExpression([], body)]);
    this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(name), call), { accessibility: 'protected' as const, readonly: true }), order: ORDER.derived, raw: false });
    return name;
  }

  /**
   * The signals an expression reads that the template narrowed around it (`@if (highlight) { … highlight.radius … }`):
   * each with its @let and the type React's checker gave the read there, when that type is narrower than the value's.
   */
  private narrowedReads(e: t.Expression): { name: string; member: string; local: string; type: t.TSType }[] {
    const out: { name: string; member: string; local: string; type: t.TSType }[] = [];
    if (!this.letsOn || !this.lets.size) return out;
    const printed = (type: t.TSType): string => printExpr(t.tsAsExpression(t.identifier('x'), type));
    for (const [name, { member, local, types }] of this.snapshotReads(e)) {
      const whole = this.cls.infer(name);
      const [type] = types;
      // narrowed by the template around it: every read has the same type there, narrower than the value's (a read
      // narrowed only by a test inside the expression itself is not)
      if (!type || !whole || types.some((x) => !x || printed(x) !== printed(type)) || printed(type) === printed(whole)) continue;
      out.push({ name, member, local, type });
    }
    return out;
  }

  /**
   * The signals with a @let an expression reads, each with the type React's checker gave every read of it; only those a
   * test of the @if around the expression reads itself, which the template's own check narrows as React did (a test of
   * another value, `!sent` for `const sent = status === 'sent'`, narrows nothing there).
   */
  private snapshotReads(e: t.Node): Map<string, { member: string; local: string; types: (t.TSType | null)[] }> {
    const tested = new Set<string>();
    for (const test of this.testsAround)
      t.traverseFast(test, (n) => {
        const name = t.isIdentifier(n) ? this.comp.refs.get(n) : undefined;
        if (name) tested.add(name);
      });
    const reads = new Map<string, { member: string; local: string; types: (t.TSType | null)[] }>();
    t.traverseFast(e, (n) => {
      if (!t.isIdentifier(n)) return;
      const name = this.comp.refs.get(n);
      const a = name ? this.cls.access.get(name) : undefined;
      const local = a?.kind === 'signal' ? this.lets.get(a.member) : undefined;
      if (!name || !a || !local || !tested.has(name)) return;
      const entry = reads.get(name) ?? { member: a.member, local, types: [] };
      entry.types.push(this.deps.typeOf(n));
      reads.set(name, entry);
    });
    return reads;
  }

  private readonly setterFields = new Map<string, string>();

  /** `[pick]="setA"`: a setter handed on is one typed function of the class, whatever the child says it calls it with. */
  private setterField(e: t.Expression): string | null {
    const name = t.isIdentifier(e) && !this.inScope(e.name) ? (this.comp.refs.get(e) ?? e.name) : null;
    if (name === null || this.cls.access.get(name)?.kind !== 'setter') return null;
    let field = this.setterFields.get(name);
    if (!field) {
      field = this.cls.has(name) ? this.cls.alloc.alloc(name) : name;
      this.cls.alloc.reserve(field);
      this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(field), this.cls.types(this.cls.rewrite(e))), { accessibility: 'protected' as const, readonly: true }), order: ORDER.handler, raw: false });
      this.setterFields.set(name, field);
    }
    return field;
  }

  private lift(read: t.Expression, free: string[], hint: string, narrowed: { name: string; member: string; local: string; type: t.TSType }[] = []): string {
    // a value the template narrowed around this expression is taken as it was narrowed (a member cannot know the test)
    const taken = narrowed.filter((x) => !free.includes(x.name));
    if (taken.length) {
      const members = new Map(taken.map((x) => [x.member, x.name]));
      read = transform(read, (n) => {
        const member = signalRead(n, members);
        return member ? t.identifier(members.get(member) ?? member) : null;
      }) as t.Expression;
      for (const x of taken) this.usedLets.add(x.local);
    }
    // an assertion to a type this file does not declare (a type parameter of a helper written in place: `value as T`) is
    // dropped, as the template form drops every assertion
    read = transform(read, (n) => (t.isTSAsExpression(n) && namesUndeclaredType(n.typeAnnotation, this.deps.mod) ? n.expression : null)) as t.Expression;
    // a function in the value keeps the parameter types React's context gave it (`onChange: (v) => …` in data passed to
    // a child's input), which a member of the class no longer has
    t.traverseFast(read, (n) => {
      if (!t.isFunction(n)) return;
      for (const p of n.params) {
        if (!t.isIdentifier(p) || p.typeAnnotation) continue;
        const type = this.deps.typeOf(p);
        if (type) p.typeAnnotation = t.tsTypeAnnotation(type);
      }
    });
    const value = this.cls.types(read);
    // a handler in the value (`onChange={(e) => …}` passed to a child's function input) takes the plain DOM event
    plainEventParams(value);
    const name = this.cls.alloc.alloc(memberName(hint));
    this.cls.alloc.reserve(name);
    // a function that reads nothing of the template is one field of the class: the binding keeps one identity, and the
    // function reads the component when it is called
    if (!free.length && !taken.length && t.isArrowFunctionExpression(value)) {
      this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(name), value), { accessibility: 'protected' as const, readonly: true }), order: ORDER.handler, raw: false });
      return name;
    }
    if (!free.length && !taken.length && tracksAll(value, this.cls.signals())) {
      const fn = t.arrowFunctionExpression([], value);
      snapshotIn(fn, this.cls.signals(), this.cls.queries());
      this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(name), t.callExpression(t.identifier(this.cls.api('computed')), [fn])), { accessibility: 'protected' as const, readonly: true }), order: ORDER.derived, raw: false });
      return `${name}()`;
    }
    const params = [...free.map((n) => this.localParam(n)), ...taken.map((x) => Object.assign(t.identifier(x.name), { typeAnnotation: t.tsTypeAnnotation(x.type) }))];
    const method = t.classMethod('method', t.identifier(name), params, t.blockStatement([t.returnStatement(value)]));
    method.accessibility = 'protected';
    snapshotReads(method, this.cls.signals(), this.cls.queries());
    this.cls.members.push({ node: method, order: ORDER.handler, raw: false });
    return `${name}(${[...free, ...taken.map((x) => x.local)].join(', ')})`;
  }

  /**
   * `children` read as a value (`children && <div>…</div>`): Angular projects content and cannot tell from the class
   * whether any was given, so the test reads as given (reported).
   */
  /** `typeof children === 'number' && …`: the branch React adds to render a falsy number given as children. */
  private childrenNumberTest(e: t.Expression): boolean {
    const children = new Set(textChildren(this.comp) ? [] : this.comp.props.filter((p) => p.kind === 'children').map((p) => p.local));
    const numberTest = (x: t.Expression): boolean =>
      t.isLogicalExpression(x, { operator: '&&' })
        ? numberTest(x.left) || numberTest(x.right)
        : t.isBinaryExpression(x, { operator: '===' }) && t.isUnaryExpression(x.left, { operator: 'typeof' }) && t.isIdentifier(x.left.argument) && children.has(this.comp.refs.get(x.left.argument) ?? '') && t.isStringLiteral(x.right, { value: 'number' });
    return children.size > 0 && numberTest(e);
  }

  private childrenTests(e: t.Expression, test: boolean): t.Expression {
    const out = childrenReads(e, this.comp, this.cls, test);
    return t.isExpression(out) ? out : e;
  }

  /**
   * `{children ?? <Empty />}`, `children ? children : <Empty />`: the children when given, else a fallback. Angular's
   * `<ng-content>` renders its own content exactly when the parent projects nothing, which is React's choice when the
   * parent passes no children.
   */
  private projectedChoice(n: Extract<TNode, { type: 'if' }>, indent: string): string | null {
    const chosen = childrenOr(n, this.comp);
    return chosen && !this.cls.access.has(chosen.local) ? this.projectedOr(chosen.local, chosen.fallback, indent) : null;
  }

  /**
   * Tells a component that asks (asksForChildren) whether it is given children: `[hasChildren]="false"` with nothing
   * between the tags, the test under which something is there otherwise. Children that are always there are its default.
   */
  private sayWhatIsGiven(n: ElementNode, child: ComponentIR, attrs: string[]): void {
    const given = givenBy(n, this.comp);
    const kept = given.is !== 'never' && showsChildren(child) === 'sometimes' ? holdsOwnState(n.children, this.comp, this.deps.childOfAny) : null;
    if (kept) this.cls.warn('angular-children-kept', `<${n.tag}> shows its children only at times. React takes them away in between; Angular makes what stands between the tags with the parent and keeps it, so ${kept}.`, 'warning', n.line);
    if (given.is === 'always') return;
    const bothWays = givenBothWays(n, this.comp, child, this.deps.childOfAny);
    if (bothWays) this.cls.warn('children-both-ways', bothWays, 'warning', given.is === 'while' ? given.test.loc?.start.line : undefined);
    if (asksForChildren(child, this.deps.childOfAny)) {
      if (given.is === 'never') attrs.push(`[${HAS_CHILDREN}]="false"`);
      else if (childrenWhile(n, this.comp, child, this.deps.childOfAny) || handedOn(given.test)) {
        const test = this.expr(given.test, 'shown');
        attrs.push(`[${HAS_CHILDREN}]="${escapeAttr(yesOrNo(given.test) || handedOn(given.test) || t.isTSBooleanKeyword(this.deps.exprType(given.test)) ? test : /^[\w.$]+(\(\))?$/.test(test) ? `!!${test}` : `!!(${test})`)}"`);
      }
    }
    // `<ng-content>` shows its fallback only when nothing at all is written between the tags
    if (given.is === 'while' && answeredByProjection(child).size) this.cls.warn('angular-children-test', `<${n.tag}> shows a fallback when it is given no children, and what is written here is there only while a test holds: Angular counts it as content all the time, so the fallback does not show while the test fails.`, 'warning', given.test.loc?.start.line);
  }

  private projectedOr(local: string, fallback: TNode[], indent: string): string {
// (a use of this conversion whose content comes and goes is told of where it is written: sayWhatIsGiven)
    if (this.comp.exported) this.cls.warn('angular-children-test', 'The children or a fallback: written as <ng-content> with fallback content, which Angular shows when the parent writes no content between the tags, as React does when no children are passed. Content you write that renders nothing (an @if whose test fails) counts as given in Angular.', 'info');
    return this.slot({ type: 'slot', name: 'default', prop: local, fallback }, indent);
  }

  /** An expression of the template: the module names and globals it reads must be class members. */
  private exposed(given: t.Expression): t.Expression {
    const node = throughWindow(given, (x) => this.inScope(x) || this.cls.has(x) || this.moduleNames.has(x));
    const declared = new Set<string>();
    t.traverseFast(node, (n) => {
      if (t.isFunction(n)) for (const p of n.params) for (const name of Object.keys(t.getBindingIdentifiers(p, false))) declared.add(name);
    });
    transform(t.cloneNode(node, true), (n, parent) => {
      if (!t.isIdentifier(n)) return null;
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
      if (parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed) {
        if (!(t.isObjectProperty(parent) && parent.shorthand)) return null;
      }
      const name = n.name;
      if (TEMPLATE_KEYWORDS.has(name) || declared.has(name) || this.inScope(name) || this.cls.has(name) || [...this.cls.access.values()].some((a) => a.member === name)) return null;
      this.cls.exposed.add(name);
      return null;
    });
    return node;
  }

  /**
   * A function passed as a value: as it is when the template can hold it, else (a block body) an arrow field of the
   * class, which keeps `this` when called from the child.
   */
  functionValue(e: t.Expression, name: string): string {
    const fn = unwrap(e);
    if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) || templateSafe(fn, false)) return this.expr(e);
    const free = templateNames(fn, (x) => this.inScope(x));
    const field = this.cls.alloc.alloc(`handle${name.replace(/^on/, '')}`);
    this.cls.alloc.reserve(field);
    const arrow = t.arrowFunctionExpression(fn.params, fn.body, fn.async);
    const value = this.cls.types(this.cls.rewrite(cloneLinked(arrow, this.comp.refs), new Set(free)));
    this.typeParams(fn, value);
    this.typePromises(value);
    snapshotIn(value, this.cls.signals(), this.cls.queries());
    plainEventParams(value);
    if (free.length) {
      // it reads loop values: a method builds the row's function, as React built one per row
      const method = t.classMethod('method', t.identifier(field), free.map((n) => this.localParam(n)), t.blockStatement([t.returnStatement(value)]));
      method.accessibility = 'protected';
      this.cls.members.push({ node: method, order: ORDER.handler, raw: false });
      return `${field}(${free.join(', ')})`;
    }
    this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(field), value), { accessibility: 'protected' as const, readonly: true }), order: ORDER.handler, raw: false });
    return field;
  }

  /**
   * `new Promise((resolve) => …)` in a function passed to a component took its type from the component's prop. As a
   * field of the class it stands alone, so it says what React's types gave it: `new Promise<string>(…)`.
   */
  private typePromises(node: t.Node): void {
    t.traverseFast(node, (n) => {
      if (!t.isNewExpression(n) || !t.isIdentifier(n.callee, { name: 'Promise' }) || n.typeParameters || !n.loc) return;
      const type = this.deps.exprType(n);
      if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName, { name: 'Promise' }) && type.typeParameters) n.typeParameters = t.cloneNode(type.typeParameters, true);
    });
  }

  /** A listener on an element: the same, written so that it never gives Angular a `false` (listener-result.ts). */
  private listener(e: t.Expression, event: string, carries: boolean, tag: string | null): string {
    const nothing = new Set([...this.cls.access].filter(([, a]) => a.kind === 'output' || a.kind === 'setter').map(([name]) => name));
    const results: Results = { comp: this.comp, typeOf: (x) => this.deps.exprType(x), givesNothing: (name) => nothing.has(name) };
    const mayBeFalse = handlerMayBeFalse(e, results);
    const written = this.handler(e, event, carries, tag, results);
    return mayBeFalse ? `${written}; null` : written;
  }

  /** A handler as a template statement (`open.set(!open())`, `select.emit($event)`), or a protected method. */
  handler(e: t.Expression, event: string, carries = true, tag: string | null = null, results: Results | null = null, carriesFunctions = false): string {
    const fn = unwrap(e);
    if (t.isIdentifier(fn) || t.isMemberExpression(fn)) {
      const name = t.isIdentifier(fn) ? this.comp.refs.get(fn) : undefined;
      const a = name ? this.cls.access.get(name) : undefined;
      const arg = carries ? '$event' : '';
      if (a?.kind === 'output') return `${a.member}.emit(${a.carries === false ? '' : arg})`;
      if (a?.kind === 'setter') return carriesFunctions && carries ? `${this.setterField(fn)}($event)` : `${a.member}.set(${arg})`;
      // a callback held as a function input may be absent, as in React
      const isProp = !!name && this.comp.props.some((p) => p.local === name);
      if (a?.kind === 'signal' && isProp && name) {
        const key = this.comp.props.find((p) => p.local === name)?.key ?? name;
        const takes = functionShape(this.cls.infer(name))?.takes ?? callbackCarries(this.comp, key);
        // React gives the function its parent gave the event, also where the prop's type says it takes nothing: a
        // function with a parameter of its own (`(force?: boolean) => …`) may stand there
        return takes || !arg ? `${a.member}()?.(${takes ? arg : ''})` : `$any(${a.member}())?.(${arg})`;
      }
      // a function held by a value of the body (read from a context, say): called as its type says, with the event only
      // when it takes one, and through `?.` only when it may be absent
      if (a?.kind === 'signal' && name) {
        const type = this.cls.infer(name);
        const fnType = type && t.isTSFunctionType(type) ? type : type && t.isTSUnionType(type) ? type.types.find((x): x is t.TSFunctionType => t.isTSFunctionType(x)) : undefined;
        const takes = fnType ? fnType.parameters.length > 0 : true;
        return `${a.member}()${fnType && fnType === type ? '' : '?.'}(${takes ? arg : ''})`;
      }
      const item = name ? this.comp.items.find((i) => i.kind === 'function' && i.name === name) : undefined;
      // a handler read from a value (`item.onClick`): called as TypeScript typed it there, through `?.` when it may
      // be absent (React then listens for nothing), with the event only when it takes one
      // (a module function or an import too: `onClick={fireAll}`, which takes nothing, gets no event)
      const shape = t.isMemberExpression(fn) && !fn.computed && t.isIdentifier(fn.property) ? functionShape(this.deps.typeOf(fn.property)) : t.isIdentifier(fn) && !item ? functionShape(this.deps.typeOf(fn)) : null;
      if (shape) return `${this.expr(fn)}${shape.optional ? '?.' : ''}(${shape.takes ? arg : ''})`;
      const sent = this.comp.items.find((i) => i.kind === 'reducer' && i.dispatch === name);
      const arity = item && item.kind === 'function' ? item.node.params.length : sent?.kind === 'reducer' && reducerTypes(sent).sent === 'never' ? 0 : 1;
      return `${this.expr(fn)}(${arity ? arg : ''})`;
    }
    if ((t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && fn.params.length <= 1 && fn.params.every((p) => t.isIdentifier(p))) {
      const param = (fn.params[0] as t.Identifier | undefined)?.name;
      const statements = t.isBlockStatement(fn.body) ? fn.body.body : [t.expressionStatement(fn.body)];
      // reading the element the handler sits on needs a typed method (a template statement cannot cast)
      let readsElement = false;
      if (param) t.traverseFast(fn.body, (n) => {
        if (t.isMemberExpression(n) && t.isIdentifier(n.object, { name: param }) && t.isIdentifier(n.property) && /^(currentTarget|target)$/.test(n.property.name)) readsElement = true;
      });
      if (!readsElement && statements.length <= 3 && statements.every((s) => t.isExpressionStatement(s) && templateSafe(s.expression, true) && !assertsType(s.expression))) {
        const last = statements.at(-1);
        const quiet = results && last && neverFalse((last as t.ExpressionStatement).expression, results);
        return statements
          .map((s) => {
            const expr = cloneLinked(s === last && quiet ? quiet : (s as t.ExpressionStatement).expression, this.comp.refs);
            const renamed = param ? (transform(expr, (n, parent) => (t.isIdentifier(n, { name: param }) && !(parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) && !(parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) ? t.identifier('$event') : null)) as t.Expression) : expr;
            const rewritten = this.withLets(this.cls.rewrite(renamed, new Set(templateNames(renamed, (x) => this.inScope(x)))));
            const bare = templateTypes(transform(rewritten, (n) => (t.isMemberExpression(n) && t.isThisExpression(n.object) && !n.computed ? n.property : null)) as t.Expression);
            if (param) eventDataPresent(bare, '$event');
            return printTemplate(templateTypes(this.exposed(bare)));
          })
          .concat(results && last && !quiet ? ['null'] : [])
          .join('; ');
      }
    }
    // a longer handler becomes a method; names the template declares (loop items) are passed in
    const free = templateNames(fn, (n) => this.inScope(n));
    const method = this.cls.alloc.alloc(`handle${event.charAt(0).toUpperCase()}${event.slice(1).replace(/[-:](\w)/g, (_, c: string) => c.toUpperCase())}`);
    this.cls.alloc.reserve(method);
    const params: t.Identifier[] = [];
    let body: t.BlockStatement;
    // a handler that takes no event (`() => toggle(row.id)`) is a method that takes none: the template passes no $event
    const noEvent = (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && !fn.params.length;
    if (noEvent && (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn))) {
      body = t.isBlockStatement(fn.body) ? fn.body : t.blockStatement([t.expressionStatement(fn.body)]);
    } else if (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) {
      const first = fn.params[0];
      params.push(first && t.isIdentifier(first) ? t.cloneNode(first) : t.identifier('_event'));
      // untyped on a component's callback: the value the child emits, as React typed the parameter from the child's prop
      const emitted = !tag && first && t.isIdentifier(first) && !first.typeAnnotation ? this.deps.typeOf(first) : null;
      if (emitted && params[0]) params[0].typeAnnotation = t.tsTypeAnnotation(emitted);
      if (!params[0]?.typeAnnotation) {
        // untyped in React (typed by JSX for the element it is on): the DOM event, promising that element
        const element = tag ? elementType(tag) : null;
        const base = t.tsTypeReference(t.identifier(eventType(event) === 'any' ? 'Event' : eventType(event)));
        (params[0] as t.Identifier).typeAnnotation = t.tsTypeAnnotation(element ? t.tsIntersectionType([base, t.tsTypeLiteral([t.tsPropertySignature(t.identifier('currentTarget'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier(element)))), t.tsPropertySignature(t.identifier('target'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier(element))))])]) : base);
      }
      body = t.isBlockStatement(fn.body) ? fn.body : t.blockStatement([t.expressionStatement(fn.body)]);
    } else {
      // (typed with the element it sits on when a function it may run asks for that: `(event: MouseEvent<HTMLButtonElement>) => void`)
      const base = t.tsTypeReference(t.identifier(eventType(event)));
      const element = tag ? elementType(tag) : null;
      const promised = element && this.asksForElement(fn) ? element : null;
      const current = promised ? t.tsTypeLiteral([t.tsPropertySignature(t.identifier('currentTarget'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier(promised))))]) : null;
      params.push(Object.assign(t.identifier('event'), { typeAnnotation: t.tsTypeAnnotation(current ? t.tsIntersectionType([base, current]) : base) }));
      // a handler chosen by a condition (`hover ? () => open() : undefined`) may be absent, as React allows
      const maybe = t.isConditionalExpression(fn) || t.isLogicalExpression(fn);
      // and given the event only when one of its functions takes it
      // (`onClick ?? own` runs either side, `on && own` only the right one)
      const branches = maybe ? (t.isConditionalExpression(fn) ? [fn.consequent, fn.alternate] : fn.operator === '&&' ? [fn.right] : [fn.left, fn.right]).map(unwrap) : [];
      // a call that returns the handler (`onPointerLeave={onCardLeave(i)}`) passes the event only when what it returns takes one
      const returned = !maybe && t.isCallExpression(fn) ? functionShape(this.deps.exprType(fn)) : null;
      const takesNone = returned ? !returned.takes : branches.length > 0 && branches.every((b) => t.isIdentifier(b, { name: 'undefined' }) || t.isNullLiteral(b) || ((t.isArrowFunctionExpression(b) || t.isFunctionExpression(b)) && !b.params.length) || this.takesNothing(b));
      // `onChange ?? ((e) => set(e.target.value))`: React types `e` by the element, as it does where the function stands alone
      if (element) for (const b of branches) {
        const [first] = t.isArrowFunctionExpression(b) || t.isFunctionExpression(b) ? b.params : [];
        if (!t.isIdentifier(first) || first.typeAnnotation) continue;
        const at = (key: string): t.TSPropertySignature => t.tsPropertySignature(t.identifier(key), t.tsTypeAnnotation(t.tsTypeReference(t.identifier(element))));
        first.typeAnnotation = t.tsTypeAnnotation(t.tsIntersectionType([t.tsTypeReference(t.identifier(eventType(event) === 'any' ? 'Event' : eventType(event))), t.tsTypeLiteral([at('currentTarget'), at('target')])]));
      }
      const args = takesNone ? [] : [t.identifier('event')];
      body = t.blockStatement(t.isConditionalExpression(fn) ? this.runEither(fn) : [t.expressionStatement(maybe ? t.optionalCallExpression(fn, args, true) : t.callExpression(fn, args))]);
    }
    for (const n of free) params.push(this.localParam(n));
    // a value the template tests and reads once per render (its @let): React's handler closed over the render's value,
    // narrowed by the test around it (`secret ? <button onClick={() => copy(secret)} /> : …`); the method takes that
    // value, typed as React's checker typed it there
    const snapshots: { name: string; local: string }[] = [];
    if (this.letsOn && this.lets.size) {
      const printed = (type: t.TSType): string => printExpr(t.tsAsExpression(t.identifier('x'), type));
      for (const [name, { local, types }] of this.snapshotReads(fn)) {
        const [type] = types;
        // every read typed alike: a test inside the handler (`if (x) use(x)`) narrows only some, and the method keeps
        // reading the member there
        if (free.includes(name) || !type || types.some((x) => !x || printed(x) !== printed(type))) continue;
        params.push(Object.assign(t.identifier(name), { typeAnnotation: t.tsTypeAnnotation(type) }));
        snapshots.push({ name, local });
        this.usedLets.add(local);
      }
    }
    const m = t.classMethod('method', t.identifier(method), params.map((p) => this.cls.types(p)), this.cls.types(this.cls.rewrite(body, new Set([...free, ...snapshots.map((s) => s.name)]))));
    m.accessibility = 'protected';
    // `onClick={async () => { await … }}`: the method awaits too
    m.async = (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && fn.async;
    // a function of the component called with more than it takes (an inlined child passing its event's value to a
    // handler that ignores it, `onChange={toggleAll}`): JavaScript drops the extra values, TypeScript rejects them
    t.traverseFast(m.body, (n) => {
      if (!t.isCallExpression(n) || !t.isMemberExpression(n.callee) || !t.isThisExpression(n.callee.object) || !t.isIdentifier(n.callee.property)) return;
      const takes = this.paramCount(n.callee.property.name);
      if (takes !== null && n.arguments.length > takes && n.arguments.slice(takes).every((a) => t.isExpression(a) && isPure(a))) n.arguments = n.arguments.slice(0, takes);
    });
    snapshotReads(m, this.cls.signals(), this.cls.queries());
    plainEventParams(m);
    this.cls.members.push({ node: m, order: ORDER.handler, raw: false });
    return `${method}(${[...(noEvent ? [] : ['$event']), ...free, ...snapshots.map((s) => s.local)].join(', ')})`;
  }

  /** Whether a function a handler names is typed for an event of one kind of element. */
  private asksForElement(handler: t.Expression): boolean {
    let asks = false;
    t.traverseFast(handler, (n) => {
      if (asks || !(t.isIdentifier(n) || t.isMemberExpression(n))) return;
      const local = t.isIdentifier(n) ? (this.comp.refs.get(n) ?? n.name) : null;
      const type = local ? (this.comp.props.find((p) => p.local === local)?.type ?? this.cls.infer(local)) : t.isIdentifier((n as t.MemberExpression).property) ? this.deps.typeOf((n as t.MemberExpression).property as t.Identifier) : null;
      if (type) t.traverseFast(type, (x) => {
        if (t.isTSTypeReference(x) && x.typeParameters?.params.length && t.isIdentifier(x.typeName) && /Event(Handler)?$/.test(x.typeName.name)) asks = true;
        if (t.isTSPropertySignature(x) && t.isIdentifier(x.key, { name: 'currentTarget' })) asks = true;
      });
    });
    return asks;
  }

  /** What a handler chosen by a condition runs: `on ? stop : () => play(1)` is `if (on) stop(); else play(1);`, each given the event if it takes one. */
  private runEither(e: t.Expression): t.Statement[] {
    const fn = unwrap(e);
    if (t.isIdentifier(fn, { name: 'undefined' }) || t.isNullLiteral(fn)) return [];
    if (t.isConditionalExpression(fn)) {
      const [yes, no] = [this.runEither(fn.consequent), this.runEither(fn.alternate)];
      const [only] = no;
      if (!yes.length) return no.length ? [t.ifStatement(t.unaryExpression('!', fn.test), t.blockStatement(no))] : [];
      return [t.ifStatement(fn.test, t.blockStatement(yes), !no.length ? null : no.length === 1 && t.isIfStatement(only) ? only : t.blockStatement(no))];
    }
    if (t.isArrowFunctionExpression(fn) && !fn.async && fn.params.length <= 1) {
      const [param] = fn.params;
      const named = !param ? [] : t.isIdentifier(param) && !param.typeAnnotation ? (param.name === 'event' ? [] : [t.variableDeclaration('const', [t.variableDeclarator(t.identifier(param.name), t.identifier('event'))])]) : null;
      // (what a listener gives back means something to Angular: a body that gives something back stays a function)
      const givesBack = (n: t.Node): boolean => !t.isFunction(n) && ((t.isReturnStatement(n) && !!n.argument) || (t.VISITOR_KEYS[n.type] ?? []).some((key) => [childAt(n, key)].flat().some((c) => t.isNode(c) && givesBack(c))));
      if (named && !givesBack(fn.body)) return [...named, ...(t.isBlockStatement(fn.body) ? fn.body.body : [t.expressionStatement(fn.body)])];
    }
    const takesNone = this.takesNothing(fn) || (t.isFunction(fn) && !fn.params.length);
    const isThere = t.isFunction(fn) || (t.isIdentifier(fn) && this.comp.items.some((i) => i.kind === 'function' && i.name === this.comp.refs.get(fn)));
    const args = takesNone ? [] : [t.identifier('event')];
    return [t.expressionStatement(isThere ? t.callExpression(fn, args) : t.optionalCallExpression(fn, args, true))];
  }

  /** How many parameters a function of the component (a member now) takes, when it is one with a fixed count. */
  private paramCount(member: string): number | null {
    for (const [name, a] of this.cls.access) {
      if (a.member !== member) continue;
      const item = this.comp.items.find((i) => (i.kind === 'function' && i.name === name) || (i.kind === 'derived' && t.isIdentifier(i.id, { name })));
      const fn = item?.kind === 'function' ? item.node : item?.kind === 'derived' ? unwrap(item.init) : null;
      if (fn && (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn) || t.isFunctionDeclaration(fn)) && fn.params.every((p) => t.isIdentifier(p) || t.isAssignmentPattern(p) || t.isObjectPattern(p) || t.isArrayPattern(p))) return fn.params.length;
    }
    return null;
  }

  /** Whether a function the component holds is called with nothing (an output that carries no value, a function item with no parameters). */
  private takesNothing(e: t.Expression): boolean {
    if (!t.isIdentifier(e)) return false;
    const name = this.comp.refs.get(e);
    const a = name ? this.cls.access.get(name) : undefined;
    if (a?.kind === 'output') return a.carries === false;
    const item = name ? this.comp.items.find((i) => i.kind === 'function' && i.name === name) : undefined;
    return !!item && item.kind === 'function' && !item.node.params.length;
  }

  /** Whether a child component's ref is its instance (its handle is its own members), not an element it forwards. */
  private handsInstance(tag: string): boolean {
    const child = this.deps.childOf(tag);
    return !!child && this.deps.components.has(tag) && !forwardsElement(child);
  }

  /** `[bindRefOn]="[loading()]"`: what a callback ref depends on, for which React calls it again (an output is never another one). */
  private refDeps(ref: t.Expression): string[] {
    const deps = callbackRefDeps(ref, this.comp)?.filter((dep) => !(t.isIdentifier(dep) && this.cls.access.get(this.comp.refs.get(dep) ?? '')?.kind === 'output'));
    return deps?.length ? [`[bindRefOn]="${escapeAttr(`[${deps.map((dep) => this.expr(dep)).join(', ')}]`)}"`] : [];
  }

  /** The public query (`el`) a parent's ref reaches this component's element through. */
  private forwardedQuery(tag: string): string {
    const member = this.cls.alloc.alloc('el');
    this.cls.alloc.reserve(member);
    const call = t.callExpression(t.identifier(this.cls.api('viewChild')), [t.stringLiteral(member)]);
    call.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(this.cls.api('ElementRef')), t.tsTypeParameterInstantiation([domElementType(tag)]))]);
    this.cls.member(ORDER.query, member, call, { access: 'public', raw: false });
    return member;
  }

  /** What a `[bindRef]` binding hands the element to: a callback lifted into the class, or the value as the template reads it. */
  private refTarget(e: t.Expression, tag: string, held: t.TSType | null = null): string {
    if (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) return this.refCallback(e, tag, held);
    return this.expr(e);
  }

  /**
   * A callback ref written in the markup: an arrow field of the class (`itemsRef`), or, when it reads loop values, a
   * method that builds the row's callback (`itemsRef(k)`), as React builds a new one for every row on every render.
   */
  private refCallback(fn: t.ArrowFunctionExpression | t.FunctionExpression, tag: string, held: t.TSType | null = null): string {
    const free = templateNames(fn, (x) => this.inScope(x));
    // React calls an inline callback ref again after every render (null for the old function, then the element for
    // the new one); Angular's binding calls it again only when change detection evaluates a row's new callback, and
    // a callback with no loop values once. The same end state only for bodies that settle (see ref-callback.ts)
    if (!settlesLikeReact(fn)) {
      const what = held ? 'instance' : 'element';
      this.cls.warn('ref-callback', `The callback ref on <${tag}> is written inline, so React calls it again after every render of this component (with null, then the ${what}); Angular calls it with the ${what} when it enters the view${free.length ? ', again (null, then the ' + what + ') only when change detection evaluates the binding again' : ''}, and with null when it leaves. Its body does more than store the ${what}, so what it does on those extra calls (a write in the null branch, a count, a call) does not happen the same number of times.`, 'warning', fn.loc?.start.line);
    }
    const first = fn.params[0];
    const element = first && t.isIdentifier(first) ? t.cloneNode(first) : t.identifier('element');
    // typed as React's JSX typed it for this element (`SVGPathElement | null`)
    if (!element.typeAnnotation) element.typeAnnotation = t.tsTypeAnnotation((first && t.isIdentifier(first) ? this.deps.typeOf(first) : null) ?? t.tsUnionType([held ?? domElementType(tag), t.tsNullKeyword()]));
    const body = t.isBlockStatement(fn.body) ? fn.body : t.blockStatement([t.expressionStatement(fn.body)]);
    const arrow = this.cls.types(this.cls.rewrite(cloneLinked(t.arrowFunctionExpression([element], body), this.comp.refs), new Set(free)));
    snapshotIn(arrow, this.cls.signals(), this.cls.queries());
    const name = this.cls.alloc.alloc(refCallbackName(fn, tag));
    this.cls.alloc.reserve(name);
    if (!free.length) {
      this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(name), arrow), { accessibility: 'protected' as const, readonly: true }), order: ORDER.handler, raw: false });
      return name;
    }
    const params = free.map((n) => this.localParam(n));
    const method = t.classMethod('method', t.identifier(name), params, t.blockStatement([t.returnStatement(arrow)]));
    method.accessibility = 'protected';
    this.cls.members.push({ node: method, order: ORDER.handler, raw: false });
    return `${name}(${free.join(', ')})`;
  }

  /** A name the template declares (a loop item, its index, a row's @let), as the parameter of a class method. */
  private localParam(name: string): t.Identifier {
    const at = this.declaredAt.get(name);
    // typed as TypeScript typed it in React (the index is a number); `any` only where the checker cannot say
    const type = at === null ? t.tsNumberKeyword() : at ? this.deps.typeOf(at) : null;
    return Object.assign(t.identifier(name), { typeAnnotation: t.tsTypeAnnotation(type ?? t.tsAnyKeyword()) });
  }

  private isBlock(n: TNode): boolean {
    if (n.type === 'text' || n.type === 'expr' || n.type === 'unconverted' || n.type === 'render') return false;
    if (n.type === 'fragment') return n.children.every((c) => this.isBlock(c));
    return true;
  }

  /** Children, one per line when none of them is text (Angular drops whitespace between elements, as JSX does). */
  children(nodes: TNode[], indent: string): string {
    const flat = nodes.flatMap((n) => (n.type === 'fragment' ? n.children : [n]));
    if (!flat.length) return '';
    const inner = indent + '  ';
    if (flat.every((n) => this.isBlock(n))) return flat.map((n) => `\n${inner}${this.node(n, inner)}`).join('') + `\n${indent}`;
    // a space between two pieces of text stays a space; only between elements does Angular need &ngsp;
    // React keeps each JSX text and each `{expr}` its own text node; Angular merges a run of text and interpolations
    // into one, which Chrome shapes a fraction of a pixel differently (README: "Text beside an expression"). So an
    // interpolation beside another piece of text is written in its own `<ng-container>` (its own text node, plus the
    // container's comment anchor), and a white-space-only text between such pieces is kept as `&ngsp;`.
    const textual = (x: TNode | undefined): boolean => !x || x.type === 'text' || x.type === 'expr';
    const piece = (x: TNode | undefined): boolean => !!x && (x.type === 'text' || x.type === 'expr');
    const print = (n: TNode, i: number): string => {
      if (n.type === 'text' && n.value.length && isBlankText(n.value) && textual(flat[i - 1]) && textual(flat[i + 1])) {
        return flat[i - 1]?.type === 'expr' || flat[i + 1]?.type === 'expr' ? '&ngsp;' : ' ';
      }
      const printed = this.node(n, indent);
      if (n.type === 'expr' && (piece(flat[i - 1]) || piece(flat[i + 1])) && /^\{\{ [\s\S]* \}\}$/.test(printed) && !printed.slice(2, -2).includes('}}')) {
        return `<ng-container>${printed}</ng-container>`;
      }
      return printed;
    };
    // after `@if (…) {…}` and `@for (…) {…}` Angular looks for an `@else` or an `@empty` and drops a blank text it meets
    // on the way, `&ngsp;` too; a value that is a space stays
    let afterBlock = false;
    return flat
      .map((n, i) => {
        const spaces = n.type === 'text' && n.value.length > 0 && !n.value.trim() ? n.value : null;
        const printed = spaces && afterBlock ? spaceValue(isBlankText(spaces) ? ' ' : spaces) : print(n, i);
        if (printed) afterBlock = printed.endsWith('}') && !/^\{\{[\s\S]*\}\}$/.test(printed);
        return printed;
      })
      .join('');
  }

  /** What shows a value as the text React draws for it. */
  private shown(e: t.Expression): string {
    const form = drawnForm(e);
    const value = this.expr(e, 'text');
    if (form === 'boolean') return `{{ typeof ${value} === 'boolean' ? '' : ${value} }}`;
    if (form === 'mixed-list') return `@for (item of ${value}; track $index) {{{ typeof item === 'boolean' ? '' : item }}}`;
    return form ? `{{ ${/^[\w$.[\]()]+$/.test(value) ? value : `(${value})`}${form === 'maybe-list' ? '?.' : '.'}join('') }}` : `{{ ${value} }}`;
  }

  node(n: TNode, indent: string): string {
    switch (n.type) {
      case 'text':
        return escapeNgText(n.value);
      case 'unconverted':
        return `<!-- antheo-morph: not converted: ${n.reason.replace(/--/g, '- -')} -->`;
      case 'render':
        // a call writeFragmentsInPlace could not write in place (reported there)
        return `<!-- antheo-morph: not converted: a call of ${n.name} -->`;
      case 'expr': {
        // `{children ?? 'None'}`, `{children || 'None'}`: the projected content, or the fallback when none is projected
        const local = childrenOrValue(n.expr, this.comp);
        if (local && t.isLogicalExpression(n.expr)) {
          const right = n.expr.right;
          return this.projectedOr(local, t.isStringLiteral(right) ? [{ type: 'text', value: right.value }] : [{ type: 'expr', expr: right }], indent);
        }
        // markup a file's data holds, passed in through a prop (bank/plan.ts): the bank's directive renders it, or its
        // text, with no element of its own
        if (BANK_READS.has(n) || (t.isIdentifier(n.expr) && this.holdsHandedMarkup(n.expr.name))) {
          this.cls.uses.add(MARKUP_NODE);
          return `<ng-container [morphNode]="${escapeAttr(this.nodeValue(n.expr))}" />`;
        }
        // a value that may hold a parent's markup (`{picture}` of a component that tells markup apart): its template
        // where it holds one, else its text (see markup-values.ts)
        if (TEMPLATE_VALUES.has(n) && t.isIdentifier(n.expr)) {
          const access = this.cls.access.get(n.expr.name);
          if (access?.kind === 'signal') {
            this.cls.uses.add('NgTemplateOutlet');
            const template = this.cls.templateOf(access.member);
            return `@if (${template}(); as template) {<ng-container *ngTemplateOutlet="template" />} @else {{{ ${this.expr(n.expr, 'text')} }}}`;
          }
          this.cls.warn('render-prop', `${n.expr.name} may hold a parent's markup, but it is not a value Angular reads as a signal here, so its template cannot be rendered: not converted.`, 'error', n.expr.loc?.start.line);
        }
        return this.shown(n.expr);
      }
      case 'fragment':
        return this.children(n.children, indent).trim();
      case 'element':
        return this.element(n, indent);
      case 'if': {
        const fallback = this.projectedChoice(n, indent);
        if (fallback !== null) return fallback;
        const id = this.ifCount++;
        // a test that is a constant (a parameter left out of an inlined call: `slat ? null : …` with no `slat`) is
        // decided here: a template rejects `@if (undefined)`, and the branch it names is the only one that renders
        const kept: { test: t.Expression | null; children: TNode[]; i: number }[] = [];
        for (const [i, b] of n.branches.entries()) {
          // (and React's falsy-number branch of `{children && …}`: projected content is never a number)
          // (and a test of the children, which reads as given: `!children` is false)
          const known = b.test ? (this.childrenNumberTest(b.test) ? false : constantTruth(foldConstantTests(this.childrenTests(cloneLinked(b.test, this.comp.refs), true)))) : null;
          if (known === false) continue;
          kept.push({ test: known === true ? null : b.test, children: b.children, i });
          if (known === true || b.test === null) break;
        }
        if (!kept.length) return '';
        // (A6: no line break after a `@let`: a text the branch starts with would begin with a space Angular keeps)
        const lets = (children: TNode[]): string => (this.branchLets.get(children) ?? []).join('');
        const only = kept[0];
        if (kept.length === 1 && only && only.test === null) {
          this.branches.push(`${id}:${only.i}`);
          try {
            return lets(only.children) + this.children(only.children, indent);
          } finally {
            this.branches.pop();
          }
        }
        const printed = kept.map(({ i, ...b }, at) => {
          const head = `${at === 0 ? '' : ' '}${b.test === null ? '@else' : `${at === 0 ? '@if' : '@else if'} (${this.expr(b.test, 'shown')})`}`;
          this.branches.push(`${id}:${i}`);
          // this branch's test and the ones before it, which failed here
          const tests = kept.slice(0, at + 1).flatMap((k) => (k.test ? [k.test] : []));
          this.testsAround.push(...tests);
          try {
            return { head, body: `${lets(b.children)}${this.children(b.children, indent)}` };
          } finally {
            this.branches.pop();
            this.testsAround.length -= tests.length;
          }
        });
        // every branch renders the same markup (a provider Angular moved into the class was all that told them apart):
        // the chain decides nothing, and the markup is written once
        const same = printed[0]?.body;
        if (kept[kept.length - 1]?.test === null && printed.every((p) => p.body === same)) return same ?? '';
        return printed.map((p) => `${p.head} {${p.body}}`).join('');
      }
      case 'for':
        return this.forNode(n, indent);
      case 'slot':
        return this.slot(n, indent);
      case 'keyed': {
        // a key outside a loop re-creates its children when it changes: a one-item loop tracked by the key
        const key = this.expr(n.key);
        this.scope.push(new Set(['_key']));
        try {
          return `@for (_key of [${key}]; track _key) {${this.children(n.children, indent)}}`;
        } finally {
          this.scope.pop();
        }
      }
      case 'presence': {
        // the children's exits run through Angular's animate.leave (see the motion directive), each as it leaves; the
        // `[motionPresence]` container is the AnimatePresence its motion elements read `initial` and `mode` from (a nested
        // one, even without them, so its children never read an outer one's)
        const mode = presenceMode(n.attrs);
        if (mode === 'popLayout') this.cls.warn('animate-presence', 'AnimatePresence mode="popLayout": the leaving child keeps its place in the layout while it exits.');
        else this.cls.warn('animate-presence', 'AnimatePresence: each child\'s exit runs through Angular\'s animate.leave before the element is removed.', 'info');
        for (const gap of presenceGaps(n, (tag) => this.deps.childOf(tag))) this.cls.warn('animate-presence', `AnimatePresence: ${gap}.`);
        const initial = n.attrs.find((a): a is Extract<AttrNode, { kind: 'expr' }> => a.kind === 'expr' && a.name === 'initial');
        const props = [initial && `initial: ${this.expr(initial.expr)}`, mode === 'wait' && "mode: 'wait'"].filter((x): x is string => !!x);
        this.cls.uses.add(MOTION_PRESENCE);
        const open = props.length ? `<ng-container [motionPresence]="${escapeAttr(`{ ${props.join(', ')} }`)}">` : '<ng-container motionPresence>';
        return `${open}${this.children(n.children, indent)}</ng-container>`;
      }
    }
  }

  /**
   * (A6) A slot written in more than one place of the template (`{children}` in both branches of an @if): Angular
   * projects a parent's content into one `<ng-content>` of a selector only (the last one), so the content would be
   * missing from the others. It is written once, inside an `<ng-template>` at the end of the template, and each place
   * renders that template: the content shows wherever the branch that holds it is rendered, as React's children do.
   */
  private slot(n: Extract<TNode, { type: 'slot' }>, indent: string): string {
    const out = this.slotMarkup(n, indent);
    if (!out.includes('<ng-content')) return out;
    const select = this.selectOf(n);
    if (!this.slotCounts) {
      this.slotCounts = new Map();
      const count = (nodes: TNode[]): void => {
        for (const x of nodes) {
          if (x.type === 'slot') {
            const s = this.selectOf(x);
            this.slotCounts?.set(s, (this.slotCounts.get(s) ?? 0) + 1);
            count(x.fallback);
          } else if (x.type === 'element') {
            count(x.children);
            for (const a of x.attrs) if (a.kind === 'slotProp') count(a.children);
          } else if (x.type === 'if') for (const b of x.branches) count(b.children);
          else if (x.type === 'for' || x.type === 'fragment' || x.type === 'keyed' || x.type === 'presence') count(x.children);
        }
      };
      count([this.comp.template]);
    }
    if ((this.slotCounts.get(select) ?? 0) < 2) return out;
    let shared = this.sharedSlots.get(select);
    if (!shared) {
      const name = this.cls.alloc.alloc(`${select ? memberName(select.replace(/^ select="\[|\]"$/g, '')) : 'children'}Slot`);
      this.cls.alloc.reserve(name);
      shared = { name, markup: out };
      this.sharedSlots.set(select, shared);
    } else if (shared.markup !== out) return out;
    this.cls.uses.add('NgTemplateOutlet');
    return `<ng-container *ngTemplateOutlet="${shared.name}" />`;
  }

  /** (A6) The `select` attribute of a slot's `<ng-content>` (empty for the children). */
  private selectOf(n: Extract<TNode, { type: 'slot' }>): string {
    const prop = this.comp.props.find((p) => p.local === n.prop);
    return prop && prop.kind !== 'children' ? ` select="[${kebab(prop.key)}]"` : '';
  }

  /** (A6) The `<ng-template>`s of the slots written once for several places (see slot). */
  sharedSlotTemplates(): string {
    return [...this.sharedSlots.values()].map((s) => `<ng-template #${s.name}>${s.markup}</ng-template>`).join('');
  }

  private slotMarkup(n: Extract<TNode, { type: 'slot' }>, indent: string): string {
    const prop = this.comp.props.find((p) => p.local === n.prop);
    const input = prop?.kind === 'children' && textChildren(this.comp) ? this.cls.access.get(prop.local) : undefined;
    if (input?.kind === 'signal') return `{{ ${input.member}() }}`;
    const named = prop && prop.kind !== 'children';
    const select = named ? ` select="[${kebab(prop.key)}]"` : '';
    // content is projected into one place: two places that can show at once (not two branches of one @if) lose one
    const seen = this.slotsSeen.get(select) ?? [];
    const here = [...this.branches];
    const exclusive = (other: string[]): boolean => other.some((b) => here.some((h) => h.split(':')[0] === b.split(':')[0] && h !== b));
    if (seen.length && !seen.every(exclusive) && !this.slotsWarned.has(select)) {
      this.slotsWarned.add(select);
      this.cls.warn('angular-children-twice', `${prop?.key ?? 'children'} is rendered in more than one place; Angular projects content into one place only, so it shows once.`);
    }
    seen.push(here);
    this.slotsSeen.set(select, seen);
    // a render prop called with values (`{actions(chosen)}`): its template, with the values as its context
    const access = this.cls.access.get(n.prop);
    const render = renderProp(this.comp, prop?.key ?? (n.name === 'default' ? 'children' : n.name));
    if (render && access?.kind === 'signal') {
      this.cls.uses.add('NgTemplateOutlet');
      // an element the component built, passed as it is (MarkupArg): an <ng-template> of this template, beside the
      // outlet, given as a markup value ({ template, context }) that the caller renders with [morphNode]
      const passed = new Map((n.markup ?? []).map((m, k) => [m.index, k] as const));
      let templates = '';
      const context = render.params.flatMap((p, i) => {
        const arg = n.args?.[i];
        const k = passed.get(i);
        const m = k === undefined ? undefined : n.markup?.[k];
        if (arg && m && k !== undefined) {
          const ref = this.cls.alloc.alloc(m.name);
          this.cls.alloc.reserve(ref);
          const template = n.fallback[k];
          templates += `<ng-template #${ref}>${template ? this.children([template], indent) : ''}</ng-template>`;
          return [`${p.name}: { template: ${ref}, context: {} }`];
        }
        return arg ? [`${p.name}: ${this.expr(arg)}`] : [];
      });
      return `${templates}<ng-container *ngTemplateOutlet="${escapeAttr(`${access.member}()${context.length ? `; context: { ${context.join(', ')} }` : ''}`)}" />`;
    }
    if (n.markup?.length) {
      this.cls.warn('render-prop', `${prop?.key ?? n.name} is called with an element ${this.comp.name} built, but it is not a render prop Angular holds as a template input here, so the element cannot be passed: not converted.`, 'error');
      return '';
    }
    let fallback = this.children(n.fallback, indent);
    if (prop?.kind === 'node') {
      // a node prop also takes text: shown when nothing is projected
      const value = this.expr(t.identifier(n.prop));
      // a prop that receives template-bank values (bank/plan-helpers.ts): rendered by the bank's directive, which writes
      // text as text and nothing for a boolean or null, as React does
      let shown = `{{ ${value} }}`;
      if (BANK_READS.has(n)) {
        this.cls.uses.add(MARKUP_NODE);
        shown = `<ng-container [morphNode]="${escapeAttr(this.nodeValue(t.identifier(n.prop), n.prop))}" />`;
      }
      fallback = n.fallback.length ? `@if (${value} !== undefined) {${shown}} @else {${fallback}}` : shown;
      // and markup a parent passed as a template: rendered where the prop goes
      if (access?.kind === 'signal' && prop && takesTemplate(this.comp, prop.key)) {
        this.cls.uses.add('NgTemplateOutlet');
        const template = this.cls.templateOf(access.member);
        const projected = fallback ? `<ng-content${select}>${fallback}</ng-content>` : `<ng-content${select} />`;
        return `@if (${template}(); as template) {<ng-container *ngTemplateOutlet="template" />} @else {${projected}}`;
      }
    }
    return fallback ? `<ng-content${select}>${fallback}</ng-content>` : `<ng-content${select} />`;
  }

  /**
   * A value `[morphNode]` draws. A prop that takes a parent's markup as a template too is typed with both, and is read here
   * only in the branch where it holds no template, which a template's types cannot follow through a call.
   */
  private nodeValue(expr: t.Expression, read?: string): string {
    const both = this.comp.props.some((p) => p.kind === 'node' && this.cls.access.get(p.local)?.kind === 'signal' && takesTemplate(this.comp, p.key) && (p.local === read || readsBinding(expr, p.local, this.comp)));
    const value = this.expr(expr, 'node');
    return both ? `$any(${value})` : value;
  }

  private forNode(n: Extract<TNode, { type: 'for' }>, indent: string): string {
    let children = n.children;
    let key = n.key;
    const only = children.length === 1 ? children[0] : undefined;
    if (!key && only?.type === 'keyed') {
      key = only.key;
      children = only.children;
    }
    const iterable = this.expr(n.iterable, n.item && t.isIdentifier(n.item) ? `${n.item.name}Options` : 'rows');
    const scope = new Set<string>();
    const alias = n.item && t.isIdentifier(n.item) ? n.item.name : this.cls.alloc.alloc('item');
    scope.add(alias);
    if (n.index) scope.add(n.index);
    this.scope.push(scope);
    // where React declared each name of the row, to type it where a class method takes it
    if (n.item) for (const [name, id] of Object.entries(t.getBindingIdentifiers(n.item))) this.declaredAt.set(name, id);
    if (n.index) this.declaredAt.set(n.index, null);
    for (const local of n.locals) for (const d of local.declarations) for (const [name, id] of Object.entries(t.getBindingIdentifiers(d.id))) this.declaredAt.set(name, id);
    for (const local of n.locals) for (const d of local.declarations) if (t.isIdentifier(d.id) && d.init) this.localInit.set(d.id.name, d.init);
    try {
      const inner = indent + '  ';
      const lets: string[] = [];
      // `{ x, y: top }`, `[key, value]` (an `Object.entries` row), nested (`{ pos: [x, y], id }`) and with defaults: each
      // name is a member or an element of the item; a template has no arrow function to destructure with
      const plainPattern = (p: t.Node): boolean =>
        t.isIdentifier(p) ||
        (t.isAssignmentPattern(p) && plainPattern(p.left)) ||
        (t.isObjectPattern(p) && p.properties.every((q) => t.isObjectProperty(q) && !q.computed && t.isIdentifier(q.key) && plainPattern(q.value))) ||
        (t.isArrayPattern(p) && p.elements.every((e) => e === null || plainPattern(e)));
      const destructure = (pattern: t.LVal, source: string): void => {
        if (plainPattern(pattern)) {
          const pick = (p: t.Node, from: string): void => {
            // React's default applies to undefined only
            if (t.isAssignmentPattern(p)) {
              const value = `(${from} === undefined ? ${this.expr(p.right)} : ${from})`;
              if (t.isIdentifier(p.left)) pick(p.left, value);
              else {
                const held = this.cls.alloc.alloc(`${patternNames(p.left)[0] ?? 'item'}Source`);
                this.cls.alloc.reserve(held);
                lets.push(`@let ${held} = ${value};`);
                pick(p.left, held);
              }
            } else if (t.isIdentifier(p)) {
              lets.push(`@let ${p.name} = ${from};`);
              scope.add(p.name);
            } else if (t.isObjectPattern(p)) {
              for (const q of p.properties) if (t.isObjectProperty(q) && t.isIdentifier(q.key)) pick(q.value, `${from}.${q.key.name}`);
            } else if (t.isArrayPattern(p)) {
              // a Set, a Map or a text has no members to read by their place
              const list = this.cls.isList(p) ? from : `[...${from}]`;
              p.elements.forEach((e, i) => e && pick(e, `${list}[${i}]`));
            }
          };
          pick(pattern, source);
          return;
        }
        // a rest element or a computed key: no template form
        this.cls.warn('angular-destructure', `The loop item is destructured with a rest element or a computed key (${printExpr(stripTypes(t.cloneNode(pattern, true))).replace(/\s+/g, ' ').slice(0, 80)}): an Angular template has no form for it; not converted.`, 'error', pattern.loc?.start.line);
        for (const name of patternNames(pattern)) {
          lets.push(`@let ${name} = undefined;`);
          scope.add(name);
        }
      };
      if (n.item && !t.isIdentifier(n.item)) destructure(n.item, alias);
      const sunk = sinkLoopLets(n.locals, children, key);
      for (const local of n.locals) {
        for (const d of local.declarations) {
          if (!d.init) continue;
          if (t.isIdentifier(d.id)) {
            const moved = sunk.get(d);
            const line = `@let ${d.id.name} = ${this.expr(moved?.init ?? d.init, `${d.id.name}For`)};`;
            if (moved) this.branchLets.set(moved.branch, [...(this.branchLets.get(moved.branch) ?? []), line]);
            else lets.push(line);
            scope.add(d.id.name);
          } else destructure(d.id as t.LVal, `(${this.expr(d.init)})`);
        }
      }
      this.letsOn = false;
      const track = key ? this.trackOf(key, n, alias) : '$index';
      this.letsOn = true;
      const index = n.index ? `; let ${n.index} = $index` : '';
      const body = this.children(children, indent);
      // a row value nothing reads any more (a condition written in place where a method needed it, see
      // rowAliasesInlined) is no @let; the last first, since a later one may be all that read an earlier one
      let reads = `${track} ${body}`;
      const kept: string[] = [];
      for (const line of [...lets].reverse()) {
        const name = /^@let ([\w$]+) =/.exec(line)?.[1];
        if (name && !new RegExp(nameRead(name)).test(reads)) continue;
        kept.unshift(line);
        reads += ` ${line.slice(line.indexOf('='))}`;
      }
      return `@for (${alias} of ${iterable}; track ${track}${index}) {${kept.map((l) => `\n${inner}${l}`).join('')}${body}}`;
    } finally {
      this.scope.pop();
    }
  }

  /**
   * A loop's `track`: Angular lets it read only the item, the index and the component's members. Destructured names are
   * read through the item (`id` → `row.id`); a key built from an outer loop's names (constant within this loop) or the
   * row's own @let values falls back to the index, which tells the same rows apart.
   */
  private trackOf(key: t.Expression, n: Extract<TNode, { type: 'for' }>, alias: string): string {
    const picks = new Map<string, t.Expression>();
    if (n.item && t.isObjectPattern(n.item)) {
      for (const p of n.item.properties) {
        if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key)) continue;
        const local = t.isIdentifier(p.value) ? p.value.name : t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left) ? p.value.left.name : null;
        if (local) picks.set(local, t.memberExpression(t.identifier(alias), t.identifier(p.key.name)));
      }
    }
    if (n.item && t.isArrayPattern(n.item)) {
      const isList = this.cls.isList(n.item);
      n.item.elements.forEach((e, i) => {
        if (t.isIdentifier(e)) picks.set(e.name, t.memberExpression(isList ? t.identifier(alias) : t.arrayExpression([t.spreadElement(t.identifier(alias))]), t.numericLiteral(i), true));
      });
    }
    const allowed = new Set([alias, ...(n.index ? [n.index] : [])]);
    const outer = new Set(this.scope.slice(0, -1).flatMap((s) => [...s]));
    const own = this.scope[this.scope.length - 1] ?? new Set<string>();
    let ok = true;
    t.traverseFast(key, (x) => {
      if (!t.isIdentifier(x) || allowed.has(x.name) || picks.has(x.name)) return;
      if (outer.has(x.name) || own.has(x.name)) ok = false;
    });
    if (!ok) {
      this.cls.warn('angular-track', 'A loop key reads values Angular cannot track by (an outer loop or the row\'s locals); the rows are tracked by index.', 'info');
      return n.index ?? '$index';
    }
    const map = new Map(picks);
    const read = picks.size ? (transform(cloneLinked(key, this.comp.refs), (x, parent) => (t.isIdentifier(x) && map.has(x.name) && !(parent && t.isMemberExpression(parent) && parent.property === x && !parent.computed) ? t.cloneNode(map.get(x.name) as t.Expression, true) : null)) as t.Expression) : key;
    // Angular takes the key out of the template into a function of its own, where one written inside of it finds no component
    let holdsFunction = false;
    t.traverseFast(read, (x) => void (holdsFunction ||= t.isFunction(x)));
    if (!holdsFunction) return this.expr(read);
    const free = templateNames(read, (x) => this.inScope(x));
    return this.lift(this.cls.rewrite(cloneLinked(read, this.comp.refs), new Set(free)), free, 'trackKey');
  }

  /**
   * Whether a tag names a value TypeScript types as a Lucide icon (`const Icon = icons[kind]`, a row's
   * `const Icon = iconMap[item.icon] ?? Folder`): rendered as Lucide's dynamic icon.
   */
  private iconValue(tag: string): boolean {
    // written so: the value a component or row local takes is an icon
    const derived = this.comp.items.find((i): i is Extract<ScriptItem, { kind: 'derived' }> => i.kind === 'derived' && t.isIdentifier(i.id, { name: tag }));
    const init = this.localInit.get(tag) ?? (derived && !this.declaredAt.has(tag) ? derived.init : undefined);
    if (init && this.lucideValue(init)) return true;
    // typed so by TypeScript
    const at = this.declaredAt.get(tag);
    const type = at ? this.deps.typeOf(at) : this.comp.bindings.has(tag) ? this.cls.infer(tag) : null;
    // (one of Lucide's or a drawing of the project's own is a component as any other: see componentValue)
    return !!type && partsOfUnion(type).every(namesLucide);
  }

  /** Whether an expression is a Lucide icon of this file: an imported icon, an entry of a map of icons, a choice of them. */
  private lucideValue(e: t.Expression, depth = 0): boolean {
    const n = unwrap(e);
    if (depth > 4) return false;
    if (t.isIdentifier(n)) return this.deps.icons.has(n.name) || this.lucideMap(n.name) === 'icon';
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.object)) return this.lucideMap(n.object.name) === 'map';
    // a choice of icons, where a side may be no icon (`(doc ? FileText : null) ?? Folder`)
    const iconOrNone = (x: t.Expression): boolean => t.isNullLiteral(unwrap(x)) || t.isIdentifier(unwrap(x), { name: 'undefined' }) || this.lucideValue(x, depth + 1);
    if (t.isLogicalExpression(n)) return iconOrNone(n.left) && this.lucideValue(n.right, depth + 1);
    if (t.isConditionalExpression(n)) return iconOrNone(n.consequent) && iconOrNone(n.alternate) && (this.lucideValue(n.consequent, depth + 1) || this.lucideValue(n.alternate, depth + 1));
    return false;
  }

  /** A module constant that is a map of Lucide icons (typed so, or written of icons), or one icon. */
  private lucideMap(name: string): 'map' | 'icon' | null {
    for (const st of this.deps.mod.moduleBody) {
      const decl = t.isExportNamedDeclaration(st) ? st.declaration : st;
      if (!t.isVariableDeclaration(decl) || decl.kind !== 'const') continue;
      for (const d of decl.declarations) {
        if (!t.isIdentifier(d.id, { name }) || !d.init) continue;
        let typed = false;
        if (d.id.typeAnnotation) t.traverseFast(d.id.typeAnnotation, (x) => {
          if (t.isTSTypeReference(x) && t.isIdentifier(x.typeName, { name: 'LucideIcon' })) typed = true;
        });
        const init = unwrap(d.init);
        if (t.isObjectExpression(init) && (typed || init.properties.every((p) => t.isObjectProperty(p) && t.isIdentifier(p.value) && this.deps.icons.has(p.value.name)))) return 'map';
        if (t.isIdentifier(init) && this.deps.icons.has(init.name)) return 'icon';
      }
    }
    return null;
  }

  /**
   * A motion element's props object. Read by no loop value, it is a member of the class the template names
   * (`protected readonly panelMotion: MotionProps = { … }`, a `computed()` when it reads signals), typed by the
   * directive, so the template stays markup; in a loop it stays in the template.
   */
  private motionValue(params: t.ObjectExpression, n: ElementNode, hint?: string): string {
    if (templateNames(params, (x) => this.inScope(x)).length) return this.expr(params, 'motion');
    const value = this.cls.types(this.cls.rewrite(cloneLinked(params, this.comp.refs)));
    const name = this.cls.alloc.alloc(memberName(hint ?? `${motionHint(n)}Motion`));
    this.cls.alloc.reserve(name);
    this.cls.motionType = true;
    const type = t.tsTypeReference(t.identifier('MotionProps'));
    DIRECTIVE_TYPES.add(type);
    let reads = false;
    let late = false;
    // reading a signal (`this.open()`): a computed; plain members (a motion value) are read once
    t.traverseFast(value, (x) => {
      if (t.isCallExpression(x) && t.isMemberExpression(x.callee) && t.isThisExpression(x.callee.object)) reads = true;
      if (t.isMemberExpression(x) && t.isThisExpression(x.object) && t.isIdentifier(x.property) && this.cls.lazy.has(x.property.name)) late = true;
    });
    // reading a member set in ngOnInit (a motion value made from inputs): set there too, after it, before the first
    // check of the template
    if (late && !reads) {
      this.cls.lazyMember(name, type, value, { access: 'protected', written: true });
      return name;
    }
    const fn = t.arrowFunctionExpression([], value);
    if (reads) snapshotIn(fn, this.cls.signals(), this.cls.queries());
    const call = t.callExpression(t.identifier(this.cls.api('computed')), [fn]);
    call.typeParameters = t.tsTypeParameterInstantiation([type]);
    const prop = Object.assign(t.classProperty(t.identifier(name), reads ? call : value), { accessibility: 'protected' as const, readonly: true });
    if (!reads) prop.typeAnnotation = t.tsTypeAnnotation(type);
    this.cls.members.push({ node: prop, order: ORDER.exposed, raw: false });
    return reads ? `${name}()` : name;
  }

  /** Motion values in a motion element's style (`style={{ x }}` with `x = useMotionValue(0)`) bind through the directive. */
  private motionStyleValues(n: ElementNode): t.ObjectProperty[] {
    const style = n.attrs.find((a): a is Extract<AttrNode, { kind: 'style' }> => a.kind === 'style');
    const obj = style ? unwrap(style.expr) : null;
    if (!style || !t.isObjectExpression(obj)) return [];
    const moved: t.ObjectProperty[] = [];
    const kept = obj.properties.filter((p) => {
      if (!t.isObjectProperty(p) || !t.isIdentifier(p.value)) return true;
      const b = this.comp.bindings.get(this.comp.refs.get(p.value) ?? p.value.name);
      if ((b?.kind === 'hook' && b.fromHook && MOTION_VALUE_HOOK.test(b.fromHook)) || this.cls.motionTemplates.has(this.comp.refs.get(p.value) ?? p.value.name)) {
        moved.push(p);
        return false;
      }
      return true;
    });
    if (!moved.length) return [];
    const rest = t.objectExpression(kept);
    n.attrs = kept.length ? n.attrs.map((a) => (a === style ? { kind: 'style', expr: rest } : a)) : n.attrs.filter((a) => a !== style);
    return moved;
  }

  /**
   * Whether an expression is a name declared with Framer Motion's `MotionProps` type: a prop, a value of the component
   * or a module constant (`const enter: MotionProps = { … }`): 'defined' when it always holds a value, 'optional' for an
   * optional prop with no default, null otherwise.
   */
  private framerMotionProps(e: t.Expression): 'defined' | 'optional' | null {
    const inner = unwrap(e);
    if (!t.isIdentifier(inner)) return null;
    const names = motionPropsNames(this.deps.mod);
    const named = (type: t.Node | null | undefined): boolean => t.isTSTypeAnnotation(type) ? named(type.typeAnnotation) : t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && names.has(type.typeName.name) && !type.typeParameters;
    if (!names.size) return null;
    const binding = this.comp.refs.get(inner) ?? (inner.name === this.comp.rest ? inner.name : undefined);
    // the rest of props that inherit only MotionProps (see declareProps)
    if (binding && binding === this.comp.rest) return this.cls.motionRest ? 'defined' : null;
    if (binding) {
      const prop = this.comp.props.find((p) => p.local === binding);
      if (prop) return named(this.comp.declared.get(prop.key)?.type ?? prop.type) ? (prop.optional && !prop.defaultValue ? 'optional' : 'defined') : null;
      return this.comp.items.some((item) => item.kind === 'derived' && t.isIdentifier(item.id, { name: binding }) && named(item.type ?? item.id.typeAnnotation)) ? 'defined' : null;
    }
    for (const st of this.deps.mod.moduleBody) {
      const decl = t.isExportNamedDeclaration(st) ? st.declaration : st;
      if (!t.isVariableDeclaration(decl) || decl.kind !== 'const') continue;
      for (const d of decl.declarations) if (t.isIdentifier(d.id, { name: inner.name })) return named(d.id.typeAnnotation) ? 'defined' : null;
    }
    return null;
  }

  /** Whether a tag names a prop typed as a Lucide icon (`icon: LucideIcon`). */
  private iconProp(tag: string): boolean {
    const p = this.comp.props.find((x) => x.local === tag);
    const type = p ? (this.comp.declared.get(p.key)?.type ?? p.type) : null;
    let found = false;
    if (type) t.traverseFast(type, (x) => {
      if (t.isTSTypeReference(x) && t.isIdentifier(x.typeName) && x.typeName.name === 'LucideIcon') found = true;
    });
    return found;
  }

  /**
   * Whether a tag names a component class: a prop React types as a component (`Icon: ElementType`,
   * `ComponentType<P>`, `FC<P>`), which an Angular parent passes as a component class, or a local whose value is a
   * component of this conversion or a choice of them (`const Panel = wide ? WidePanel : NarrowPanel`).
   */
  private componentValue(tag: string): string[] | null {
    const p = this.comp.props.find((x) => x.local === tag);
    if (p) {
      const type = this.comp.declared.get(p.key)?.type ?? p.type;
      // React's own type names, as the Angular input is typed (`Type<unknown>`, targets/shared/react-types)
      const fromReact = new Map<string, string>();
      for (const d of this.deps.mod.imports)
        if (d.source.value === 'react')
          for (const s of d.specifiers) if (t.isImportSpecifier(s)) fromReact.set(s.local.name, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);
      let found = false;
      if (type)
        t.traverseFast(type, (x) => {
          if (!t.isTSTypeReference(x)) return;
          const name = t.isIdentifier(x.typeName) ? fromReact.get(x.typeName.name) : t.isIdentifier(x.typeName.left, { name: 'React' }) ? x.typeName.right.name : undefined;
          if (name && COMPONENT_TYPES.has(name)) found = true;
        });
      return found ? [] : null;
    }
    const derived = this.comp.items.find((i): i is Extract<ScriptItem, { kind: 'derived' }> => i.kind === 'derived' && t.isIdentifier(i.id, { name: tag }));
    const init = this.localInit.get(tag) ?? (derived && !this.declaredAt.has(tag) ? derived.init : undefined);
    const types = this.typeOfTag(tag);
    if (types.length && types.every((one) => isComponentType(one) || namesLucide(one))) return this.componentsAsValues();
    const names: string[] = [];
    const ofThisConversion = (e: t.Expression): boolean => {
      const n = unwrap(e);
      if (t.isIdentifier(n) && this.deps.components.has(n.name) && !this.deps.inline.has(n.name)) return !!names.push(n.name);
      if (t.isConditionalExpression(n)) return ofThisConversion(n.consequent) && ofThisConversion(n.alternate);
      if (t.isLogicalExpression(n)) return ofThisConversion(n.left) && ofThisConversion(n.right);
      return false;
    };
    return init && ofThisConversion(init) ? names : null;
  }

  /** What TypeScript says a local (`Icon`), or a member of one (`tool.Icon`), can be. */
  private typeOfTag(tag: string): t.TSType[] {
    const [name = tag, ...path] = tag.split('.');
    const at = this.declaredAt.get(name);
    let type = at ? this.deps.typeOf(at) : this.comp.bindings.has(name) ? (this.comp.props.find((p) => p.local === name)?.type ?? this.cls.infer(name)) : null;
    for (const key of path) type = type && memberType(type, key, this.deps.mod);
    return type ? partsOfUnion(type) : [];
  }

  /** The components of the conversion that code holds as values, any of which a component known by its type may be. */
  private componentsAsValues(): string[] {
    const names = new Set<string>();
    const read = (n: t.Node): void => {
      t.traverseFast(n, (x) => void (t.isIdentifier(x) && this.deps.components.has(x.name) && !this.deps.inline.has(x.name) && names.add(x.name)));
    };
    for (const s of this.deps.mod.moduleBody) read(s);
    for (const item of this.comp.items) for (const v of Object.values(item)) for (const x of Array.isArray(v) ? v : [v]) if (t.isNode(x)) read(x);
    return [...names];
  }

  /**
   * A component chosen at run time (see componentValue): Angular's NgComponentOutlet creates it, its props set as the
   * component's inputs (`ngComponentOutletInputs`, inputs by React's prop names as everywhere). The outlet sets inputs
   * only: a handler, a spread, markup in a prop, a ref or children have no outlet counterpart and keep an error.
   */
  private componentOutlet(n: ElementNode, tag: string, classes: string[]): string {
    const refuse = (why: string): string => {
      this.cls.warn('angular-dynamic-tag', `<${tag}> is a component chosen at run time, which Angular creates with NgComponentOutlet; ${why}: not converted.`, 'error', n.attrs.flatMap((a) => (a.kind === 'expr' ? [a.expr.loc?.start.line] : [])).find((l) => l !== undefined));
      return `<!-- antheo-morph: not converted: <${tag}> -->`;
    };
    if (this.inSvg) return refuse('inside <svg> the component\'s host element is not an SVG element, so the browser draws none of its shapes');
    const children = n.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
    if (children.length) return refuse('the outlet takes no template content as children (only DOM nodes made in code)');
    const inputs: string[] = [];
    for (const a of n.attrs) {
      const key = a.kind === 'static' || a.kind === 'bool' || a.kind === 'expr' ? (a.name === 'class' ? 'className' : a.name) : null;
      const name = key && /^[A-Za-z_$][\w$]*$/.test(key) ? key : key ? `'${key}'` : null;
      if (a.kind === 'static' && name) inputs.push(`${name}: ${printTemplate(t.stringLiteral(a.value))}`);
      else if (a.kind === 'bool' && name) inputs.push(`${name}: true`);
      else if (a.kind === 'expr' && name) {
        const elsewhere = classes.find((x) => !this.deps.mod.components.some((c) => c.name === x) && this.withChildDefault(a.expr, x, key!) !== a.expr);
        if (elsewhere) this.cls.warn('angular-dynamic-tag', `<${tag}> may be ${elsewhere} of another file, whose "${key}" has a default: where the value given is undefined, React uses the default and Angular's outlet sets undefined.`, 'warning', a.expr.loc?.start.line);
        inputs.push(`${name}: ${this.expr(a.expr, a.name)}`);
      } else if (a.kind === 'style') inputs.push(`style: ${this.expr(a.expr, 'style')}`);
      else if (a.kind === 'event') return refuse(`${a.react} would be an output, and the outlet sets inputs only`);
      else if (a.kind === 'spread') return refuse('a spread passes props the outlet cannot name one by one');
      else if (a.kind === 'slotProp') return refuse(`"${a.name}" holds markup, and an input takes no elements`);
      else if (a.kind === 'ref') return refuse('the outlet gives no ref to the component it creates');
      else return refuse('raw HTML has no outlet input');
    }
    this.cls.uses.add('NgComponentOutlet');
    for (const name of classes) this.cls.values.add(name);
    // an optional prop with no default may be undefined, where the outlet takes null for "render nothing" (a template's
    // @if does not narrow a signal read)
    const prop = this.comp.props.find((x) => x.local === tag);
    const value = this.expr(tag.split('.').slice(1).reduce<t.Expression>((object, key) => t.memberExpression(object, t.identifier(key)), t.identifier(tag.split('.')[0]!)));
    // the outlet is typed by one component class: one of several (`ICONS[name]`) is none of them to TypeScript, unless they take the same inputs
    const given = !prop && classes.length > 1 ? `$any(${value})` : value;
    const outlet = `[ngComponentOutlet]="${escapeAttr(prop?.optional && !prop.defaultValue ? `${value} ?? null` : given)}"`;
    return inputs.length ? `<ng-container ${outlet} [ngComponentOutletInputs]="${escapeAttr(`{ ${inputs.join(', ')} }`)}" />` : `<ng-container ${outlet} />`;
  }

  /**
   * Tailwind's `space-x-*`, `space-y-*` and `divide-*` style an element's children (a margin or a border on each).
   * A child component renders through its host element, which is `display: contents` and so takes neither: said.
   */
  /**
   * (A6) The children a component element passes (`<Panel><Select …/></Panel>`) are projected where the child renders
   * its children: when the element that holds that place spaces its children (`<div className="space-y-3">{children}`),
   * a projected child component's host takes the space as a box, as for a child written in place (hostSpacing).
   */
  private projectedSpacing(n: ElementNode): 'block' | 'inline-block' | null {
    const child = this.deps.childOf(n.tag);
    if (!child || !n.children.length) return null;
    const childrenProp = child.props.find((p) => p.kind === 'children')?.local;
    const holder: { el: ElementNode | null; seen: boolean } = { el: null, seen: false };
    const visit = (nodes: TNode[], parent: ElementNode | null): void => {
      for (const x of nodes) {
        if (holder.seen) return;
        if (x.type === 'slot' && (x.prop === childrenProp || x.name === 'default')) {
          holder.seen = true;
          holder.el = parent;
        } else if (x.type === 'element' && !x.component) visit(x.children, x);
        else if (x.type === 'if') for (const b of x.branches) visit(b.children, parent);
        else if (x.type === 'fragment' || x.type === 'keyed' || x.type === 'presence') visit(x.children, parent);
      }
    };
    visit([child.template], null);
    return holder.el ? this.hostSpacing({ ...holder.el, children: n.children }) : null;
  }

  /** Whether a child component is its root element on Angular (a host form: no `display: contents` host between). */
  private elementHost(tag: string): boolean {
    const child = this.deps.childOf(tag);
    const form = hostFormOf(child);
    return form ? !form.contents : !!plainHostFor(child);
  }

  private hostSpacing(n: ElementNode): 'block' | 'inline-block' | null {
    const classes = n.attrs.flatMap((a) => (a.kind === 'static' && a.name === 'class' ? [a.value] : []));
    for (const a of n.attrs) {
      if (a.kind !== 'expr' || a.name !== 'class') continue;
      t.traverseFast(a.expr, (x) => {
        if (t.isStringLiteral(x)) classes.push(x.value);
      });
    }
    const utility = classes.join(' ').match(/(?:^|\s)(?:[\w-]+:)*-?((?:space|divide)-[xy](?:-[\w./[\]-]+)?)(?=\s|$)/)?.[1];
    if (!utility) return null;
    const hosted: string[] = [];
    const visit = (children: TNode[]): void => {
      for (const c of children) {
        // (M5: a child in a host form is its own element: the space reaches it as in React)
        if (c.type === 'element' && c.component && this.deps.components.has(c.tag) && !this.deps.inline.has(c.tag) && !this.deps.svg.hosts.has(c.tag) && !this.elementHost(c.tag)) hosted.push(c.tag);
        else if (c.type === 'if') for (const b of c.branches) visit(b.children);
        else if (c.type === 'for' || c.type === 'fragment' || c.type === 'keyed') visit(c.children);
      }
    };
    visit(n.children);
    if (!hosted.length) return null;
    // the space goes on each child, and a child component's child is its host element: that host is a box here (a
    // block down a column, an inline block along a row) instead of display: contents
    const display = /-y/.test(utility) ? 'block' : 'inline-block';
    const tags = [...new Set(hosted)];
    this.cls.warn('angular-host-spacing', `<${n.tag} class="… ${utility} …"> spaces its children: ${tags.map((h) => `<${h}>`).join(', ')} keep${tags.length === 1 ? 's' : ''} that space through an Angular host element made display: ${display} there (one box more than React renders).`, 'info');
    // (A6) a child component that renders several elements at its root (a fragment): React spaces each of them, while
    // here the space reaches the host as one box and the elements inside it get none (measured: 16 px on the build
    // workspace's TierFields, two panels)
    const multi = tags.filter((tag) => {
      const child = this.deps.childOf(tag);
      const root = child?.template;
      return !!root && root.type === 'fragment' && root.children.filter((c) => c.type === 'element' || c.type === 'if' || c.type === 'for').length > 1;
    });
    if (multi.length) this.cls.warn('angular-host-spacing', `<${n.tag} class="… ${utility} …"> spaces its children, and ${multi.map((h) => `<${h}>`).join(', ')} render${multi.length === 1 ? 's' : ''} several elements at the root: React puts the space between those elements too, while on Angular it reaches the host as one box and the elements inside it get none.`, 'warning');
    return display;
  }

  /**
   * `<style>{css}</style>`: Angular drops style elements from templates. Fixed CSS (a literal, a module constant) goes in
   * the component's `styles`, unscoped as React's is; CSS built from values is a `<style>` the class adds to the
   * document head, keeps up to date with an effect and removes when the component is destroyed.
   */
  private styleElement(n: ElementNode): boolean {
    const parts = n.children.flatMap((c) => (c.type === 'fragment' ? c.children : [c]));
    if (parts.length !== 1) return false;
    const only = parts[0];
    const css = only?.type === 'text' ? t.stringLiteral(only.value) : only?.type === 'expr' ? only.expr : null;
    if (!css) return false;
    const fixed = unwrap(css);
    if (t.isStringLiteral(fixed) || (t.isTemplateLiteral(fixed) && !fixed.expressions.length)) {
      this.cls.styles.push(t.cloneNode(fixed, true));
      return true;
    }
    if (t.isIdentifier(fixed) && !this.comp.refs.get(fixed) && this.deps.constantText(fixed.name)) {
      this.cls.styles.push(t.identifier(fixed.name));
      return true;
    }
    if (templateNames(css, (x) => this.inScope(x)).length) return false;
    const sheet = this.cls.alloc.alloc('styleSheet');
    this.cls.alloc.reserve(sheet);
    const value = this.cls.types(this.cls.rewrite(cloneLinked(css, this.comp.refs)));
    this.cls.members.push({ node: Object.assign(t.classProperty(t.identifier(sheet), t.callExpression(t.identifier(this.cls.api('computed')), [t.arrowFunctionExpression([], value)])), { accessibility: 'private' as const, readonly: true }), order: ORDER.derived, raw: false });
    const style = t.identifier('style');
    const textContent = t.memberExpression(style, t.identifier('textContent'));
    this.cls.ctor.push(
      t.variableDeclaration('const', [t.variableDeclarator(style, t.callExpression(t.memberExpression(t.identifier('document'), t.identifier('createElement')), [t.stringLiteral('style')]))]),
      t.expressionStatement(t.callExpression(t.memberExpression(t.memberExpression(t.identifier('document'), t.identifier('head')), t.identifier('append')), [style])),
      t.expressionStatement(t.callExpression(t.identifier(this.cls.api('effect')), [t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', textContent, t.callExpression(this.cls.ref(sheet), [])))]))])),
      t.expressionStatement(t.callExpression(t.memberExpression(this.cls.destroyRef(), t.identifier('onDestroy')), [t.arrowFunctionExpression([], t.callExpression(t.memberExpression(style, t.identifier('remove')), []))])),
    );
    return true;
  }

  /** The same for a field that is the component's host element, which takes no directive: the constructor says what it holds. */
  private controlHost(n: ElementNode): void {
    const held = n.attrs.flatMap((a) =>
      a.kind === 'expr' && !a.starts && (a.name === 'checked' || a.name === 'value') ? [t.objectProperty(t.identifier(a.name), this.cls.types(this.cls.rewrite(cloneLinked(a.expr, this.comp.refs))))] : [],
    );
    this.cls.controlsHost = true;
    this.cls.ctor.push(t.expressionStatement(t.callExpression(t.identifier(this.deps.controlField), [t.arrowFunctionExpression([], t.objectExpression(held))])));
  }

  /**
   * `createPortal(children, container)`: the children render here, in one element (the single element child, or a
   * `display: contents` wrapper), which an effect moves into the container once rendered, again when the container
   * changes, and takes out when it leaves the view or the component is destroyed (the effect's cleanup).
   */
  private portal(n: ElementNode, container: t.Expression, indent: string): string {
    const name = this.cls.alloc.alloc('portal');
    this.cls.alloc.reserve(name);
    const query = t.callExpression(t.identifier(this.cls.api('viewChild')), [t.stringLiteral(name)]);
    query.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(this.cls.api('ElementRef')), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier('Element'))]))]);
    this.cls.member(ORDER.query, name, query, { access: 'private', raw: false });
    const el = t.identifier('portal');
    const target = t.identifier('container');
    const body = t.blockStatement([
      t.variableDeclaration('const', [t.variableDeclarator(el, t.optionalMemberExpression(t.callExpression(this.cls.ref(name), []), t.identifier('nativeElement'), false, true))]),
      t.variableDeclaration('const', [t.variableDeclarator(target, this.cls.types(this.cls.rewrite(cloneLinked(container, this.comp.refs))))]),
      t.ifStatement(t.logicalExpression('||', t.unaryExpression('!', el), t.unaryExpression('!', target)), t.returnStatement()),
      t.expressionStatement(t.callExpression(t.memberExpression(target, t.identifier('appendChild')), [el])),
      t.expressionStatement(t.callExpression(t.identifier('onCleanup'), [t.arrowFunctionExpression([], t.callExpression(t.memberExpression(el, t.identifier('remove')), []))])),
    ]);
    this.cls.ctor.push(t.expressionStatement(t.callExpression(t.identifier(this.cls.api('afterRenderEffect')), [t.arrowFunctionExpression([t.identifier('onCleanup')], body)])));
    const kids = n.children.flatMap((c) => (c.type === 'fragment' ? c.children : [c])).filter((c) => !(c.type === 'text' && isBlankText(c.value)));
    const only = kids.length === 1 ? kids[0] : undefined;
    if (only?.type === 'element' && !only.component && !only.portal) {
      const printed = this.element(only, indent);
      return printed.replace(new RegExp(`^<${only.tag}\\b`), `<${only.tag} #${name}`);
    }
    return `<div #${name} style="display: contents">${this.children(n.children, indent)}</div>`;
  }

  /** Why a capitalised tag has no Angular element: where its name comes from, said as precisely as the code allows. */
  private unconvertedTag(tag: string): string {
    const decl = this.deps.mod.imports.find((d) => d.specifiers.some((x) => x.local.name === tag));
    if (decl) {
      const source = decl.source.value;
      const kind = classifyImport(source);
      if (kind === 'react') return `<${tag}> is React's own component (from "${source}"); Angular has no counterpart in this conversion: not converted.`;
      if (kind !== 'local') return `<${tag}> is a React component from the package "${source}", which has no Angular version here: not converted.`;
      return `<${tag}> is imported from "${source}", where this conversion finds no component it converts (a class component, or one built with createElement or a wrapper call): not converted.`;
    }
    // `const H = \`h${level}\``: a tag name computed at run time
    const inits: t.Expression[] = [];
    for (const item of this.comp.items) if (item.kind === 'derived' && t.isIdentifier(item.id, { name: tag }) && item.init) inits.push(item.init);
    for (const item of this.comp.items)
      for (const v of Object.values(item))
        if (t.isNode(v))
          t.traverseFast(v, (x) => {
            if (t.isVariableDeclarator(x) && t.isIdentifier(x.id, { name: tag }) && x.init) inits.push(x.init);
          });
    let value: t.Expression | null = inits[0] ?? null;
    while (value && (t.isTSAsExpression(value) || t.isTSSatisfiesExpression(value) || t.isTSNonNullExpression(value))) value = value.expression;
    if (value && (t.isTemplateLiteral(value) || t.isStringLiteral(value) || t.isConditionalExpression(value))) {
      return `<${tag}> is an element whose tag name is computed at run time (line ${value.loc?.start.line ?? '?'}); an Angular template names each tag, so the tags it can be need an @switch: not converted.`;
    }
    return `<${tag}> is a component held in a variable or of unknown origin; it is not converted.`;
  }

  /** Whether a component chosen at run time is given more than an outlet passes on (children, a handler, an object of props), may be the name of an element, or an icon of Lucide's, whose element takes them. */
  private needsDrawing(n: ElementNode, tag: string): boolean {
    return !this.inSvg && (this.typeOfTag(tag).some(namesLucide) || (isValueTag(this.comp, tag) && this.deps.tagKind(this.comp, tag) === 'either') || n.attrs.some((a) => a.kind === 'event' || a.kind === 'spread') || n.children.some((c) => !(c.type === 'text' && isBlankText(c.value))));
  }

  /** An element of any name, or a component, as a value says when the app runs (see drawn.ts). */
  private drawn(n: ElementNode, tag: string, classes: string[]): string {
    const { props, why } = this.inSvg ? { props: [], why: 'inside <svg> an element has to be one of a drawing' } : this.asProps(n.attrs);
    if (why) {
      this.cls.warn('angular-dynamic-tag', `<${tag}> is an element or a component that is only known at run time; ${why}: not converted.`, 'error');
      return `<!-- antheo-morph: not converted: <${tag}> -->`;
    }
    this.cls.uses.add(DRAWN);
    for (const name of classes) this.cls.values.add(name);
    const given = props.length ? ` [drawnProps]="${escapeAttr(this.expr(t.objectExpression(props), `${memberName(tag)}Props`))}"` : '';
    return `<ng-template [drawn]="${escapeAttr(this.expr(t.identifier(tag)))}"${given}>${this.children(n.children, '').trim()}</ng-template>`;
  }

  /** The attributes of an element as an object of React's props, for a directive that sets them; `why` an object cannot hold them. */
  private asProps(attrs: readonly AttrNode[]): { props: (t.ObjectProperty | t.SpreadElement)[]; why: string } {
    const props: (t.ObjectProperty | t.SpreadElement)[] = [];
    const put = (name: string, value: t.Expression): void => void props.push(t.objectProperty(/^[A-Za-z_$][\w$]*$/.test(name) ? t.identifier(name) : t.stringLiteral(name), value));
    let why = '';
    for (const a of attrs) {
      const name = 'name' in a ? (a.name === 'class' ? 'className' : a.name) : '';
      if (a.kind === 'static') put(name, t.stringLiteral(a.value));
      else if (a.kind === 'bool') put(name, t.booleanLiteral(true));
      else if (a.kind === 'expr') put(name, a.expr);
      else if (a.kind === 'style') put('style', a.expr);
      else if (a.kind === 'event') put(a.react, a.handler);
      else if (a.kind === 'spread') props.push(t.spreadElement(a.expr));
      else why ||= a.kind === 'ref' ? 'no ref reaches it' : a.kind === 'slotProp' ? `"${a.name}" holds markup, and an input takes no elements` : 'it is given raw HTML';
    }
    return { props, why };
  }

  /**
   * A tag held in a variable whose values are a known set of elements (see dynamic-tags.ts): an `@switch` with one branch
   * per tag. The children are printed once, by the first branch, into an `<ng-template>` written before the switch; every
   * branch renders it.
   */
  private tagSwitch(n: ElementNode, choice: TagChoice, indent: string): string {
    const elements: { value: string; element: ElementNode }[] = [];
    for (const c of choice.cases) {
      const element = asTagElement(n, c);
      if (typeof element === 'string') {
        this.cls.warn('angular-dynamic-tag', `<${n.tag}> renders one of several elements, and it is given ${element}: not converted.`, 'error');
        return `<!-- antheo-morph: not converted: <${n.tag}> -->`;
      }
      elements.push({ value: c.value, element });
    }
    const motion: { value: string | null; hint: string } = { value: null, hint: `${n.tag}Motion` };
    for (const { element } of elements) this.switchMotion.set(element, motion);
    let template = '';
    let content: string | null = null;
    const body = (inner: string): string => {
      if (content === null) {
        const printed = this.children(n.children, inner);
        if (!printed.trim()) content = '';
        else {
          content = this.cls.alloc.alloc(`${memberName(n.tag)}Content`);
          this.cls.alloc.reserve(content);
          this.cls.uses.add('NgTemplateOutlet');
          template = `<ng-template #${content}>${printed}</ng-template>\n${indent}`;
        }
      }
      return content ? `<ng-container [ngTemplateOutlet]="${content}" />` : '';
    };
    const inner = indent + '  ';
    const cases = elements.map(({ value, element }) => `${inner}@case (${printTemplate(t.stringLiteral(value))}) {\n${inner}  ${this.element(element, inner + '  ', body)}\n${inner}}`);
    // (`` `h${level}` as 'h3' ``: the type says one of what it can be, and a case may be another)
    const name = t.isIdentifier(choice.subject) ? choice.subject.name : null;
    const said = this.comp.items.some((item) => item.kind === 'derived' && !!name && item.names.includes(name) && (t.isTSAsExpression(item.init) || t.isTSTypeAssertion(item.init)));
    const subject = this.expr(choice.subject);
    return `${template}@switch (${said ? `$any(${subject})` : subject}) {\n${cases.join('\n')}\n${indent}}`;
  }

  private element(n: ElementNode, indent: string, body?: (indent: string) => string): string {
    if (n.portal) return this.portal(n, n.portal, indent);
    const inlined = n.component ? this.deps.inline.get(n.tag) : undefined;
    if (inlined) {
      // H6: a Radix part in it that finds its root through the injector is written inside that root here too
      radixNeedsAt(this.comp, n, inlined, (name) => hostFormOf(this.deps.childOf(name)), (message, line) => this.cls.warn('radix-prop', message, 'error', line), (message, line) => this.cls.warn('radix-ignored', message, 'info', line));
      // the expanded markup exposes exactly the names it prints (its template expressions go through expr())
      return this.children(expandUse(n, inlined, this.comp.refs, (e) => this.deps.exprType(e)), indent).trim();
    }
    let tag = n.tag;
    let mode: 'dom' | 'component' | 'icon' = n.component ? 'component' : 'dom';
    let svgHost = false;
    // H6 (host form, host-form.ts): the child is its root element, written with the child's attribute
    let hostForm: HostForm | undefined;
    let plainHost: PlainHost | undefined;
    const attrs: string[] = [];
    const icon = n.component ? this.deps.icons.get(tag) : undefined;
    if (icon) {
      this.cls.uses.add(tag);
      attrs.push(lucideAttr(icon));
      tag = 'svg';
      mode = 'icon';
    } else if (n.component && tag === this.cls.facts.nextImage) {
      tag = 'img';
      mode = 'dom';
      n.attrs = n.attrs.filter((a) => !('name' in a) || !NEXT_IMAGE_ONLY.test(a.name));
    } else if (n.component && tag === this.cls.facts.nextLink) {
      tag = 'a';
      mode = 'dom';
    } else if (n.component && this.deps.components.has(tag)) {
      this.cls.uses.add(tag);
      // another name for a component (an alias it is imported under) renders the component's own selector
      const selector = selectorOf(this.deps.childOf(tag)?.name ?? tag);
      if (this.inSvg && this.deps.svg.hosts.has(tag)) {
        // a component drawn inside SVG content: its host is an SVG <g> the parent writes (see svg-hosts.ts)
        svgHost = true;
        attrs.push(svgHostAttribute(selector));
      } else if (this.inSvg) {
        // inside <svg>: the component's host is an element the SVG namespace does not know, and a browser draws nothing
        // inside one
        this.cls.warn(
          'angular-svg-child',
          `<${tag}> is rendered inside <svg>: an Angular component's host element (<${selector}>) is not an SVG element, so the browser draws none of the shapes in its template (React renders the component's shapes straight into the <svg>). Its host cannot be an SVG <g> instead: ${this.deps.svg.kept.get(tag) ?? 'it is not a component of this file'}. Not converted exactly: write ${tag}'s shapes in the parent's template.`,
          'error',
          n.attrs.flatMap((a) => (a.kind === 'expr' ? [a.expr.loc?.start.line] : [])).find((l) => l !== undefined),
        );
      }
      // H6 (host form): `<button uiToggleGroupItem>` instead of `<ui-toggle-group-item>`
      hostForm = svgHost || this.inSvg ? undefined : hostFormOf(this.deps.childOf(tag));
      // M5 (plain host form, host-form.ts plainHostFor): `<li uiItem>` instead of `<ui-item>`
      plainHost = svgHost || this.inSvg || hostForm ? undefined : plainHostFor(this.deps.childOf(tag));
      // (a part with no element keeps the component's element and selector: HostForm.contents)
      if ((hostForm && !hostForm.contents) || plainHost) attrs.push(hostAttribute(selector));
      // H6: a child holding a Radix part that finds its root through the injector is written inside that root
      radixNeedsAt(this.comp, n, this.deps.childOf(tag), (name) => hostFormOf(this.deps.childOf(name)), (message, line) => this.cls.warn('radix-prop', message, 'error', line), (message, line) => this.cls.warn('radix-ignored', message, 'info', line));
      tag = svgHost ? 'g' : hostForm && !hostForm.contents ? hostForm.tag : plainHost ? plainHost.tag : selector;
    } else if (n.component && (this.iconProp(tag) || this.iconValue(tag))) {
      this.cls.uses.add('LucideDynamicIcon');
      attrs.push(`[lucideIcon]="${escapeAttr(this.expr(t.identifier(tag)))}"`);
      tag = 'svg';
      mode = 'icon';
    } else if (n.component) {
      const choice = body ? null : tagChoice(this.comp, this.deps.mod, tag, (e) => !!this.deps.exprType(e) || this.deps.callable(e));
      if (choice) return this.tagSwitch(n, choice, indent);
      const classes = this.componentValue(tag);
      if (classes && !this.needsDrawing(n, tag)) return this.componentOutlet(n, tag, classes);
      if (classes || (isValueTag(this.comp, tag) && this.deps.tagKind(this.comp, tag) !== 'component')) return this.drawn(n, tag, classes ?? this.componentsAsValues());
      this.cls.warn('angular-dynamic-tag', this.unconvertedTag(tag), 'error');
      return `<!-- antheo-morph: not converted: <${tag}> -->`;
    } else if (tag === 'style' && !n.component) {
      if (this.styleElement(n)) return '';
      this.cls.warn('angular-tag', '<style> elements are removed by Angular templates, and this one is built from loop values or holds more than its CSS text.', 'error');
    } else if (tag === 'script') {
      this.cls.warn('angular-tag', `<${tag}> elements are removed by Angular templates.`, 'error');
    }
    // Radix's Slot (ir/as-child): what stands around the one element the caller passes puts these attributes on it
    if (n.slotted) {
      // (a ref reaches the component's own element: a caller that asks for the other one is told, see drawsGiven)
      const { props, why } = this.asProps(n.slotted.filter((a) => a.kind !== 'ref'));
      if (why) this.cls.warn('as-child', `<${tag}> becomes a Radix Slot: ${why}, so it is not converted.`, 'error');
      this.cls.uses.add(SLOTTED);
      attrs.push(`[slottedProps]="${escapeAttr(this.expr(t.objectExpression(props), 'slotProps'))}"`);
    }
    if (n.motion) {
      // Framer's element props: one object for the motion directive; what it cannot play is said by name
      for (const name of Object.keys(n.motion)) {
        // M2: layout, layoutId and drag are played by the motion-layout and motion-drag directives (below)
        if (playsLayoutOrDrag(name)) continue;
        const what = MOTION_UNCONVERTED.get(name);
        if (what) this.cls.warn('motion-prop', `<${n.tag}>: Framer Motion ${what} are not converted for Angular; the element renders without them.`);
        else if (!MOTION_PROPS.has(name)) this.cls.warn('motion-prop', `<${n.tag}>: the Framer Motion prop ${name} is not converted for Angular.`);
      }
      // spreads of Framer's MotionProps go in the same object, in source order
      const spreads = motionSpreads(n, (e) => !!this.framerMotionProps(e));
      if (spreads) for (const s of spreads) this.motionSpread.add(s);
      else this.cls.warn('angular-spread', `<motion.${n.tag}> spreads Framer Motion props beside its own, and their order (which one wins) cannot be read: not converted.`, 'error');
      const params = motionParams(n.motion, this.motionStyleValues(n), (spreads ?? []).map((s) => s.expr));
      if (params) {
        this.cls.uses.add(MOTION);
        // the branches of one tag switch play the same props: one member; a lone spread of a value that is always
        // there is that value
        const shared = this.switchMotion.get(n);
        const only = params.properties.length === 1 ? params.properties[0] : undefined;
        const whole = t.isSpreadElement(only) && this.framerMotionProps(only.argument) === 'defined' ? this.expr(only.argument, 'motion') : null;
        const value = whole ?? shared?.value ?? this.motionValue(params, n, shared?.hint);
        if (shared) shared.value = value;
        attrs.push(`[motion]="${escapeAttr(value)}"`);
      }
      // M2: layout / layoutId / drag through motion's own engines (motion-layout.ts)
      const layoutDrag = layoutDragParams(n, this.comp.items);
      for (const w of layoutDrag.warnings) this.cls.warn('motion-prop', w.message, 'warning', w.line);
      if (layoutDrag.layout) {
        this.cls.uses.add(MOTION_LAYOUT);
        attrs.push(`[motionLayout]="${escapeAttr(this.expr(layoutDrag.layout, 'motion'))}"`);
      }
      if (layoutDrag.drag) {
        this.cls.uses.add(MOTION_DRAG);
        attrs.push(`[motionDrag]="${escapeAttr(this.expr(layoutDrag.drag, 'motion'))}"`);
      }
    }
    // a child component of an element that spaces its children (`space-y-2`): its host takes the space as a box
    if (mode === 'component' && this.hostDisplay && !svgHost && !(hostForm && !hostForm.contents) && !plainHost) {
      // a static style attribute would set a `style` input of the child: then a style binding says it
      const child = this.deps.childOf(n.tag);
      // (props that inherit an element's attributes may take `style` among them)
      const styleInput = !!child && (child.declared.has('style') || child.props.some((p) => p.key === 'style') || !!child.extendsHtml || heritageOf(child).has('style'));
      attrs.push(styleInput ? `[style.display]="'${this.hostDisplay}'"` : `style="display: ${this.hostDisplay}"`);
    }
    const outer = this.hostDisplay;
    this.hostDisplay = mode === 'dom' ? this.hostSpacing(n) : mode === 'component' ? this.projectedSpacing(n) : null;
    // a field React controls shows the component's value after every render (the Controlled directive takes [value])
    if (mode === 'dom' && isControlledField(n)) {
      if (n === this.comp.template && this.deps.isHostless(this.comp)) this.controlHost(n);
      else {
        this.cls.uses.add(CONTROLLED);
        attrs.push('controlled');
      }
    }
    // markup written into a data prop of a known child (`items={[{ icon: <Save /> }]}`, an array the child reads as
    // values): no input takes elements, and projecting it would leave the prop unset
    const known = mode === 'component' ? this.deps.childOf(n.tag) : null;
    if (known) this.sayWhatIsGiven(n, known, attrs);
    const dataSlot = known ? n.attrs.find((a) => a.kind === 'slotProp' && known.props.find((p) => p.key === a.name)?.kind === 'value' && !renderProp(known, a.name)) : undefined;
    if (known && dataSlot && dataSlot.kind === 'slotProp') {
      this.hostDisplay = outer;
      this.cls.warn('render-prop', `"${dataSlot.name}" on <${n.tag}> holds markup inside a value <${n.tag}> reads as data; an Angular input takes no elements: not converted.`, 'error');
      return `<!-- antheo-morph: not converted: <${n.tag}> with markup in ${dataSlot.name} -->`;
    }
    // R3 (Radix on Angular, targets/angular/radix): a claimed Radix part's radix-ng directive, its inputs and outputs, and
    // Radix's data-state; the attributes it takes leave the element's before they are printed
    if (mode === 'dom') {
      const radixNg = angularRadixBindings(n, {
        expr: (e, hint) => this.expr(e, hint),
        handler: (e, event) => this.handler(e, event, true, null),
        name: (base) => {
          const name = this.cls.alloc.alloc(base);
          this.cls.alloc.reserve(name);
          return name;
        },
        use: (name) => this.cls.uses.add(name),
      });
      if (radixNg) attrs.push(...radixNg);
      // UI SDK (targets/angular/ui-sdk): a part's directive, its slot props as inputs and its callbacks as outputs
      const uiSdk = angularUiSdkBindings(n, {
        expr: (e, hint) => this.expr(e, hint),
        handler: (e, event) => this.handler(e, event, true, null),
        use: (name) => this.cls.uses.add(name),
      });
      if (uiSdk) attrs.push(...uiSdk);
    }
    // H6 (host form, host-form.ts): Radix's props as the directive's inputs, the child's props as its inputs, the rest as
    // the element's own attributes
    if (hostForm) {
      const child = this.deps.childOf(n.tag);
      attrs.push(
        ...hostFormCaller(n, hostForm, child ? ownInputKeys(child) : new Set(), {
          expr: (e, hint) => this.expr(e, hint),
          handler: (e, event) => this.handler(e, event, true, null),
          typeOf: (e) => this.deps.exprType(e),
          dom: (list) => this.attrs({ ...n, component: false, attrs: list }, tag, 'dom'),
          own: (list) => this.attrs({ ...n, attrs: list }, tag, mode, true),
          warn: (code, message, severity, line) => this.cls.warn(code, message, severity, line),
          // (M3: the event props the child declares; any other handler is its element's listener, host-form.ts)
        }, child ? new Set(child.props.filter((x) => x.kind === 'event').map((x) => x.key)) : undefined),
      );
      // (H6: a child whose rest props reach a Radix part that renders no element: what goes nowhere is left out, host-form.ts)
    } else if (plainHost) {
      // M5 (plain host form): every value is the child's input, bound (a static attribute would also be the element's
      // own); a prop the child does not take is not written, as React drops it (on the element it would set the DOM
      // property of that name: `[className]` would replace the element's classes)
      const child = this.deps.childOf(n.tag);
      const keys = child ? ownInputKeys(child) : new Set<string>();
      const taken = n.attrs.filter((a) => !((a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && !keys.has(a.name === 'class' ? 'className' : a.name)) && !(a.kind === 'style' && !keys.has('style')));
      attrs.push(...this.attrs({ ...n, attrs: taken }, tag, mode, true));
    } else attrs.push(...this.attrs(mode === 'component' ? withoutIgnoredAttrs(n, this.deps.childOf(n.tag)) : n, tag, mode, svgHost));
    // a child that takes its children as text (see textChildren): the one text or value inside is its `children` input
    let ownChildren = n.children;
    if (known && textChildren(known)) {
      const shown = n.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
      const only = shown.length === 1 ? shown[0] : undefined;
      if (only?.type === 'text') attrs.push(`[children]="${escapeAttr(printTemplate(t.stringLiteral(only.value)))}"`);
      else if (only?.type === 'expr') attrs.push(`[children]="${escapeAttr(this.expr(only.expr, 'children'))}"`);
      // several text pieces (`{first} {last}`): React passes them as one array, which a list type takes as it is
      // (a space between two values is a piece of its own; only line breaks of the layout are not)
      const written = n.children.filter((c) => !(c.type === 'text' && isBlankText(c.value) && c.value.includes('\n')));
      const pieces = shown.length > 1 && textChildrenList(known) && written.every((c) => c.type === 'text' || (c.type === 'expr' && !c.markup)) ? written : null;
      if (pieces) attrs.push(`[children]="${escapeAttr(`[${pieces.map((c) => (c.type === 'text' ? printTemplate(t.stringLiteral(c.value)) : c.type === 'expr' ? this.expr(c.expr, 'children') : '')).join(', ')}]`)}"`);
      if (only?.type === 'text' || only?.type === 'expr' || pieces || shown.length) ownChildren = [];
      if (shown.length && !pieces && only?.type !== 'text' && only?.type !== 'expr') this.cls.warn('angular-children-value', `<${n.tag}> reads its children as text, and the children written here are not one text or value${textChildrenList(known) ? ' or several' : ''}: Angular has no input that holds them as React passes them, so they are not converted.`, 'error');
    }
    const html = n.attrs.some((a) => a.kind === 'html');
    // (SVG content starts at <svg> and ends at <foreignObject>, whose children are HTML again)
    const outerSvg = this.inSvg;
    const outerElement = this.underElement;
    if (mode === 'dom') this.inSvg = tag === 'svg' || (this.inSvg && tag !== 'foreignObject');
    let passed: { before: string; content: string };
    let content: string;
    try {
      passed = this.passSlots(n, mode, attrs, indent);
      content = passed.content;
      this.underElement = true;
      if (!html) content += body ? body(indent) : this.children(ownChildren, indent);
    } finally {
      this.inSvg = outerSvg;
      this.underElement = outerElement;
    }
    this.hostDisplay = outer;
    const inner = indent + '  ';
    const head = attrs.length ? ` ${attrs.join(' ')}` : '';
    const wrapped = head.length > 100 ? `\n${inner}${attrs.join(`\n${inner}`)}\n${indent}` : head;
    if (VOID_TAGS.has(tag)) return `${passed.before}<${tag}${wrapped}>`;
    // an SVG shape with no <svg> around it in this template (a component's root `<circle>`): Angular's parser knows it
    // only by its namespace. A `<g>` host is written by its namespace; so is every element at the top of a `<g>` host's
    // template (SVG content with no element around it there to pass its namespace on)
    const topOfSvgHost = this.svgRoot && !outerElement && mode === 'dom' && tag !== 'svg';
    const named = svgHost || topOfSvgHost || (mode === 'dom' && !outerSvg && tag !== 'svg' && SVG_TAGS.has(tag) && !HTML_TOO.has(tag)) ? `svg:${tag}` : tag;
    // (H6: a host-form child is an HTML element, which Angular does not let close itself)
    if (!content && !(hostForm && !hostForm.contents) && !plainHost && (mode !== 'dom' || SVG_TAGS.has(tag))) return `${passed.before}<${named}${wrapped}${wrapped.endsWith('\n' + indent) ? '/>' : ' />'}`;
    return `${passed.before}<${named}${wrapped}>${content}</${named}>`;
  }

  /**
   * Markup a parent passes as a prop (`slotProp`). To a render prop, or to a node prop of a component whose code is
   * known, it is an `<ng-template>` written before the element and bound to the input (`[art]="artTemplate"`, or
   * `[art]="ink() ? artTemplate : undefined"` when React passed it only while a test held); a render function's
   * parameters are the template's `let-` names. A `children` render function is the template inside the element
   * (the component's `contentChild(TemplateRef)`). Otherwise the markup is projected (`ngProjectAs`).
   */
  private passSlots(n: ElementNode, mode: 'dom' | 'component' | 'icon', attrs: string[], indent: string): { before: string; content: string } {
    let before = '';
    let content = '';
    const child = mode === 'component' ? this.deps.childOf(n.tag) : null;
    for (const s of n.attrs) {
      if (s.kind !== 'slotProp') continue;
      // (a node prop rendered in place, or one the component tells apart itself: `isPerState(art) ? … : art`)
      const asTemplate = !!child && (takesTemplate(child, s.name) || this.deps.receivesMarkup(n.tag, s.name) === null);
      const render = child ? renderProp(child, s.name) : null;
      if (!render && !asTemplate && !s.render && !s.when) {
        // projected content leaves the child's input unset: a child that also reads the prop (`{icon && …}`,
        // `data-icon={icon ? '' : undefined}`) sees nothing given where React sees the markup
        const reader = child ? readsNodePropOutsideSlot(child, s.name) : null;
        const readLine = s.children.flatMap((c) => (c.type === 'element' ? c.attrs.flatMap((a) => (a.kind === 'expr' ? [a.expr.loc?.start.line] : [])) : [])).find((l) => l !== undefined);
        // (A6) a test of the prop that decides whether its own slot shows: false here, so the content is never rendered
        const guard = child ? slotGuardedByProp(child, s.name) : null;
        if (guard) this.cls.warn('angular-projected-read', `<${n.tag}> renders its "${s.name}" prop only while ${generate(guard).code.slice(0, 60)} holds (${(child?.file ?? '').split(/[\\/]/).pop()}:${guard.loc?.start.line ?? '?'}); the markup passed here is projected content, which leaves that input unset, so the test is false on Angular and the markup is never rendered, where React renders it: not converted.`, 'error', readLine);
        else if (reader) this.cls.warn('angular-projected-read', `<${n.tag}> reads its "${s.name}" prop (${reader}) besides rendering it; the markup passed here is projected content, which leaves that input unset, so ${n.tag} sees no ${s.name} there where React sees the markup.`, 'warning', readLine);
        content += `<ng-container ngProjectAs="[${kebab(s.name)}]">${this.children(s.children, indent)}</ng-container>`;
        continue;
      }
      const line = (s.render ?? s.when)?.loc?.start.line;
      if (!child || (s.render && !render) || (!render && !asTemplate)) {
        this.cls.warn('render-prop', `"${s.name}" on <${n.tag}> passes ${s.render ? 'a render function' : 'markup only while a test holds'}, but <${n.tag}> is not a component whose ${s.name} prop this conversion can see as markup: not converted.`, 'error', line);
        continue;
      }
      const name = this.cls.alloc.alloc(`${memberName(s.name)}Template`);
      this.cls.alloc.reserve(name);
      const lets = s.render && render ? templateLets(s.render, render.params, (x) => {
        const local = this.cls.alloc.alloc(x);
        this.cls.alloc.reserve(local);
        return local;
      }) : { lets: [], locals: [], names: [] };
      if (!lets) {
        this.cls.warn('render-prop', `"${s.name}" on <${n.tag}> passes a render function whose parameters are neither names nor plain destructured names: not converted.`, 'error', line);
        continue;
      }
      const names = new Set(lets.names);
      // a parameter React types as markup holds a markup value the component hands over (MarkupArg): rendered by [morphNode]
      if (s.render && render) this.markupScopes.set(names, new Set(s.render.params.flatMap((p, i) => (t.isIdentifier(p) && isNodeType(render.params[i]?.type) ? [p.name] : []))));
      this.scope.push(names);
      let inner: string;
      try {
        inner = lets.locals.join('') + this.children(s.children, indent);
      } finally {
        this.scope.pop();
      }
      const template = `<ng-template #${name}${lets.lets.map((l) => ` ${l}`).join('')}>${inner}</ng-template>`;
      if (s.name === 'children' && render) {
        content += template;
        continue;
      }
      before += template;
      attrs.push(`[${s.name}]="${escapeAttr(s.when ? `${this.expr(s.when, s.name)} ? ${name} : undefined` : name)}"`);
    }
    return { before, content };
  }

  /**
   * React gives a prop passed as undefined its default; an Angular input bound to undefined holds undefined. A value
   * that may be undefined (this component's own optional prop, which has no default) passed to a child input with a
   * constant default keeps that default: `[speed]="speed() ?? 1"`.
   */
  private withChildDefault(e: t.Expression, tag: string, key: string): t.Expression {
    const childDefault = this.importedDefault(tag, key);
    if (!childDefault) return e;
    const inner = unwrap(e);
    const name = t.isIdentifier(inner) ? this.comp.refs.get(inner) : undefined;
    const own = name ? this.comp.props.find((p) => p.local === name) : undefined;
    // (any other value React's checker says may be undefined: `shape={tier.shape}` of an optional member)
    // (`x={undefined}` is the default itself)
    if (t.isIdentifier(inner, { name: 'undefined' })) return t.cloneNode(childDefault, true);
    // (`tone={on ? 'loud' : undefined}`: the side that gives nothing)
    if (t.isConditionalExpression(inner)) {
      const [yes, no] = [this.withChildDefault(inner.consequent, tag, key), this.withChildDefault(inner.alternate, tag, key)];
      return yes === inner.consequent && no === inner.alternate ? e : t.conditionalExpression(inner.test, yes, no);
    }
    const type = this.deps.exprType(e) ?? (own ? (this.comp.declared.get(own.key)?.type ?? own.type) : null);
    const optional = own ? this.cls.optionalInputs.has(own.key) : !!type && (t.isTSUndefinedKeyword(type) || (t.isTSUnionType(type) && type.types.some((x) => t.isTSUndefinedKeyword(x))));
    if (!optional) return e;
    return this.orDefault(e, t.cloneNode(childDefault, true), t.isTSUnionType(type) && type.types.some((x) => t.isTSNullKeyword(x)));
  }

  /** A child component's default for a prop, when it is a constant this file can write too. */
  private importedDefault(tag: string, key: string): t.Expression | null {
    const value = this.deps.childOf(tag)?.props.find((p) => p.key === key)?.defaultValue;
    return value && isConstant(value) ? value : null;
  }

  private attrs(n: ElementNode, tag: string, mode: 'dom' | 'component' | 'icon', svgHost = false): string[] {
    const out: string[] = [];
    const input = (name: string): string => (mode === 'component' && name === 'class' ? 'className' : name);
    // a child that spreads its rest props on its element: what it has no input of its own for goes in its restProps
    const restChild = mode === 'component' ? this.deps.childOf(n.tag) : null;
    const ownKeys = restChild && restTarget(restChild) && !restChild.bindings.has(REST_INPUT) ? ownInputKeys(restChild) : null;
    const rest: string[] = [];
    const under = ownKeys ? this.underTheRest(n, ownKeys) : null;
    for (const a of n.attrs) {
      const over = under?.get(a);
      if (over) {
        // `size="default" {...props}`: what a parent gives wins, and the attribute stands where it gave nothing
        const value = a.kind === 'static' ? printTemplate(t.stringLiteral(a.value)) : a.kind === 'bool' ? 'true' : a.kind === 'expr' ? this.expr(this.withChildDefault(a.expr, n.tag, over.key), a.name) : '';
        // (null is a value a parent may give, `variant={null}`: `??` would take it for nothing)
        const read = `${over.member}()`;
        out.push(`[${over.key}]="${escapeAttr(this.neverNull(over.member) ? `${read} ?? ${value}` : `${read} === undefined ? ${value} : ${read}!`)}"`);
        continue;
      }
      if (ownKeys && a.kind === 'style' && !ownKeys.has('style')) {
        // on the child's host, which has no box, it would do nothing
        rest.push(`style: ${this.expr(a.expr, 'style')}`);
        continue;
      }
      if (ownKeys && (a.kind === 'static' || a.kind === 'bool' || a.kind === 'expr') && !ownKeys.has(input(a.name))) {
        const value = a.kind === 'static' ? printTemplate(t.stringLiteral(a.value)) : a.kind === 'bool' ? 'true' : this.expr(a.expr, a.name);
        rest.push(`'${input(a.name)}': ${value}`);
        continue;
      }
      if (mode === 'dom' && isGiven(a) && startsOn(a, n.attrs, false, tag)) {
        this.cls.uses.add(DEFAULT_VALUE);
        out.push(`[${a.name === 'checked' ? 'defaultChecked' : 'defaultValue'}]="${escapeAttr(this.expr(givenValue(a), a.name))}"`);
        continue;
      }
      switch (a.kind) {
        case 'static':
          // on a `<g>` host a static attribute would also be the `<g>`'s own, which its shapes inherit (`fill`, `opacity`):
          // the input is bound instead
          out.push(svgHost ? `[${input(a.name)}]="${escapeAttr(printTemplate(t.stringLiteral(a.value)))}"` : `${input(a.name)}="${escapeAttr(a.value)}"`);
          break;
        case 'bool':
          out.push(mode === 'dom' || (mode === 'icon' && !LUCIDE_INPUTS.has(a.name)) ? a.name : `[${input(a.name)}]="true"`);
          break;
        case 'expr': {
          const value = escapeAttr(this.expr(mode === 'component' ? this.withChildDefault(a.expr, n.tag, input(a.name)) : a.expr, a.name === 'class' ? `${tag}Class` : a.name));
          if (mode === 'component' || (mode === 'icon' && LUCIDE_INPUTS.has(a.name))) out.push(`[${input(a.name)}]="${value}"`);
          else if (a.name === 'class') out.push(`[class]="${value}"`);
          else if (DOM_PROPERTIES[a.name]) out.push(`[${DOM_PROPERTIES[a.name]}]="${value}"`);
          else out.push(`[attr.${a.name}]="${value}"`);
          break;
        }
        case 'event': {
          // a handler that does nothing (`onChange={() => {}}`) listens for nothing
          const fn = unwrap(a.handler);
          const child = mode === 'component' ? this.deps.childOf(n.tag) : null;
          // a child that tests for the callback takes it as a function input
          if (child && testedCallbacks(child).has(a.react)) {
            out.push(`[${a.react}]="${escapeAttr(this.functionValue(a.handler, a.react))}"`);
            break;
          }
          if ((t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && t.isBlockStatement(fn.body) && !fn.body.body.length) break;
          // a DOM listener the child does not declare, carried by its rest props to its element (`<Button onClick>`): the
          // event bubbles from that element through the child's host, where the listener sits (focus and blur as
          // focusin and focusout, which bubble); an event that does not bubble cannot be heard there
          const domName = a.react === 'onDoubleClick' ? 'dblclick' : a.react.slice(2).toLowerCase();
          if (child && child.rest && (child.extendsHtml || inheritsHtml(child.propsHeritage)) && !child.props.some((p) => p.key === a.react) && DOM_EVENT_NAMES.has(domName) && !a.capture) {
            const dom = domName === 'focus' ? 'focusin' : domName === 'blur' ? 'focusout' : domName === 'change' ? (passedChange(child, n.attrs, this.deps.childOfAny) ?? domName) : domName;
            // (beside the element that takes the rest props, the component shows others, whose events reach its host too)
            const aside = !!child && !!ownKeys && !restAtRoot(child, this.deps.childOfAny, (c, name) => iconsOf(c).has(name));
            if ((NON_BUBBLING.has(dom) || aside) && ownKeys) {
              // heard on the element itself: the spread adds the listener there
              rest.push(`'${a.react}': ${this.functionValue(a.handler, a.react)}`);
              break;
            }
            if (NON_BUBBLING.has(dom)) {
              this.cls.warn('angular-rest', `${a.react} on <${n.tag}> reaches its element through the rest props; the ${dom} event does not bubble to the component's host, so the listener is not converted.`, 'error', a.handler.loc?.start.line);
              break;
            }
            out.push(`(${dom})="${escapeAttr(this.listener(a.handler, dom, true, null))}"`);
            break;
          }
          // React's onFocus and onBlur listen to focusin and focusout, which bubble: an element hears its descendants'
          // focus too (a form control has no focusable descendant, where both are the same)
          const bubbling = mode === 'dom' && !a.capture && !FOCUS_LEAVES.has(tag) ? (a.name === 'focus' ? 'focusin' : a.name === 'blur' ? 'focusout' : null) : null;
          // React's wheel, touchstart and touchmove listeners are passive: preventDefault in them does nothing there
          if (mode === 'dom' && PASSIVE_EVENTS.has(a.name) && callsPreventDefault(fn, this.comp)) {
            this.cls.warn('angular-passive-event', `${a.react} calls preventDefault: React listens to ${a.name} passively, so the call does nothing there (the page still scrolls), while Angular's (${a.name}) listener is not passive and the call takes effect.`, 'warning', a.handler.loc?.start.line);
          }
          const name = bubbling ?? (mode === 'component' ? outputName(a.react) : a.name);
          const carries = child ? callbackCarries(child, a.react) : true;
          // (a bubbling focus handler keeps React's name: `handleFocus`, its event a FocusEvent either way)
          out.push(`(${name})="${escapeAttr((mode === 'dom' ? this.listener(a.handler, bubbling ? a.name : name, carries, tag) : this.handler(a.handler, bubbling ? a.name : name, carries, null, null, !!child && handsFunctions(child, a.react))))}"`);
          if (a.capture) this.cls.warn('angular-capture', `${a.react}Capture listens in the bubble phase: Angular templates have no capture listeners.`);
          break;
        }
        case 'ref': {
          const e = foldRef(a.expr);
          const name = t.isIdentifier(e) ? (this.comp.refs.get(e) ?? e.name) : null;
          const access = name ? this.cls.access.get(name) : undefined;
          if (mode === 'component' && drawsGiven(this.deps.childOf(n.tag), n.attrs)) this.cls.warn('as-child', `The ref on <${n.tag} asChild> holds the element given to it in React; on Angular it holds nothing, as the element <${n.tag}> would have drawn is not there.`, 'warning', a.expr.loc?.start.line);
          if (access?.kind === 'viewChild') out.push(`#${access.templateRef ?? access.member}`);
          // the template variable names the instance in the template; the query (a signal) is the member
          else if (access?.kind === 'component') out.push(`#${access.templateRef}`);
          else if (name && name === this.comp.forwardRef) {
            // the forwarded ref: a public query, `el`, the parent reads (`child.el()?.nativeElement`)
            const passedRef = mode === 'component' ? this.cls.passed?.refs.get(n) : undefined;
            if (passedRef && this.cls.passed) {
              // put on a child whose handle this component passes on (passed-handle.ts): its template variable
              this.cls.passed.printed.add(n);
              out.push(`#${passedRef}`);
              break;
            }
            if (mode === 'component') {
              this.cls.warn('forward-ref', `The ref is forwarded to <${tag}>, another component: not converted (an Angular parent reaches this component's own query only).`);
              break;
            }
            out.push(`#${this.forwardedQuery(tag)}`);
          } else if (mode === 'dom') {
            // a callback ref that also hands the element to the forwarded ref (`if (typeof ref === 'function') ref(node);
            // else if (ref) ref.current = node;`): the element is the public `el` query, the callback keeps the rest
            const merged = (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) && this.comp.forwardRef ? withoutForwarding(e, this.comp.forwardRef, this.comp.refs) : null;
            if (merged || FORWARDING_REFS.has(a.expr)) out.push(`#${this.forwardedQuery(tag)}`);
            // any other ref (a callback, a box a hook or a parent handed over): the bindRef directive fills it
            const value = this.refTarget(merged ?? e, tag);
            if (value) {
              this.cls.uses.add(BIND_REF);
              out.push(`[bindRef]="${escapeAttr(value)}"`, ...this.refDeps(e));
            }
          } else if (mode === 'component' && this.handsInstance(n.tag)) {
            // a ref on a child component whose handle is its own members (useImperativeHandle, or none): the bindRef
            // directive hands the instance, named by a template variable, to the callback or box
            const instance = this.cls.alloc.alloc(`${memberName(n.tag)}Instance`);
            this.cls.alloc.reserve(instance);
            this.cls.uses.add(BIND_REF);
            // the callback takes what React's ref held: the handle type the child declares, else the child itself
            const handle = this.deps.childOf(n.tag)?.handleType ?? null;
            const held = handle ? this.cls.type(handle) : t.tsTypeReference(t.identifier(n.tag));
            out.push(`#${instance}`, `[bindRef]="${escapeAttr(this.refTarget(e, tag, held))}"`, `[bindRefTo]="${instance}"`);
          } else if (mode === 'component' && forwardsElement(this.deps.childOf(n.tag)!) && this.deps.components.has(n.tag)) {
            // a callback ref on a child that hands its ref an element: that is the child's public \`el\`
            const instance = this.cls.alloc.alloc(`${memberName(n.tag)}Instance`);
            this.cls.alloc.reserve(instance);
            this.cls.uses.add(BIND_REF);
            const element = forwardedElement(this.deps.childOf(n.tag)!)?.node.tag;
            out.push(`#${instance}`, `[bindRef]="${escapeAttr(this.refTarget(e, element ?? tag))}"`, `[bindRefTo]="${instance}.el()?.nativeElement ?? null"`, ...this.refDeps(e));
          } else this.cls.warn('angular-ref', `The ref on <${tag}> (${printExpr(stripTypes(t.cloneNode(e, true))).slice(0, 60)}) is not converted: an Angular parent reaches a child component through its class, which this ref does not name.`, 'error');
          break;
        }
        case 'style':
          out.push(...this.style(a.expr, mode));
          break;
        case 'html':
          this.cls.warn('angular-inner-html', `${innerHtmlWarning(n.tag, a.expr, '[innerHTML]')} Angular also sanitizes it: inline styles and scripts are removed.`, 'warning', a.expr.loc?.start.line);
          out.push(`[innerHTML]="${escapeAttr(this.expr(a.expr))}"`);
          break;
        case 'spread': {
          // Framer's MotionProps: in the element's `[motion]` object
          if (this.motionSpread.has(a)) break;
          const inner = unwrap(a.expr);
          this.spreadWhy = null;
          if (mode === 'component') {
            const passed = this.forward(n, inner, a, ownKeys && under ? { keys: ownKeys, settled: under } : null);
            const forwarded = passed === false ? null : (passed ?? this.spreadConstant(n, inner, a) ?? this.spreadTyped(n, a));
            if (forwarded) {
              out.push(...forwarded);
              // what a parent gave beyond the names this component knows goes on as it came
              if (ownKeys && this.cls.restInput && t.isIdentifier(inner) && this.comp.rest === inner.name) {
                rest.push(`...${this.cls.restInput}()`);
                this.missedByRest(n, ownKeys, a);
              }
              break;
            }
          }
          if (mode === 'icon' && t.isIdentifier(inner) && this.comp.rest === inner.name && this.cls.restInput) {
            // the rest props on an icon: its <svg> takes them as attributes, after the icon drew its own (as React's
            // icon spreads them last); `color`, which React's icon draws as its stroke, is the stroke
            this.cls.uses.add(SPREAD);
            out.push(`[spreadProps]="${escapeAttr(`${this.iconAttributes(a.expr)}()`)}"`);
            break;
          }
          if (mode === 'dom') {
            // the spreadProps directive sets the object's props on the element as React DOM does
            this.cls.uses.add(SPREAD);
            out.push(`[spreadProps]="${escapeAttr(this.expr(a.expr, 'spread'))}"`);
            const rest = t.isIdentifier(inner) && this.comp.rest === inner.name;
            if (rest && this.cls.htmlRest && !this.cls.restInput) {
              const named = Object.keys(HTML_INPUTS[this.cls.htmlRest] ?? {});
              this.cls.warn('angular-rest', `<${tag}> takes the rest props: the attributes the props type inherits are inputs only where they are common${named.length ? ` (${named.slice(0, 4).join(', ')} and ${named.length - 4} more)` : ''}; any other attribute a parent passes (aria-*, data-*, a listener) does not reach the element.`);
            }
            break;
          }
          if (t.isIdentifier(inner) && this.comp.rest === inner.name) this.cls.warn('angular-rest', `Rest props spread on <${tag}>, another component, are dropped: only the props the parent names are passed on.`);
          else this.cls.warn('angular-spread', `A spread on <${tag}> is not converted: an Angular component takes its inputs one by one, and ${this.spreadWhy ?? "this object's keys are not known"}.`, 'error', inner.loc?.start.line);
          break;
        }
        case 'slotProp':
          break;
      }
    }
    const [only] = rest;
    if (rest.length === 1 && only?.startsWith('...')) out.push(`[${REST_INPUT}]="${escapeAttr(only.slice(3))}"`);
    else if (rest.length) out.push(`[${REST_INPUT}]="${escapeAttr(`{ ${rest.join(', ')} }`)}"`);
    return out;
  }

  /** A value, or the default that stands for undefined, and for undefined only: null is a value (`variant={null}`). */
  private orDefault(value: t.Expression, fallback: t.Expression, mayBeNull: boolean): t.Expression {
    if (!mayBeNull) return t.logicalExpression('??', value, fallback);
    return t.conditionalExpression(t.binaryExpression('===', t.cloneNode(value, true), t.identifier('undefined')), fallback, t.tsNonNullExpression(value));
  }

  /** Whether the written type of an input says it is never null: a keyword, a literal, or a union of those. */
  private neverNull(member: string): boolean {
    const plain = (x: t.TSType): boolean => t.isTSStringKeyword(x) || t.isTSNumberKeyword(x) || t.isTSBooleanKeyword(x) || t.isTSUndefinedKeyword(x) || t.isTSLiteralType(x) || (t.isTSUnionType(x) && x.types.every(plain));
    const m = this.cls.members.find((x) => t.isClassProperty(x.node) && t.isIdentifier(x.node.key, { name: member }));
    const value = m && t.isClassProperty(m.node) ? m.node.value : null;
    const type = t.isCallExpression(value) && t.isTSTypeParameterInstantiation(value.typeParameters) ? value.typeParameters.params[0] : undefined;
    return !!type && plain(type);
  }

  /**
   * The attributes written before `{...rest}` on a component, whose name is an input here too: a parent that gives it
   * wins over the attribute, as React's later spread does. (A parent that gives undefined counts as one that gave nothing.)
   */
  private underTheRest(n: ElementNode, takes: ReadonlySet<string>): Map<AttrNode, { key: string; member: string }> {
    const out = new Map<AttrNode, { key: string; member: string }>();
    const at = n.attrs.findIndex((a) => a.kind === 'spread' && t.isIdentifier(unwrap(a.expr), { name: this.comp.rest ?? '' }));
    if (!this.cls.restInput || at < 0) return out;
    const destructured = new Set(this.comp.props.map((p) => p.key));
    n.attrs.slice(0, at).forEach((a, i) => {
      if (a.kind !== 'static' && a.kind !== 'bool' && a.kind !== 'expr') return;
      const key = a.name === 'class' ? 'className' : a.name;
      const access = destructured.has(key) ? undefined : this.cls.propsKeys.get(key);
      // (given once more further on: that one wins over both)
      if (!takes.has(key) || access?.kind !== 'signal' || n.attrs.slice(i + 1).some((x) => 'name' in x && x.name === a.name)) return;
      out.set(a, { key, member: access.member });
    });
    return out;
  }

  /**
   * A component that spreads its rest props on an element in one place and on a component in another
   * (`asChild ? <Slot {...props}> : <button {...props}>`) has inputs for the element's attributes only: a prop only the
   * component knows lands among the attributes.
   */
  private missedByRest(n: ElementNode, takes: ReadonlySet<string>, a: Extract<AttrNode, { kind: 'spread' }>): void {
    const child = this.deps.childOf(n.tag);
    const known = new Set([...this.cls.propsKeys.keys(), ...n.attrs.flatMap((x) => ('name' in x ? [x.name === 'class' ? 'className' : x.name] : []))]);
    const missed = child ? [...takes].filter((k) => !known.has(k) && !['key', 'ref', 'children', 'style', 'className'].includes(k)) : [];
    if (missed.length) this.cls.warn('angular-rest', `<${n.tag}> gets the rest props, and takes ${missed.slice(0, 4).join(', ')}${missed.length > 4 ? ` and ${missed.length - 4} more` : ''} by name: this component has no input for ${missed.length > 1 ? 'them' : 'it'}, so what a parent gives there does not reach it.`, 'warning', a.expr.loc?.start.line);
  }

  /**
   * `<Select {...SELECT_ROW} label="Fill" />` with a module constant written as an object literal: each key the child
   * takes is bound on its own (`[size]="SELECT_ROW.size"`), except those the element sets itself, which win as in React.
   */
  private spreadConstant(n: ElementNode, spread: t.Expression, attr: AttrNode): string[] | null {
    if (!t.isIdentifier(spread) || this.comp.refs.get(spread)) return null;
    const keys = constObjectKeys(this.deps.mod.moduleBody, spread.name);
    const child = this.deps.childOf(n.tag);
    if (!keys || !child) return null;
    const takes = this.deps.propsOf(n.tag);
    const set = new Set(n.attrs.flatMap((a) => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? [a.name === 'class' ? 'className' : a.name] : a.kind === 'event' ? [a.react] : a.kind === 'style' ? ['style'] : a.kind === 'slotProp' ? [a.name] : [])));
    // (A6: the child's keys include its props type's inherited members)
    if (takes && keys.some((k) => !takes.has(k) && !heritageOf(child).has(k))) return null;
    // (A6) a key also set by an attribute written before the spread: React's spread wins there, an attribute after it
    // wins over it; the binding below keeps the attribute, so only the later one is exact
    const before = new Set(n.attrs.slice(0, Math.max(0, n.attrs.indexOf(attr))).flatMap((x) => (x.kind === 'static' || x.kind === 'expr' || x.kind === 'bool' ? [x.name === 'class' ? 'className' : x.name] : x.kind === 'event' ? [x.react] : x.kind === 'style' ? ['style'] : x.kind === 'slotProp' ? [x.name] : [])));
    if (keys.some((k) => before.has(k))) return null;
    this.cls.exposed.add(spread.name);
    const tested = testedCallbacks(child);
    return keys
      .filter((k) => !set.has(k))
      .map((k) => (isCallbackKey(k) && !tested.has(k) ? `(${outputName(k)})="${spread.name}.${k}($event)"` : `[${k}]="${spread.name}.${k}"`));
  }

  /**
   * `<Row {...item} />` with an object whose keys React's checker knows (`item: { label: string; onPick?: () => void }`):
   * each key is bound on its own, as the spread passes it: a value as an input, a callback as an output the object's
   * function answers (or a function input, where the child tests it). An optional key the child gives a default takes
   * that default when the object leaves it out (`[size]="item.size ?? 24"`). Null (the spread stays an error) when a key
   * is no prop of a component of this conversion, an attribute the element sets clashes with the spread, or an optional
   * key's default is not a constant.
   */
  private spreadTyped(n: ElementNode, a: Extract<AttrNode, { kind: 'spread' }>): string[] | null {
    const child = this.deps.childOf(n.tag);
    const keys = child ? this.deps.spreadKeys(a.expr) : null;
    if (!child || !keys) {
      this.spreadWhy = child ? "React's checker gives the object no fixed set of keys this conversion can see into (a union, an index signature, HTML attributes, a type from another package)" : `<${n.tag}> is no component of this conversion, so which of the object's keys it takes is not known`;
      return null;
    }
    const takes = new Set([...child.props.map((p) => p.key), ...child.declared.keys(), ...heritageOf(child).keys()]);
    const named = new Set(n.attrs.flatMap((x) => (x.kind === 'static' || x.kind === 'expr' || x.kind === 'bool' ? [x.name === 'class' ? 'className' : x.name] : x.kind === 'event' ? [x.react] : x.kind === 'style' ? ['style'] : x.kind === 'slotProp' ? [x.name] : [])));
    const foreign = [...keys.keys()].filter((k) => (!takes.has(k) && k !== 'key') || k === 'children' || k === 'ref');
    const clashing = [...keys.keys()].filter((k) => named.has(k));
    const dynamicDefault = [...keys].filter(([k, optional]) => {
      const fallback = optional ? child.props.find((p) => p.key === k)?.defaultValue : null;
      return !!fallback && !isConstant(fallback);
    });
    if (foreign.length || clashing.length || dynamicDefault.length) {
      this.spreadWhy = foreign.length
        ? `the object holds ${foreign.join(', ')}, which <${n.tag}> takes as no input`
        : clashing.length
          ? `the object's ${clashing.join(', ')} ${clashing.length > 1 ? 'are' : 'is'} also set beside the spread, and which one wins depends on their order`
          : `the object may leave out ${dynamicDefault.map(([k]) => k).join(', ')}, whose default in <${n.tag}> is computed, not a constant a binding can repeat`;
      return null;
    }
    const object = this.expr(a.expr, 'spread');
    const read = /^[\w$.]+$/.test(object) ? object : `(${object})`;
    const tested = testedCallbacks(child);
    const out: string[] = [];
    for (const [key, optional] of keys) {
      if (key === 'key') continue;
      const value = `${read}.${key}`;
      if (isCallbackKey(key) && !tested.has(key)) {
        out.push(`(${outputName(key)})="${escapeAttr(`${value}${optional ? '?.' : ''}(${callbackCarries(child, key) ? '$event' : ''})`)}"`);
        continue;
      }
      const fallback = optional ? child.props.find((p) => p.key === key)?.defaultValue : null;
      out.push(`[${key === 'className' ? 'className' : key}]="${escapeAttr(fallback ? `${value} ?? ${printTemplate(fallback)}` : value)}"`);
    }
    return out;
  }

  /**
   * `<Child {...props} />` or `<Child {...rest} />`: Angular has no spreading, so each prop the parent holds and the child
   * takes is bound on its own (values as inputs, callbacks as outputs passed on), except those the element sets itself.
   */
  private forward(n: ElementNode, spread: t.Expression, attr?: AttrNode, takesRest: { keys: ReadonlySet<string>; settled: ReadonlyMap<AttrNode, unknown> } | null = null): string[] | null | false {
    if (!t.isIdentifier(spread)) return null;
    const binding = this.comp.refs.get(spread);
    const isProps = !!binding && this.comp.bindings.get(binding)?.kind === 'propsObject';
    const isRest = this.comp.rest === spread.name;
    if (!isProps && !isRest) return null;
    const destructured = new Set(this.comp.props.map((p) => p.key));
    const keys = [...this.cls.propsKeys.keys()].filter((k) => isProps || !destructured.has(k));
    const takes = this.deps.propsOf(n.tag);
    const set = new Set(
      n.attrs.flatMap((a) => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? [a.name === 'class' ? 'className' : a.name] : a.kind === 'event' ? [a.react] : a.kind === 'style' ? ['style'] : a.kind === 'slotProp' ? [a.name] : [])),
    );
    // (A6) the keys the child takes: its props type's own and inherited members too (`props: GlowSliderProps` from
    // another file), and never a spread dropped without a word (see forwardRefusal)
    const child = this.deps.childOf(n.tag);
    const childKeys = takesRest?.keys ?? (child ? new Set([...child.props.map((p) => p.key), ...child.declared.keys(), ...heritageOf(child).keys()]) : null);
    // (a child that takes the rest in one input gets there what has no name)
    const refused = attr && !(takesRest && isRest && this.cls.restInput && !keys.length) ? forwardRefusal(n, attr, keys, childKeys, child, (e) => this.knownSpreadKeys(e)) : null;
    if (refused) {
      this.spreadWhy = refused;
      return false;
    }
    const settled = new Set([...(takesRest?.settled.keys() ?? [])].flatMap((a) => ('name' in a ? [a.name === 'class' ? 'className' : a.name] : [])));
    const before = attr ? setBeforeSpread(n, attr, keys).filter((k) => (!childKeys || childKeys.has(k)) && !settled.has(k)) : [];
    if (before.length) this.cls.warn('angular-spread', `<${n.tag}> gets ${before.slice(0, 4).join(', ')} from an attribute written before the spread, which passes ${before.length > 1 ? 'them' : 'it'} too: React's spread wins where the parent gives ${before.length > 1 ? 'them' : 'it'}, while Angular keeps the attribute (an input cannot tell a prop not given from one given as undefined).`, 'warning', spread.loc?.start.line);
    const out: string[] = [];
    const unbound: string[] = [];
    for (const key of keys) {
      if (set.has(key) || (childKeys ? !childKeys.has(key) : takes && !takes.has(key))) continue;
      const access = this.cls.propsKeys.get(key);
      if (access?.kind !== 'signal' && access?.kind !== 'output') unbound.push(key);
      if (child && isCallbackKey(key) && access) {
        // a callback goes on the way the child takes it: a function input (the child tests it) or an output
        const takesFunction = testedCallbacks(child).has(key);
        const carries = access.kind !== 'output' || access.carries !== false;
        if (takesFunction) {
          const fn = access.kind === 'signal' ? `${access.member}()` : carries ? `(value) => ${access.member}.emit(value)` : `() => ${access.member}.emit()`;
          if (access.kind === 'signal' || access.kind === 'output') out.push(`[${key}]="${fn}"`);
        } else if (access.kind === 'output') out.push(`(${outputName(key)})="${access.member}.emit(${carries ? '$event' : ''})"`);
        else if (access.kind === 'signal') out.push(`(${outputName(key)})="${access.member}()?.(${callbackCarries(child, key) ? '$event' : ''})"`);
        continue;
      }
      if (access?.kind === 'signal') {
        // React's destructuring default applies to undefined; an Angular binding of undefined would replace it
        // (A6: or the default the child gives it where it reads it off its props object, when that is a constant)
        const objectDefault = child ? propsObjectDefault(child, key) : null;
        if (objectDefault && !isConstant(objectDefault)) unbound.push(key);
        const childDefault = takes?.get(key) ?? this.importedDefault(n.tag, key) ?? objectDefault;
        const read = t.callExpression(t.identifier(access.member), []);
        const value = childDefault && !this.cls.defaulted.has(key) ? this.orDefault(read, t.cloneNode(childDefault, true), !this.neverNull(access.member)) : read;
        this.exposed(value);
        out.push(`[${key}]="${escapeAttr(printExpr(value))}"`);
      }
      else if (access?.kind === 'output') out.push(`(${outputName(key)})="${access.member}.emit($event)"`);
    }
    // (A6) a key the class holds in no input or output cannot be passed on: said, never dropped
    if (unbound.length) {
      this.spreadWhy = `${unbound.slice(0, 4).join(', ')} cannot be passed on exactly (no input or output of this component holds it, or <${n.tag}> gives it a computed default where it reads it)`;
      return false;
    }
    return out;
  }

  /**
   * (A6) The keys a spread on an element passes, where they are known: a module constant written as an object literal,
   * or this component's own props object or rest props (by the keys its class takes). Null when not known.
   */
  private knownSpreadKeys(e: t.Expression): string[] | null {
    const inner = unwrap(e);
    if (!t.isIdentifier(inner)) return null;
    const binding = this.comp.refs.get(inner);
    if (!binding) return constObjectKeys(this.deps.mod.moduleBody, inner.name);
    if (this.comp.bindings.get(binding)?.kind === 'propsObject') return [...this.cls.propsKeys.keys()];
    if (this.comp.rest === inner.name) {
      const destructured = new Set(this.comp.props.map((p) => p.key));
      return [...this.cls.propsKeys.keys()].filter((k) => !destructured.has(k));
    }
    return null;
  }

  /** Whether a value is a prop or state declared as a string (a colour, a length with its unit): no px to add. */
  private stringTyped(e: t.Expression): boolean {
    if (!t.isIdentifier(e)) return false;
    const name = this.comp.refs.get(e) ?? e.name;
    const prop = this.comp.props.find((p) => p.local === name);
    const type = prop ? (this.comp.declared.get(prop.key)?.type ?? prop.type) : this.comp.items.find((i) => i.kind === 'state' && i.name === name && i.type)?.kind === 'state' ? (this.comp.items.find((i) => i.kind === 'state' && i.name === name) as { type: t.TSType | null }).type : null;
    if (!type) return !!prop?.defaultValue && t.isStringLiteral(prop.defaultValue);
    const parts = t.isTSUnionType(type) ? type.types : [type];
    return parts.every((x) => t.isTSStringKeyword(x) || t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x) || (t.isTSLiteralType(x) && t.isStringLiteral(x.literal)));
  }

  /** React adds px to numbers: fixed values go in a style attribute, the rest one binding per property. */
  private style(e: t.Expression, mode: 'dom' | 'component' | 'icon'): string[] {
    const obj = unwrap(e);
    // a child component takes React's style object as it is, and applies it itself
    if (mode !== 'dom') return [`[style]="${escapeAttr(this.expr(e, 'style'))}"`];
    if (!t.isObjectExpression(obj) || !obj.properties.every((p) => t.isObjectProperty(p) && styleKey(p) !== null)) {
      this.cls.uses.add('__toStyle');
      return [`[style]="${escapeAttr(`toStyle(${this.expr(e, 'style')})`)}"`];
    }
    const statics: string[] = [];
    const bindings: string[] = [];
    for (const p of obj.properties as t.ObjectProperty[]) {
      const key = styleKey(p) ?? '';
      const prop = key.startsWith('--') ? key : kebabCase(key);
      const num = numericLiteral(p.value);
      if (num !== null) statics.push(`${prop}: ${reactStyleValue(key, num)}`);
      else if (t.isStringLiteral(p.value)) statics.push(`${prop}: ${p.value.value}`);
      else if (t.isExpression(p.value)) {
        const value = unwrap(p.value);
        const needsPx = !isUnitless(key) && !key.startsWith('--') && !t.isStringLiteral(value) && !t.isTemplateLiteral(value) && !this.stringTyped(value);
        if (needsPx) this.cls.uses.add('__toPx');
        const text = this.expr(p.value, key);
        bindings.push(`[style.${prop}]="${escapeAttr(needsPx ? `toPx(${text})` : text)}"`);
      }
    }
    return [...(statics.length ? [`style="${escapeAttr(statics.join('; '))}"`] : []), ...bindings];
  }
}

/** The type a DOM ref holds once it is filled: `useRef<HTMLInputElement | null>(null)` is a ref of an `HTMLInputElement`. */
function heldElement(type: t.TSType | null | undefined): t.TSType | null {
  if (!type || !t.isTSUnionType(type)) return type ?? null;
  const held = type.types.filter((one) => !t.isTSNullKeyword(one) && !t.isTSUndefinedKeyword(one));
  return held.length === 1 ? held[0]! : held.length ? t.tsUnionType(held) : null;
}

/** React's style object, as the props of an Angular component take it. */
function styleRecord(): t.TSType {
  return t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnionType([t.tsStringKeyword(), t.tsNumberKeyword(), t.tsUndefinedKeyword()])]));
}

/** The DOM element type of a tag (`button` → HTMLButtonElement; SVG tags → SVGElement). */
// M4: exported for the bank's handlers carried with their event (bank/kept.ts)
export function elementType(tag: string): string {
  const named: Record<string, string> = { a: 'HTMLAnchorElement', img: 'HTMLImageElement', p: 'HTMLParagraphElement', ul: 'HTMLUListElement', ol: 'HTMLOListElement', li: 'HTMLLIElement', textarea: 'HTMLTextAreaElement', h1: 'HTMLHeadingElement', h2: 'HTMLHeadingElement', h3: 'HTMLHeadingElement', h4: 'HTMLHeadingElement', td: 'HTMLTableCellElement', th: 'HTMLTableCellElement', tr: 'HTMLTableRowElement', dialog: 'HTMLDialogElement' };
  if (named[tag]) return named[tag];
  if (/^(svg|g|path|circle|rect|line|polyline|polygon|ellipse|text|use)$/.test(tag)) return 'SVGElement';
  if (/^(div|span|button|input|select|label|form|canvas|video|audio|section|header|footer|nav|main|article|aside|table)$/.test(tag)) return `HTML${tag === 'div' ? 'Div' : tag === 'span' ? 'Span' : tag.charAt(0).toUpperCase() + tag.slice(1)}Element`.replace('HTMLSectionElement', 'HTMLElement').replace('HTMLHeaderElement', 'HTMLElement').replace('HTMLFooterElement', 'HTMLElement').replace('HTMLNavElement', 'HTMLElement').replace('HTMLMainElement', 'HTMLElement').replace('HTMLArticleElement', 'HTMLElement').replace('HTMLAsideElement', 'HTMLElement');
  return 'HTMLElement';
}

// M4: exported for the bank's handlers carried with their event (bank/kept.ts)
export function eventType(event: string): string {
  const e = event.replace(/^on/i, '').toLowerCase();
  if (/^(click|dblclick|mouse|contextmenu|auxclick)/.test(e)) return 'MouseEvent';
  if (/^pointer/.test(e)) return 'PointerEvent';
  if (/^key/.test(e)) return 'KeyboardEvent';
  if (/^(focus|blur)/.test(e)) return 'FocusEvent';
  if (/^wheel/.test(e)) return 'WheelEvent';
  if (/^touch/.test(e)) return 'TouchEvent';
  if (/^(drag|drop)/.test(e)) return 'DragEvent';
  if (/^animation/.test(e)) return 'AnimationEvent';
  if (/^transition/.test(e)) return 'TransitionEvent';
  if (/^(copy|cut|paste)$/.test(e)) return 'ClipboardEvent';
  return 'any';
}

const bareType = (type: t.TSType): t.TSType => (t.isTSParenthesizedType(type) ? bareType(type.typeAnnotation) : type);

/** React's own names of a function that takes one value: `MouseEventHandler<HTMLButtonElement>`, `Dispatch<string>`. */
function isReactHandler(type: t.TSType): boolean {
  if (!t.isTSTypeReference(type)) return false;
  const name = t.isIdentifier(type.typeName) ? type.typeName.name : type.typeName.right.name;
  return name === 'Dispatch' || /^(Animation|Change|Clipboard|Composition|Drag|Focus|Form|Input|Keyboard|Mouse|Pointer|Submit|Toggle|Touch|Transition|UI|Wheel)?EventHandler$/.test(name);
}

/**
 * Callback props the component tests for being passed (`Boolean(onUndo)`, `onClose ? … : …`, `if (!onSave)`): an Angular
 * output always exists, so these stay optional function inputs, read exactly as React reads them. So do the ones it calls while it goes away,
 * which an output would lose (see markToldWhileLeaving).
 */
export function testedCallbacks(comp: ComponentIR): Set<string> {
  return DECLARED_CALLBACKS.get(comp) ?? findTestedCallbacks(comp);
}

/** What a component was declared with: printing writes its code in the class's words in place, so its callers cannot ask the code any more. */
const DECLARED_CALLBACKS = new WeakMap<ComponentIR, Set<string>>();

function findTestedCallbacks(comp: ComponentIR): Set<string> {
  const keys = new Map(comp.props.filter((p) => isCallbackKey(p.key)).map((p) => [p.local, p.key]));
  const out = new Set<string>();
  // a callback whose result the component uses (declared to return something) cannot be an output; the props type may
  // be the component's own or one it imports
  const own = new Set([...comp.declared.keys(), ...heritageOf(comp).keys()]);
  for (const [key, d] of [...comp.declared, ...heritageOf(comp), ...comp.props.filter((p) => !own.has(p.key)).map((p) => [p.key, p] as const)]) {
    if (!isCallbackKey(key) || !d.type) continue;
    const parts = t.isTSUnionType(d.type) ? d.type.types.map(bareType) : [bareType(d.type)];
    const fn = parts.find((x) => t.isTSFunctionType(x));
    // a type that does not show a function (a name of another file, an interface, a flag named `onTop`): the caller and
    // the component both keep the value, since what an output would send is not known
    if (!fn && !parts.some(isReactHandler)) out.add(key);
    const ret = fn && t.isTSFunctionType(fn) ? fn.typeAnnotation?.typeAnnotation : null;
    if (ret && !t.isTSVoidKeyword(ret) && !t.isTSUndefinedKeyword(ret)) out.add(key);
    // an output emits one value: a callback that takes several stays a function, so every argument arrives
    if (fn && t.isTSFunctionType(fn) && fn.parameters.filter((p) => !t.isRestElement(p)).length > 1) out.add(key);
  }
  if (!keys.size) return out;
  for (const key of comp.toldWhileLeaving ?? []) if (isCallbackKey(key)) out.add(key);
  const nodes: t.Node[] = [...templateExpressions(comp.template)];
  for (const item of comp.items) for (const v of Object.values(item)) if (t.isNode(v)) nodes.push(v);
  // (A6) markup lowering kept as code, which the template bank may write (bank/kept.ts): its tests count too
  for (const k of comp.keptMarkup ?? []) {
    if (k.kind === 'expression') nodes.push(k.expr);
    else if (k.kind === 'statement') nodes.push(k.node);
    else nodes.push(...(k.item.kind === 'block' ? k.item.statements : k.item.kind === 'derived' ? [k.item.init] : [k.item.node]));
  }
  const collectTests = (n: t.Node): void => {
    t.traverseFast(n, (x) => {
      if (t.isIfStatement(x) || t.isConditionalExpression(x)) tested(x.test);
      else if (t.isUnaryExpression(x, { operator: '!' })) tested(x.argument);
      else if (t.isLogicalExpression(x)) tested(x.left);
      else if (t.isCallExpression(x) && t.isIdentifier(x.callee, { name: 'Boolean' }) && x.arguments[0]) tested(x.arguments[0]);
      else if (t.isBinaryExpression(x) && ['==', '!=', '===', '!=='].includes(x.operator)) {
        tested(x.left);
        if (t.isExpression(x.right)) tested(x.right);
      }
    });
  };
  const tested = (e: t.Node): void => {
    // `if (open && onClose)` asks for both
    if (t.isLogicalExpression(e)) {
      tested(e.left);
      tested(e.right);
    } else if (t.isParenthesizedExpression(e)) tested(e.expression);
    if (!t.isIdentifier(e)) return;
    const name = comp.refs.get(e) ?? e.name;
    const key = keys.get(name);
    if (key) out.add(key);
  };
  for (const n of nodes) collectTests(n);
  // a template branch on a callback (if-node tests are in templateExpressions as plain expressions)
  for (const n of nodes) if (t.isIdentifier(n)) tested(n);
  return out;
}

/**
 * A node prop the component only renders where the prop goes (never reads in its code or elsewhere in its markup): its
 * input also takes the template of markup a parent passes. A prop the code reads (`isPerState(art)`) keeps the type
 * React gave it, so its readers type-check.
 */
/**
 * Where a component reads a node prop other than by rendering it whole (a test, an attribute, script code), printed for a
 * message; null when it only renders it. A parent's projected markup leaves such a read without a value.
 */
function readsNodePropOutsideSlot(comp: ComponentIR, key: string): string | null {
  const prop = comp.props.find((p) => p.key === key);
  if (!prop) return null;
  const nodes: t.Node[] = [...templateExpressions(comp.template)];
  for (const item of comp.items) for (const v of Object.values(item)) for (const x of Array.isArray(v) ? v : [v]) if (t.isNode(x)) nodes.push(x);
  for (const node of nodes) {
    let found = false;
    t.traverseFast(node, (x) => {
      if (t.isIdentifier(x, { name: prop.local })) found = true;
    });
    if (found) return generate(node).code.slice(0, 60);
  }
  return null;
}

/** Decided once, before the component is printed: printing writes its reads in the class's words in place. */
const TAKES_TEMPLATE = new WeakMap<ComponentIR, Map<string, boolean>>();

function takesTemplate(comp: ComponentIR, key: string): boolean {
  const known = TAKES_TEMPLATE.get(comp) ?? new Map<string, boolean>();
  TAKES_TEMPLATE.set(comp, known);
  const takes = known.get(key) ?? asksOfTemplate(comp, key);
  known.set(key, takes);
  return takes;
}

/** Whether a component only renders what a prop of markup holds, or asks whether it is there. */
function asksOfTemplate(comp: ComponentIR, key: string): boolean {
  const prop = comp.props.find((p) => p.key === key);
  if (prop?.kind !== 'node') return false;
  // a branch that tests it (`{art && <div>{art}</div>}`) reads only whether it is there, which a template is too
  // (and React's falsy number: `typeof art === 'number'`, whose branch prints the number itself)
  const tests = new Set<t.Node>();
  // `typeof art === 'number'`, or the falsy-number test of a value that reads the prop for its presence only
  // (`typeof (!art && icon) === 'number'`, `typeof (art || preview)`): markup and a template are both objects
  const typeofArgument = (e: t.Node): t.Expression | null =>
    t.isBinaryExpression(e) && ['===', '!=='].includes(e.operator) && t.isUnaryExpression(e.left, { operator: 'typeof' }) && t.isStringLiteral(e.right) && (t.isIdentifier(e.left.argument, { name: prop.local }) || (reads(e.left.argument) && presenceOnly(e.left.argument))) ? e.left.argument : null;
  const isTypeof = (e: t.Node): boolean => typeofArgument(e) !== null;
  const isPresence = (e: t.Node | null): boolean =>
    !!e &&
    (t.isIdentifier(e, { name: prop.local }) ||
      isTypeof(e) ||
      (t.isLogicalExpression(e) && e.operator !== '??' && isPresence(e.left) && isPresence(e.right)) ||
      (t.isUnaryExpression(e, { operator: '!' }) && isPresence(e.argument)) ||
      (t.isBinaryExpression(e) && ['!=', '!==', '==', '==='].includes(e.operator) && isPresence(e.left) && (t.isNullLiteral(e.right) || t.isIdentifier(e.right, { name: 'undefined' }))));
  // the values a branch's test says are numbers (`typeof (!art && icon) === 'number' && …`): the branch prints them as numbers
  const numbers = (e: t.Node): t.Expression[] => {
    if (t.isLogicalExpression(e, { operator: '&&' })) return [...numbers(e.left), ...numbers(e.right)];
    const arg = t.isBinaryExpression(e, { operator: '===' }) && t.isStringLiteral(e.right, { value: 'number' }) ? typeofArgument(e) : null;
    return arg ? [arg] : [];
  };
  const reads = (e: t.Node): boolean => {
    let found = false;
    t.traverseFast(e, (x) => {
      if (t.isIdentifier(x, { name: prop.local })) found = true;
    });
    return found;
  };
  // a test that reads the prop only for its presence beside other values (`!art && icon`): a template is there or not
  // as the markup was, and the other operands are read as they are. `preview ?? (art ? true : null)` too (a derived
  // value of markup, `look = preview ?? (art ? <div>{art}</div> : null)`, tested): `??` passes on any value that is not
  // nullish, and markup and a template are both objects, so the result is truthy, and `?:` reads its test for presence
  const presenceOnly = (e: t.Node): boolean =>
    isPresence(e) ||
    (t.isLogicalExpression(e) && presenceOnly(e.left) && presenceOnly(e.right)) ||
    (t.isConditionalExpression(e) && presenceOnly(e.test) && presenceOnly(e.consequent) && presenceOnly(e.alternate)) ||
    (t.isUnaryExpression(e, { operator: '!' }) && presenceOnly(e.argument)) ||
    !reads(e);
  const walk = (n: TNode): void => {
    if (n.type === 'if')
      for (const b of n.branches) {
        if (b.test && reads(b.test) && presenceOnly(b.test)) tests.add(b.test);
        const numeric = b.test ? numbers(b.test) : [];
        for (const c of b.children) if (c.type === 'expr' && numeric.some((x) => t.isNodesEquivalent(x, c.expr))) tests.add(c.expr);
      }
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
    if (n.type === 'if') for (const b of n.branches) b.children.forEach(walk);
    else if (n.type === 'slot') n.fallback.forEach(walk);
    else if ('children' in n && Array.isArray(n.children)) n.children.forEach(walk);
  };
  walk(comp.template);
  const nodes: t.Node[] = templateExpressions(comp.template).filter((x) => !tests.has(x));
  for (const item of comp.items) for (const v of Object.values(item)) if (t.isNode(v)) nodes.push(v);
  // (`className={icon ? 'with' : ''}`: whether it is there, wherever that is asked)
  const isProp = (x: t.Node): boolean => t.isIdentifier(x, { name: prop.local });
  return nodes.every((node) => {
    let all = 0;
    t.traverseFast(node, (x) => void (isProp(x) && all++));
    return all === 0 || childrenTests(t.isExpression(node) ? t.expressionStatement(node) : node, comp, prop.local, isProp).length === all;
  });
}

/**
 * A component that spreads its rest props on one element whose attributes its props inherit (`<button {...props}>`):
 * the element's tag, else null. Such a component takes every other attribute and listener a parent writes in one
 * input, `restProps`, which the spread sets on the element as React DOM sets props.
 */
export function restTarget(comp: ComponentIR, above: ReadonlySet<ComponentIR> = new Set()): string | null {
  if (!comp.rest || !(comp.extendsHtml || inheritsHtml(comp.propsHeritage))) return null;
  const tag = restElement(comp, (name) => iconsOf(comp).has(name));
  if (tag) return tag;
  const [first] = restReceivers(comp, above);
  return first ? restTarget(first, new Set([...above, comp])) : null;
}

/**
 * The components a component hands its rest props to, when each of them takes what it has no input for in `restProps`
 * (`function InputGroupInput({ className, ...props }) { return <Input className={…} {...props} /> }`): the component
 * then has their inputs too, and a `restProps` of its own that it hands on. None when one of them does not: what a
 * parent gives beyond the names it knows would go nowhere there.
 */
function restReceivers(comp: ComponentIR, above: ReadonlySet<ComponentIR> = new Set()): ComponentIR[] {
  if (above.has(comp)) return [];
  const inside = new Set([...above, comp]);
  const children = restComponents(comp, (name) => iconsOf(comp).has(name)).map((n) => childIn(comp, n.tag));
  const takers = children.filter((c): c is ComponentIR => !!c && !hostFormOf(c) && !c.bindings.has(REST_INPUT) && restTarget(c, inside) !== null);
  return takers.length === children.length ? [...new Set(takers)] : [];
}

/** The inputs a component has for the attributes and props its rest props may hold, by key, with the file each type is written in. */
function restInputs(comp: ComponentIR, above: ReadonlySet<ComponentIR> = new Set()): Map<string, { type: t.TSType | null; file: string }> {
  const out = new Map<string, { type: t.TSType | null; file: string }>();
  const put = (key: string, type: t.TSType | null, file: string): void => void (out.has(key) || out.set(key, { type, file }));
  for (const child of restReceivers(comp, above)) {
    const heritage = heritageOf(child);
    for (const [key, d] of child.declared) put(key, d.type, child.file);
    for (const [key, h] of heritage) put(key, h.type, h.file ?? child.file);
    const element = restElement(child, (name) => iconsOf(child).has(name));
    const common = Object.entries((element && HTML_INPUTS[element]) || {});
    for (const p of child.props) {
      // (a type no file writes, `React.ComponentProps<typeof Root>['orientation']`, is what React's checker gives the prop)
      const attribute = common.find(([key]) => key === p.key)?.[1];
      if (p.kind !== 'children') put(p.key, p.type ?? propType(child, p.local) ?? (attribute ? htmlInputType(attribute) : null), child.file);
    }
    for (const [key, kind] of common) put(key, htmlInputType(kind), child.file);
    for (const [key, given] of restInputs(child, new Set([...above, comp]))) put(key, given.type, given.file);
  }
  for (const key of ['key', 'ref', 'children']) out.delete(key);
  return out;
}

/** The input that carries the other rest props (see restTarget). */
export const REST_INPUT = 'restProps';

/** The keys a component takes as inputs of their own (its props, its props types, the common attributes it spreads). */
export function ownInputKeys(comp: ComponentIR): Set<string> {
  const keys = new Set<string>([...comp.props.map((p) => p.key), ...comp.declared.keys(), ...heritageOf(comp).keys(), 'key', 'ref', 'children']);
  const tag = restTarget(comp);
  if (tag) for (const key of Object.keys(HTML_INPUTS[tag] ?? {})) keys.add(key);
  for (const key of restInputs(comp).keys()) keys.add(key);
  if (comp.rest) {
    const nodes: t.Node[] = [...templateExpressions(comp.template)];
    for (const item of comp.items) for (const v of Object.values(item)) if (t.isNode(v)) nodes.push(v);
    for (const node of nodes)
      t.traverseFast(node, (x) => {
        if ((t.isMemberExpression(x) || t.isOptionalMemberExpression(x)) && !x.computed && t.isIdentifier(x.property) && t.isIdentifier(x.object) && comp.refs.get(x.object) === comp.rest) keys.add(x.property.name);
      });
  }
  return keys;
}

const noHeritage = (): Map<string, { type: t.TSType | null; file?: string }> => new Map();
const noIcons = (): ReadonlySet<string> => new Set();

/** The members of a component's props types from other files, by key (set by emitAngular while it emits a module). */
let heritageOf: (comp: ComponentIR) => Map<string, { type: t.TSType | null; file?: string }> = noHeritage;

/** The Lucide icons a component's module imports (set by emitAngular while it emits a module). */
let iconsOf: (comp: ComponentIR) => ReadonlySet<string> = noIcons;

const noChild = (): ComponentIR | null => null;

/** The component a tag names in another component's module, if it is one of this conversion (set by emitAngular while it emits a module). */
let childIn: (comp: ComponentIR, tag: string) => ComponentIR | null = noChild;

const noType = (): t.TSType | null => null;

/** The type React's checker gives a prop of a component, by its name in the body (set by emitAngular while it emits a module). */
let propType: (comp: ComponentIR, local: string) => t.TSType | null = noType;
const noForm = (): null => null;
/** What a template would write differently of a value drawn as text (see text-form.ts), set while a module is emitted. */
let drawnForm: (e: t.Expression) => ReturnType<typeof textForm> = noForm;

/** Whether a component's callback prop is called with a value (its declared function type has a parameter). */
function callbackCarries(comp: ComponentIR, key: string): boolean {
  const type = comp.declared.get(key)?.type ?? comp.props.find((p) => p.key === key)?.type ?? null;
  const fn = type && t.isTSUnionType(type) ? type.types.find((x) => t.isTSFunctionType(x)) : type;
  return fn && t.isTSFunctionType(fn) ? fn.parameters.length > 0 : true;
}

/**
 * Whether a type copied from another module names a type that module neither declares nor imports (and the type does
 * not bind itself): a type parameter of the generic declaration it was read from.
 */
function namesUndeclaredType(type: t.TSType, mod: ModuleIR): boolean {
  const declared = new Set<string>(GLOBAL_TYPES);
  for (const decl of mod.imports) for (const s of decl.specifiers) declared.add(s.local.name);
  for (const st of mod.moduleBody) {
    const d = t.isExportNamedDeclaration(st) || t.isExportDefaultDeclaration(st) ? st.declaration : st;
    if ((t.isTSInterfaceDeclaration(d) || t.isTSTypeAliasDeclaration(d) || t.isTSEnumDeclaration(d) || t.isClassDeclaration(d)) && d.id) declared.add(d.id.name);
  }
  t.traverseFast(type, (n) => {
    if (t.isTSTypeParameter(n)) declared.add(n.name);
  });
  let free = false;
  t.traverseFast(type, (n) => {
    // (`as const` reads as a type of that name)
    if (t.isTSTypeReference(n) && t.isIdentifier(n.typeName) && n.typeName.name !== 'const' && !declared.has(n.typeName.name) && !(n.typeName.name in globalThis)) free = true;
  });
  return free;
}

/**
 * Children typed as text (`{ children: string }`, a number, a union of those): React hands the component the value
 * itself, which its code may read (`text={children}`, `children.length`). Angular projects content, which the class
 * cannot read; a `children` input holds exactly that value, and a parent binds its text child to it.
 */
/**
 * `children` read in the component's code or markup: Angular projects content and the class cannot see it. A test of
 * whether it was given (`children && …`, `children ? … : …`, `!children`) reads as given (reported); any other read is
 * refused and reads undefined, so the output names nothing the class does not declare.
 */
function childrenReads(e: t.Node, comp: ComponentIR, cls: AngularScope, test: boolean): t.Node {
  const children = new Set(comp.props.filter((p) => p.kind === 'children').map((p) => p.local));
  if (!children.size || textChildren(comp)) return e;
  const nothing = (x: t.Node): boolean => t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' });
  const answers = new WeakSet<t.Node>();
  // only a test has an answer: `children && …`, `!children`, and `!(open ? children : note)`, where only yes or no counts
  const asked = new Set<t.Node>();
  const look = (n: t.Node, yesOrNo: boolean): void => {
    if (t.isIdentifier(n)) {
      if (yesOrNo) asked.add(n);
    } else if (t.isConditionalExpression(n)) {
      look(n.test, true);
      look(n.consequent, yesOrNo);
      look(n.alternate, yesOrNo);
    } else if (t.isLogicalExpression(n) && n.operator !== '??') {
      look(n.left, yesOrNo || n.operator === '&&');
      look(n.right, yesOrNo);
    } else if (t.isBinaryExpression(n) && /^[!=]==?$/.test(n.operator) && (nothing(n.left) || nothing(n.right))) {
      for (const side of [n.left, n.right]) look(side, t.isIdentifier(side));
    } else {
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        const held = childAt(n, key);
        const test = key === 'test' || (key === 'argument' && t.isUnaryExpression(n, { operator: '!' })) || (yesOrNo && (t.isParenthesizedExpression(n) || t.isTSAsExpression(n) || t.isTSNonNullExpression(n)));
        for (const c of Array.isArray(held) ? (held as unknown[]) : [held]) if (t.isNode(c)) look(c, test);
      }
    }
  };
  look(e, test);
  return transform(e, (n, parent) => {
    // `children != null`: the input's own answer, or its opposite
    if (t.isBinaryExpression(n) && /^[!=]==?$/.test(n.operator) && (answers.has(n.left) || answers.has(n.right))) {
      const answer = (answers.has(n.left) ? n.left : n.right) as t.Expression;
      if (nothing(n.left) || nothing(n.right)) return n.operator.startsWith('!') ? answer : t.unaryExpression('!', answer);
    }
    if (!t.isIdentifier(n) || !children.has(comp.refs.get(n) ?? '')) return null;
    if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
    if (!asked.has(n)) {
      cls.warn('angular-children-value', `The children are read as a value (${generate(parent ?? n).code.slice(0, 60)}); Angular projects content and the class cannot read it: not converted.`, 'error', n.loc?.start.line);
      return t.identifier('undefined');
    }
    if (cls.asksForChildren) {
      const answer = t.callExpression(t.memberExpression(t.thisExpression(), t.identifier(HAS_CHILDREN)), []);
      answers.add(answer);
      return answer;
    }
    // no exact form: projected text is not in any content query, and the host holds no projected nodes before render
    cls.warn('angular-children-test', 'A test of whether children were given reads as given: an Angular class cannot tell whether content was projected (a content query sees elements and directives, not text), so what the test guards renders even when nothing is passed.', 'warning', n.loc?.start.line);
    return t.booleanLiteral(true);
  });
}

/** The input that says whether a component was given children, where it asks (see asksForChildren). */
const HAS_CHILDREN = 'hasChildren';

/** The component's own answer handed on (`<Panel>{children}</Panel>`), which is a boolean already. */
const handedOn = (test: t.Expression): boolean => t.isIdentifier(test) && !test.loc;

const yesOrNo = (test: t.Expression): boolean => t.isUnaryExpression(test, { operator: '!' }) || (t.isBinaryExpression(test) && /^([!=]==?|[<>]=?|in|instanceof)$/.test(test.operator));

/** The children prop's local when `e` names it and Angular projects it (not text, not a render function); else null. */
function projectedLocal(e: t.Expression, comp: ComponentIR): string | null {
  if (!t.isIdentifier(e) || textChildren(comp)) return null;
  const local = markupChildren(comp);
  return local && comp.refs.get(e) === local ? local : null;
}

/** A test of whether children were given: `children`, `!!children`, `children != null`, `children !== undefined`. */
function childrenGiven(test: t.Expression, comp: ComponentIR): string | null {
  if (t.isUnaryExpression(test, { operator: '!' }) && t.isUnaryExpression(test.argument, { operator: '!' })) return projectedLocal(test.argument.argument, comp);
  if (t.isBinaryExpression(test) && t.isExpression(test.left)) {
    const nullish = (t.isNullLiteral(test.right) && test.operator === '!=') || (t.isIdentifier(test.right, { name: 'undefined' }) && (test.operator === '!=' || test.operator === '!=='));
    return nullish ? projectedLocal(test.left, comp) : null;
  }
  return projectedLocal(test, comp);
}

/** The children or a fallback (`children ? children : <Empty />`), which `<ng-content>` with fallback content is. */
function childrenOr(n: Extract<TNode, { type: 'if' }>, comp: ComponentIR): { local: string; fallback: TNode[] } | null {
  const [given, otherwise, ...more] = n.branches;
  if (!given?.test || !otherwise || otherwise.test !== null || more.length) return null;
  const local = childrenGiven(given.test, comp);
  const content = given.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
  const only = content[0];
  if (!local || content.length !== 1 || only?.type !== 'slot' || only.prop !== local || only.args?.length || only.fallback.length) return null;
  return { local, fallback: otherwise.children };
}

/** The same choice written as a value (`{children || 'empty'}`). */
const childrenOrValue = (e: t.Expression, comp: ComponentIR): string | null => (t.isLogicalExpression(e) && e.operator !== '&&' ? projectedLocal(e.left, comp) : null);

/** Whether a component shows its children always, at times or never (a test of the children themselves aside). */
function showsChildren(comp: ComponentIR): 'always' | 'sometimes' | 'never' {
  const local = markupChildren(comp);
  if (!local || textChildren(comp)) return 'never';
  const every = (nodes: TNode[]): 'always' | 'sometimes' | 'never' => {
    const all = nodes.map(one);
    return all.includes('always') ? 'always' : all.includes('sometimes') ? 'sometimes' : 'never';
  };
  const one = (n: TNode): 'always' | 'sometimes' | 'never' => {
    if (n.type === 'slot') return n.prop === local ? 'always' : 'never';
    if (n.type === 'if') {
      if (n.branches[0]?.test && childrenGiven(n.branches[0].test, comp)) return every(n.branches[0].children);
      const all = n.branches.map((b) => every(b.children));
      if (all.every((x) => x === 'never')) return 'never';
      return n.branches.at(-1)?.test === null && all.every((x) => x === 'always') ? 'always' : 'sometimes';
    }
    if (n.type === 'for') return every(n.children) === 'never' ? 'never' : 'sometimes';
    if (n.type === 'element') return every([...n.children, ...n.attrs.flatMap((a) => (a.kind === 'slotProp' ? a.children : []))]);
    return 'children' in n ? every(n.children) : 'never';
  };
  return one(comp.template);
}

/** What markup holds that is lost when it is taken away and made anew, in words; null when nothing is. */
function holdsOwnState(nodes: TNode[], comp: ComponentIR, childOfAny: (parent: ComponentIR, tag: string) => ComponentIR | null, seen: Set<ComponentIR> = new Set([comp])): string | null {
  for (const n of nodes) {
    let found: string | null = null;
    if (n.type === 'if') found = holdsOwnState(n.branches.flatMap((b) => b.children), comp, childOfAny, seen);
    else if (n.type === 'slot') found = holdsOwnState(n.fallback, comp, childOfAny, seen);
    else if ('children' in n) found = holdsOwnState(n.children, comp, childOfAny, seen);
    if (found) return found;
    if (n.type !== 'element') continue;
    if (/^(input|textarea|select)$/.test(n.tag) && !isControlledField(n) && !n.attrs.some((a) => a.kind === 'static' && a.name === 'type' && /^(button|submit|reset|hidden)$/.test(a.value))) return `<${n.tag}> keeps what was typed or chosen`;
    if (/^(video|audio|iframe|details)$/.test(n.tag)) return `<${n.tag}> goes on as it was`;
    const child = /^[A-Z]/.test(n.tag) ? childOfAny(comp, n.tag) : null;
    if (!child || seen.has(child)) continue;
    seen.add(child);
    if (child.items.some((i) => i.kind === 'effect')) return `the effects of <${n.tag}> run while it is not shown`;
    if (child.items.some((i) => i.kind === 'state' || i.kind === 'reducer')) return `the state of <${n.tag}> stays`;
    const inside = holdsOwnState([child.template], child, childOfAny, seen);
    if (inside) return inside;
  }
  return null;
}

/** The tests of a template written as `<ng-content>` with fallback content, which answers them itself. */
function answeredByProjection(comp: ComponentIR): Set<t.Node> {
  const out = new Set<t.Node>();
  const visit = (n: TNode): void => {
    if (n.type === 'if') {
      if (childrenOr(n, comp)) out.add(n.branches[0]!.test!);
      n.branches.forEach((b) => b.children.forEach(visit));
    } else if (n.type === 'expr') {
      if (childrenOrValue(n.expr, comp)) out.add(n.expr);
    } else if (n.type === 'slot') n.fallback.forEach(visit);
    else if ('children' in n) n.children.forEach(visit);
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
  };
  visit(comp.template);
  return out;
}

/**
 * Whether a component's class takes `hasChildren`: it asks whether it was given children, or hands its own on to one
 * that asks. An Angular class cannot see what was projected into it, so whoever writes the element says it.
 */
function asksForChildren(comp: ComponentIR, childOfAny: (parent: ComponentIR, tag: string) => ComponentIR | null, seen: Set<ComponentIR> = new Set()): boolean {
  if (seen.has(comp) || !markupChildren(comp) || textChildren(comp)) return false;
  if (comp.bindings.has(HAS_CHILDREN) || comp.declared.has(HAS_CHILDREN) || comp.props.some((p) => p.key === HAS_CHILDREN)) return false;
  seen.add(comp);
  const asked = questions(comp, answeredByProjection(comp));
  if (asked.has('truthy') || asked.has('nullish')) return true;
  return handsChildrenTo(comp).some((n) => {
    const child = childOfAny(comp, n.tag);
    return !!child && asksForChildren(child, childOfAny, seen);
  });
}

/** The same reads of `children` in the component's script items (a memo that tests it, say). */
function childrenInCode(comp: ComponentIR, cls: AngularScope): void {
  // children the class does hold (a render function, read through its template query) are read as they are
  const children = comp.props.filter((p) => p.kind === 'children');
  if (!children.length || textChildren(comp) || children.some((p) => cls.access.has(p.local))) return;
  const names = new Set(children.map((p) => p.local));
  const reads = (n: t.Node): boolean => {
    let found = false;
    t.traverseFast(n, (x) => {
      if (t.isIdentifier(x) && names.has(comp.refs.get(x) ?? '')) found = true;
    });
    return found;
  };
  // the test answered, its branch is chosen (`true || !errors?.length ? … : …` would not narrow `errors`)
  const rewrite = (n: t.Node): t.Node => (reads(n) ? foldConstantNodes(childrenReads(n, comp, cls, false)) : n);
  for (const item of comp.items) {
    for (const key of Object.keys(item)) {
      const value = childAt(item, key);
      if (Array.isArray(value)) setChildAt(item, key, value.map((v: unknown) => (t.isNode(v) ? rewrite(v) : v)));
      else if (t.isNode(value)) setChildAt(item, key, rewrite(value));
    }
  }
}

export function textChildren(comp: ComponentIR): boolean {
  const prop = comp.props.find((p) => p.kind === 'children');
  if (!prop || prop.key !== 'children' || renderProp(comp, 'children')) return false;
  const type = comp.declared.get('children')?.type ?? prop.type;
  return !!type && textType(type, true);
}

/**
 * A children type that is only text: strings, numbers, their literals, and (`lists`) arrays of them, which React passes
 * when the parent writes several text pieces (`{first} {last}`).
 */
function textType(x: t.TSType, lists: boolean): boolean {
  if (t.isTSStringKeyword(x) || t.isTSNumberKeyword(x) || (t.isTSLiteralType(x) && (t.isStringLiteral(x.literal) || t.isNumericLiteral(x.literal)))) return true;
  if (t.isTSParenthesizedType(x)) return textType(x.typeAnnotation, lists);
  if (t.isTSUnionType(x)) return x.types.every((y) => textType(y, lists));
  if (!lists) return false;
  if (t.isTSArrayType(x)) return textType(x.elementType, false);
  const element = t.isTSTypeReference(x) && t.isIdentifier(x.typeName) && (x.typeName.name === 'Array' || x.typeName.name === 'ReadonlyArray') && x.typeParameters?.params.length === 1 ? x.typeParameters.params[0] : undefined;
  return !!element && textType(element, false);
}

/** Whether a component's text children may be a list (`string | string[]`): several text pieces bind as one array. */
function textChildrenList(comp: ComponentIR): boolean {
  const prop = comp.props.find((p) => p.kind === 'children');
  const type = comp.declared.get('children')?.type ?? prop?.type;
  return !!type && !textType(type, false);
}

/** Whether the code of a component's file names it as a value, beside where it is drawn (`const ICONS = { up: Up }`). */
function isHeldAsValue(comp: ComponentIR, mod: ModuleIR | null): boolean {
  let held = false;
  const read = (n: t.Node): void => {
    t.traverseFast(n, (x) => {
      if (t.isIdentifier(x, { name: comp.name })) held = true;
    });
  };
  for (const s of mod?.moduleBody ?? []) if (!t.isExportNamedDeclaration(s) || s.declaration) read(s);
  for (const c of mod?.components ?? []) for (const item of c.items) for (const v of Object.values(item)) for (const x of Array.isArray(v) ? v : [v]) if (t.isNode(x)) read(x);
  return held;
}

/** Members from props: `input()` for values, `output()` for callbacks; children become `<ng-content>`. */
function declareProps(comp: ComponentIR, cls: AngularScope, ctx: WebContext, motionNames: ReadonlySet<string>): void {
  if (cls.asksForChildren) {
    cls.member(ORDER.input, HAS_CHILDREN, t.callExpression(t.identifier(cls.api('input')), [t.booleanLiteral(true)]), { access: 'public', raw: false });
    cls.alloc.reserve(HAS_CHILDREN);
    if (comp.exported) cls.warn('angular-children-input', `${comp.name} asks whether it is given children, which an Angular class cannot see: its input ${HAS_CHILDREN} says it (true when not set). The elements Morph writes set it; write [${HAS_CHILDREN}]="false" where you put nothing between the tags.`, 'info');
  }
  const tested = testedCallbacks(comp);
  DECLARED_CALLBACKS.set(comp, tested);
  // members of props types from other files (an imported interface, Omit<...>)
  const heritage = new Map<string, { type: t.TSType | null; optional: boolean; file: string }>();
  // props that inherit only Framer's MotionProps, every prop of their own taken out, and spread the rest on one motion
  // element: the rest is Framer props, which `[motion]` takes (see motionSpreads); the ones it plays are inputs
  const motionKeys = comp.propsHeritage.map((h) => motionHeritage(h, motionNames));
  const ownTaken = [...comp.declared.keys()].every((key) => comp.props.some((p) => p.key === key));
  if (motionKeys.length && motionKeys.every((k) => k !== null) && ownTaken && !comp.extendsHtml && restOnMotion(comp)) {
    const keys = [...new Set(motionKeys.flat())];
    cls.motionRest = true;
    cls.motionType = true;
    for (const key of keys) {
      const directive = t.tsTypeReference(t.identifier('MotionProps'));
      DIRECTIVE_TYPES.add(directive);
      heritage.set(key, { type: t.tsIndexedAccessType(directive, t.tsLiteralType(t.stringLiteral(key))), optional: true, file: ctx.sourceFile });
    }
    cls.warn('motion-prop', `${comp.name}'s props inherit Framer Motion's MotionProps and pass them on to a motion element: the ones the motion directive plays are inputs (${keys.join(', ')}); its other props (layout, drag, style, the callbacks) are not.`, 'warning');
  }
  for (const h of cls.motionRest ? [] : comp.propsHeritage) {
    const resolved = heritageMembers(h, ctx.sourceFile, ctx);
    if (!resolved) {
      cls.warn('props-type-unresolved', 'Part of the props type cannot be resolved; the props the component reads are typed from their defaults.');
      continue;
    }
    for (const [key, m] of resolved) if (!heritage.has(key)) heritage.set(key, m);
  }
  // every prop the component reads, and every one its props type declares (a component may only pass some on)
  // `const { size = 48, label } = props` (the props object also used whole): those names are the props, defaults included
  const fromProps = new Map<string, { local: string; defaultValue: t.Expression | null }>();
  for (const item of comp.items) {
    if (item.kind !== 'derived' || !t.isObjectPattern(item.id) || !t.isIdentifier(item.init)) continue;
    const name = comp.refs.get(item.init);
    if (!name || comp.bindings.get(name)?.kind !== 'propsObject') continue;
    if (item.id.properties.some((p) => !t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key))) continue;
    for (const p of item.id.properties as t.ObjectProperty[]) {
      const v = p.value;
      const local = t.isIdentifier(v) ? v.name : t.isAssignmentPattern(v) && t.isIdentifier(v.left) ? v.left.name : null;
      if (local) fromProps.set((p.key as t.Identifier).name, { local, defaultValue: t.isAssignmentPattern(v) ? v.right : null });
    }
    cls.handled.add(item);
  }
  const entries: { key: string; local: string | null; defaultValue: t.Expression | null; type: t.TSType | null; optional: boolean; file: string | null }[] = [];
  for (const p of comp.props) {
    if (p.key === 'key' || p.key === 'ref' || (p.kind === 'children' && !textChildren(comp))) continue;
    const d = comp.declared.get(p.key);
    const h = heritage.get(p.key);
    // markup props are filled by projection as often as by value: never required
    // props read off the props object (`props.paper`) beside a value of the body named like one (`const paper = …`): the
    // prop has no local of its own, and its input takes another member name
    const shadowed = comp.propsStyle === 'object' && comp.bindings.has(p.local) && comp.bindings.get(p.local)?.kind !== 'propsObject' && comp.bindings.get(p.local)?.kind !== 'prop';
    entries.push({ key: p.key, local: shadowed ? null : p.local, defaultValue: p.defaultValue, type: d?.type ?? h?.type ?? p.type, optional: p.kind === 'node' || (d ? d.optional || p.optional : h ? h.optional : true), file: d ? null : (h?.file ?? null) });
  }
  for (const [key, d] of comp.declared) {
    if (key === 'key' || key === 'ref' || key === 'children' || entries.some((e) => e.key === key)) continue;
    entries.push({ key, local: null, defaultValue: null, type: d.type, optional: d.optional, file: null });
  }
  for (const [key, h] of heritage) {
    if (key === 'key' || key === 'ref' || key === 'children' || entries.some((e) => e.key === key)) continue;
    entries.push({ key, local: null, defaultValue: null, type: h.type, optional: h.optional, file: h.file });
  }
  // props that inherit an element's attributes and spread the rest on that element: its common attributes are inputs,
  // so the rest object carries them on (`placeholder`, `defaultValue`)
  const restTag = restElement(comp, (name) => iconsOf(comp).has(name));
  const through = restTag ? null : restTarget(comp);
  if ((restTag || through) && (comp.extendsHtml || inheritsHtml(comp.propsHeritage))) {
    cls.htmlRest = restTag ?? through;
    // and every other attribute or listener, in one input the spread sets on the element
    if (restTarget(comp) && !comp.bindings.has(REST_INPUT)) {
      cls.alloc.reserve(REST_INPUT);
      const record = t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()]));
      const call = t.callExpression(t.identifier(cls.api('input')), [t.objectExpression([])]);
      call.typeParameters = t.tsTypeParameterInstantiation([record]);
      cls.member(ORDER.input + 0.5, REST_INPUT, call, { access: 'public', raw: false });
      cls.restInput = REST_INPUT;
    }
    // (a value of the body named like one, `const [value, setValue]`, takes nothing from it: the member has another name)
    const taken = (key: string): boolean => entries.some((e) => e.key === key) || comp.props.some((p) => p.key === key);
    for (const [key, kind] of Object.entries((restTag && HTML_INPUTS[restTag]) || {})) {
      if (!taken(key)) entries.push({ key, local: null, defaultValue: null, type: htmlInputType(kind), optional: true, file: null });
    }
    // the rest props go to other components: what those have a name for is an input here too
    for (const [key, given] of restInputs(comp)) if (!taken(key)) entries.push({ key, local: null, defaultValue: null, type: given.type, optional: true, file: given.file });
  }
  // inherited HTML attributes the code reads off the rest props (`props.className`): inputs too, typed as React types them
  if (comp.rest && (comp.extendsHtml || inheritsHtml(comp.propsHeritage))) {
    const restName = comp.rest;
    const nodes: t.Node[] = [...templateExpressions(comp.template)];
    for (const item of comp.items) for (const v of Object.values(item)) if (t.isNode(v)) nodes.push(v);
    for (const node of nodes) {
      t.traverseFast(node, (x) => {
        if (!(t.isMemberExpression(x) || t.isOptionalMemberExpression(x)) || x.computed || !t.isIdentifier(x.property) || !t.isIdentifier(x.object) || comp.refs.get(x.object) !== restName) return;
        const key = x.property.name;
        if (entries.some((e) => e.key === key) || comp.props.some((p) => p.key === key || p.local === key)) return;
        entries.push({ key, local: null, defaultValue: null, type: inheritedAttrType(key), optional: true, file: null });
      });
    }
  }
  for (const [key, from] of fromProps) {
    const entry = entries.find((e) => e.key === key);
    if (entry) Object.assign(entry, { local: from.local, defaultValue: entry.defaultValue ?? from.defaultValue });
    else entries.push({ key, local: from.local, defaultValue: from.defaultValue, type: null, optional: true, file: null });
  }
  for (const p of entries) {
    // a type copied from another file reads React's types under that file's own import names
    const otherMod = p.file && p.file !== ctx.sourceFile ? ctx.moduleOf?.(p.file) : null;
    // a member of a generic declaration (`onChange: (disc: D) => void` of `Props<D>`, used as `Props<CdDisc>`) names
    // a type parameter no file declares: React's checker gives the member as this component sees it
    const unbound = !!otherMod && !!p.type && !!p.local && namesUndeclaredType(p.type, otherMod) && !!cls.infer(p.local);
    const known = unbound ? null : otherMod && p.type ? mapReactTypes(cls.type(p.type) ?? p.type, 'angular', moduleFacts(otherMod).reactNames, cls.typeImports) : cls.type(p.type);
    if (known && p.file && p.file !== ctx.sourceFile) cls.foreign.push({ type: known, file: p.file });
    const fallback = p.key === 'style' ? styleRecord() : p.key === 'className' ? t.tsStringKeyword() : inheritedAttrType(p.key, p.defaultValue);
    // with a default and no declared type, the input takes the default's own type
    const inferred = (!known || t.isTSUnknownKeyword(known)) && p.local ? cls.infer(p.local) : null;
    const inferredType = inferred ? rewriteImportTypes(mapReactTypes(inferred, 'angular', cls.facts.reactNames, cls.typeImports), ctx) : null;
    const valueType = known && !t.isTSUnknownKeyword(known) ? known : inferredType ? inferredType : p.defaultValue && t.isTSUnknownKeyword(fallback) ? null : fallback;
    // a render prop is a template with a typed context; a node prop also takes a template of markup
    const render = renderProp(comp, p.key);
    const type = render ? renderTemplateType(render.params, (x) => cls.type(x), cls.api) : takesTemplate(comp, p.key) ? withTemplate(valueType, cls.api) : valueType;
    let access: Access;
    if (isCallbackKey(p.key) && !tested.has(p.key) && !(type && !t.isTSFunctionType(type) && !t.isTSUnionType(type))) {
      const publicName = outputName(p.key);
      // a value of the component named like the output (`onVote` beside `const [vote, setVote]`): the output member
      // takes another name and keeps its public one through the alias
      const clash = (comp.bindings.has(publicName) && publicName !== p.local) || comp.props.some((x) => x.key !== p.key && (x.local === publicName || x.key === publicName));
      const name = clash ? cls.alloc.alloc(`${publicName}Event`) : publicName;
      cls.alloc.reserve(name);
      const fnType = type && t.isTSUnionType(type) ? type.types.find((x) => t.isTSFunctionType(x)) : type;
      const param = fnType && t.isTSFunctionType(fnType) ? fnType.parameters[0] : undefined;
      const declaredParam = param && 'typeAnnotation' in param && param.typeAnnotation && t.isTSTypeAnnotation(param.typeAnnotation) ? param.typeAnnotation.typeAnnotation : null;
      // an optional value (`(restore?: boolean) => void`): the output may send undefined
      const paramType = declaredParam && t.isIdentifier(param) && param.optional ? t.tsUnionType([declaredParam, t.tsUndefinedKeyword()]) : declaredParam;
      access = { kind: 'output', member: name, carries: !!paramType, type: paramType };
      const call = t.callExpression(t.identifier(cls.api('output')), clash ? [t.objectExpression([t.objectProperty(t.identifier('alias'), t.stringLiteral(publicName))])] : []);
      call.typeParameters = t.tsTypeParameterInstantiation([paramType ?? t.tsVoidKeyword()]);
      cls.member(ORDER.output, name, call, { access: 'public', raw: false });
    } else {
      const plain = /^[A-Za-z_$][\w$]*$/.test(p.key) ? p.key : p.key.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
      // a prop renamed in the body (`{ animated: animatedProp }` beside `const animated`) keeps its local name as the
      // member; the public name stays the key, through the alias
      const clash = comp.bindings.has(plain) && comp.bindings.get(plain)?.kind !== 'prop' && p.local !== plain;
      const member = clash ? (p.local ?? cls.alloc.alloc(`${plain}Input`)) : plain;
      cls.alloc.reserve(member);
      access = { kind: 'signal', member };
      const aliasOption = member !== p.key ? [t.objectProperty(t.identifier('alias'), t.stringLiteral(p.key))] : [];
      const alias = aliasOption.length ? [t.objectExpression(aliasOption)] : [];
      let call: t.CallExpression;
      if (p.defaultValue) {
        // the default stands for undefined, as React's destructuring default does (a type read from a props type of a
        // package, `ink?: boolean | undefined`, says undefined itself)
        const own = type ? withoutUndefined(type) : null;
        cls.defaulted.add(p.key);
        // a default a parent cannot write itself (a constant of this module, a call): a parent's undefined takes it,
        // as React's destructuring default does (`transform: (value) => value ?? DEFAULT_SWATCHES`)
        const options = [...aliasOption];
        // (nor one of a component that code holds as a value, `ICONS[name]`: who sets its inputs does not know which it is)
        const transformed = !!own && (!isConstant(p.defaultValue) || isHeldAsValue(comp, ctx.moduleOf?.(ctx.sourceFile) ?? null));
        if (own && transformed) {
          const value = Object.assign(t.identifier('value'), { typeAnnotation: t.tsTypeAnnotation(t.tsUnionType([t.cloneNode(own, true), t.tsUndefinedKeyword()])) });
          options.push(t.objectProperty(t.identifier('transform'), t.arrowFunctionExpression([value], insteadOfUndefined('value', own, t.cloneNode(p.defaultValue, true)))));
        }
        call = t.callExpression(t.identifier(cls.api('input')), [t.cloneNode(p.defaultValue, true), ...(options.length ? [t.objectExpression(options)] : [])]);
        // `input('Confirm')`: a literal default of the input's own type needs no type argument
        if (own && !literalOfType(p.defaultValue, own)) call.typeParameters = t.tsTypeParameterInstantiation(transformed ? [own, t.tsUnionType([t.cloneNode(own, true), t.tsUndefinedKeyword()])] : [own]);
      } else if (!p.optional) {
        call = t.callExpression(t.memberExpression(t.identifier(cls.api('input')), t.identifier('required')), alias);
        call.typeParameters = t.tsTypeParameterInstantiation([type ?? t.tsUnknownKeyword()]);
      } else {
        cls.optionalInputs.add(p.key);
        // `input<T>()` already holds T | undefined; an alias needs the first value written, undefined, in the type
        call = t.callExpression(t.identifier(cls.api('input')), alias.length ? [t.identifier('undefined'), ...alias] : []);
        const defined = withoutUndefined(type ?? t.tsUnknownKeyword());
        call.typeParameters = t.tsTypeParameterInstantiation([alias.length ? t.tsUnionType([defined, t.tsUndefinedKeyword()]) : defined]);
      }
      cls.member(ORDER.input, member, call, { access: 'public', raw: false });
    }
    if (p.local) cls.access.set(p.local, access);
    cls.propsKeys.set(p.key, access);
  }
  // `children` as a render function: the template a parent writes inside the element
  const childrenRender = renderProp(comp, 'children');
  const childrenProp = comp.props.find((p) => p.kind === 'children');
  if (childrenRender && childrenProp) {
    const member = cls.alloc.alloc('childrenTemplate');
    cls.alloc.reserve(member);
    const call = t.callExpression(t.identifier(cls.api('contentChild')), [t.identifier(cls.api('TemplateRef'))]);
    call.typeParameters = t.tsTypeParameterInstantiation([renderTemplateType(childrenRender.params, (x) => cls.type(x), cls.api)]);
    cls.member(ORDER.query, member, call, { raw: false });
    cls.access.set(childrenProp.local, { kind: 'signal', member });
  }
  if (comp.forwardRef && forwardedElement(comp)?.node.component === false) cls.warn('forward-ref', 'The forwarded element is the public query `el`: an Angular parent reads it as `child.el()?.nativeElement`.', 'info');
}

/**
 * Whether evaluating an expression of the component body reads a prop: directly, or through the values, functions and
 * state it reads (a class field reading one of those at construction reaches the inputs as well).
 */
function readsInputs(node: t.Node, ir: FunctionIR, seen: Set<string> = new Set(), params = false): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    if (found || !t.isIdentifier(n)) return;
    const name = ir.refs.get(n);
    const b = name ? ir.bindings.get(name) : undefined;
    if (!name || !b || seen.has(name)) return;
    seen.add(name);
    if (b.kind === 'prop' || b.kind === 'propsObject' || b.kind === 'rest' || (params && b.kind === 'param')) {
      found = true;
      return;
    }
    for (const item of ir.items) {
      const declared =
        ((item.kind === 'state' || item.kind === 'ref' || item.kind === 'block' || item.kind === 'function') && item.name === name) || (item.kind === 'derived' && item.names.includes(name));
      if (!declared) continue;
      const value = item.kind === 'state' || item.kind === 'ref' ? item.init : item.kind === 'block' ? t.blockStatement(item.statements) : item.kind === 'function' ? item.node : item.init;
      if (value && readsInputs(value, ir, seen, params)) found = true;
    }
    // (A6) a local hook's result made from the inputs (`ctl = useSliderControl(props)`, then `useRef(ctl.ratio)`):
    // its members read them too, and so do those of a hook that reads a context
    for (const item of ir.items) if (item.kind === 'hook' && item.source === 'local' && item.id && patternNames(item.id).includes(name) && (FROM_ABOVE.has(item) || readsInputs(item.call, ir, seen, params))) found = true;
    // a provider above makes its value from inputs of its own, which Angular sets after it has built what is inside
    if (ir.items.some((item) => item.kind === 'context' && item.name === name)) found = true;
  });
  return found;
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

/** What a motion element is, for its props' member name: its ref (`panelRef` → `panel`), its role, else its tag. */
function motionHint(n: ElementNode): string {
  for (const a of n.attrs) if (a.kind === 'ref' && t.isIdentifier(a.expr)) return a.expr.name.replace(/Ref$/, '') || n.tag;
  for (const a of n.attrs) if (a.kind === 'static' && (a.name === 'role' || a.name === 'aria-label') && /^[\w -]+$/.test(a.value)) return a.value;
  return n.tag;
}

/**
 * `const server = rowCount !== undefined; const count = server ? rowCount : rows.length;`: TypeScript narrows
 * `rowCount` through the aliased condition, but not through a member `this.server()`. In a computed value the
 * condition is written out where the alias is read, so the narrowing holds again (each signal then read once into a
 * local, see snapshotIn).
 */
/** A test TypeScript narrows its names by (`!x`, `x == null`, `typeof x === 'string'`, `!!levels?.length`, and/or of those). */
function narrowingTest(x: t.Node): boolean {
  const nullish = (y: t.Node): boolean => t.isNullLiteral(y) || t.isIdentifier(y, { name: 'undefined' });
  // `levels?.length` narrows `levels` as `levels.length` does
  const plain = (y: t.Node): boolean => t.isIdentifier(y) || ((t.isMemberExpression(y) || t.isOptionalMemberExpression(y)) && !y.computed && plain(y.object));
  // (`status === 'delayed'` narrows a union of literals)
  const literal = (y: t.Node): boolean => t.isStringLiteral(y) || t.isNumericLiteral(y) || t.isBooleanLiteral(y);
  return (
    (t.isBinaryExpression(x) && ['===', '!==', '==', '!='].includes(x.operator) && ((plain(x.left) && (nullish(x.right) || literal(x.right))) || (t.isUnaryExpression(x.left, { operator: 'typeof' }) && plain(x.left.argument) && t.isStringLiteral(x.right)))) ||
    (t.isUnaryExpression(x, { operator: '!' }) && (plain(x.argument) || narrowingTest(x.argument))) ||
    (t.isLogicalExpression(x) && x.operator !== '??' && narrowingTest(x.left) && narrowingTest(x.right))
  );
}

function conditionAliasesInlined(e: t.Expression, ir: FunctionIR): t.Expression {
  const aliases = new Map<string, t.Expression>();
  for (const i of ir.items) if (i.kind === 'derived' && i.declKind === 'const' && t.isIdentifier(i.id) && narrowingTest(i.init)) aliases.set(i.id.name, i.init);
  if (!aliases.size || !readsAny(e, ir, aliases)) return e;
  return transform(cloneLinked(e, ir.refs), (n, parent) => {
    if (!t.isIdentifier(n) || (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed)) return null;
    const alias = aliases.get(ir.refs.get(n) ?? '');
    return alias ? t.parenthesizedExpression(cloneLinked(alias, ir.refs)) : null;
  }) as t.Expression;
}

function readsAny(e: t.Node, ir: FunctionIR, names: ReadonlyMap<string, unknown> | ReadonlySet<string>): boolean {
  let found = false;
  t.traverseFast(e, (n) => {
    if (t.isIdentifier(n) && names.has(ir.refs.get(n) ?? '')) found = true;
  });
  return found;
}

/** (A6) Whether code assigns a ref's whole value (`ref.current = x`), not only members of it. */
function refReplaced(name: string, ir: FunctionIR): boolean {
  let found = false;
  for (const item of ir.items)
    for (const v of Object.values(item))
      for (const x of Array.isArray(v) ? v : [v]) {
        if (!t.isNode(x)) continue;
        t.traverseFast(x, (n) => {
          if (!t.isAssignmentExpression(n) && !t.isUpdateExpression(n)) return;
          const target = t.isAssignmentExpression(n) ? n.left : n.argument;
          if (t.isMemberExpression(target) && !target.computed && t.isIdentifier(target.property, { name: 'current' }) && t.isIdentifier(target.object) && ir.refs.get(target.object) === name) found = true;
        });
      }
  return found;
}

/** Members (or, in a hook, declarations) for one script item. */
function declareItem(item: ScriptItem, ir: FunctionIR, cls: AngularScope): void {
  if (cls.handled.has(item)) return;
  const reactive = (name: string): boolean => !!ir.bindings.get(name)?.reactive;
  switch (item.kind) {
    case 'state': {
      cls.alloc.reserve(item.name);
      cls.access.set(item.name, { kind: 'signal', member: item.name });
      const said = cls.type(item.type);
      // `useState<string>()` holds undefined at first, which React adds to the type
      const type = !said || item.init || (t.isTSUnionType(said) && said.types.some((one) => t.isTSUndefinedKeyword(one))) ? said : t.tsUnionType([t.isTSFunctionType(said) ? t.tsParenthesizedType(said) : said, t.tsUndefinedKeyword()]);
      // a setter passed on as a value takes the state's type (TypeScript's, when React left it to inference)
      if (item.setter) cls.access.set(item.setter, { kind: 'setter', member: item.name, type: type ?? cls.type(cls.infer(item.name)) });
      // React takes the initial value at the first render, when the props are there; a class field runs at
      // construction, before Angular sets any input (an input reads its default then). Reading inputs, the state
      // takes its value at its first read instead, once: no tracked dependency, so it never resets.
      // In a hook, a first value read from its parameters is lazy too: a component passes its inputs live, and calls the
      // hook while it is built, before Angular sets them
      const lazy = !!item.init && (readsInputs(item.init, ir) || (!cls.self && readsInputs(item.init, ir, new Set(), true)));
      const init = item.init ?? t.identifier('undefined');
      const call = lazy
        ? t.callExpression(t.identifier(cls.api('linkedSignal')), [t.arrowFunctionExpression([], t.callExpression(t.identifier(cls.api('untracked')), [t.arrowFunctionExpression([], init)]))])
        : t.callExpression(t.identifier(cls.api('signal')), [init]);
      // `signal(x)` widens a literal first value as `useState(x)` does; a computation's result is not widened
      // (`linkedSignal(() => (first ? 0 : -1))` would hold only 0 or -1): it takes the type React's checker gave the state
      // (a type naming no declaration, which needs no import)
      const literalResult = (e: t.Expression): boolean => {
        const x = unwrap(e);
        if (t.isNumericLiteral(x) || t.isStringLiteral(x) || t.isBooleanLiteral(x) || t.isUnaryExpression(x, { operator: '-' })) return true;
        if (t.isConditionalExpression(x)) return literalResult(x.consequent) || literalResult(x.alternate);
        return t.isLogicalExpression(x) && (literalResult(x.left) || literalResult(x.right));
      };
      const inferred = !type && lazy && literalResult(init) ? cls.type(cls.infer(item.name)) : null;
      let named = false;
      if (inferred) t.traverseFast(inferred, (n) => { if (t.isTSTypeReference(n) || t.isTSTypeQuery(n)) named = true; });
      const typeArg = type ?? (inferred && !named ? inferred : null);
      if (typeArg) call.typeParameters = t.tsTypeParameterInstantiation([typeArg]);
      cls.member(ORDER.state, item.name, call);
      return;
    }
    case 'reducer': {
      cls.access.set(item.name, { kind: 'signal', member: item.name });
      cls.access.set(item.dispatch, { kind: 'field', member: item.dispatch });
      const types = reducerTypes(item);
      const held = t.callExpression(t.identifier(cls.api('signal')), [item.init]);
      const holds = cls.type(types.state);
      if (holds) held.typeParameters = t.tsTypeParameterInstantiation([holds]);
      cls.member(ORDER.state, item.name, held);
      cls.member(ORDER.function, item.dispatch, t.arrowFunctionExpression(dispatchParams(types), t.callExpression(t.memberExpression(cls.ref(item.name), t.identifier('update')), [t.arrowFunctionExpression([t.identifier('state')], t.callExpression(item.reducer, reducerArguments(t.identifier('state'), types)))])), { skip: item.name });
      return;
    }
    case 'ref': {
      const binding = ir.bindings.get(item.name);
      const type = cls.type(item.type);
      if (binding?.refKind === 'dom' && cls.self) {
        if (binding.escapes && !cls.escapesToReaders(item.name)) cls.warn('angular-ref-escape', `The element ref ${item.name} is passed on whole to code this conversion cannot follow to its end (a library, a child component, a value kept, or a function that writes it or hands it on). It receives a live box whose current reads the queried element; the box has no setter, so a write to .current there throws instead of replacing the element.`);
        // a ref on a child component: the child's instance (a handle's members, or its `el`), queried by class
        const child = cls.componentRefs.get(item.name);
        if (child) {
          const templateRef = cls.alloc.alloc(`${item.name}Instance`);
          cls.alloc.reserve(templateRef);
          cls.access.set(item.name, { kind: 'component', member: item.name, element: child.element, templateRef });
          const query = t.callExpression(t.identifier(cls.api('viewChild')), [t.stringLiteral(templateRef), t.objectExpression([t.objectProperty(t.identifier('read'), t.identifier(child.tag))])]);
          cls.member(ORDER.query, item.name, query, { access: 'protected', raw: false });
          return;
        }
        // the element a parent's ref reaches: a public query named `el` (the template ref follows the member's name)
        const handed = cls.forwardEl === item.name;
        const member = handed ? cls.alloc.alloc('el') : item.name;
        if (handed) cls.alloc.reserve(member);
        // a template variable shadows the member in the template: when the template reads the query, the variable
        // takes another name (`#inputRefEl`) and the member is visible to the template
        const readByTemplate = 'template' in ir && templateExpressions((ir as ComponentIR).template).some((e) => !(t.isIdentifier(e) && ir.refs.get(e) === item.name) && readsBinding(e, item.name, ir));
        const templateRef = readByTemplate ? cls.alloc.alloc(`${member}El`) : member;
        if (readByTemplate) cls.alloc.reserve(templateRef);
        cls.access.set(item.name, { kind: 'viewChild', member, templateRef });
        const call = t.callExpression(t.identifier(cls.api('viewChild')), [t.stringLiteral(templateRef)]);
        call.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(cls.api('ElementRef')), t.tsTypeParameterInstantiation([heldElement(type) ?? t.tsTypeReference(t.identifier('HTMLElement'))]))]);
        cls.member(ORDER.query, member, call, { access: handed ? 'public' : readByTemplate ? 'protected' : 'private', raw: false });
        return;
      }
      cls.access.set(item.name, { kind: 'field', member: item.name });
      // React takes a ref's first value at the first render, once the props are there; a class field runs before
      // Angular sets any input. A first value that reads inputs is set in ngOnInit instead, when nothing read it before
      const lazyType = cls.self && item.init && readsInputs(item.init, ir) && !readAtSetup(item.name, ir) ? (type ?? boxValueType(cls.type(cls.infer(item.name)))) : null;
      // a hook runs while its component is built too, and the parameters it is given read the inputs
      const hookReads = !cls.self && !!item.init && binding?.refKind !== 'dom' && readsInputs(item.init, ir, new Set(), true);
      const boxMadeLate = (first: t.Expression, held: t.TSType | null): void => {
        cls.uses.add('__lazyBox');
        const made = t.callExpression(t.identifier('lazyBox'), [t.arrowFunctionExpression([], first)]);
        if (held) made.typeParameters = t.tsTypeParameterInstantiation([held]);
        cls.member(ORDER.field, item.name, made, { access: 'private', type: held ? t.tsTypeLiteral([t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(t.cloneNode(held, true)))]) : null });
      };
      // (its first value is read untracked: a first read inside a computed or an effect does not subscribe it)
      const untrackedFirst = (): t.Expression => t.callExpression(t.identifier(cls.api('untracked')), [t.arrowFunctionExpression([], item.init!)]);
      if (binding?.escapes || binding?.refKind === 'dom') {
        const startsNull = !item.init || t.isNullLiteral(item.init);
        const inner = binding.refKind === 'dom' || (startsNull && type) ? t.tsUnionType([type ?? t.tsTypeReference(t.identifier('HTMLElement')), t.tsNullKeyword()]) : (type ?? lazyType);
        const box = t.objectExpression([t.objectProperty(t.identifier('current'), item.init ?? t.nullLiteral())]);
        const boxType = inner ? t.tsTypeLiteral([t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(inner))]) : null;
        if (lazyType && boxType) {
          cls.lazyMember(item.name, boxType, box);
          return;
        }
        // a box whose first value reads inputs, handed on while the component is built (to a hook, whose effects read
        // it): it cannot wait for ngOnInit, so the box is there at once and makes its first value at its first read,
        // once Angular has set the inputs, as React makes it at the first render (`lazyBox`)
        if (item.init && (hookReads || (cls.self && binding.refKind !== 'dom' && readsInputs(item.init, ir)))) {
          boxMadeLate(cls.self ? item.init : untrackedFirst(), inner ?? boxValueType(cls.type(cls.infer(item.name))));
          return;
        }
        cls.member(ORDER.field, item.name, box, { access: 'private', type: boxType });
        return;
      }
      if (lazyType && item.init) {
        cls.lazyMember(item.name, lazyType, item.init);
        return;
      }
      // (A6) in a hook, a ref whose first value reads the hook's parameters: the hook runs while its component is built,
      // before Angular sets the inputs it passes, so the value is made at the first read instead (as React makes it at
      // the first render): `const liveRef = (): LiveState => (liveRefValue ??= { … })`, read as `liveRef()`
      const hookLazy = hookReads && !refReplaced(item.name, ir) ? (type ?? cls.type(cls.infer(item.name))) : null;
      // (A6, a ref the hook also writes: `latest.current = { … }` in an effect) a box made at once, its first value made
      // at its first read (`lazyBox`), so the writes replace it and the reads see the last one, as React's ref
      if (hookReads && !hookLazy) {
        const inferredBox = type ? null : cls.type(cls.infer(item.name));
        cls.boxRefs.add(item.name);
        boxMadeLate(untrackedFirst(), type ?? boxValueType(inferredBox) ?? inferredBox);
        return;
      }
      if (hookLazy && item.init) {
        const store = cls.alloc.alloc(`${item.name}Value`);
        cls.alloc.reserve(store);
        cls.member(ORDER.field, store, t.identifier('undefined'), { access: 'private', readonly: false, type: t.tsUnionType([t.cloneNode(hookLazy, true), t.tsUndefinedKeyword()]) });
        // (made once, untracked: a first read inside a computed or an effect does not subscribe it to what made the value)
        const made = t.callExpression(t.identifier(cls.api('untracked')), [t.arrowFunctionExpression([], item.init)]);
        const make = t.arrowFunctionExpression([], t.assignmentExpression('??=', t.identifier(store), made));
        make.returnType = t.tsTypeAnnotation(t.cloneNode(hookLazy, true));
        cls.member(ORDER.field, item.name, make, { access: 'private' });
        cls.lazyRefs.add(item.name);
        return;
      }
      cls.member(ORDER.field, item.name, item.init ?? null, { access: 'private', readonly: false, type: type ? (item.init && !t.isIdentifier(item.init, { name: 'undefined' }) ? type : t.tsUnionType([type, t.tsUndefinedKeyword()])) : null });
      return;
    }
    case 'derived': {
      const isReactive = item.names.some(reactive);
      // useMotionTemplate`…${x}…`: motion's transformValue over the motion values it interpolates (see motionTemplate)
      const template = t.isIdentifier(item.id) && item.init ? motionTemplate(item.init, ir) : null;
      if (template && t.isIdentifier(item.id)) {
        declareMotionTemplate(item.id.name, template, item.init?.loc?.start.line, cls);
        return;
      }
      if (!t.isIdentifier(item.id)) {
        // `const { a, b } = …`: each name picks from one source, through the same pattern as a parameter
        const pattern = item.id;
        if (!t.isObjectPattern(pattern) && !t.isArrayPattern(pattern)) {
          cls.warn('angular-derived', `"${item.names.join(', ')}" is declared through a ${pattern.type}, which has no class member form: not converted.`, 'error', pattern.loc?.start.line);
          return;
        }
        // a plain read (`const { speed } = fan`) picked by plain names: each name reads its member of it directly
        const picks = t.isObjectPattern(pattern) || cls.isList(pattern) ? directPicks(pattern, item.init, ir.refs) : null;
        if (picks) {
          for (const [name, pick] of picks) {
            const member = cls.has(name) ? cls.alloc.alloc(`${name}Value`) : name;
            cls.alloc.reserve(member);
            cls.access.set(name, { kind: isReactive ? 'signal' : 'field', member });
            cls.member(ORDER.derived, member, isReactive ? t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], pick)]) : pick);
          }
          return;
        }
        const source = cls.alloc.alloc(`${item.names[0] ?? 'value'}Source`);
        cls.alloc.reserve(source);
        cls.member(ORDER.derived, source, isReactive ? t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], item.init)]) : item.init);
        const sourceRead = isReactive ? t.callExpression(cls.ref(source), []) : cls.ref(source);
        for (const name of item.names) {
          const pick = t.callExpression(t.arrowFunctionExpression([t.cloneNode(pattern, true)], t.identifier(name)), [t.cloneNode(sourceRead, true)]);
          // a name an input already holds (the props object destructured again in the body): a member of its own
          const member = cls.has(name) ? cls.alloc.alloc(`${name}Value`) : name;
          cls.alloc.reserve(member);
          cls.access.set(name, { kind: isReactive ? 'signal' : 'field', member });
          cls.member(ORDER.derived, member, isReactive ? t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], pick)]) : pick, { raw: false });
        }
        return;
      }
      const name = item.id.name;
      cls.access.set(name, { kind: isReactive ? 'signal' : 'field', member: name });
      // (`const look: Look = useMemo(…)`: the annotation is the value's type)
      const annotated = t.isTSTypeAnnotation(item.id.typeAnnotation) ? item.id.typeAnnotation.typeAnnotation : null;
      const type = cls.type(item.type ?? annotated);
      if (isReactive) {
        const call = t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], conditionAliasesInlined(item.init, ir))]);
        if (type) call.typeParameters = t.tsTypeParameterInstantiation([type]);
        cls.member(ORDER.derived, name, call);
      } else cls.member(ORDER.derived, name, item.init, { type });
      return;
    }
    case 'block': {
      const isReactive = reactive(item.name);
      cls.access.set(item.name, { kind: isReactive ? 'signal' : 'field', member: item.name });
      const fn = t.arrowFunctionExpression([], t.blockStatement(item.returns ? item.statements : [...item.statements, t.returnStatement(t.identifier(item.name))]));
      // (`useMemo((): Partial<Props> => { … })`: the type React's code gave the value, which its returns are checked by)
      // (a `let` assigned in branches is typed by its own declaration inside the block)
      const type = item.returns ? cls.type(item.type) : null;
      if (type) fn.returnType = t.tsTypeAnnotation(type);
      cls.member(ORDER.derived, item.name, isReactive ? t.callExpression(t.identifier(cls.api('computed')), [fn]) : t.callExpression(t.parenthesizedExpression(fn), []), { skip: item.name });
      return;
    }
    case 'function': {
      cls.access.set(item.name, { kind: 'field', member: item.name });
      const node = item.node;
      let fn: t.Expression = node as t.Expression;
      if (t.isFunctionDeclaration(node)) {
        const arrow = t.arrowFunctionExpression(node.params, node.body, node.async);
        arrow.returnType = node.returnType ?? null;
        arrow.typeParameters = (node.typeParameters as t.TSTypeParameterDeclaration | null | undefined) ?? null;
        fn = arrow;
      }
      // (a value typed by its declaration, `const onKeys: KeyHandler = (e) => …`, keeps the type: it types `e`)
      cls.member(ORDER.function, item.name, fn, item.type ? { type: cls.type(item.type) } : {});
      return;
    }
    case 'id': {
      cls.access.set(item.name, { kind: 'field', member: item.name });
      cls.member(ORDER.field, item.name, t.templateLiteral([t.templateElement({ raw: 'ng-', cooked: 'ng-' }), t.templateElement({ raw: '', cooked: '' }, true)], [t.updateExpression('++', t.identifier('nextId'))]), { raw: false });
      cls.uses.add('__nextId');
      return;
    }
    case 'hook': {
      if (item.source === 'motion') {
        if (item.hook === 'useReducedMotion' && item.id && t.isIdentifier(item.id)) {
          cls.warn('motion-hook', 'useReducedMotion reads the media query once, at setup.', 'info');
          cls.access.set(item.id.name, { kind: 'field', member: item.id.name });
          cls.member(ORDER.field, item.id.name, t.memberExpression(t.callExpression(t.memberExpression(t.identifier('window'), t.identifier('matchMedia')), [t.stringLiteral('(prefers-reduced-motion: reduce)')]), t.identifier('matches')), { raw: false });
          return;
        }
        // the DOM hooks (useInView, useScroll): members, and an effect the constructor starts (see motion-hooks.ts)
        const plan = cls.self ? motionHookPlan(item.hook, item.call, item.id) : null;
        if (typeof plan === 'string') {
          cls.warn('motion-hook', `${item.hook} (Framer Motion) is not converted: ${plan}.`, 'error', item.call.loc?.start.line);
          for (const name of item.id ? patternNames(item.id) : []) {
            cls.access.set(name, { kind: 'field', member: name });
            cls.member(ORDER.field, name, t.identifier('undefined'), { raw: false, type: t.tsUnknownKeyword() });
          }
          return;
        }
        if (plan?.hook === 'useVelocity' && readsAny(item.call, ir, cls.lazy)) {
          cls.warn('motion-hook', `useVelocity (Framer Motion) is not converted: its value is made from inputs, in ngOnInit, after the class's fields.`, 'error', item.call.loc?.start.line);
          cls.access.set(plan.name, { kind: 'field', member: plan.name });
          cls.member(ORDER.field, plan.name, t.identifier('undefined'), { raw: false, type: t.tsUnknownKeyword() });
          return;
        }
        if (plan) {
          HOOK_PLANS.set(item, plan);
          for (const m of hookMembers(plan, hookScope(ir, cls))) {
            cls.alloc.reserve(m.name);
            if (m.query) {
              // an element query the template names `#name` (`ref={scope}`)
              cls.access.set(m.name, { kind: 'viewChild', member: m.name, templateRef: m.name });
              cls.member(ORDER.query, m.name, m.value, { access: 'private', raw: false });
              continue;
            }
            cls.access.set(m.name, { kind: m.signal ? 'signal' : 'field', member: m.name });
            // (a member written with its type is the hook's own state, which only the class reads)
            if (m.type) cls.member(ORDER.field, m.name, m.value, { raw: false, type: m.type, access: 'private' });
            else cls.member(ORDER.field, m.name, m.value, { raw: false });
          }
          return;
        }
        // useMotionTemplate`…`, which the IR holds as a hook given its template literal
        if (item.hook === 'useMotionTemplate' && item.id && t.isIdentifier(item.id)) {
          const [quasi] = item.call.arguments;
          const template = item.call.arguments.length === 1 && quasi && t.isExpression(quasi) ? motionTemplate(quasi, ir, true) : null;
          declareMotionTemplate(item.id.name, template ?? 'its template is not one template literal', item.call.loc?.start.line, cls);
          return;
        }
        // the value hooks are `motion`'s functions (`useMotionValue(0)` → `motionValue(0)`), called once as React's
        // hooks keep one value for the component's life
        const mapped = item.hook === 'useTransform' && item.call.arguments.length >= 3 ? 'mapValue' : MOTION_VALUE_HOOKS[item.hook];
        if (!mapped || !item.id || !t.isIdentifier(item.id)) {
          cls.warn('motion-hook', `${item.hook} (Framer Motion) has no counterpart in motion for Angular; it is not converted.`, 'error');
          for (const name of item.id ? patternNames(item.id) : []) {
            cls.access.set(name, { kind: 'field', member: name });
            cls.member(ORDER.field, name, t.identifier('undefined'), { raw: false, type: t.tsUnknownKeyword() });
          }
          return;
        }
        // `useTransform(x, (v) => …)`: a transform of one value, `transformValue(() => fn(x.get()))`; an array of
        // values there has no counterpart written here
        const args = item.call.arguments.filter((a): a is t.Expression => t.isExpression(a));
        const [source, fn] = args;
        const single = item.hook === 'useTransform' && args.length === 2 && source && fn && (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn));
        if (single && t.isArrayExpression(source)) {
          cls.warn('motion-hook', 'useTransform over an array of motion values is not converted for Angular.', 'error', item.call.loc?.start.line);
          cls.access.set(item.id.name, { kind: 'field', member: item.id.name });
          cls.member(ORDER.field, item.id.name, t.identifier('undefined'), { raw: false, type: t.tsUnknownKeyword() });
          return;
        }
        // Framer's useTransform and useSpring read their arguments again on every render (new ranges, a new source, a
        // new spring config take effect at once); motion's functions read them when the value is made (a transform
        // function, when its source next changes). useMotionValue reads its initial value once in both.
        // A mapping over ranges is made exact: a motion value set by an effect that reads the ranges (a change runs it
        // again with the new ones, as React's next render does) and follows the source until it runs again.
        const live = item.hook === 'useTransform' && mapped === 'mapValue' && source && !t.isArrayExpression(source) && args.length >= 3 && args.length <= 4 && reactiveReads(item.call, ir).length > 0;
        if (item.hook !== 'useMotionValue' && !live) {
          const names = reactiveReads(item.call, ir);
          if (names.length) {
            cls.warn('hook-args-once', `${item.hook}() is given ${names.map((n) => `"${n}"`).join(', ')}, which change${names.length === 1 ? 's' : ''} over the component's life; React's hook reads ${names.length === 1 ? 'it' : 'them'} again on every render, motion's ${single ? 'transformValue' : mapped}() reads ${names.length === 1 ? 'it' : 'them'} when the value is made${single ? ' and when its source changes' : ''}, so a later change does not reach the value as it does in React.`, 'warning', item.call.loc?.start.line);
          }
        }
        // the arguments are the class's code; the function called is motion's, even beside a member of its name
        // (`const motionValue = useMotionValue(0)`)
        const code = (e: t.Expression): t.Expression => cls.types(cls.rewrite(cloneLinked(e, ir.refs)));
        const transform = (): t.Expression => {
          const latest = t.callExpression(t.memberExpression(code(source ?? t.identifier('undefined')), t.identifier('get')), []);
          const written = fn ? code(fn) : null;
          // `(pos) => body`: the parameter takes the latest value, the body is the transform's
          if (t.isArrowFunctionExpression(written) && written.params.length === 1 && t.isIdentifier(written.params[0])) {
            const param = t.identifier(written.params[0].name);
            const body = t.isBlockStatement(written.body) ? written.body.body : [t.returnStatement(written.body)];
            return t.arrowFunctionExpression([], t.blockStatement([t.variableDeclaration('const', [t.variableDeclarator(param, latest)]), ...body]));
          }
          return t.arrowFunctionExpression([], t.callExpression(written ?? t.identifier('undefined'), [latest]));
        };
        // `transform(inputRange, outputRange, options)` is motion's mapping function, the one mapValue applies
        const mapping = (): t.Expression => t.callExpression(t.identifier('transform'), args.slice(1).map(code));
        const latestOf = (e: t.Expression): t.Expression => t.callExpression(t.memberExpression(e, t.identifier('get')), []);
        const call = single
          ? t.callExpression(t.identifier('transformValue'), [transform()])
          : live && source
            ? t.callExpression(t.identifier('motionValue'), [t.callExpression(mapping(), [latestOf(code(source))])])
            : t.callExpression(t.identifier(mapped), args.map(code));
        if (live && source) {
          // effect((onCleanup) => { const map = transform(…); const source = …; this.v.set(map(source.get()));
          // onCleanup(source.on('change', (latest) => this.v.set(map(latest)))); })
          const member = item.id.name;
          const self = (): t.Expression => t.memberExpression(t.thisExpression(), t.identifier(member));
          const setTo = (value: t.Expression): t.Expression => t.callExpression(t.memberExpression(self(), t.identifier('set')), [value]);
          const map = t.identifier('map');
          const from = t.identifier('source');
          const latest = t.identifier('latest');
          const body = t.blockStatement([
            t.variableDeclaration('const', [t.variableDeclarator(map, mapping())]),
            t.variableDeclaration('const', [t.variableDeclarator(from, code(source))]),
            t.expressionStatement(setTo(t.callExpression(map, [latestOf(from)]))),
            t.expressionStatement(t.callExpression(t.identifier('onCleanup'), [t.callExpression(t.memberExpression(from, t.identifier('on')), [t.stringLiteral('change'), t.arrowFunctionExpression([latest], setTo(t.callExpression(map, [latest])))])])),
          ]);
          cls.ctor.push(t.expressionStatement(t.callExpression(t.identifier(cls.api('effect')), [t.arrowFunctionExpression([t.identifier('onCleanup')], body)])));
          cls.motionImports.add('motionValue');
          cls.motionImports.add('transform');
        }
        // `useSpring(0)` is Framer's MotionValue<number>; motion's springValue infers its value type from a literal as
        // that literal (MotionValue<0>), which no other number can be set to: the literal's own type is written out
        const first = source ? unwrap(source) : null;
        if (mapped === 'springValue' && (t.isNumericLiteral(first) || (t.isUnaryExpression(first, { operator: '-' }) && t.isNumericLiteral(first.argument)) || t.isStringLiteral(first))) {
          call.typeParameters = t.tsTypeParameterInstantiation([t.isStringLiteral(first) ? t.tsStringKeyword() : t.tsNumberKeyword()]);
        }
        if (!live) cls.motionImports.add(single ? 'transformValue' : mapped);
        cls.access.set(item.id.name, { kind: 'field', member: item.id.name });
        // React makes the value at the first render, once the props are there; a class field runs before Angular sets
        // any input. A value made from inputs (or from such a value) is made in ngOnInit instead, when only other
        // motion values read it while the class is built (a motion element's props member that reads it, `style={{
        // opacity }}`, is set in ngOnInit after it: see motionValue)
        const name = item.id.name;
        const fromInputs = cls.self && (readsInputs(item.call, ir) || readsAny(item.call, ir, cls.lazy));
        if (fromInputs && !readAtSetup(name, ir, (reader) => reader.kind === 'hook' && reader.source === 'motion' && !!MOTION_VALUE_HOOKS[reader.hook])) {
          // the type TypeScript gave it (motion's MotionValue<T>, written as `motion` exports it)
          const inferred = cls.type(cls.infer(name));
          const params = t.isTSImportType(inferred) && t.isIdentifier(inferred.qualifier, { name: 'MotionValue' }) ? inferred.typeParameters : t.isTSTypeReference(inferred) && t.isIdentifier(inferred.typeName, { name: 'MotionValue' }) ? inferred.typeParameters : undefined;
          if (params) {
            cls.typeImports.push({ source: 'motion', name: 'MotionValue' });
            cls.lazyMember(name, t.tsTypeReference(t.identifier('MotionValue'), params), call, { access: 'protected', written: true });
            return;
          }
        }
        cls.member(ORDER.field, name, call, { raw: false });
        return;
      }
      // a hook called for its effects runs in the constructor (see constructorItems)
      if (!item.id) return;
      const holder = t.isIdentifier(item.id) ? item.id.name : cls.alloc.alloc(item.hook.replace(/^use/, '').replace(/^./, (c) => c.toLowerCase()) || 'hook');
      cls.alloc.reserve(holder);
      cls.member(ORDER.field, holder, item.call, { access: 'private' });
      if (t.isIdentifier(item.id)) cls.access.set(item.id.name, reactive(item.id.name) ? { kind: 'signal', member: holder } : { kind: 'holder', member: holder, key: null });
      else if (cls.self && (t.isObjectPattern(item.id) || t.isArrayPattern(item.id))) {
        // `const [active, setActive] = useThing()`: each name a member, as React named it (a computed signal when the
        // hook returns it reactive, else the value itself), instead of `thing[0]` and `thing[1]` in the code
        const picks: [string, string][] = [];
        if (t.isObjectPattern(item.id)) {
          for (const p of item.id.properties) {
            if (!t.isObjectProperty(p) || !t.isIdentifier(p.key)) continue;
            if (t.isIdentifier(p.value)) picks.push([p.value.name, p.key.name]);
            // a name with a default is read through the hook's result, as before
            else if (t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left)) cls.access.set(p.value.left.name, { kind: 'holder', member: holder, key: p.key.name });
          }
        } else item.id.elements.forEach((el, i) => el && t.isIdentifier(el) && picks.push([el.name, String(i)]));
        for (const [local, key] of picks) {
          const read = /^\d+$/.test(key) ? t.memberExpression(cls.ref(holder), t.numericLiteral(Number(key)), true) : t.memberExpression(cls.ref(holder), t.identifier(key));
          cls.alloc.reserve(local);
          if (reactive(local)) {
            cls.access.set(local, { kind: 'signal', member: local });
            cls.member(ORDER.field, local, t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], read)]), { raw: false });
          } else {
            cls.access.set(local, { kind: 'field', member: local });
            cls.member(ORDER.field, local, read, { raw: false });
          }
        }
      } else if (t.isObjectPattern(item.id)) {
        for (const p of item.id.properties) {
          if (!t.isObjectProperty(p) || !t.isIdentifier(p.key)) continue;
          const local = t.isIdentifier(p.value) ? p.value.name : t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left) ? p.value.left.name : null;
          if (local) cls.access.set(local, { kind: 'holder', member: holder, key: p.key.name });
        }
      } else if (t.isArrayPattern(item.id)) {
        item.id.elements.forEach((el, i) => {
          if (t.isIdentifier(el)) cls.access.set(el.name, { kind: 'holder', member: holder, key: String(i) });
        });
      }
      return;
    }
    case 'context': {
      // the provider's signal (or the token's default): read by calling it, so templates and computed values follow it.
      // A component that provides the same context reads its parent's, as React's does
      const token = t.identifier(item.context);
      const provides = 'provides' in ir && (ir as ComponentIR).provides.some((p) => p.context.decl === contextOfRead(item)?.decl);
      const args: t.Expression[] = provides ? [token, t.objectExpression([t.objectProperty(t.identifier('skipSelf'), t.booleanLiteral(true))])] : [token];
      cls.alloc.reserve(item.name);
      cls.access.set(item.name, { kind: 'signal', member: item.name });
      const read = t.callExpression(t.identifier(cls.api('inject')), args);
      // what is read after the test that a provider is there is there: typed as React's types see it then
      const type = item.guarded ? cls.type(cls.infer(item.name)) : null;
      const held = t.isTSUnionType(type) ? type.types.filter((x) => !t.isTSNullKeyword(x) && !t.isTSUndefinedKeyword(x)) : [];
      const there = t.isTSUnionType(type) && held.length && held.length < type.types.length ? t.tsTypeReference(t.identifier('Signal'), t.tsTypeParameterInstantiation([held.length > 1 ? t.tsUnionType(held) : held[0]!])) : null;
      if (there) {
        cls.typeImports.push({ source: '@angular/core', name: 'Signal' });
        cls.narrowed.add(item.name);
      }
      cls.member(ORDER.inject, item.name, there ? t.tsAsExpression(read, there) : read, { raw: false });
      return;
    }
    default:
      return;
  }
}

/** The component's refs put on child components: ref name to the child's tag. */
function componentRefs(comp: ComponentIR): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (n: TNode): void => {
    if (n.type === 'element') {
      for (const a of n.attrs) {
        const e = a.kind === 'ref' ? unwrap(a.expr) : null;
        const name = e && t.isIdentifier(e) ? comp.refs.get(e) : undefined;
        if (n.component && name && comp.bindings.get(name)?.kind === 'ref') out.set(name, n.tag);
        if (a.kind === 'slotProp') a.children.forEach(visit);
      }
    }
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(visit);
  };
  visit(comp.template);
  return out;
}

/**
 * The handle a parent reaches: an element ref handed over becomes the public `el` query (see declareItem); a handle that
 * is not an object literal is a private field (a computed signal when it reads reactive values) and each member a public
 * getter of the current handle's.
 */
function declareHandles(comp: ComponentIR, cls: AngularScope, ctx: WebContext): void {
  for (const item of comp.items) {
    if (item.kind === 'forward') {
      const b = comp.bindings.get(item.ref);
      if (b?.refKind !== 'dom') cls.warn('imperative-handle', `The handle is ${item.ref}.current, which is not an element ref the template fills: not exposed.`, 'error');
      continue;
    }
    if (item.kind !== 'handle') continue;
    const members = handleMembers(item, comp, ctx);
    if (!members) {
      cls.warn('imperative-handle', 'useImperativeHandle builds its handle from something whose members are not visible (a hook result, a parameter): give the handle a type (`useImperativeHandle<Handle>`, `forwardRef<Handle, Props>`) or an object literal.', 'error');
      continue;
    }
    const reactive = readsReactive(item.value, comp);
    const field = cls.alloc.alloc('handle');
    cls.alloc.reserve(field);
    const value = handleValue(item.value);
    const type = cls.type(handleType(item, comp));
    const computedCall = t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], value)]);
    if (type) computedCall.typeParameters = t.tsTypeParameterInstantiation([type]);
    cls.member(ORDER.derived, field, reactive ? computedCall : value, { access: 'private', type: reactive ? null : type });
    const current = reactive ? t.callExpression(cls.ref(field), []) : cls.ref(field);
    for (const m of members) {
      if (!/^[A-Za-z_$][\w$]*$/.test(m.name) || cls.has(m.name) || [...cls.access.values()].some((a) => a.member === m.name)) {
        cls.warn('imperative-handle', `The handle member ${m.name} is not converted: the name is taken by a prop or a value of the component.`, 'error');
        continue;
      }
      const read = t.memberExpression(t.cloneNode(current, true), t.identifier(m.name));
      // a member only some forms of an untyped handle have: read where the current one has it
      const body: t.Statement[] = m.always || type ? [t.returnStatement(read)] : [t.variableDeclaration('const', [t.variableDeclarator(t.identifier('handle'), t.cloneNode(current, true))]), t.returnStatement(t.conditionalExpression(t.binaryExpression('in', t.stringLiteral(m.name), t.identifier('handle')), t.memberExpression(t.identifier('handle'), t.identifier(m.name)), t.identifier('undefined')))];
      const getter = t.classMethod('get', t.identifier(m.name), [], t.blockStatement(body));
      getter.accessibility = 'public';
      cls.members.push({ node: getter, order: ORDER.expose, raw: false });
    }
  }
}

/**
 * A forwarded ref this component passes on to the handles of the child components it puts it on (passed-handle.ts):
 * the plan and one template variable per target, when every target is a class of this conversion and no member name
 * is taken. Null otherwise (the ref stays the `forward-ref` warning where it is printed).
 */
function planPassedHandle(comp: ComponentIR, cls: AngularScope, mod: ModuleIR, ctx: WebContext, deps: TemplateDeps): AngularScope['passed'] {
  const plan = passedHandle(comp, childOfAnyIn(mod, ctx), ctx);
  if (!plan || !plan.targets.every((n) => deps.components.has(n.tag) && !deps.inline.has(n.tag))) return null;
  if (plan.names.some((name) => cls.alloc.has(name) || cls.has(name) || [...cls.access.values()].some((a) => a.member === name))) return null;
  for (const name of plan.names) cls.alloc.reserve(name);
  const refs = new Map<ElementNode, string>();
  for (const n of plan.targets) {
    const ref = cls.alloc.alloc(memberName(n.tag));
    cls.alloc.reserve(ref);
    refs.set(n, ref);
  }
  return { plan, refs, printed: new Set() };
}

/**
 * The members a passed-on handle adds (see planPassedHandle), once the template printed every target: a query per
 * target (`viewChild('stage', { read: TurnStage })`) and a public getter per member, reading it from the target
 * rendered now. A target that was not printed as planned leaves the warning in place of the members.
 */
function declarePassedHandle(cls: AngularScope): void {
  const passed = cls.passed;
  if (!passed) return;
  const { plan, refs, printed } = passed;
  if (!plan.targets.every((n) => printed.has(n))) {
    cls.warn('forward-ref', `The ref is forwarded to ${plan.targets.map((n) => `<${n.tag}>`).join(', ')}, which the template does not print as planned: not converted (an Angular parent reaches this component's own query only).`);
    return;
  }
  for (const n of plan.targets) {
    const ref = refs.get(n);
    if (!ref) continue;
    const query = t.callExpression(t.identifier(cls.api('viewChild')), [t.stringLiteral(ref), t.objectExpression([t.objectProperty(t.identifier('read'), t.identifier(n.tag))])]);
    cls.member(ORDER.query, ref, query, { access: 'private', raw: false });
  }
  const tags = [...new Set(plan.targets.map((n) => `<${n.tag}>`))];
  for (const name of plan.names) {
    const body: t.Statement[] = [];
    plan.targets.forEach((n, i) => {
      const ref = refs.get(n);
      if (!ref) return;
      const read = t.callExpression(t.memberExpression(t.thisExpression(), t.identifier(ref)), []);
      if (!plan.members.get(n)?.has(name)) {
        // this target's handle has no such member: React's ref.current reads undefined
        body.push(t.ifStatement(read, t.returnStatement(t.identifier('undefined'))));
        return;
      }
      const local = t.identifier(`target${plan.targets.length > 1 ? i + 1 : ''}`);
      body.push(t.variableDeclaration('const', [t.variableDeclarator(local, read)]));
      body.push(t.ifStatement(t.cloneNode(local), t.returnStatement(t.memberExpression(t.cloneNode(local), t.identifier(name)))));
    });
    // rendered while this component is (see exclusiveTargets): reached only before its view exists or after it is gone
    body.push(t.throwStatement(t.newExpression(t.identifier('Error'), [t.stringLiteral(`${name}: ${tags.join(' or ')} is not rendered`)])));
    const getter = t.classMethod('get', t.identifier(name), [], t.blockStatement(body));
    getter.accessibility = 'public';
    cls.members.push({ node: getter, order: ORDER.expose, raw: false });
  }
}

/**
 * The component's providers: each context its markup provided, as a public computed signal of the value and a
 * provider whose factory hands that signal over (`inject(Component)` is the component the child sits in).
 */
function declareProviders(comp: ComponentIR, cls: AngularScope, ctx: WebContext): t.ObjectExpression[] {
  return comp.provides.map((p) => {
    // React typed the value's callbacks from the provider's value type, which a class field does not have
    if (ctx.oracle) annotateIn(p.value, ctx.sourceFile, ctx.oracle);
    const base = `${p.context.local.charAt(0).toLowerCase()}${p.context.local.slice(1)}`;
    const field = cls.alloc.alloc(`${base}Value`);
    cls.alloc.reserve(field);
    let value = p.value;
    if (p.when) {
      // provided only while the conditions hold (`{spin ? art : <Fan.Provider value={STILL}>{art}</Fan.Provider>}`):
      // otherwise the value from above, the token as the parent's injector resolves it (a provider up the tree, or the
      // token's default)
      const above = cls.alloc.alloc(`${base}Above`);
      cls.alloc.reserve(above);
      const read = t.callExpression(t.identifier(cls.api('inject')), [t.identifier(p.context.local), t.objectExpression([t.objectProperty(t.identifier('skipSelf'), t.booleanLiteral(true))])]);
      cls.member(ORDER.inject, above, read, { access: 'private', raw: false });
      value = t.conditionalExpression(p.when, p.value, t.callExpression(t.memberExpression(t.thisExpression(), t.identifier(above)), []));
    }
    cls.member(ORDER.derived, field, t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], value)]), { access: 'public' });
    const factory = t.arrowFunctionExpression([], t.memberExpression(t.callExpression(t.identifier(cls.api('inject')), [t.identifier(comp.name)]), t.identifier(field)));
    return t.objectExpression([t.objectProperty(t.identifier('provide'), t.identifier(p.context.local)), t.objectProperty(t.identifier('useFactory'), factory)]);
  });
}

/** The calls of custom hooks whose result comes from a context (see callsReadingContexts), found before a file is written. */
const FROM_ABOVE = new WeakSet<ScriptItem>();

/**
 * A hook's test that a provider is there (`if (!ctx) throw …`), asked while the component that calls it is built. Angular
 * builds everything a template holds before it sets the first input, so what a provider above gives may not be read yet:
 * each part of the test that reads a context is decided by whether one is provided, and only the default the context has
 * without a provider is read: `if (!hasProvider(Tabs, ctx) && !ctx()) throw …`. `denied`: the part stands under a `!`, so
 * a provider makes it true instead of false.
 */
function askedAtSetup(test: t.Expression, ir: FunctionIR, cls: AngularScope, denied = false): t.Expression {
  const x = unwrap(test);
  if (t.isLogicalExpression(x) && x.operator !== '??') return t.logicalExpression(x.operator, askedAtSetup(x.left, ir, cls, denied), askedAtSetup(x.right, ir, cls, denied));
  if (t.isUnaryExpression(x, { operator: '!' }) && t.isLogicalExpression(unwrap(x.argument))) return t.unaryExpression('!', askedAtSetup(x.argument, ir, cls, !denied));
  const read = ir.items.filter((i): i is Extract<ScriptItem, { kind: 'context' }> => i.kind === 'context' && readsAny(x, ir, new Set([i.name])));
  let asked = cls.rewrite(test);
  for (const i of read.reverse()) {
    cls.uses.add('__hasProvider');
    const there = t.callExpression(t.identifier('hasProvider'), [t.identifier(i.context), cls.ref(i.name)]);
    asked = denied ? t.logicalExpression('||', there, asked) : t.logicalExpression('&&', t.unaryExpression('!', there), asked);
  }
  return asked;
}

/** Framer's value hooks, whose value is a motion value (`.get()` reads it, a motion style binds it); useScroll's are too. */
const MOTION_VALUE_HOOK = /^use(MotionValue|Spring|Transform|MotionTemplate|Velocity|Time|Scroll)$/;

/**
 * `useMotionTemplate\`…${x}…\``: Framer rebuilds the string whenever a motion value it interpolates changes, which is
 * motion's `transformValue(() => \`…${x.get()}…\`)` (it tracks the values read). The template, as React code still to be
 * rewritten; a reason when an interpolation is neither a motion value of the component nor a constant (React re-reads
 * such a value each render, a transform only when a motion value changes); null for any other value. `hook`: the hook
 * item's template (the IR's `useMotionTemplate` hook, its template literal the one argument).
 */
function motionTemplate(init: t.Expression, ir: FunctionIR, hook = false): t.TemplateLiteral | string | null {
  const quasi = hook ? (t.isTemplateLiteral(init) ? init : null) : t.isTaggedTemplateExpression(init) && t.isIdentifier(init.tag, { name: 'useMotionTemplate' }) && !ir.bindings.has('useMotionTemplate') ? init.quasi : null;
  if (!quasi) return null;
  const parts: t.Expression[] = [];
  for (const e of quasi.expressions) {
    if (!t.isExpression(e)) return 'an interpolation is not an expression';
    const name = t.isIdentifier(e) ? (ir.refs.get(e) ?? e.name) : null;
    const b = name ? ir.bindings.get(name) : undefined;
    if (b?.kind === 'hook' && b.fromHook && MOTION_VALUE_HOOK.test(b.fromHook)) parts.push(t.callExpression(t.memberExpression(e, t.identifier('get')), []));
    else if (isConstant(e)) parts.push(e);
    else return `${generate(e).code} is interpolated, which is not a motion value (React reads it again each render, a transform only when a motion value changes)`;
  }
  return t.templateLiteral(quasi.quasis, parts);
}

/** A useMotionTemplate value as a member: the transform, or its error and an `undefined` member. */
function declareMotionTemplate(name: string, template: t.TemplateLiteral | string, line: number | undefined, cls: AngularScope): void {
  cls.access.set(name, { kind: 'field', member: name });
  if (typeof template === 'string') {
    cls.warn('motion-hook', `useMotionTemplate (Framer Motion) is not converted: ${template}.`, 'error', line);
    cls.member(ORDER.field, name, t.identifier('undefined'), { raw: false, type: t.tsUnknownKeyword() });
    return;
  }
  cls.motionImports.add('transformValue');
  cls.motionTemplates.add(name);
  cls.member(ORDER.derived, name, t.callExpression(t.identifier('transformValue'), [t.arrowFunctionExpression([], template)]));
}

/** The Framer DOM hooks declareItem converted, with what constructorItems starts for each. */
const HOOK_PLANS = new WeakMap<ScriptItem, MotionHookPlan>();

/** What motion-hooks.ts writes through: the class's own reads, members and imports. */
function hookScope(ir: FunctionIR, cls: AngularScope): HookScope {
  return {
    rewrite: (e) => cls.types(cls.rewrite(cloneLinked(e, ir.refs))),
    member: (name) => cls.ref(name),
    api: (name) => cls.api(name),
    motion: (name) => {
      cls.motionImports.add(name);
    },
    motionType: (name) => {
      cls.typeImports.push({ source: 'motion', name });
    },
    alloc: (base) => {
      const name = cls.alloc.alloc(base);
      cls.alloc.reserve(name);
      return name;
    },
  };
}

/** Constructor code: effects, render statements, the imperative handle (run after every member is declared). */
function constructorItems(ir: FunctionIR, cls: AngularScope): void {
  for (const item of ir.items) {
    if (item.kind === 'statement') {
      // a statement that gives a prop a new value (`if (Array.isArray(children)) children = children.join('')`): an
      // input is read-only, and the template reads the input, not the value React's render went on with
      const written = propsWritten(item.node, ir);
      if (written.length) {
        cls.warn('angular-prop-write', `The render body assigns to the prop${written.length > 1 ? 's' : ''} ${written.join(', ')}: an Angular input is read-only and the template would read the value as passed, not as changed; not converted.`, 'error', item.node.loc?.start.line);
        continue;
      }
      // (lowering already said it runs once, at setup: here the constructor, or ngOnInit when it reads an input, which
      // holds no value before Angular sets the inputs; init statements are rewritten where ngOnInit is written)
      if (cls.self && readsInputs(item.node, ir)) cls.init.push(item.node);
      else if (item.guard && t.isIfStatement(item.node)) cls.ctor.push(cls.types(t.ifStatement(askedAtSetup(item.node.test, ir, cls), cls.rewrite(item.node.consequent))));
      // (a hook has no ngOnInit: an effect runs first when the inputs of the component that called it are set)
      else if (!cls.self && readsInputs(item.node, ir, new Set(), true)) {
        const once = t.callExpression(t.identifier(cls.api('untracked')), [t.arrowFunctionExpression([], t.blockStatement([cls.types(cls.rewrite(item.node))]))]);
        cls.ctor.push(t.expressionStatement(t.callExpression(t.identifier(cls.api('effect')), [t.arrowFunctionExpression([], once)])));
      } else cls.ctor.push(cls.types(cls.rewrite(item.node)));
    } else if (item.kind === 'effect') cls.ctor.push(...effect(item, ir, cls).map((s) => cls.types(s)));
    else if (item.kind === 'hook' && HOOK_PLANS.has(item)) {
      const plan = HOOK_PLANS.get(item);
      if (plan) cls.ctor.push(...hookEffects(plan, hookScope(ir, cls)));
    }
    else if (item.kind === 'hook' && !item.id && item.source === 'local') {
      const st = cls.types(cls.rewrite(t.expressionStatement(item.call)));
      if (cls.self && liveObjects(st)) cls.uses.add('__live');
      cls.ctor.push(st);
    }
    else if (item.kind === 'expose') {
      for (const p of item.object.properties) {
        const name = (t.isObjectMethod(p) || t.isObjectProperty(p)) && t.isIdentifier(p.key) ? p.key.name : null;
        const value = t.isObjectMethod(p) ? t.arrowFunctionExpression(p.params, p.body, p.async) : t.isObjectProperty(p) && t.isExpression(p.value) ? p.value : null;
        if (!name || !value) {
          cls.warn('imperative-handle', 'A computed or spread member of useImperativeHandle is not converted.', 'error');
          continue;
        }
        const taken = cls.has(name) || [...cls.access.values()].some((a) => a.member === name);
        const member = taken ? cls.alloc.alloc(`${name}Handle`) : name;
        cls.alloc.reserve(member);
        if (taken) cls.warn('imperative-handle', `The handle member ${name} is public as ${member}: the name is taken by a prop or state.`);
        const exposed = cls.types(cls.rewrite(value));
        if (cls.self) snapshotIn(exposed, cls.signals(), cls.queries());
        plainEventParams(exposed);
        cls.member(ORDER.expose, member, exposed, { access: 'public', raw: false });
      }
    }
  }
}

/** `return cleanup` in a React effect: registered as it is when it is a function, else only when there is one. */
function registerCleanup(value: t.Expression, name: (base: string) => string, register: (fn: t.Expression) => t.Expression): t.Statement[] {
  if (t.isArrowFunctionExpression(value) || t.isFunctionExpression(value)) return [t.expressionStatement(register(value))];
  const cleanup = name('cleanup');
  return [
    t.variableDeclaration('const', [t.variableDeclarator(t.identifier(cleanup), value)]),
    // `typeof`, not truthiness: a call React returned for its effect alone (`return audio.pause()`) is void
    t.ifStatement(t.binaryExpression('===', t.unaryExpression('typeof', t.identifier(cleanup)), t.stringLiteral('function')), t.expressionStatement(register(t.identifier(cleanup)))),
  ];
}

function effect(item: Extract<ScriptItem, { kind: 'effect' }>, ir: FunctionIR, cls: AngularScope): t.Statement[] {
  let body: t.BlockStatement;
  if (item.core && 'template' in ir) {
    const core = buildCore(ir as ComponentIR, item, item.core, (name) => cls.infer(name));
    cls.cores.push(core.statements);
    body = core.call(
      'angular',
      (name) => cls.read(name),
      t.tsNonNullExpression(cls.read(item.core.elementRef)),
      (name) => {
        const a = cls.access.get(name);
        return a?.kind === 'viewChild' ? cls.box(a.member) : cls.ref(a?.member ?? name);
      },
      (name) => {
        const signal = cls.ref(cls.access.get(name)?.member ?? name);
        // the parameter never shadows the signal it sets (a state named `value`)
        const param = t.isIdentifier(signal, { name: 'value' }) ? 'next' : 'value';
        return t.arrowFunctionExpression([t.identifier(param)], t.callExpression(t.memberExpression(signal, t.identifier('set')), [t.identifier(param)]));
      },
    );
  } else body = cls.rewrite(item.body);
  if (item.phase === 'render') return [t.expressionStatement(t.callExpression(t.identifier(cls.api('effect')), [t.arrowFunctionExpression([], body)]))];
  const name = namesBeside(body);
  if (item.deps !== null && reactiveDeps(item.deps, ir).length === 0) {
    // mount only: after the first render; the cleanup runs when the component is destroyed
    const cleaned = trimTrailingReturn(replaceReturns(body, (v) => registerCleanup(v, name, (fn) => t.callExpression(t.memberExpression(cls.destroyRef(), t.identifier('onDestroy')), [fn]))));
    return [t.expressionStatement(t.callExpression(t.identifier(cls.api('afterNextRender')), [t.arrowFunctionExpression([], cleaned)]))];
  }
  const onCleanup = t.identifier(name('onCleanup'));
  const uses = returnsValue(body);
  const cleaned = trimTrailingReturn(replaceReturns(body, (v) => registerCleanup(v, name, (fn) => t.callExpression(t.cloneNode(onCleanup), [fn]))));
  if (item.deps === null) return [t.expressionStatement(t.callExpression(t.identifier(cls.api('afterRenderEffect')), [t.arrowFunctionExpression(uses ? [onCleanup] : [], cleaned)]))];
  // re-run when the listed dependencies change, as useEffect does: read them, run the body untracked
  // a callback listed as a dependency (an output, which never changes) is no read to track
  // a dependency the body reads too is read once into a local the body uses (`const open = this.open();`): the value
  // the run started with, as React's effect closes over its render's value
  // (unless the body already uses that name for something else)
  const taken = new Set<string>();
  const visit = (n: t.Node, parent: t.Node | null): void => {
    if (t.isIdentifier(n)) {
      const property = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed;
      const key = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed;
      if (!property && !key) taken.add(n.name);
      return;
    }
    for (const c of childNodes(n)) visit(c.node, n);
  };
  visit(cleaned, null);
  const reads = reactiveDeps(item.deps, ir)
    .map((d) => cls.rewrite(d))
    .filter((d) => !t.isFunction(d));
  const plain = reads.filter((d) => memberRead(d) !== null);
  const tracked: t.Statement[] = plain.map((d): t.Statement => {
    const member = memberRead(d);
    if (!member || taken.has(member)) return t.expressionStatement(d);
    taken.add(member);
    let used = false;
    transform(cleaned, (n) => {
      if (memberRead(n) !== member) return null;
      used = true;
      return t.identifier(member);
    });
    if (!used) return t.expressionStatement(d);
    return t.variableDeclaration('const', [t.variableDeclarator(t.identifier(member), d)]);
  });
  // `[toast.id]`: the signal `toast` says that it is another object, React asks whether the id is another one. A computed
  // value passes on only what is another one. A signal it reads more than once (`Array.isArray(text) ? text.join('\0') : text`)
  // is read once into a local, as React read one value (TypeScript narrows a local, not a repeated call)
  const values: t.Statement[] = [];
  for (const d of reads) {
    if (memberRead(d) !== null) continue;
    if (t.isCallExpression(d) && !d.arguments.length && t.isIdentifier(d.callee)) {
      tracked.push(t.expressionStatement(d));
      continue;
    }
    const counts = new Map<string, number>();
    t.traverseFast(d, (n) => {
      const member = memberRead(n);
      if (member) counts.set(member, (counts.get(member) ?? 0) + 1);
    });
    const locals = [...counts].filter(([, count]) => count > 1).map(([member]) => member);
    for (const member of locals) transform(d, (n) => (memberRead(n) === member ? t.identifier(member) : null));
    const read = locals.length
      ? t.blockStatement([...locals.map((member) => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(member), t.callExpression(cls.ref(member), []))])), t.returnStatement(d)])
      : d;
    const name = cls.alloc.alloc(dependencyName(d, memberRead));
    cls.alloc.reserve(name);
    const value = t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], read)]);
    if (cls.self) cls.member(ORDER.derived, name, value, { access: 'private', raw: false });
    else values.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), value)]));
    tracked.push(t.expressionStatement(t.callExpression(cls.ref(name), [])));
  }
  const untracked = t.expressionStatement(t.callExpression(t.identifier(cls.api('untracked')), [t.arrowFunctionExpression([], cleaned)]));
  return [...values, t.expressionStatement(t.callExpression(t.identifier(cls.api('afterRenderEffect')), [t.arrowFunctionExpression(uses ? [onCleanup] : [], t.blockStatement([...tracked, untracked]))]))];
}

/** The props a statement assigns to or updates (by the binding its names resolve to). */
function propsWritten(node: t.Node, ir: FunctionIR): string[] {
  const out = new Set<string>();
  t.traverseFast(node, (n) => {
    const target = t.isUpdateExpression(n) ? n.argument : t.isAssignmentExpression(n) ? n.left : null;
    const name = t.isIdentifier(target) ? ir.refs.get(target) : undefined;
    if (name && ir.bindings.get(name)?.kind === 'prop') out.add(name);
  });
  return [...out];
}

/** `this.open()`, a signal or input read: the member's name, or null */
function memberRead(n: t.Node): string | null {
  return t.isCallExpression(n) && !n.arguments.length && t.isMemberExpression(n.callee) && t.isThisExpression(n.callee.object) && !n.callee.computed && t.isIdentifier(n.callee.property) ? n.callee.property.name : null;
}

/**
 * The refs that hold a value (no element) the template shows. All the template reads are plain fields, which it may read when
 * not private; what only a listener or a callback ref reads is not shown.
 */
function refsShown(comp: ComponentIR, cls: AngularScope): string[] {
  const read = templateExpressions(comp.template);
  const acts = new Set<t.Node>();
  forEachElement(comp, (el) => {
    for (const a of el.attrs) {
      if (a.kind === 'event') acts.add(a.handler);
      else if (a.kind === 'ref') acts.add(a.expr);
    }
  });
  const shown = comp.items.flatMap((i) => (i.kind === 'ref' && comp.bindings.get(i.name)?.refKind !== 'dom' && cls.access.get(i.name)?.kind === 'field' && read.some((e) => readsBinding(e, i.name, comp)) ? [i.name] : []));
  for (const m of cls.members) if (t.isIdentifier(m.node.key) && shown.includes(m.node.key.name)) m.node.accessibility = 'protected';
  return shown.filter((name) => read.some((e) => !acts.has(e) && readsBinding(e, name, comp)));
}

/** The members the template calls to show itself, and those a `computed` among them calls: Angular shows it again when one is new. */
function readWhileShown(cls: AngularScope, markup: string): Set<string> {
  const calls = (text: string): string[] => [...text.matchAll(/(?<![\w$.])([\w$]+)\(/g)].map((m) => m[1]!);
  // what a listener calls is called when the event comes
  const found = new Set(calls(markup.replace(/\s\([\w.:-]+\)="[^"]*"/g, '')));
  // (a Set hands out what is added while it is gone through)
  for (const name of found) {
    const member = cls.members.find((m) => t.isClassProperty(m.node) && t.isIdentifier(m.node.key, { name }))?.node;
    const value = t.isClassProperty(member) ? member.value : null;
    if (!t.isCallExpression(value) || !t.isIdentifier(value.callee, { name: cls.api('computed') })) continue;
    t.traverseFast(value, (n) => {
      const read = memberRead(n);
      if (read) found.add(read);
    });
  }
  return found;
}

/**
 *     lines.current.push(text);
 *     redraw((n) => n + 1);        // const [, redraw] = useState(0)
 *
 * React shows the ref again because some state is new, whichever. Angular reads a template again when a signal it read is
 * new, so a state the template does not read asks for that itself.
 */
function drawAgain(comp: ComponentIR, cls: AngularScope, markup: string, shownRefs: string[]): void {
  if (!shownRefs.length) return;
  const read = readWhileShown(cls, markup);
  const unread = comp.items.flatMap((i) => (i.kind === 'state' || i.kind === 'reducer') && cls.access.get(i.name)?.kind === 'signal' && !read.has(i.name) ? [t.callExpression(cls.ref(i.name), [])] : []);
  const [first] = unread;
  if (!first) return;
  const view = cls.alloc.alloc('view');
  cls.alloc.reserve(view);
  cls.member(ORDER.inject, view, t.callExpression(t.identifier(cls.api('inject')), [t.identifier(cls.api('ChangeDetectorRef'))]), { access: 'private', raw: false });
  cls.ctor.push(
    t.expressionStatement(
      t.callExpression(t.identifier(cls.api('effect')), [
        t.arrowFunctionExpression([], t.blockStatement([
          t.expressionStatement(t.unaryExpression('void', unread.length === 1 ? first : t.arrayExpression(unread))),
          t.expressionStatement(t.callExpression(t.memberExpression(cls.ref(view), t.identifier('markForCheck')), [])),
        ])),
      ]),
    ),
  );
}

/** Rewrites the members taken from the React source, once every binding is known. */
function finishMembers(cls: AngularScope): void {
  for (const m of cls.members) {
    if (!m.raw) continue;
    m.raw = false;
    if (t.isClassProperty(m.node) && m.node.value) {
      m.node.value = cls.types(cls.rewrite(m.node.value, new Set(m.skip ? [m.skip] : [])));
      if (cls.self) snapshotIn(m.node.value, cls.signals(), cls.queries());
      plainEventParams(m.node.value);
      if (cls.self && liveObjects(m.node.value)) cls.uses.add('__live');
    }
  }
}

/** A custom hook as a signal function: state as signals, results returned as signals so callers read them reactively. */
function emitHook(hook: HookIR, cls: AngularScope, typeOf: (name: string) => t.TSType | null): t.Statement {
  // `const value = [current, set] as const; return value;` (how lowering writes a returned literal): the literal is
  // the result itself, so its members are read one by one as React's caller destructures them
  let returned = hook.returns ? unwrap(hook.returns) : null;
  if (returned && t.isIdentifier(returned) && hook.returnShape.kind !== 'value') {
    const name = hook.refs.get(returned) ?? returned.name;
    const item = hook.items.find((i): i is Extract<ScriptItem, { kind: 'derived' }> => i.kind === 'derived' && t.isIdentifier(i.id, { name }));
    const literal = item ? unwrap(item.init) : null;
    let reads = 0;
    for (const other of hook.items) if (other !== item) for (const v of Object.values(other)) if (t.isNode(v)) t.traverseFast(v, (x) => { if (t.isIdentifier(x) && hook.refs.get(x) === name) reads++; });
    if (item && literal && (t.isArrayExpression(literal) || t.isObjectExpression(literal)) && !reads) {
      cls.handled.add(item);
      returned = literal;
    }
  }
  for (const item of hook.items) declareItem(item, hook, cls);
  finishMembers(cls);
  constructorItems(hook, cls);
  const body: t.Statement[] = [];
  for (const m of cls.members.sort((a, b) => a.order - b.order)) {
    if (!t.isClassProperty(m.node) || !t.isIdentifier(m.node.key)) continue;
    const id = t.identifier(m.node.key.name);
    if (m.node.typeAnnotation && t.isTSTypeAnnotation(m.node.typeAnnotation)) id.typeAnnotation = m.node.typeAnnotation;
    body.push(t.variableDeclaration(m.node.readonly ? 'const' : 'let', [t.variableDeclarator(id, m.node.value ?? null)]));
  }
  body.push(...cls.ctor);
  if (hook.returns) {
    // a signal is returned whole, so the caller keeps reading it; plain values as they are
    // callers read a member marked reactive as a signal: it is returned as one (computed() around a plain value)
    const members = hook.returnShape.members;
    const value = (e: t.Expression, reactive: boolean): t.Expression => {
      // a context the hook checked is there: returned as React's types see it after the check
      if (guardedContext(hook, e) && t.isIdentifier(e) && !cls.narrowed.has(hook.refs.get(e) ?? e.name)) {
        cls.typeImports.push({ source: '@angular/core', name: 'Signal' });
        const read = t.tsTypeReference(t.identifier('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(e.name))]));
        return t.tsAsExpression(t.identifier(e.name), t.tsTypeReference(t.identifier('Signal'), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier('NonNullable'), t.tsTypeParameterInstantiation([read]))])));
      }
      if (t.isIdentifier(e)) {
        const name = hook.refs.get(e) ?? e.name;
        const a = cls.access.get(name);
        if (a?.kind === 'signal') return t.identifier(a.member);
        if (a?.kind === 'field' && !reactive) return t.identifier(a.member);
      }
      const rewritten = cls.rewrite(e);
      if (!reactive || t.isFunction(rewritten)) return rewritten;
      return t.callExpression(t.identifier(cls.api('computed')), [t.arrowFunctionExpression([], rewritten)]);
    };
    // an object or array result: reactive members are getters, so `result.value` and destructuring read the current value
    const current = (e: t.Expression): t.Expression => {
      if (t.isIdentifier(e)) {
        const a = cls.access.get(hook.refs.get(e) ?? e.name);
        if (a?.kind === 'signal') return t.callExpression(t.identifier(a.member), []);
      }
      return cls.rewrite(e);
    };
    const getter = (key: t.Expression | t.Identifier | t.StringLiteral | t.NumericLiteral, e: t.Expression): t.ObjectMethod => t.objectMethod('get', key, [], t.blockStatement([t.returnStatement(current(e))]));
    const r = returned ?? unwrap(hook.returns);
    let ret: t.Expression;
    if (t.isObjectExpression(r)) {
      r.properties = r.properties.map((p) => {
        if (!t.isObjectProperty(p) || !t.isExpression(p.value) || p.computed) return p;
        const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '';
        if (members.find((m) => m.name === key)?.reactive && !t.isFunction(p.value)) return getter(p.key as t.Identifier, p.value);
        const v = value(p.value, false);
        return t.objectProperty(p.key, v, false, t.isIdentifier(v) && t.isIdentifier(p.key) && v.name === p.key.name);
      });
      ret = r;
    } else if (t.isArrayExpression(r)) {
      if (members.some((m) => m.reactive)) {
        // an array cannot carry getters: an object with numbered members, read as result[0], result[1]
        ret = t.objectExpression(r.elements.map((el, i) => (el && t.isExpression(el) ? (members[i]?.reactive && !t.isFunction(el) ? getter(t.numericLiteral(i), el) : t.objectProperty(t.numericLiteral(i), value(el, false))) : t.objectProperty(t.numericLiteral(i), t.identifier('undefined')))));
      } else {
        r.elements = r.elements.map((el) => (el && t.isExpression(el) ? value(el, false) : el));
        ret = asTuple(r);
      }
    } else if (t.isIdentifier(r) && hook.returnShape.kind !== 'value' && members.length && cls.access.get(hook.refs.get(r) ?? r.name)?.kind === 'signal') {
      // an array or object built by statements (a signal of the whole): read member by member, as the caller
      // destructures it (`const [selected, setSelected] = useValue(…)`)
      const whole = t.callExpression(t.identifier(cls.access.get(hook.refs.get(r) ?? r.name)?.member ?? r.name), []);
      const array = hook.returnShape.kind === 'array';
      ret = t.objectExpression(members.map((m, i) => t.objectMethod('get', array ? t.numericLiteral(i) : t.identifier(m.name), [], t.blockStatement([t.returnStatement(array ? t.memberExpression(t.cloneNode(whole), t.numericLiteral(i), true) : t.memberExpression(t.cloneNode(whole), t.identifier(m.name)))]))));
    } else ret = value(r, !!members[0]?.reactive);
    // React types written in the result (`(e: React.PointerEvent<HTMLElement>) => …`) as the Angular side's
    // (React's types only: a `typeof` the hook wrote for its own value stays one)
    body.push(t.returnStatement(mapReactTypes(ret, 'angular', cls.facts.reactNames, cls.typeImports)));
  }
  if (cutLeftoverJsx(body)) cls.warn('jsx-in-script', `${hook.name} returns or builds elements, which have no form outside a template.`, 'error');
  const params = hook.params.filter((p): p is t.FunctionParameter => !t.isTSParameterProperty(p)).map((p) => cls.rewrite(mapReactTypes(p, 'angular', cls.facts.reactNames, cls.typeImports)) as t.FunctionParameter);
  // a parameter React typed from its default (`enabled = true`), passed live: a getter of that type, which may return
  // undefined (the default then applies where it is read)
  for (const p of params) {
    if (!t.isIdentifier(p) || p.typeAnnotation) continue;
    const type = typeOf(p.name);
    if (!type) continue;
    let live = false;
    t.traverseFast(t.blockStatement(body), (n) => {
      if (t.isCallExpression(n) && t.isIdentifier(n.callee, { name: p.name }) && !n.arguments.length) live = true;
    });
    p.typeAnnotation = t.tsTypeAnnotation(live ? t.tsFunctionType(null, [], t.tsTypeAnnotation(t.tsUnionType([type, t.tsUndefinedKeyword()]))) : type);
  }
  // values read through calls (the hook's signals, parameters passed live as getters), once per function
  const callables = new Set(cls.signals());
  for (const p of params) {
    const type = t.isIdentifier(p) && p.typeAnnotation && t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null;
    if (t.isIdentifier(p) && type && t.isTSFunctionType(type) && !type.parameters.length) callables.add(p.name);
  }
  for (const st of body) snapshotCalls(st, callables);
  const fn = t.functionDeclaration(t.identifier(hook.name), params, t.blockStatement(body));
  // handlers the hook hands out are called with a template's `$event`, the plain DOM event
  plainEventParams(fn);
  if (hook.typeParams) fn.typeParameters = hook.typeParams;
  return hook.exported ? t.exportNamedDeclaration(fn) : fn;
}

/**
 * A row's values declared after an early return (`if (typeof c !== 'string') return <td />; const k = kindOf(c);`):
 * React's checker reads them with the row narrowed, a `@let` at the top of the row is not narrowed. When the row is one
 * @if chain and a value is read in one branch only (not in a test, the key, or a value left at the top), its `@let`
 * opens that branch instead. Returns the branch (its children) of each value that moves, and the value it computes
 * there: a value computed only once the row's early returns failed (`!meta ? undefined! : meta.note`, see rowLocals)
 * opens a branch those returns' tests already ruled out, so there it is the value itself (`meta.note`).
 */
function sinkLoopLets(locals: t.VariableDeclaration[], children: TNode[], key: t.Expression | null): Map<t.VariableDeclarator, { branch: TNode[]; init: t.Expression }> {
  const sunk = new Map<t.VariableDeclarator, { branch: TNode[]; init: t.Expression }>();
  const shown = children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
  const chain = shown.length === 1 && shown[0]?.type === 'if' ? shown[0] : null;
  if (!chain || chain.branches.length < 2) return sunk;
  const names = (nodes: t.Node[]): Set<string> => {
    const found = new Set<string>();
    for (const node of nodes) t.traverseFast(node, (x) => { if (t.isIdentifier(x)) found.add(x.name); });
    return found;
  };
  const branchReads = chain.branches.map((b) => names(b.children.flatMap((c) => templateExpressions(c))));
  const outside = names([...chain.branches.flatMap((b) => (b.test ? [b.test] : [])), ...(key ? [key] : [])]);
  const decls = locals.flatMap((l) => l.declarations);
  // last first: a value a later value reads goes only where that one went
  for (let i = decls.length - 1; i >= 0; i--) {
    const d = decls[i];
    if (!d || !t.isIdentifier(d.id) || !d.init || outside.has(d.id.name)) continue;
    const name = d.id.name;
    const readers = branchReads.flatMap((r, at) => (r.has(name) ? [at] : []));
    const at = readers.length === 1 ? readers[0] : undefined;
    const branch = at !== undefined ? chain.branches[at] : undefined;
    if (!branch || at === undefined) continue;
    const laterReaders = decls.slice(i + 1).filter((later) => later.init && names([later.init]).has(name));
    if (!laterReaders.every((later) => sunk.get(later)?.branch === branch.children)) continue;
    // the tests of the branches before this one all failed here
    const failed = chain.branches.slice(0, at).flatMap((b) => (b.test ? [b.test] : []));
    const ruledOut = (test: t.Expression): boolean =>
      (t.isLogicalExpression(test, { operator: '||' }) && ruledOut(test.left) && ruledOut(test.right)) || failed.some((f) => t.isNodesEquivalent(f, test));
    const init = d.init;
    const guarded = t.isConditionalExpression(init) && t.isTSNonNullExpression(init.consequent) && t.isIdentifier(init.consequent.expression, { name: 'undefined' }) && ruledOut(init.test);
    sunk.set(d, { branch: branch.children, init: guarded ? init.alternate : init });
  }
  return sunk;
}

/**
 * `const { speed, size: s } = fan` / `const [a, b] = pair`: when the value is a plain read (a name or a member path) and
 * every name is a plain pick (no default, no rest, no nesting), each name with the read of its own member
 * (`fan.speed`, `pair[1]`); null otherwise (the value is then computed once into a source member).
 */
function directPicks(pattern: t.ObjectPattern | t.ArrayPattern, init: t.Expression, refs: WeakMap<t.Node, string>): [string, t.Expression][] | null {
  const plainRead = (e: t.Expression): boolean => t.isIdentifier(e) || (t.isMemberExpression(e) && !e.computed && t.isExpression(e.object) && plainRead(e.object));
  if (!plainRead(init)) return null;
  const picks: [string, t.Expression][] = [];
  if (t.isObjectPattern(pattern)) {
    for (const p of pattern.properties) {
      if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key) || !t.isIdentifier(p.value)) return null;
      picks.push([p.value.name, t.memberExpression(cloneLinked(init, refs), t.identifier(p.key.name))]);
    }
  } else {
    for (const [i, e] of pattern.elements.entries()) {
      if (e === null) continue;
      if (!t.isIdentifier(e)) return null;
      picks.push([e.name, t.memberExpression(cloneLinked(init, refs), t.numericLiteral(i), true)]);
    }
  }
  return picks.length ? picks : null;
}

/**
 * The template bank of a module (bank/plan.ts) as a component the emitter prints like the others: no props, no script,
 * an empty template, and the module's markup values, which the printer writes as `<ng-template #name>` blocks.
 */
/**
 * A type React names like a component this file imports (`onSubscribe={({ email }) => …}` typed `(signup:
 * NewsletterSignup) => …`, where NewsletterSignup's file declares both a type and a component of that name): on Angular
 * the name is the component's class, and the home file renames its type the way renameTypesNamedLikeClasses does
 * (`NewsletterSignupData`, the first free of `Data`, `Data2`, …). That name and the module to import it from; null
 * when the home file is not converted here or declares no such type.
 */
function importedTypeOfComponent(local: string, mod: ModuleIR, ctx: WebContext, outPath: string): { name: string; source: string } | null {
  for (const decl of mod.imports) {
    const spec = decl.specifiers.find((s) => s.local.name === local);
    if (!spec || !t.isImportSpecifier(spec)) continue;
    const name = t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value;
    const file = resolveLocal(ctx.sourceFile, decl.source.value, ctx.project);
    const home = file ? ctx.moduleOf?.(file) : null;
    const layout = file ? ctx.layoutOf(file) : null;
    if (!file || !home || !layout) return null;
    const declared = new Set<string>();
    for (const s of home.moduleBody) {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if ((t.isTSTypeAliasDeclaration(d) || t.isTSInterfaceDeclaration(d)) && d.id) declared.add(d.id.name);
    }
    const classes = new Set(home.components.map((c) => c.name));
    if (!declared.has(name) || !classes.has(name)) return null;
    let to = `${name}Data`;
    for (let i = 2; classes.has(to) || declared.has(to); i++) to = `${name}Data${i}`;
    return { name: to, source: importPath(outPath, layout.modulePath) };
  }
  return null;
}

/**
 * Where a render helper declares each of its names (its parameters, its `const`s with their values): a banked template
 * reads them as `let-` variables, and the printer types them, and tells an icon picked at run time, from there.
 */
function helperInits(fn: HelperFn): Map<string, { id: t.Identifier; init: t.Expression | null }> {
  const out = new Map<string, { id: t.Identifier; init: t.Expression | null }>();
  for (const p of fn.params) for (const id of Object.values(t.getBindingIdentifiers(p))) out.set(id.name, { id, init: null });
  const visit = (n: t.Node, top: boolean): void => {
    if (!top && t.isFunction(n)) return;
    if (t.isVariableDeclarator(n)) for (const id of Object.values(t.getBindingIdentifiers(n.id))) out.set(id.name, { id, init: t.isIdentifier(n.id) && n.init ? n.init : null });
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(v) ? v : [v]) if (t.isNode(c)) visit(c, false);
    }
  };
  visit(fn.body, true);
  return out;
}

function bankComponent(mod: ModuleIR, name: string): ComponentIR {
  const values = mod.markupValues ?? [];
  return {
    type: 'component',
    name,
    file: mod.file,
    items: [],
    bindings: new Map(),
    refs: new WeakMap(),
    diagnostics: [],
    moduleNames: new Set(values.flatMap((v) => v.moduleNames)),
    markupValues: values,
    exported: false,
    isDefault: false,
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
    typeParams: null,
    template: { type: 'fragment', children: [] },
    fragments: [],
    provides: [],
    handleType: null,
  };
}

/** Orders classes so a class is declared before any class whose `imports` names it. */
function dependencyOrder(classes: { name: string; uses: Set<string>; controlsHost: boolean }[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const byName = new Map(classes.map((c) => [c.name, c]));
  const visit = (name: string, stack: Set<string>): void => {
    if (seen.has(name) || stack.has(name)) return;
    stack.add(name);
    for (const dep of byName.get(name)?.uses ?? []) if (byName.has(dep)) visit(dep, stack);
    stack.delete(name);
    seen.add(name);
    out.push(name);
  };
  for (const c of classes) visit(c.name, new Set());
  return out;
}

const NL = String.fromCharCode(10);

/**
 * The members of a props type a component inherits (`extends CardProps`, `Omit<…>`), by key: read from the declarations
 * morph lowered, or, for a type from a package (`VariantProps<typeof variants>`), as React's checker lists them.
 */
function heritageMembers(h: t.TSType, file: string, ctx: WebContext): Map<string, { type: t.TSType | null; optional: boolean; file: string }> | null {
  const own = ctx.types.members(h, file);
  if (own) return own;
  const checked = ctx.oracle?.membersOfType(file, h.loc) ?? null;
  return checked ? new Map([...checked].map(([key, m]) => [key, { type: m.type, optional: m.optional, file }])) : null;
}

/** The Lucide icons a module imports (`import { X as Close } from 'lucide-react'`): Lucide's names by the local ones. */
function iconImports(mod: ModuleIR): Map<string, string> {
  const icons = new Map<string, string>();
  for (const decl of mod.imports) if (classifyImport(decl.source.value) === 'icons') for (const s of decl.specifiers) icons.set(s.local.name, t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : s.local.name);
  return icons;
}

/** The local names a module imports Framer Motion's `MotionProps` type under. */
function motionPropsNames(mod: ModuleIR): Set<string> {
  const names = new Set<string>();
  for (const d of mod.imports) {
    if (classifyImport(d.source.value) !== 'motion') continue;
    for (const s of d.specifiers) if (t.isImportSpecifier(s) && (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) === 'MotionProps') names.add(s.local.name);
  }
  return names;
}

/** Emits one lowered module as an Angular file (components, hooks, module code) or a plain module. */
export function emitAngular(mod: ModuleIR, layout: ModuleLayout, ctx: WebContext): EmittedFile[] {
  heritageOf = (c) => {
    const out = new Map<string, { type: t.TSType | null; file?: string }>();
    for (const h of c.propsHeritage) for (const [k, v] of heritageMembers(h, c.file, ctx) ?? []) if (!out.has(k)) out.set(k, v);
    return out;
  };
  iconsOf = (c) => {
    const home = c.file === mod.file ? mod : ctx.moduleOf?.(c.file);
    return new Set(home ? iconImports(home).keys() : []);
  };
  childIn = (c, tag) => {
    const home = c.file === mod.file ? mod : ctx.moduleOf?.(c.file);
    return home ? childComponent(home, tag, { ...ctx, sourceFile: c.file }) : null;
  };
  propType = (c, local) => ctx.oracle?.typeOf(c.file, c.name, local) ?? null;
  drawnForm = (e) => textForm(e, ctx);
  try {
    return emitModule(mod, layout, ctx);
  } finally {
    // they hold the conversion's context, and with it the TypeScript program over the whole project's types (hundreds of
    // MB): left set, that stayed in memory until the next Angular conversion
    heritageOf = noHeritage;
    iconsOf = noIcons;
    childIn = noChild;
    propType = noType;
    drawnForm = noForm;
  }
}

function emitModule(mod: ModuleIR, layout: ModuleLayout, ctx: WebContext): EmittedFile[] {
  const facts = moduleFacts(mod);
  // contexts: reads and providers linked to their declarations, each declaration an InjectionToken (see shared/context)
  // a provider under conditions (ProvideDecl.when) is printed too: see declareProviders
  for (const call of callsReadingContexts(mod, ctx)) FROM_ABOVE.add(call);
  for (const p of resolveContexts(mod, contextLookup(mod, ctx), { conditional: true })) {
    ctx.diagnostics.push({ code: p.code, severity: p.severity, message: p.message, file: ctx.sourceRel, target: ctx.target, ...(p.line ? { line: p.line } : {}) });
  }
  keepProvidersFiled(mod, layout, ctx.target);
  // useMotionTemplate outside a name of its own: refused, located (motion-templates.ts)
  reportInlineMotionTemplates(mod, ctx);
  // a helper made of a loop row's statements takes the row's names: typed where React declared them
  if (ctx.oracle) for (const c of mod.components) for (const item of c.items) if (item.kind === 'function' && ROW_HELPERS.has(item.node)) annotateIn(item.node, ctx.sourceFile, ctx.oracle);
  // a handle's methods, typed by the handle type in React, keep their parameter types once they are class members
  if (ctx.oracle) for (const c of mod.components) annotateIn(c.items.filter((i) => i.kind === 'expose' || i.kind === 'handle'), ctx.sourceFile, ctx.oracle);
  const contexts = contextModuleBody(mod, 'angular');
  mod.moduleBody = contexts.body;
  const rv = reactValues(mod);
  const outPath = layout.modulePath;
  // a module that renders markup another file's data holds (bank/plan.ts): React's element types are the bank's node
  if (BANK_RECEIVERS.has(mod)) angularMarkupNode(facts.reactNames, importPath(outPath, MARKUP_NODE_PATH), MARKUP_NODE_TYPE);
  // React's element test: a component whose every read of a value that may hold markup can be followed (see
  // markup-values.ts) takes a parent's markup as a TemplateRef and tests `instanceof TemplateRef`; otherwise an input
  // never holds markup (a parent's markup is projected content), so the test is false, and said. Decided before the
  // module body is printed: a module function that tests the value (`isPerState(art)`) takes a template too.
  const isElementIn =
    (file: string) =>
    (e: t.Expression): boolean => {
      const kind = ctx.oracle?.elementKind(file, e.loc);
      return !!kind && kind.element && !kind.unknown;
    };
  const lateTemplateRefs: t.Identifier[] = [];
  const lateTemplateRef = (): t.TSType => {
    const id = t.identifier('TemplateRef');
    lateTemplateRefs.push(id);
    return t.tsTypeReference(id, t.tsTypeParameterInstantiation([t.tsUnknownKeyword()]));
  };
  const lateTemplateId = (): t.Identifier => {
    const id = t.identifier('TemplateRef');
    lateTemplateRefs.push(id);
    return id;
  };
  const takesTemplates = new Map<ComponentIR, string | null>();
  const derivedMarkup = new Set<ComponentIR>();
  for (const c of mod.components) {
    const isElement = ctx.oracle ? isElementIn(ctx.sourceFile) : null;
    if (isElement && rendersDerivedMarkup(c, isElement)) derivedMarkup.add(c);
    const tests = reactRuntimeReads(c, rv).has('isValidElement');
    takesTemplates.set(c, takesMarkupTemplates(c, () => tests, isElement, moduleFnIn(mod)));
    if (takesTemplates.get(c) !== null) continue;
    const followed = FOLLOWED_FNS.get(c) ?? new Map<t.Function, Set<number>>();
    for (const [fn, params] of followed) templateParams(fn, params, c, lateTemplateRef);
    brandTestsAsTemplateTests([c.items, [...followed.keys()]], lateTemplateId);
  }
  // render helpers kept as module code (bank/plan-helpers.ts): functions whose elements are values of the file's bank,
  // written before the module body is converted; the bank's name, from the same names as `taken` below
  const bankedHelpers = BANK_HELPERS.get(mod) ?? [];
  const helperRefusals = HELPER_REFUSALS.get(mod);
  if (helperRefusals?.size) facts.markupRefusals = helperRefusals;
  const namesBefore = new Set([...mod.moduleBody.flatMap((s) => Object.keys(t.getOuterBindingIdentifiers(s))), ...mod.hooks.map((h) => h.name), ...mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name)), ...mod.components.map((c) => c.name)]);
  // M4: a render helper that renders itself (a tree) is kept as a function the bank writes (bank/kept.ts)
  if (!namesBefore.has(MARKUP_NODE_TYPE))
    for (const c of mod.components)
      keepTreeHelpers(c, (message, line) => {
        const d = { code: 'jsx-in-script', severity: 'error' as const, message, file: ctx.sourceRel, target: 'angular' as const, ...(line ? { line } : {}) };
        ctx.diagnostics.push(d);
        return d;
      });
  // A6: markup a component builds in script code (kept values), written through the bank (bank/kept.ts)
  const keptPlans = namesBefore.has(MARKUP_NODE_TYPE) ? [] : mod.components.flatMap((c) => planKeptValues(mod, c, ctx.oracle ?? null, namesBefore, isPageGlobal, testedCallbacks(c), layout.inlined) ?? []);
  const bankClassName = (BANKED.has(mod) && mod.markupValues?.length) || bankedHelpers.length || keptPlans.length ? bankName(mod.file, namesBefore) : null;
  // the runtime's value maker and element test, under other names where the file has its own
  const markupFn = namesBefore.has('markup') ? 'bankMarkup' : 'markup';
  if (bankClassName) for (const plan of keptPlans) writeKeptValues(plan, markupFn, bankClassName, MARKUP_NODE_TYPE, facts.reactNames, ctx.diagnostics);
  const controlFieldFn = namesBefore.has(CONTROL_FIELD) ? 'controlHostField' : CONTROL_FIELD;
  const isMarkupFn = namesBefore.has('isMarkup') ? 'bankIsMarkup' : 'isMarkup';
  const helperUse = { isMarkup: false };
  if (bankClassName && bankedHelpers.length) {
    facts.moduleMarkup = (stmt) => {
      const name = declaredFunction(stmt)?.name;
      const helper = bankedHelpers.find((h) => h.name === name);
      if (!helper) return null;
      const replace = new Map<t.Node, t.Expression>();
      for (const p of helper.pieces) replace.set(p.jsx, markupValue(markupFn, bankClassName, p.name, p.params, p.key ? t.cloneNode(p.key, true) : undefined));
      for (const call of elementTests(mod, helper.fn)) {
        replace.set(call.callee, t.identifier(isMarkupFn));
        helperUse.isMarkup = true;
      }
      return withBankValues(stmt, replace);
    };
  }
  const moduleTypeImports: TypeImport[] = [];
  for (const name of contexts.imports.types) moduleTypeImports.push({ source: '@angular/core', name });
  // every interface and type alias of the file is exported: a component in another file may name it in its props
  const moduleStatements = transformModuleBody(motionTablesAsTags(mod), ctx, facts, moduleTypeImports).map((s) => (t.isTSInterfaceDeclaration(s) || t.isTSTypeAliasDeclaration(s) ? t.exportNamedDeclaration(s) : s));
  // a module function bound as a handler (`onMouseDown={stopEvent}`) is called with a template's `$event`
  for (const st of moduleStatements) plainEventParams(st);
  const moduleLocal = new Set(mod.moduleBody.flatMap((s) => Object.keys(t.getOuterBindingIdentifiers(s))));
  for (const h of mod.hooks) moduleLocal.add(h.name);
  const importedLocals = new Set(mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name)));
  // the components of the file that have a class: markup may hand one on (`<Stack as={Fancy}>`)
  const ownClasses = new Set(mod.components.map((c) => c.name).filter((name) => layout.components.has(name)));
  // Angular's names, imported under another name where the file declares the same one (a component named `Component`)
  const taken = new Set([...moduleLocal, ...importedLocals, ...mod.components.map((c) => c.name)]);
  const core = new Map<string, string>();
  const api = (name: string): string => {
    const local = taken.has(name) && !DECORATOR_NAMES.has(name) ? `Ng${name}` : name;
    core.set(name, local);
    return local;
  };
  for (const name of contexts.imports.values) api(name);
  // the template tests and types written before Angular's names were known take the file's own name for TemplateRef;
  // then each component's element tests and types (decided above), and the other React runtime values, reported
  if (lateTemplateRefs.length) {
    const local = api('TemplateRef');
    for (const id of lateTemplateRefs) id.name = local;
  }
  const templateRefType = (): t.TSType => t.tsTypeReference(t.identifier(api('TemplateRef')), t.tsTypeParameterInstantiation([t.tsUnknownKeyword()]));
  for (const fn of [...mod.components, ...mod.hooks]) {
    const own = mod.components.find((c) => c === fn);
    const tests = reactRuntimeReads(fn, rv).has('isValidElement');
    const why = !own ? (tests ? 'a hook passes the value on' : null) : (takesTemplates.get(own) ?? null);
    if (own && why === null && (tests || derivedMarkup.has(own))) {
      for (const p of own.props) {
        if (!p.type) continue;
        const was = p.type;
        p.type = withTemplateType(p.type, templateRefType);
        // the declared member is the same type: it takes the template too (the input is typed from it)
        const d = own.declared.get(p.key);
        if (d && d.type === was) d.type = p.type;
      }
      for (const item of own.items) for (const v of Object.values(item)) if (t.isNode(v)) withTemplateNodes(v, templateRefType);
    }
    // a value React's types say may hold markup, rendered where no template can be followed: printed as text, said
    if (own && why !== null && !tests && derivedMarkup.has(own)) {
      ctx.diagnostics.push({ code: 'angular-markup-text', severity: 'warning', message: `${own.name} renders a value computed from its props that React's types say may hold markup (a parent's drawing or element), but Angular cannot take a parent's markup into it here (${why}): its inputs take text only, and a parent's markup has no form.`, file: ctx.sourceRel, target: 'angular' });
    }
    replaceElementTests(fn, rv, (arg) => {
      if (own && why === null) return t.binaryExpression('instanceof', arg, t.identifier(api('TemplateRef')));
      ctx.diagnostics.push({ code: 'react-element-test', severity: 'warning', message: `${fn.name} tests a value with isValidElement: in Angular an input never holds markup (a parent's markup is projected content), so the test is false and the element branch is not taken${why ? ` (a template in its place cannot be followed: ${why})` : ''}.`, file: ctx.sourceRel, target: 'angular' });
      return t.booleanLiteral(false);
    });
    reportReactRuntime(fn, rv, ctx);
  }
  const diag = (code: string, message: string, severity: Severity = 'warning', line?: number): void => {
    ctx.diagnostics.push({ code, severity, message, file: ctx.sourceRel, target: 'angular', ...(line ? { line } : {}) });
  };
  // components this file can render: its own classes and the ones it imports; Lucide icons
  const icons = iconImports(mod);
  const imported = new Set<string>();
  const importedComponents = new Map<string, ComponentIR>();
  for (const decl of mod.imports) {
    const source = decl.source.value;
    const resolved = resolveLocal(ctx.sourceFile, source, ctx.project);
    if (!resolved) continue;
    // a component imported directly or through a barrel
    for (const s of decl.specifiers) {
      const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : null;
      const c = name ? exportedComponent(resolved, name, ctx) : null;
      if (c) {
        imported.add(s.local.name);
        importedComponents.set(s.local.name, c);
      }
    }
  }
  // the code of a hook or function the module calls (its own, or one it imports), for the ref escape check
  // the functions a module can call by name, each with a resolver for its own module (one code object per function, so
  // a walk through them can tell a cycle)
  const codes = new Map<object, CalleeCode>();
  const codeIn = (m: ModuleIR): ((name: string) => CalleeCode | null) => {
    const own = (fnName: string): CalleeCode | null => {
      const make = (key: object, params: t.Node[], body: t.Node[]): CalleeCode => {
        const known = codes.get(key);
        if (known) return known;
        const code: CalleeCode = { params, body, callee: codeIn(m) };
        codes.set(key, code);
        return code;
      };
      const hook = m.hooks.find((h) => h.name === fnName);
      if (hook) return make(hook, hook.params, [...hook.items.flatMap((i) => Object.values(i).filter((v): v is t.Node => !!v && typeof v === 'object' && 'type' in v)), ...(hook.returns ? [hook.returns] : [])]);
      for (const st of m.moduleBody) {
        const decl = t.isExportNamedDeclaration(st) ? st.declaration : st;
        if (t.isFunctionDeclaration(decl) && decl.id?.name === fnName) return make(decl, decl.params, [decl.body]);
      }
      return null;
    };
    return (name) => {
      const found = own(name);
      if (found) return found;
      for (const decl of m.imports) {
        const s = decl.specifiers.find((x) => t.isImportSpecifier(x) && x.local.name === name);
        if (!s || !t.isImportSpecifier(s)) continue;
        const resolved = resolveLocal(m.file, decl.source.value, ctx.project);
        const other = resolved ? ctx.moduleOf?.(resolved) : null;
        return other ? codeIn(other)(t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : null;
      }
      return null;
    };
  };
  const calleeCode = codeIn(mod);
  const framerReducedMotion = mod.imports.some((d) => classifyImport(d.source.value) === 'motion' && d.specifiers.some((x) => x.local.name === 'useReducedMotion'));
  // (a component whose children are text it reads stays a class: written in place, those reads would have no value)
  // (nor one whose script builds markup through the bank: its values are class members, A6 bank/kept.ts)
  const inline = new Map(mod.components.filter((c) => layout.inlined.has(c.name) && !textChildren(c) && !keptPlans.some((p) => p.comp === c)).map((c) => [c.name, c]));
  const own = new Set(mod.components.filter((c) => !inline.has(c.name)).map((c) => c.name));
  const propsOf = (name: string): Map<string, t.Expression | null> | null => {
    const local = mod.components.find((x) => x.name === name);
    // an imported component: the props it takes, defaults left out (they are its module's names)
    const c = local ?? importedComponents.get(name);
    if (!c || (!local && !c.declared.size && !c.propsHeritage.length)) return null;
    const out = new Map<string, t.Expression | null>();
    for (const h of local ? [] : c.propsHeritage) {
      const members = ctx.types.members(h, c.file);
      if (!members) return null;
      for (const key of members.keys()) out.set(key, null);
    }
    for (const key of c.declared.keys()) out.set(key, null);
    for (const p of c.props) out.set(p.key, local ? p.defaultValue : null);
    return out;
  };
  const childOf = (tag: string): ComponentIR | null => mod.components.find((c) => c.name === tag) ?? importedComponents.get(tag) ?? null;
  const childOfAny = (parent: ComponentIR, tag: string): ComponentIR | null => {
    const own = parent.file === mod.file ? mod : (ctx.moduleOf?.(parent.file) ?? null);
    return own === mod ? childOf(tag) : own ? childComponent(own, tag, { ...ctx, sourceFile: parent.file }) : null;
  };
  const typeImports: TypeImport[] = [...moduleTypeImports];
  const typeOf = sourceTypes(ctx, (type) => rewriteImportTypes(mapReactTypes(type, 'angular', facts.reactNames, typeImports), ctx));
  const constantText = (name: string): boolean =>
    mod.moduleBody.some((st) => {
      const decl = t.isExportNamedDeclaration(st) ? st.declaration : st;
      return t.isVariableDeclaration(decl) && decl.kind === 'const' && decl.declarations.some((d) => t.isIdentifier(d.id, { name }) && !!d.init && (t.isStringLiteral(d.init) || (t.isTemplateLiteral(d.init) && !d.init.expressions.length)));
    });
  const spreadKeys = (e: t.Expression): Map<string, boolean> | null => {
    const type = ctx.oracle?.typeOfExpression(ctx.sourceFile, e.loc) ?? null;
    if (!type || ctx.types.extendsHtml(type, ctx.sourceFile)) return null;
    let open = false;
    t.traverseFast(type, (n) => {
      if (t.isTSIndexSignature(n) || t.isTSMappedType(n)) open = true;
    });
    const members = open ? null : ctx.types.members(type, ctx.sourceFile);
    return members && members.size ? new Map([...members].map(([k, m]) => [k, m.optional])) : null;
  };
  const exprType = (e: t.Expression): t.TSType | null => ctx.oracle?.typeOfExpression(ctx.sourceFile, e.loc) ?? null;
  const callable = (e: t.Expression): boolean => ctx.oracle?.functionKind(ctx.sourceFile, e.loc) === 'function';
  const isList = (p: t.ArrayPattern): boolean => ctx.oracle?.takenApart(ctx.sourceFile, p.loc) === 'list';
  // a destructured parameter of a function the source passes inline (`onSubscribe={({ email }) => …}`): the type the
  // checker gives the function (from the prop it is passed to), parameter by parameter
  const paramType = (fn: t.ArrowFunctionExpression | t.FunctionExpression, index: number): t.TSType | null => {
    const type = exprType(fn);
    const param = t.isTSFunctionType(type) ? type.parameters[index] : undefined;
    const written = param && t.isTSTypeAnnotation(param.typeAnnotation) ? t.cloneNode(param.typeAnnotation.typeAnnotation, true) : null;
    // (not a type named like a component: on Angular that name is the component's class, and its file renames the type;
    // a type of another file named like the component it imports is taken under that file's new name, see
    // renameTypesNamedLikeClasses)
    let open = !written;
    const renamed: { ref: t.TSTypeReference; to: string; source: string }[] = [];
    if (written)
      t.traverseFast(written, (n) => {
        if (t.isTSAnyKeyword(n)) open = true;
        if (!(t.isTSTypeReference(n) && t.isIdentifier(n.typeName) && (own.has(n.typeName.name) || imported.has(n.typeName.name)))) return;
        const other = imported.has(n.typeName.name) ? importedTypeOfComponent(n.typeName.name, mod, ctx, outPath) : null;
        if (other && !namesBefore.has(other.name)) renamed.push({ ref: n, to: other.name, source: other.source });
        else open = true;
      });
    if (!written || open) return null;
    for (const r of renamed) {
      if (t.isIdentifier(r.ref.typeName)) r.ref.typeName.name = r.to;
      if (!typeImports.some((ti) => ti.source === r.source && ti.name === r.to)) typeImports.push({ source: r.source, name: r.to });
    }
    return rewriteImportTypes(mapReactTypes(written, 'angular', facts.reactNames, typeImports), ctx);
  };
  // whether a component takes a parent's markup for a prop as a template it tells apart itself (see markup-values.ts),
  // or why not
  const receivesMarkup = (tag: string, prop: string): string | null => {
    const child = childOf(tag);
    if (!child) return `<${tag}> is not a component of this conversion`;
    const declared = child.props.find((p) => p.key === prop);
    if (!declared) return `<${tag}> has no prop ${prop}`;
    if (!namesReactNode(declared.type)) return `<${tag}>'s ${prop} does not name ReactNode in its own type (an alias hides it), so its input takes no template`;
    const home = child.file === mod.file ? mod : (ctx.moduleOf?.(child.file) ?? null);
    if (!home) return `<${tag}>'s file is not part of this conversion`;
    const no = takesMarkupTemplates(child, () => reactRuntimeReads(child, reactValues(home)).has('isValidElement'), ctx.oracle ? isElementIn(child.file) : null, moduleFnIn(home));
    return no ? `<${tag}> renders ${prop} as text, not as a template (${no})` : null;
  };
  const deps: TemplateDeps = { mod, inline, receivesMarkup, components: new Set([...own, ...imported]), icons, propsOf, childOf, childOfAny, typeOf, paramType, constantText, isHostless: (comp) => !hostFormOf(comp) && !deps.svg.hosts.has(comp.name) && !!plainHostFor(comp), controlField: controlFieldFn, spreadKeys, exprType, tagKind: (comp, name) => tagKindOf(comp, ctx, name), callable, svg: svgHosts(mod, inline) };
  const styleUrls = [...new Set(mod.imports.filter((d) => isSheet(d.source.value)).map((d) => {
    const file = resolveLocal(ctx.sourceFile, d.source.value, ctx.project);
    const at = file ? ctx.layoutOf(file) : null;
    return at ? importPath(outPath, at.modulePath) : d.source.value;
  }))];

  const statements: t.Statement[] = [];
  const helpers = new Set<string>();
  const classes: { name: string; node: t.Statement; uses: Set<string>; controlsHost: boolean }[] = [];
  const coreStatements: t.Statement[] = [];
  const foreignTypes: (TypeImport & { imported: string })[] = [];
  const motionFunctions = new Set<string>();
  let motionTypeUsed = false;

  // hooks: signal functions at module level
  for (const hook of mod.hooks) {
    const alloc = new NameAllocator([...hook.bindings.keys(), ...moduleLocal, ...importedLocals, ...mod.hooks.map((h) => h.name), 'hasProvider']);
    const cls = new AngularScope(hook, alloc, facts, false, api, diag, (name) => ctx.oracle?.typeOf(ctx.sourceFile, hook.name, name) ?? null);
    cls.isList = isList;
    cls.framerReducedMotion = framerReducedMotion;
    statements.push(emitHook(hook, cls, (name) => { const type = ctx.oracle?.typeOf(ctx.sourceFile, hook.name, name) ?? null; return type ? rewriteImportTypes(mapReactTypes(type, 'angular', facts.reactNames, typeImports), ctx) : null; }));
    typeImports.push(...cls.typeImports);
    // the module helpers a hook's code calls (its `useId()` counts on `nextId`), as a component's do
    for (const h of ['__nextId', '__elementBox', '__live', '__given', '__lazyBox', '__hasProvider']) if (cls.uses.has(h)) helpers.add(h);
  }

  // the module's template bank (bank/plan.ts): a component of only `<ng-template>`s, one per markup value of its data,
  // printed by the same template printer as the module's components and declared before the data that names them
  // (and one per element its render helpers return: bank/helpers.ts)
  const bank: ComponentIR | null = bankClassName ? bankComponent(mod, bankClassName) : null;
  if (bank) taken.add(bank.name);
  const bankStatements: t.Statement[] = [];
  // M4: a kept piece's `let-` variables are typed where its code reads them (a helper's parameters and values where it
  // declares them, the component's values where the element reads them), not guessed: a handler the template moves
  // into the bank class takes them as typed parameters
  const keptInits = (p: { jsx: t.Node }, fn: t.Node | null): Map<string, { id: t.Identifier; init: t.Expression | null }> => {
    const out = fn && (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn) || t.isFunctionDeclaration(fn)) ? helperInits(fn) : new Map<string, { id: t.Identifier; init: t.Expression | null }>();
    t.traverse(p.jsx, (n, ancestors) => {
      if (!t.isIdentifier(n) || out.has(n.name)) return;
      const parent = ancestors[ancestors.length - 1];
      if (parent && (t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && parent.key === 'property' && !parent.node.computed) return;
      if (parent && (t.isObjectProperty(parent.node) || t.isJSXAttribute(parent.node)) && parent.key === 'key') return;
      if (parent && t.isFunction(parent.node) && parent.key === 'params') return;
      out.set(n.name, { id: n, init: null });
    });
    return out;
  };
  const pieces = [...bankedHelpers.flatMap((h) => h.pieces.map((p) => ({ ...p, inits: helperInits(h.fn) }))), ...keptPlans.flatMap((k) => [...k.sites.flatMap((w) => w.pieces.map((p) => ({ ...p, inits: keptInits(p, null) }))), ...k.helpers.flatMap((w) => w.pieces.map((p) => ({ ...p, inits: keptInits(p, w.kept.item.kind === 'function' ? w.kept.item.node : null) }))), ...k.writes.flatMap((w) => w.pieces.map((p) => ({ ...p, inits: keptInits(p, null) })))])];
  // the module names the helpers' markup reads are the bank's too
  if (bank) for (const p of pieces) for (const n of p.moduleNames) bank.moduleNames.add(n);
  for (const comp of bank ? [...mod.components, bank] : mod.components) {
    if (inline.has(comp.name)) continue;
    const alloc = new NameAllocator([...comp.bindings.keys(), ...moduleLocal, ...mod.components.map((c) => c.name), 'toPx', 'toStyle', 'nextId', 'lazyBox', 'hasProvider']);
    // an error about the component with no line of its own points at the component (see sparesUnusedComponents)
    const compDiag = (code: string, message: string, severity: Severity = 'warning', line?: number): void => diag(code, message, severity, line ?? (severity === 'error' ? comp.line : undefined));
    const cls = new AngularScope(comp, alloc, facts, true, api, compDiag, (name) => ctx.oracle?.typeOf(ctx.sourceFile, comp.name, name) ?? null);
    cls.isList = isList;
    cls.framerReducedMotion = framerReducedMotion;
    // (a Framer DOM hook converted here reads the ref's `.current` only: see motion-hooks.ts)
    const convertedHook = (i: ScriptItem): boolean => i.kind === 'hook' && i.source === 'motion' && typeof motionHookPlan(i.hook, i.call, i.id) === 'object' && motionHookPlan(i.hook, i.call, i.id) !== null;
    const rootsOf = (items: ScriptItem[]): t.Node[] => [...items.flatMap((i) => Object.values(i).filter((v): v is t.Node => !!v && typeof v === 'object' && 'type' in v)), ...templateExpressions(comp.template)];
    // whether code passes the ref on whole (not its `.current`, not the `ref={…}` attribute that fills it)
    const passesWhole = (roots: t.Node[], name: string): boolean =>
      roots.some((root) => {
        if (t.isIdentifier(root) && comp.refs.get(root) === name) return false;
        let whole = false;
        t.traverse(root, (n, ancestors) => {
          const parent = ancestors[ancestors.length - 1]?.node;
          if (!t.isIdentifier(n) || comp.refs.get(n) !== name || (parent && t.isJSXExpressionContainer(parent))) return;
          if (!(parent && t.isMemberExpression(parent) && parent.object === n && !parent.computed && t.isIdentifier(parent.property, { name: 'current' }))) whole = true;
        });
        return whole;
      });
    cls.escapesToReaders = (name) => {
      const rest = comp.items.filter((i) => !convertedHook(i));
      // passed on only to a converted hook, which reads its `.current`
      if (rest.length < comp.items.length && !passesWhole(rootsOf(rest), name)) return true;
      return escapesOnlyToReaders(comp, rootsOf(comp.items), name, calleeCode);
    };
    forwardingCallbacks(comp);
    cls.asksForChildren = asksForChildren(comp, childOfAny);
    declareProps(comp, cls, ctx, motionPropsNames(mod));
    cls.forwardEl = comp.items.find((i): i is Extract<ScriptItem, { kind: 'forward' }> => i.kind === 'forward')?.ref ?? null;
    for (const [name, tag] of componentRefs(comp)) {
      const child = childOf(tag);
      if (child && (own.has(tag) || imported.has(tag))) cls.componentRefs.set(name, { tag, element: forwardsElement(child) });
    }
    childrenInCode(comp, cls);
    for (const item of comp.items) declareItem(item, comp, cls);
    declareHandles(comp, cls, ctx);
    const providers = declareProviders(comp, cls, ctx);
    finishMembers(cls);
    constructorItems(comp, cls);
    for (const st of cls.ctor) snapshotIn(st, cls.signals(), cls.queries());
    if (cutLeftoverJsx(cls.ctor) || cls.members.some((m) => t.isClassProperty(m.node) && m.node.value && cutLeftoverJsx([t.expressionStatement(m.node.value)]))) diag('jsx-in-script', `${comp.name} builds elements in script code, which have no form outside a template.`, 'error');
    // render helpers: each call written in place, its values as @let
    for (const f of writeFragmentsInPlace(comp, true)) diag('jsx-in-script', f.reason, 'error');
    // markup the component's own markup holds in a prop's data: an <ng-template> of this template, which the
    // attribute reads by name (see markup-values.ts), or not converted and said why
    const valueNames = (comp.markupValues ?? []).map((v) => v.name);
    if (valueNames.length && comp !== bank) {
      const why = markupValuesPrinted(comp, receivesMarkup);
      if (why) {
        diag('jsx-in-expression', `${comp.name} passes data holding markup (${valueNames.join(', ')}): Angular holds each piece as an <ng-template> of ${comp.name} only where the component receiving the data renders it as a template, and here ${why}. Not converted; the data passes undefined in its place.`, 'error');
        withoutMarkupValues(comp.template, new Set(valueNames));
        comp.markupValues = [];
      }
    }
    // classes that count or cross element positions, where a component's host element sits between (host-boundary.ts)
    // (H6: a child in the host form is its own element, with no host between: host-form.ts)
    // (M5: so is a child in the plain host form: plainHostFor)
    if (comp !== bank) for (const gap of hostBoundaryGaps(comp, (tag) => (inline.has(tag) || deps.svg.hosts.has(tag) || (hostFormOf(childOf(tag)) && !hostFormOf(childOf(tag))?.contents) || (!hostFormOf(childOf(tag)) && plainHostFor(childOf(tag))) ? null : childOf(tag)), (tag) => (inline.has(tag) ? null : childOf(tag)))) compDiag('angular-host-element', gap.message, 'warning', gap.line ?? undefined);
    // a forwarded ref put on child components whose handles this one passes on (passed-handle.ts)
    if (comp !== bank && comp.forwardRef) cls.passed = planPassedHandle(comp, cls, mod, ctx, deps);
    const template = new AngularTemplate(comp, cls, deps);
    const shownRefs = refsShown(comp, cls);
    template.prepareLets();
    const valueTemplates = template.markupValues(comp.markupValues ?? []);
    const pieceTemplates = comp === bank ? template.bankPieces(pieces) : () => '';
    const body = template.node(comp.template, '');
    declarePassedHandle(cls);
    const markup = template.letBlock() + body + valueTemplates() + pieceTemplates() + template.sharedSlotTemplates();
    for (const h of ['__toPx', '__toStyle', '__nextId', '__elementBox', '__live', '__given', '__lazyBox', '__hasProvider']) if (cls.uses.has(h)) helpers.add(h);
    // the style helpers the template calls are module functions: the class exposes them
    if (cls.uses.has('__toPx')) cls.exposed.add('toPx');
    if (cls.uses.has('__toStyle')) cls.exposed.add('toStyle');
    // module names and globals the template reads, as class fields
    for (const name of [...cls.exposed].sort()) {
      if (cls.has(name)) continue;
      // a name that is no module value, component, import or global was a value built from elements, which was not converted
      if (!moduleLocal.has(name) && !ownClasses.has(name) && !importedLocals.has(name) && !isPageGlobal(name) && name !== 'toPx' && name !== 'toStyle') {
        diag('jsx-in-script', `${comp.name} reads ${name}, which is built from elements and was not converted.`, 'error');
        // a placeholder that renders nothing where the template reads it, so the file still compiles: a function
        // returning null where it is called (`{{ cell(row, col) }}`), an object of nulls where a member is read
        // (`{{ parts.out }}`), null otherwise
        const at = `(?<![\\w$.])${name.replace(/\$/g, '\\$')}`;
        const nul = t.tsNullKeyword();
        if (new RegExp(`${at}\\(`).test(markup)) {
          const rest = Object.assign(t.restElement(t.identifier('_args')), { typeAnnotation: t.tsTypeAnnotation(t.tsArrayType(t.tsUnknownKeyword())) });
          cls.member(ORDER.exposed, name, t.arrowFunctionExpression([], t.nullLiteral()), { raw: false, type: t.tsFunctionType(null, [rest], t.tsTypeAnnotation(nul)) });
        } else if (new RegExp(`${at}(\\?\\.|\\.|\\[)`).test(markup)) {
          cls.member(ORDER.exposed, name, t.objectExpression([]), { raw: false, type: t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), nul])) });
        } else cls.member(ORDER.exposed, name, t.nullLiteral(), { raw: false, type: nul });
        continue;
      }
      if (ownClasses.has(name)) cls.values.add(name);
      cls.member(ORDER.exposed, name, t.identifier(name), { raw: false });
    }
    // a generic component is a generic class (Angular infers T from the bound inputs)
    const classParams = comp.typeParams ? cls.types(t.cloneNode(comp.typeParams, true)) : null;
    typeImports.push(...cls.typeImports);
    for (const name of cls.motionImports) motionFunctions.add(name);
    if (cls.motionType) motionTypeUsed = true;
    coreStatements.push(...cls.cores.flat().map((st) => rewriteImportTypes(mapReactTypes(st, 'angular', facts.reactNames, typeImports), ctx)));
    // the class's own type parameters (`CdPlayer<D>` reading `Props<D>` members) are no import
    const ownTypeParams = new Set(comp.typeParams?.params.map((p) => p.name) ?? []);
    for (const { type, file } of cls.foreign) {
      t.traverseFast(type, (n) => {
        if (!t.isTSTypeReference(n) || !t.isIdentifier(n.typeName)) return;
        const name = n.typeName.name;
        if (moduleLocal.has(name) || GLOBAL_TYPES.has(name) || ownTypeParams.has(name)) return;
        const where = foreignTypeSource(name, file, outPath, ctx);
        if (where) foreignTypes.push({ source: where.source, name, imported: where.imported });
      });
    }
    drawAgain(comp, cls, markup, shownRefs);
    // the decorator
    const uses = [...cls.uses].filter((u) => !u.startsWith('__'));
    // a component drawn inside SVG content is selected on the SVG <g> its parent writes (see svg-hosts.ts)
    const svgHost = deps.svg.hosts.has(comp.name);
    const selector = svgHost ? `g[${svgHostAttribute(selectorOf(comp.name))}]` : selectorOf(comp.name);
    // (the bank is never in a template: no selector, no host; it is declared before the file's components and UI SDK
    // directives, so one it renders is a forward reference, read when the bank is first used)
    const meta: t.ObjectProperty[] = [
      ...(comp === bank ? [] : [t.objectProperty(t.identifier('selector'), t.stringLiteral(selector))]),
      t.objectProperty(t.identifier('changeDetection'), t.memberExpression(t.identifier(api('ChangeDetectionStrategy')), t.identifier('OnPush'))),
    ];
    const later = (u: string): boolean => comp === bank && (mod.components.some((c) => c.name === u) || angularUiSdkDirectives(mod).has(u));
    if (uses.length) meta.push(t.objectProperty(t.identifier('imports'), t.arrayExpression(uses.sort().map((u) => (later(u) ? t.callExpression(t.identifier(api('forwardRef')), [t.arrowFunctionExpression([], t.identifier(u))]) : t.identifier(u))))));
    if (providers.length) meta.push(t.objectProperty(t.identifier('providers'), t.arrayExpression(providers)));
    // the host renders no box of its own, as a React component has no wrapper element (a <g> draws none either way)
    if (comp !== bank && svgHost) diag('angular-svg-host', `${comp.name} is drawn inside <svg>: its host is an SVG <g ${svgHostAttribute(selectorOf(comp.name))}> its parent writes, with ${comp.name}'s shapes inside it. The drawing is React's; the DOM has one <g> more around them than React renders (a CSS selector such as svg > circle no longer matches them).`, 'info', comp.line);
    else if (comp !== bank) meta.push(t.objectProperty(t.identifier('host'), t.objectExpression([t.objectProperty(t.identifier('style'), t.stringLiteral('display: contents'))])));
    if (styleUrls.length) meta.push(styleUrls.length === 1 ? t.objectProperty(t.identifier('styleUrl'), t.stringLiteral(styleUrls[0] ?? '')) : t.objectProperty(t.identifier('styleUrls'), t.arrayExpression(styleUrls.map((u) => t.stringLiteral(u)))));
    if (cls.styles.length) meta.push(t.objectProperty(t.identifier('styles'), t.arrayExpression(cls.styles)));
    // a React stylesheet is global: no view encapsulation
    if (styleUrls.length || cls.styles.length) meta.push(t.objectProperty(t.identifier('encapsulation'), t.memberExpression(t.identifier(api('ViewEncapsulation')), t.identifier('None'))));
    meta.push(t.objectProperty(t.identifier('template'), templateLiteral(markup)));
    const members = cls.members.sort((a, b) => a.order - b.order).map((m) => m.node);
    if (cls.ctor.length) members.push(t.classMethod('constructor', t.identifier('constructor'), [], t.blockStatement(cls.ctor)));
    if (cls.init.length) {
      const init = t.blockStatement(cls.init.map((s) => (cls.writtenInit.has(s) ? s : cls.types(cls.rewrite(s)))));
      snapshotIn(init, cls.signals(), cls.queries());
      const method = t.classMethod('method', t.identifier('ngOnInit'), [], init);
      method.returnType = t.tsTypeAnnotation(t.tsVoidKeyword());
      members.push(method);
    }
    // a member the class and its template never read goes (a value only an unconverted element would have read)
    // a `function` inside class code that reads the component through `this` is an arrow function
    for (const m of members) {
      for (const { method, line } of arrowFunctionsReadingThis(m))
        cls.warn('angular-object-this', `The object method ${method} reads its own object through \`this\` and also reads the component, which the class reads through \`this\` too: one method cannot have both; not converted.`, 'error', line ?? undefined);
      promisedEventMembers(m);
    }
    pruneMembers(members, angularNames(markup), { calls: PURE_CALLS, also: isIdCounter });
    // H6 (host form, host-form.ts): the root element is the host, its children the template
    const hostForm = comp !== bank ? hostFormOf(comp) : undefined;
    if (hostForm) {
      const hosted = hostedClass(hostForm, selectorOf(comp.name), markup, (name) => api(name));
      if (typeof hosted === 'string') diag('angular-host-form', `${comp.name}'s root is a Radix part its callers write as <${hostForm.tag}>, but ${hosted}: not converted.`, 'error', comp.line);
      else {
        applyHostedClass(meta, members, hosted, templateLiteral(hosted.template));
        for (const name of hosted.uses) cls.uses.add(name);
      }
    }
    // M5 (plain host form, host-form.ts plainHostFor): the root element is the host, its children the template; every
    // caller writes the element with the attribute (said, so a hand-written caller knows the form)
    const plainHost = comp !== bank && !hostForm && !svgHost ? plainHostFor(comp) : undefined;
    let hostless = false;
    if (plainHost) {
      const attribute = hostAttribute(selectorOf(comp.name));
      const extra = valueTemplates() + pieceTemplates() + template.sharedSlotTemplates();
      const hosted = hostedClass(plainHost, selectorOf(comp.name), template.letBlock() + body, (name) => api(name));
      if (typeof hosted === 'string') diag('angular-host-form', `${comp.name} has one root element, <${plainHost.tag}>, which its callers write as <${plainHost.tag} ${attribute}>, but ${hosted}: not converted.`, 'error', comp.line);
      else {
        applyHostedClass(meta, members, hosted, templateLiteral(hosted.template + extra));
        hostless = true;
        diag('angular-hostless', `${comp.name} is its root element on Angular: selector '${hosted.selector}', written <${plainHost.tag} ${attribute} …> by its callers (no <${selectorOf(comp.name)}> element around it), so classes that read positions (first:, last:, peer, *:, [&>…]) match as in React. A hand-written caller writes it that way too.`, 'info', comp.line);
      }
    }
    // H6: the Radix directives the template reads through the injector (a part's root its callers place it in)
    if (comp !== bank) for (const m of injectedMembers(comp, () => api('inject'), (name) => cls.uses.add(name))) members.unshift(m);
    // the bank's templates, by name, for the runtime (markup-node.directive.ts)
    if (comp === bank) members.push(...bankMembers([...valueNames, ...pieces.map((p) => p.name)], api));
    const klass = t.classDeclaration(t.identifier(comp.name), null, t.classBody(members), [t.decorator(t.callExpression(t.identifier(api('Component')), [t.objectExpression(meta)]))]);
    if (comp === bank) {
      asBank(klass, 'MarkupBank');
      // declared first, then each value of the data, which the data names: `const optionsIcon = markup(Bank, …)`
      bankStatements.push(klass, ...valueNames.map((v) => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(v), t.callExpression(t.identifier(markupFn), [t.identifier(comp.name), t.stringLiteral(v), t.objectExpression([])]))])));
    }
    if (classParams) klass.typeParameters = classParams;
    if (cls.init.length) klass.implements = [t.tsExpressionWithTypeArguments(t.identifier(api('OnInit')))];
    const exported = comp.exported || mod.exportedNames.has(comp.name) || mod.defaultExport === comp.name;
    // (a component read as a value is not imported into the decorator, but its class is kept and declared first)
    const declared = exported ? t.exportNamedDeclaration(klass) : klass;
    // (M5: the form a hand-written caller must write, at the class)
    if (plainHost && hostless) t.addComment(declared, 'leading', ` Hostless: this component is its root element; write it as <${plainHost.tag} ${hostAttribute(selectorOf(comp.name))}>, not <${selectorOf(comp.name)}>. `, false);
    classes.push({ name: comp.name, node: declared, uses: new Set([...cls.uses, ...cls.values]), controlsHost: cls.controlsHost });
  }

  // module-level helpers the templates use
  const helperCode: string[] = [];
  if (helpers.has('__toPx')) helperCode.push("/** React's rule for style numbers: px, except zero. */\nfunction toPx(value: unknown): string | null {\n  return typeof value === 'number' ? (value === 0 ? '0' : `${value}px`) : value == null || value === false ? null : String(value);\n}");
  if (helpers.has('__toStyle')) helperCode.push("/** A React style object as Angular's [style] takes it: numbers get px. */\nfunction toStyle(style: Record<string, unknown> | null | undefined): Record<string, string> {\n  const out: Record<string, string> = {};\n  for (const [key, value] of Object.entries(style ?? {})) if (value != null && value !== false) out[key.startsWith('--') ? key : key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)] = typeof value === 'number' && value !== 0 && !key.startsWith('--') && !/^(opacity|zIndex|fontWeight|lineHeight|flex|flexGrow|flexShrink|order|scale|zoom)$/.test(key) ? `${value}px` : String(value);\n  return out;\n}");
  if (helpers.has('__nextId')) helperCode.push('let nextId = 0;');
  if (helpers.has('__lazyBox')) helperCode.push("/** React's `useRef(first)` for a box handed on while the component is built: its first value is made at its first read, once the inputs are set, as React makes it at the first render. */\nfunction lazyBox<T>(first: () => T): { current: T } {\n  let made = false;\n  let value = undefined as T;\n  return {\n    get current(): T {\n      if (!made) {\n        value = first();\n        made = true;\n      }\n      return value;\n    },\n    set current(next: T) {\n      value = next;\n      made = true;\n    },\n  };\n}");
  if (helpers.has('__hasProvider')) {
    for (const name of ['ProviderToken', 'Signal']) typeImports.push({ source: '@angular/core', name });
    helperCode.push(`/** Whether a component above provides the context. Its value is not read: it may be made from inputs, which Angular sets after it has built everything inside. */\nfunction hasProvider<T>(context: ProviderToken<Signal<T>>, value: Signal<T>): boolean {\n  return value !== ${api('inject')}(${api('EnvironmentInjector')}).get(context);\n}`);
  }
  if (helpers.has('__live')) helperCode.push('/** An options object whose values are read when asked for, so a hook sees the current inputs, as React passes them on each render. */\nfunction live<T extends object>(read: { [K in keyof T]: () => T[K] }): T {\n  return new Proxy({} as T, {\n    get: (_, key) => (key in read ? read[key as keyof T]() : undefined),\n    has: (_, key) => key in read,\n    ownKeys: () => Reflect.ownKeys(read),\n    getOwnPropertyDescriptor: (_, key) => (key in read ? { value: read[key as keyof T](), enumerable: true, configurable: true } : undefined),\n  });\n}');
  if (helpers.has('__given')) helperCode.push('/** The props a parent gave: an input it left unset is no key, as a prop React was not passed. */\nfunction given<T extends object>(props: T): { [K in keyof T]?: Exclude<T[K], undefined> } {\n  const out: { [K in keyof T]?: Exclude<T[K], undefined> } = {};\n  for (const key of Object.keys(props) as (keyof T)[]) {\n    const value = props[key];\n    if (value !== undefined) out[key] = value as Exclude<T[keyof T], undefined>;\n  }\n  return out;\n}');
  if (helpers.has('__elementBox')) helperCode.push('/** An element query as the `{ current }` object React code passes around (always the element as it is now). */\nfunction elementBox<T>(read: () => T | undefined): { readonly current: T | null } {\n  return {\n    get current() {\n      return read() ?? null;\n    },\n  };\n}');
  const helperBody = helperCode.length ? helperStatements(helperCode.join('\n\n')) : [];

  // a component of the file no template renders, no table names and nothing exports (its only use was in markup that was not
  // converted): no class
  const [first, last] = aroundClasses(moduleStatements, [...classes.map((c) => c.name), ...mod.aliases.keys()]);
  const named = namesIn(last);
  const rendered = new Set([...classes.flatMap((c) => [...c.uses]), ...classes.map((c) => c.name).filter((name) => named.has(name))]);
  const aliased = new Set(mod.aliases.values());
  const live = classes.filter((c) => t.isExportNamedDeclaration(c.node) || rendered.has(c.name) || aliased.has(c.name) || mod.defaultExport === c.name || [...mod.aliases].some(([alias, name]) => name === c.name && rendered.has(alias)));
  const ordered = dependencyOrder(live).map((name) => live.find((c) => c.name === name)?.node).filter((n): n is t.Statement => !!n);
  const reexports = mod.reexports.flatMap((r) => rewriteReexport(r, outPath, ctx));
  const tail: t.Statement[] = [];
  if (mod.defaultExport && classes.some((c) => c.name === mod.defaultExport)) tail.push(t.exportDefaultDeclaration(t.identifier(mod.defaultExport)));
  // a name the file imports and exports again (`import { type Frame } from './prepare'; export type { Frame };`)
  tail.push(...exportedImports(mod, moduleLocal, new Set(classes.map((c) => c.name))));
  // another name for a component, once its class exists (a class is not hoisted)
  for (const [alias, name] of mod.aliases) {
    if (!classes.some((c) => c.name === name)) continue;
    const decl = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(alias), t.identifier(name))]);
    tail.push(mod.exportedNames.has(alias) ? t.exportNamedDeclaration(decl) : decl);
  }
  // nothing the file declares stays unless the classes read it: a template reads only its class's members
  const [pruned = []] = pruneUnused([[...bankStatements, ...first, ...helperBody, ...coreStatements, ...statements, ...ordered, ...reexports, ...tail, ...last]], new Set(), { calls: PURE_CALLS, also: isIdCounter });
  // types the checker wrote as `import('./x').T` point at the output files
  // Framer Motion's React element prop types (`HTMLMotionProps<'button'>`) have no meaning on Angular: unknown, as
  // React's own element attribute types are (the inputs come from the props the component names)
  const reactMotionTypes = new Set(mod.imports.flatMap((d) => (classifyImport(d.source.value) === 'motion' ? motionImports(d, () => undefined, () => undefined) : [])));
  // (but `DOMMotionComponents`, Framer's motion element per tag name, is named for its keys: the DOM's tag names; and
  // `UseInViewOptions`, where the file calls motion's inView, is that function's options, which the hook passes on)
  const motionType = (name: string): t.TSType => {
    if (name === 'DOMMotionComponents') return t.tsIntersectionType([t.tsTypeReference(t.identifier('HTMLElementTagNameMap')), t.tsTypeReference(t.identifier('SVGElementTagNameMap'))]);
    if (name === 'UseInViewOptions' && motionFunctions.has('inView')) {
      const params = t.tsTypeReference(t.identifier('Parameters'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier('inView'))]));
      return t.tsTypeReference(t.identifier('NonNullable'), t.tsTypeParameterInstantiation([t.tsIndexedAccessType(params, t.tsLiteralType(t.numericLiteral(2)))]));
    }
    const unknown = t.tsUnknownKeyword();
    motionUnknowns.add(unknown);
    return unknown;
  };
  // an assertion to one (`{ … } as MotionStyle`) asserts nothing on Angular: the value stands without it, typed as it
  // is (`as unknown` would hide its type from the binding that reads it)
  const motionUnknowns = new WeakSet<t.Node>();
  // an interface extending one (`extends MotionProps`) extends nothing in its place
  const motionHeritage = (h: NonNullable<t.TSInterfaceDeclaration['extends']>[number]): boolean => t.isIdentifier(h.expression) && reactMotionTypes.has(h.expression.name);
  // (nor does one extending a type made from it, `Omit<MotionProps, 'children'>`: its props are the component's inputs)
  const inHeritage = new WeakSet<t.Node>();
  const withoutMotionHeritage = (s: t.Statement): t.Statement => {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!t.isTSInterfaceDeclaration(d) || !d.extends?.length) return s;
    const copy = d.extends.some(motionHeritage) ? t.cloneNode(s, true, false) : s;
    const own = t.isExportNamedDeclaration(copy) ? copy.declaration : copy;
    if (t.isTSInterfaceDeclaration(own)) {
      own.extends = own.extends?.filter((h) => !motionHeritage(h));
      for (const h of own.extends ?? []) t.traverseFast(h, (x) => void inHeritage.add(x));
    }
    return copy;
  };
  // Framer's MotionProps, where the module plays motion elements, is the motion directive's: the props it plays (a value
  // spread on a motion element goes to `[motion]`, see motionSpreads)
  const directiveProps = classes.some((c) => c.uses.has(MOTION)) && reactMotionTypes.has('MotionProps');
  const motionTypeOf = (n: t.TSTypeReference, name: string): t.TSType => {
    if (!directiveProps || name !== 'MotionProps' || n.typeParameters || inHeritage.has(n)) return motionType(name);
    const type = t.tsTypeReference(t.identifier('MotionProps'));
    DIRECTIVE_TYPES.add(type);
    motionTypeUsed = true;
    return type;
  };
  const body = dedupeUnions(renameDecoratorNamedClasses(withoutDoubleExports(pruned).map((s) => rewriteImportTypes(reactMotionTypes.size ? (transform(withoutMotionHeritage(s), (n) => (t.isTSTypeReference(n) && !DIRECTIVE_TYPES.has(n) && t.isIdentifier(n.typeName) && reactMotionTypes.has(n.typeName.name) ? motionTypeOf(n, n.typeName.name) : t.isTSAsExpression(n) && motionUnknowns.has(n.typeAnnotation) ? n.expression : null)) as t.Statement) : s, ctx))));
  for (const [from, to] of renameTypesNamedLikeClasses(body)) diag('angular-type-renamed', `The type ${from} shares its name with the component class ${from}, which is a type itself on Angular: it is ${to} here, and a file that imports the type ${from} gets the class instead.`, 'info');
  const leftovers = leftoverReactValues(mod, body);
  for (const name of leftovers) diag('react-api', `${name} (React) is not converted for Angular: the emitted code still calls it.`, 'error');
  // a placeholder named like an Angular decorator the file imports (React's `Component`, a class component's base) takes
  // another name, and so do its reads (never the decorators themselves)
  const placeholders = leftovers.map((name) => (DECORATOR_NAMES.has(name) ? `React${name}` : name));
  for (const name of leftovers) {
    if (!DECORATOR_NAMES.has(name)) continue;
    for (const s of body) {
      t.traverse(s, (n, ancestors) => {
        const parent = ancestors[ancestors.length - 1]?.node;
        if (!t.isIdentifier(n, { name }) || ancestors.some((a) => t.isDecorator(a.node))) return;
        if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return;
        if (parent && (t.isObjectProperty(parent) || t.isClassProperty(parent) || t.isClassMethod(parent)) && parent.key === n && !parent.computed) return;
        n.name = `React${name}`;
      });
    }
  }
  // each stays declared, as a placeholder that does nothing, so the refused file still compiles (no dangling name): a
  // function, unless the code only reads members of it (`Children.map` is called through a member; a template calls
  // what it reads)
  const membersOnly = new Set<string>(placeholders);
  for (const s of body) {
    t.traverseFast(s, (n) => {
      if ((t.isCallExpression(n) || t.isNewExpression(n)) && t.isIdentifier(n.callee)) membersOnly.delete(n.callee.name);
      if (t.isClassProperty(n) && t.isIdentifier(n.value)) membersOnly.delete(n.value.name);
    });
  }
  const called = new Set(placeholders.filter((name) => !membersOnly.has(name)));
  body.unshift(
    ...placeholders.map((name) => {
      const id = t.identifier(name);
      let value: t.Expression;
      if (called.has(name)) {
        const rest = t.restElement(t.identifier('_args'));
        rest.typeAnnotation = t.tsTypeAnnotation(t.tsArrayType(t.tsUnknownKeyword()));
        value = t.arrowFunctionExpression([rest], t.identifier('undefined'));
      } else {
        id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUndefinedKeyword()])));
        value = t.objectExpression([]);
      }
      const stmt = t.variableDeclaration('const', [t.variableDeclarator(id, value)]);
      t.addComment(stmt, 'leading', ` antheo-morph: not converted: ${name} is React's (see the react-api diagnostic) `, false);
      return stmt;
    }),
  );

  const set = new ImportSet();
  for (const decl of mod.imports) {
    // Framer Motion: what `motion` shares comes from it; the element props are the motion directive's
    if (classifyImport(decl.source.value) === 'motion') motionImports(decl, (source, imported, local) => set.named(source, imported, local), (source, imported, local) => set.type(source, imported, local));
    else addOriginalImport(decl, set, outPath, ctx);
  }
  for (const [name, local] of [...core].sort(([a], [b]) => a.localeCompare(b))) set.named('@angular/core', name, local);
  // UI SDK's directives (targets/angular/ui-sdk): what they use, named where the file has no import of it already
  for (const i of angularUiSdkImports(mod)) {
    if (i.source === '@angular/core' && core.has(i.name)) continue;
    if (i.type) set.type(i.source, i.name);
    else set.named(i.source, i.name);
  }
  if (classes.some((c) => c.uses.has('LucideDynamicIcon'))) set.named('@lucide/angular', 'LucideDynamicIcon');
  if (classes.some((c) => c.uses.has('NgTemplateOutlet'))) set.named('@angular/common', 'NgTemplateOutlet');
  if (classes.some((c) => c.uses.has('NgComponentOutlet'))) set.named('@angular/common', 'NgComponentOutlet');
  // the helper directives (bindRef, spreadProps, motion) are files of their own, written once per conversion
  // (the bank runtime also where the file only declares a bank: its values are made with its `markup`)
  // (and where a UI SDK part binds the element a markup value renders: its directive calls the runtime's markupPart)
  const markupPart = angularUiSdkMarkupPart(mod);
  const controlsHost = classes.some((c) => c.controlsHost);
  const directives = HELPER_DIRECTIVES.filter((d) => classes.some((c) => c.uses.has(d.name)) || ((bank !== null || markupPart) && d.name === MARKUP_NODE) || (controlsHost && d.name === CONTROLLED));
  if (markupPart) set.named(importPath(outPath, MARKUP_NODE_PATH), 'markupPart');
  if (bank) {
    set.named(importPath(outPath, MARKUP_NODE_PATH), 'markup', markupFn);
    set.type(importPath(outPath, MARKUP_NODE_PATH), 'MarkupBank');
    // (A6: the node type kept values name in their code, bank/kept.ts; imported only where the code names it)
    if (keptPlans.length) set.type(importPath(outPath, MARKUP_NODE_PATH), MARKUP_NODE_TYPE);
  }
  if (helperUse.isMarkup) set.named(importPath(outPath, MARKUP_NODE_PATH), 'isMarkup', isMarkupFn);
  for (const name of motionFunctions) set.named('motion', name);
  const motionFile = HELPER_DIRECTIVES.find((d) => d.name === MOTION);
  if (motionTypeUsed && motionFile) set.type(importPath(outPath, motionFile.path), 'MotionProps');
  for (const d of directives) {
    set.named(importPath(outPath, d.path), d.name);
    if (controlsHost && d.name === CONTROLLED) set.named(importPath(outPath, d.path), CONTROL_FIELD, controlFieldFn);
  }
  // R3 (Radix on Angular): the radix-ng directives the templates use, from their entry points
  // (M3: a directive of morph's own Radix core is imported from its file in the output, radix/cores)
  for (const [name, from] of angularRadixImports(classes.flatMap((c) => [...c.uses]))) set.named(angularRadixSource(from, outPath, ctx.diagnostics, ctx.helperPath), name);
  for (const ti of typeImports) set.type(ti.source, ti.name);
  for (const ti of foreignTypes) if (!set.locals().has(ti.name)) set.type(ti.source, ti.imported, ti.name);
  const used = namesIn(body);
  const declarations = mergeTypeImports(set.declarations(used).filter((d) => !(d.specifiers.length === 0 && isSheet(d.source.value))));
  if (!mod.components.length && !mod.hooks.length && !body.length && !declarations.length) return [{ path: outPath, contents: 'export {};\n', kind: 'module' }];
  const printed = printProgram([...declarations, ...body], { decoratorsBeforeExport: true }) + NL;
  // library calls newer than Angular's default ES2022 `lib`: said, with the setting the project needs
  const needs = libraryNeeds(printed);
  if (needs) diag('angular-lib', `${outPath} calls ${needs.calls.join(', ')} (${needs.edition}); an Angular project compiles against ES2022 by default and needs "lib": ["${needs.edition}", "dom"] in its tsconfig.json for it.`, 'warning');
  return [{ path: outPath, contents: printed, kind: mod.components.length ? 'component' : 'module' }, ...helperFiles(ctx.diagnostics, directives)];
}
