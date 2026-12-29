import * as t from '@babel/types';
import { domAttributeName } from '../../ir/dom.js';
import type { WebTarget } from '../../types.js';
import { transform } from '../../ir/rewrite.js';
import { typeRefName } from '../../ir/lower.js';

/** A type import a mapped type needs, e.g. { source: 'vue', name: 'CSSProperties' }. */
export interface TypeImport {
  source: string;
  name: string;
  /** the name it is imported as, when another (a React type of the same name) is taken */
  local?: string;
}

// React 19.2's SubmitEvent (onSubmit), InputEvent (onBeforeInput) and ToggleEvent (onToggle) are the DOM's events of
// those names, which Vue's and Svelte's handlers for them take too
const DOM_EVENTS = new Set(['MouseEvent', 'KeyboardEvent', 'PointerEvent', 'FocusEvent', 'DragEvent', 'TouchEvent', 'WheelEvent', 'AnimationEvent', 'TransitionEvent', 'ClipboardEvent', 'CompositionEvent', 'SubmitEvent', 'InputEvent', 'ToggleEvent']);
const GENERIC_EVENTS = new Set(['ChangeEvent', 'FormEvent', 'SyntheticEvent', 'UIEvent', 'BaseSyntheticEvent', 'InvalidEvent']);

/** React's HTML attribute types under their Svelte names. */
const SVELTE_ATTRS: Record<string, string> = {
  HTMLAttributes: 'HTMLAttributes', AllHTMLAttributes: 'HTMLAttributes', ButtonHTMLAttributes: 'HTMLButtonAttributes',
  InputHTMLAttributes: 'HTMLInputAttributes', AnchorHTMLAttributes: 'HTMLAnchorAttributes', ImgHTMLAttributes: 'HTMLImgAttributes',
  TextareaHTMLAttributes: 'HTMLTextareaAttributes', SelectHTMLAttributes: 'HTMLSelectAttributes', LabelHTMLAttributes: 'HTMLLabelAttributes',
  FormHTMLAttributes: 'HTMLFormAttributes', CanvasHTMLAttributes: 'HTMLCanvasAttributes', VideoHTMLAttributes: 'HTMLVideoAttributes',
  SVGProps: 'SVGAttributes', SVGAttributes: 'SVGAttributes',
};
const VUE_ATTRS = new Set(['HTMLAttributes', 'ButtonHTMLAttributes', 'InputHTMLAttributes', 'AnchorHTMLAttributes', 'ImgHTMLAttributes', 'TextareaHTMLAttributes', 'SelectHTMLAttributes', 'LabelHTMLAttributes', 'FormHTMLAttributes', 'CanvasHTMLAttributes', 'VideoHTMLAttributes', 'SVGAttributes']);

/** Svelte attribute types are generic over the element only for the base HTMLAttributes. */
const SVELTE_GENERIC = new Set(['HTMLAttributes', 'SVGAttributes']);

function ref(name: string, params?: t.TSType[]): t.TSTypeReference {
  return t.tsTypeReference(t.identifier(name), params?.length ? t.tsTypeParameterInstantiation(params) : null);
}

function union(...types: t.TSType[]): t.TSUnionType {
  return t.tsUnionType(types);
}

const STRING_OR_NUMBER = (): t.TSType => union(t.tsStringKeyword(), t.tsNumberKeyword());

/**
 * React-only type names a module or component uses (from `import type { X } from 'react'` or `React.X`), mapped to the
 * target's own types. `reactNames` is the set of identifiers imported from react; `React.X` is always mapped.
 */
/** React names imported under another name, per module's set of React names: local → the name React exports. */
const ALIASES = new WeakMap<Set<string>, Map<string, string>>();

export function reactAlias(names: Set<string>, local: string, imported: string): void {
  const map = ALIASES.get(names) ?? new Map<string, string>();
  map.set(local, imported);
  ALIASES.set(names, map);
}

/** Modules (by their set of React names) whose project compiles with React 19's types (see ModuleIR.reactTypes19). */
const REACT_19 = new WeakSet<Set<string>>();

export function markReactTypes19(names: Set<string>): void {
  REACT_19.add(names);
}

/**
 * Angular modules (by their set of React names) that render markup held as data through the template bank
 * (targets/angular/bank): there React's element types are the bank runtime's node type, `{ source, name }` to import.
 * Set only by the Angular emitter, for such a module; unset, the mapping is the usual one.
 */
const ANGULAR_MARKUP_NODE = new WeakMap<Set<string>, { source: string; name: string }>();

export function angularMarkupNode(names: Set<string>, source: string, name: string): void {
  ANGULAR_MARKUP_NODE.set(names, { source, name });
}

/** Framer Motion types a module imports, per module's set of React names: local → the name Framer exports. */
const MOTION_TYPES = new WeakMap<Set<string>, Map<string, string>>();

export function motionTypeAlias(names: Set<string>, local: string, imported: string): void {
  const map = MOTION_TYPES.get(names) ?? new Map<string, string>();
  map.set(local, imported);
  MOTION_TYPES.set(names, map);
}

/** React's HTML attributes for a target with no attribute types (Angular): the common ones by name, any other. */
function attributeObject(): t.TSTypeLiteral {
  const member = (name: string, type: t.TSType): t.TSPropertySignature => Object.assign(t.tsPropertySignature(t.identifier(name), t.tsTypeAnnotation(type)), { optional: true });
  const index = t.tsIndexSignature([Object.assign(t.identifier('attribute'), { typeAnnotation: t.tsTypeAnnotation(t.tsStringKeyword()) })], t.tsTypeAnnotation(t.tsUnknownKeyword()));
  return t.tsTypeLiteral([
    member('className', t.tsStringKeyword()),
    member('style', ref('Record', [t.tsStringKeyword(), union(t.tsStringKeyword(), t.tsNumberKeyword())])),
    member('id', t.tsStringKeyword()),
    member('title', t.tsStringKeyword()),
    member('role', t.tsStringKeyword()),
    member('tabIndex', t.tsNumberKeyword()),
    index,
  ]);
}

/** Svelte's attribute type for an element written as `HTMLMotionProps<'button'>`. */
const SVELTE_TAG_ATTRS: Record<string, string> = { button: 'HTMLButtonAttributes', input: 'HTMLInputAttributes', a: 'HTMLAnchorAttributes', img: 'HTMLImgAttributes', textarea: 'HTMLTextareaAttributes', select: 'HTMLSelectAttributes', label: 'HTMLLabelAttributes', form: 'HTMLFormAttributes', canvas: 'HTMLCanvasAttributes', video: 'HTMLVideoAttributes' };

/**
 * A Framer Motion type whose target library names or shapes it differently, or null to keep it as imported:
 * `Variants` is motion-v's `variants` prop (motion-dom's `Variants` allows resolvers motion-v does not take), and
 * `HTMLMotionProps<'button'>` is an element's motion props and attributes (Svelte: the element's attributes, which the
 * action-based output passes on).
 */
function mapMotionType(imported: string, n: t.TSTypeReference, target: WebTarget, need: (source: string, name: string) => void): t.TSType | null {
  const first = n.typeParameters?.params[0];
  if (target === 'vue' && imported === 'Variants') {
    need('motion-v', 'MotionProps');
    return ref('NonNullable', [t.tsIndexedAccessType(ref('MotionProps'), t.tsLiteralType(t.stringLiteral('variants')))]);
  }
  if (imported === 'HTMLMotionProps' && first) {
    if (target === 'vue') {
      need('motion-v', 'MotionProps');
      need('motion-v', 'MotionHTMLAttributes');
      return t.tsIntersectionType([ref('MotionProps', [t.cloneNode(first, true)]), ref('MotionHTMLAttributes', [t.cloneNode(first, true)])]);
    }
    if (target === 'svelte') {
      const tag = t.isTSLiteralType(first) && t.isStringLiteral(first.literal) ? first.literal.value : '';
      const name = SVELTE_TAG_ATTRS[tag];
      need('svelte/elements', name ?? 'HTMLAttributes');
      return name ? ref(name) : ref('HTMLAttributes', [ref('HTMLElement')]);
    }
  }
  // (S4, Svelte) `motion` exports none of these React types of Framer's: `MotionProps` is motion-dom's
  // `MotionNodeOptions` (which `motion` re-exports) and React's `style` and `children` (a Svelte element's own attribute
  // and snippet); `UseInViewOptions` is `InViewOptions` with a ref for its root (Svelte holds the element itself);
  // `DOMMotionComponents` is keyed by the HTML and SVG tags, as the DOM's tag maps are (Svelte's SvelteHTMLElements
  // has an index signature, so its keys are any string)
  if (target === 'svelte' && imported === 'MotionProps') {
    need('motion', 'MotionNodeOptions');
    return ref('MotionNodeOptions');
  }
  if (target === 'svelte' && imported === 'UseInViewOptions') {
    // (motion does not export InViewOptions by name: the options inView takes)
    const inView = t.tsTypeQuery(t.tsImportType(t.stringLiteral('motion'), t.identifier('inView')));
    return ref('NonNullable', [t.tsIndexedAccessType(ref('Parameters', [inView]), t.tsLiteralType(t.numericLiteral(2)))]);
  }
  if (target === 'svelte' && imported === 'DOMMotionComponents') return t.tsIntersectionType([ref('HTMLElementTagNameMap'), ref('SVGElementTagNameMap')]);
  return null;
}

export function mapReactTypes<T extends t.Node>(node: T, target: WebTarget, reactNames: Set<string>, imports: TypeImport[]): T {
  const need = (source: string, name: string): void => {
    if (!imports.some((i) => i.source === source && i.name === name)) imports.push({ source, name });
  };
  const mapRef = (n: t.TSTypeReference): t.TSType | null => {
    const name = n.typeName;
    const motion = t.isIdentifier(name) ? MOTION_TYPES.get(reactNames)?.get(name.name) : undefined;
    if (motion) return mapMotionType(motion, n, target, need);
    const qualified = t.isTSQualifiedName(name) && t.isIdentifier(name.left) && (name.left.name === 'React' || name.left.name === 'JSX');
    const simple = t.isIdentifier(name) && reactNames.has(name.name);
    if (!qualified && !simple) return null;
    const base = (simple && t.isIdentifier(name) ? ALIASES.get(reactNames)?.get(name.name) : undefined) ?? typeRefName(n) ?? '';
    const params = n.typeParameters?.params ?? [];
    const first = params[0];
    if (base === 'ReactNode' || base === 'ReactElement' || base === 'Element' || base === 'ReactChild' || base === 'ReactPortal' || base === 'JSXElementConstructor') {
      if (target === 'svelte') {
        // beside a function in a union (`ReactNode | ((p: number) => ReactNode)`) a snippet would be a function too, and
        // code that tells the two apart (`typeof art === 'function' ? art(p) : art`) would call it as the render
        // function: there the markup comes through the function only (`() => snippet`), as on Vue
        if (besideFunction.has(n)) return union(t.tsStringKeyword(), t.tsNumberKeyword(), t.tsBooleanKeyword(), t.tsNullKeyword(), t.tsUndefinedKeyword());
        need('svelte', 'Snippet');
        return union(ref('Snippet'), t.tsStringKeyword(), t.tsNumberKeyword(), t.tsBooleanKeyword(), t.tsNullKeyword(), t.tsUndefinedKeyword());
      }
      // a module that renders markup held as data: the bank runtime's node (markup, text, a list, or nothing)
      const bank = target === 'angular' ? ANGULAR_MARKUP_NODE.get(reactNames) : undefined;
      if (bank) {
        need(bank.source, bank.name);
        return ref(bank.name);
      }
      // React's ReactNode includes booleans (`icon = true`); the markup part becomes a slot
      if (target === 'angular') return union(t.tsStringKeyword(), t.tsNumberKeyword(), t.tsBooleanKeyword(), t.tsNullKeyword(), t.tsUndefinedKeyword());
      // markup held as a value (in data, or passed as a prop's value) is a functional component, except beside a
      // function in a union (`ReactNode | ((p: number) => ReactNode)`), where a function is the render function
      if (besideFunction.has(n)) return union(t.tsStringKeyword(), t.tsNumberKeyword(), t.tsBooleanKeyword(), t.tsNullKeyword(), t.tsUndefinedKeyword());
      need('vue', 'FunctionalComponent');
      return union(ref('FunctionalComponent'), t.tsStringKeyword(), t.tsNumberKeyword(), t.tsBooleanKeyword(), t.tsNullKeyword(), t.tsUndefinedKeyword());
    }
    if (base === 'CSSProperties') {
      if (target === 'vue') {
        need('vue', 'CSSProperties');
        return ref('CSSProperties');
      }
      return ref('Record', [t.tsStringKeyword(), union(t.tsStringKeyword(), t.tsNumberKeyword(), t.tsUndefinedKeyword())]);
    }
    if (base === 'RefObject' || base === 'MutableRefObject' || base === 'Ref' || base === 'RefCallback' || base === 'ForwardedRef') {
      // every target hands refs around as `{ current }` boxes (a Vue element ref travels as a live box over its Ref),
      // so the type is the box. A mutable ref holds its value as given, and so does React 19's RefObject (`useRef(value)`
      // returns one; `useRef<T>(null)` is a RefObject<T | null>); the others may hold null.
      const inner = first ?? t.tsUnknownKeyword();
      const nullable = t.isTSNullKeyword(inner) || (t.isTSUnionType(inner) && inner.types.some((m) => t.isTSNullKeyword(m)));
      const exact = base === 'MutableRefObject' || (base === 'RefObject' && REACT_19.has(reactNames));
      const value = exact || nullable ? inner : union(inner, t.tsNullKeyword());
      const box = t.tsTypeLiteral([t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(value))]);
      // a ref of any kind may be a callback as well (`if (typeof ref === 'function') ref(el); else if (ref) ref.current =
      // el`), as React types it: `RefCallback<T>`, and `Ref<T>` / `ForwardedRef<T>` are a callback, a box or null
      if (base === 'RefObject' || base === 'MutableRefObject') return box;
      const callback = t.tsFunctionType(null, [Object.assign(t.identifier('instance'), { typeAnnotation: t.tsTypeAnnotation(nullable ? t.cloneNode(inner, true) : union(t.cloneNode(inner, true), t.tsNullKeyword())) })], t.tsTypeAnnotation(t.tsVoidKeyword()));
      if (base === 'RefCallback') return callback;
      return union(t.tsParenthesizedType(callback), box, t.tsNullKeyword());
    }
    if (base === 'SetStateAction' && first) {
      return union(first, t.tsFunctionType(null, [Object.assign(t.identifier('prev'), { typeAnnotation: t.tsTypeAnnotation(first) })], t.tsTypeAnnotation(first)));
    }
    if (base === 'Dispatch' && first) {
      return t.tsFunctionType(null, [Object.assign(t.identifier('value'), { typeAnnotation: t.tsTypeAnnotation(first) })], t.tsTypeAnnotation(t.tsVoidKeyword()));
    }
    // React's event types promise the element they are bound on (`PointerEvent<HTMLDivElement>`); the DOM's do not
    const on = (event: string): t.TSType => {
      // with no element named, React's own default (`Element`): the handler's element is still there, never null
      const element = first ?? t.tsTypeReference(t.identifier('Element'));
      const members = [t.tsPropertySignature(t.identifier('currentTarget'), t.tsTypeAnnotation(t.cloneNode(element, true)))];
      // ChangeEvent: the target is the field itself. Svelte's types of a handler do not say so, and what is read of it has
      // its type written there (written/events). React promises no more of the target of a FormEvent than that it is one
      if (target !== 'svelte' && /^(?:Change|Invalid)Event/.test(base) && first) members.push(t.tsPropertySignature(t.identifier('target'), t.tsTypeAnnotation(t.cloneNode(first, true))));
      return t.tsIntersectionType([ref(event), t.tsTypeLiteral(members)]);
    };
    if (DOM_EVENTS.has(base)) return on(base);
    if (GENERIC_EVENTS.has(base)) return on('Event');
    if (base.endsWith('EventHandler')) {
      // `ChangeEventHandler<HTMLSelectElement>` keeps its element in Svelte, whose own handler types carry it; Vue and
      // Angular hand on the plain DOM event
      const ev = base.slice(0, -'Handler'.length);
      const plain = DOM_EVENTS.has(ev) ? ev : 'Event';
      const eventType = target === 'svelte' ? on(plain) : ref(plain);
      return t.tsFunctionType(null, [Object.assign(t.identifier('event'), { typeAnnotation: t.tsTypeAnnotation(eventType) })], t.tsTypeAnnotation(t.tsVoidKeyword()));
    }
    if (base === 'ComponentType' || base === 'FC' || base === 'FunctionComponent' || base === 'ElementType' || base === 'ComponentClass') {
      if (target === 'angular') {
        need('@angular/core', 'Type');
        return base === 'ElementType' ? union(t.tsStringKeyword(), ref('Type', [t.tsUnknownKeyword()])) : ref('Type', [t.tsUnknownKeyword()]);
      }
      need(target === 'vue' ? 'vue' : 'svelte', 'Component');
      // an ElementType is a tag name or a component, and Vue's <component :is> takes either
      if (base === 'ElementType' && target === 'vue') return t.tsUnionType([t.tsStringKeyword(), ref('Component')]);
      if (base === 'ElementType') {
        need('svelte/elements', 'SvelteHTMLElements');
        const names = Object.assign(t.tsTypeOperator(ref('SvelteHTMLElements')), { operator: 'keyof' as const });
        return union(t.tsParenthesizedType(t.tsIntersectionType([names, t.tsStringKeyword()])), ref('Component', [t.tsAnyKeyword()]));
      }
      return ref('Component');
    }
    if (base === 'PropsWithChildren' && first) return first;
    if (base === 'Key') return STRING_OR_NUMBER();
    if (base === 'ComponentProps' || base === 'ComponentPropsWithoutRef' || base === 'ComponentPropsWithRef' || base === 'DetailedHTMLProps') {
      if (target === 'angular') return attributeObject();
      // (`ComponentProps<T>`: whatever the tag that is given takes)
      if (target === 'svelte' && t.isTSTypeReference(first) && t.isIdentifier(first.typeName) && !/Element$/.test(first.typeName.name)) return ref('Record', [t.tsStringKeyword(), t.tsAnyKeyword()]);
      // a component's props (`ComponentProps<typeof PaginationLink>`): Svelte's own ComponentProps of that component,
      // which the file imports under the same name
      if (target === 'svelte' && base === 'ComponentProps' && t.isTSTypeQuery(first) && t.isIdentifier(first.exprName) && /^[A-Z]/.test(first.exprName.name)) {
        need('svelte', 'ComponentProps');
        return ref('ComponentProps', [t.cloneNode(first, true)]);
      }
      // an element by its tag (`ComponentProps<'input'>`): that element's own attribute type, from the target's map of
      // elements (Vue's IntrinsicElementAttributes, Svelte's SvelteHTMLElements), so `type` on an input is typed
      const tag = t.isTSLiteralType(first) && t.isStringLiteral(first.literal) && /^[a-z][a-z0-9]*$/.test(first.literal.value) ? first.literal.value : null;
      if (tag) {
        const map = target === 'vue' ? 'IntrinsicElementAttributes' : 'SvelteHTMLElements';
        need(target === 'vue' ? 'vue' : 'svelte/elements', map);
        return t.tsIndexedAccessType(ref(map), t.tsLiteralType(t.stringLiteral(tag)));
      }
      if (target === 'vue') {
        need('vue', 'HTMLAttributes');
        return ref('HTMLAttributes');
      }
      need('svelte/elements', 'HTMLAttributes');
      return ref('HTMLAttributes', [ref('HTMLElement')]);
    }
    if (target === 'vue' && VUE_ATTRS.has(base === 'SVGProps' ? 'SVGAttributes' : base)) {
      const vueName = base === 'SVGProps' ? 'SVGAttributes' : base;
      need('vue', vueName);
      return ref(vueName);
    }
    if (target === 'svelte' && SVELTE_ATTRS[base]) {
      const svelteName = SVELTE_ATTRS[base] ?? 'HTMLAttributes';
      need('svelte/elements', svelteName);
      return SVELTE_GENERIC.has(svelteName) ? ref(svelteName, [first && !t.isTSLiteralType(first) ? first : ref('HTMLElement')]) : ref(svelteName);
    }
    // Angular has no attribute types: an object of attributes, whose named keys `Pick` and `Omit` keep
    if (target === 'angular' && (VUE_ATTRS.has(base) || base in SVELTE_ATTRS)) return attributeObject();
    // the value of one attribute (`HTMLInputTypeAttribute`, `HTMLAttributeAnchorTarget`, `AriaRole`): React spells
    // each as its known words or any other string, which is what every target's attribute takes
    if (/^HTML\w*Attribute(\w+)?$|^AriaRole$/.test(base) && !base.endsWith('Attributes')) return t.tsStringKeyword();
    return t.tsUnknownKeyword();
  };
  // React's ChangeEvent on a field (`ChangeEvent<HTMLTextAreaElement>`) types `target` as the field. Svelte's handler
  // types give the field as `currentTarget` only, and a change or input event is dispatched on the field itself, so a
  // function that takes one reads `event.currentTarget`: the same element, typed as Svelte's handler types say

  if (target === 'svelte') {
    t.traverseFast(node, (fn) => {
      if (!t.isFunction(fn)) return;
      for (const p of fn.params) {
        const type = t.isIdentifier(p) && t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null;
        if (!t.isIdentifier(p) || !t.isTSTypeReference(type) || !isFieldChangeEvent(type, reactNames)) continue;

        readTargetAsCurrent(fn, p.name);
      }
    });
  }
  // React's node types that sit beside a function type in a union (see the Vue case above), found before mapping
  const besideFunction = new WeakSet<t.Node>();
  t.traverseFast(node, (u) => {
    if (!t.isTSUnionType(u)) return;
    const members = u.types.map((m) => (t.isTSParenthesizedType(m) ? m.typeAnnotation : m));
    if (members.some((m) => t.isTSFunctionType(m))) for (const m of members) if (t.isTSTypeReference(m)) besideFunction.add(m);
  });
  return transform(node, (n) => {
    if (target === 'svelte' && t.isTSTypeReference(n) && isOfAttributes(n)) svelteKeys(n.typeParameters?.params[1]);
    if (t.isTSTypeReference(n)) return mapRef(n);
    if (t.isTSInterfaceDeclaration(n) && n.extends?.length) {
      // `interface P extends React.ButtonHTMLAttributes<HTMLButtonElement>`: the heritage maps like a type reference
      n.extends = n.extends.flatMap((h) => {
        if (!t.isTSEntityName(h.expression)) return [h];
        const mapped = mapRef(t.tsTypeReference(h.expression, h.typeParameters ?? null));
        if (mapped === null) return [h];
        if (t.isTSTypeReference(mapped)) return [t.tsExpressionWithTypeArguments(mapped.typeName, mapped.typeParameters ?? null)];
        return [];
      });
    }
    return null;
  }) as T;
}

/** `Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'>`: some of the attributes of an element. */
function isOfAttributes(n: t.TSTypeReference): boolean {
  if (!t.isIdentifier(n.typeName) || !/^(?:Omit|Pick)$/.test(n.typeName.name)) return false;
  const first = n.typeParameters?.params[0];
  return t.isTSTypeReference(first) && /^(?:React\.)?(?:ComponentProps\w*|\w*Attributes|DetailedHTMLProps)$/.test(t.isIdentifier(first.typeName) ? first.typeName.name : first.typeName.right.name);
}

/** The names of attributes in a type as Svelte has them: `'onChange' | 'className'` → `'onchange' | 'class'`. */
function svelteKeys(keys: t.TSType | undefined): void {
  if (t.isTSUnionType(keys)) keys.types.forEach(svelteKeys);
  else if (t.isTSLiteralType(keys) && t.isStringLiteral(keys.literal)) {
    const { value } = keys.literal;
    keys.literal = t.stringLiteral(value === 'className' ? 'class' : /^on[A-Z]/.test(value) ? value.toLowerCase() : domAttributeName(value));
  }
}

const FIELD_ELEMENTS = new Set(['HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement']);

/** `ChangeEvent<HTMLInputElement>` (or `React.ChangeEvent<…>`) of a form field. */
function isFieldChangeEvent(n: t.TSTypeReference, reactNames: Set<string>): boolean {
  const name = n.typeName;
  const react = (t.isTSQualifiedName(name) && t.isIdentifier(name.left, { name: 'React' })) || (t.isIdentifier(name) && reactNames.has(name.name));
  const base = t.isIdentifier(name) ? (ALIASES.get(reactNames)?.get(name.name) ?? name.name) : typeRefName(n);
  const first = n.typeParameters?.params[0];
  return react && base === 'ChangeEvent' && t.isTSTypeReference(first) && t.isIdentifier(first.typeName) && FIELD_ELEMENTS.has(first.typeName.name);
}

/**
 * `event.target` → `event.currentTarget` in a function's body, where `name` is its own parameter (not shadowed). One with
 * its type written is read when the event may be over, and then it is on no element (written/events).
 */
function readTargetAsCurrent(fn: t.Function, name: string): void {
  t.traverse(fn.body, (n, ancestors) => {
    if (!t.isMemberExpression(n) || n.computed || !t.isIdentifier(n.object, { name }) || !t.isIdentifier(n.property, { name: 'target' })) return;
    if (t.isTSAsExpression(ancestors.at(-1)?.node)) return;
    const shadowed = ancestors.some(({ node }) => t.isFunction(node) && node.params.some((p) => name in t.getBindingIdentifiers(p)));
    if (!shadowed) n.property = t.identifier('currentTarget');
  });
}

/** The DOM event type a React event prop receives, by its name (onPointerDown → PointerEvent). */
export function eventTypeFor(prop: string): string {
  const e = prop.slice(2);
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

/** A type for an inherited HTML attribute the component destructures without declaring it (from its default, if any). */
export function inheritedAttrType(name: string, defaultValue: t.Expression | null = null): t.TSType {
  if (t.isNumericLiteral(defaultValue) || (t.isUnaryExpression(defaultValue) && t.isNumericLiteral(defaultValue.argument))) return t.tsNumberKeyword();
  if (t.isBooleanLiteral(defaultValue)) return t.tsBooleanKeyword();
  if (t.isStringLiteral(defaultValue) || t.isTemplateLiteral(defaultValue)) return t.tsStringKeyword();
  if (defaultValue && !t.isIdentifier(defaultValue, { name: 'undefined' }) && !/^on[A-Z]/.test(name)) return t.tsUnknownKeyword();
  if (/^on[A-Z]/.test(name)) {
    return t.tsFunctionType(null, [Object.assign(t.identifier('event'), { typeAnnotation: t.tsTypeAnnotation(ref(eventTypeFor(name))) })], t.tsTypeAnnotation(t.tsVoidKeyword()));
  }
  if (name === 'type') return union(...['button', 'submit', 'reset'].map((v) => t.tsLiteralType(t.stringLiteral(v))));
  if (/^(disabled|hidden|checked|readOnly|required|autoFocus|multiple|open)$/.test(name)) return t.tsBooleanKeyword();
  if (/^(tabIndex|rows|cols|min|max|step|maxLength|minLength)$/.test(name)) return t.tsNumberKeyword();
  if (name === 'className' || name === 'class') return t.tsStringKeyword();
  return t.tsStringKeyword();
}
