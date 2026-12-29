import * as t from '@babel/types';
import { childAt, setChildAt, trimBlank } from '../../ir/walk.js';
import { childrenTests } from '../shared/markup-tests.js';
import type { Diagnostic, EmittedFile } from '../../types.js';
import { readsLiveMember } from '../../ir/hook-reads.js';
import type { AttrNode, ComponentIR, ContextRef, ElementNode, FunctionIR, HookIR, KeptMarkup, ModuleIR, ScriptItem, TNode } from '../../ir/model.js';
import { parseSource } from '../../analyzer/parse.js';
import { resolveLocal } from '../../analyzer/deps.js';
import { assertPaths, containsJSX, nonNullFacts, patternNames, unwrap } from '../../ir/lower.js';
import { isDomEventProp } from '../../ir/dom.js';
import { KEPT_CASTS, bindingsUsed, cloneWithRefs, givesNothing, renameFree, rewrite, stripTypes, transform, writesState } from '../../ir/rewrite.js';
import { textForm } from '../shared/text-form.js';
import { isStringy, isUnitless, numericLiteral, reactStyleValue, styleKey, unitlessSource } from '../../ir/style.js';
import { ImportSet, importPath, keepProvidersFiled, type ModuleLayout } from '../shared/layout.js';
import { dispatchParams, reducerArguments, reducerTypes } from '../shared/reducer.js';
import { isPageGlobal, moduleNames, throughWindow } from '../shared/page-globals.js';
import { markupNames, pruneUnused, wordsIn } from '../shared/prune.js';
import { isElementTest, reactRuntimeReads, reactValues, replaceElementTests, reportReactRuntime } from '../shared/react-values.js';
import { renderFunction, renderHelperValue } from './render-fn.js';
import { writeMarkup, type HContext } from './render-fn/h.js';
import { MARKUP_NODES_SOURCE, buildsModuleElements, planElementBuilders } from './module-builders.js';
import { childrenWhile, givenBothWays } from '../shared/given-children.js';
import { expandUse, templateExpressions } from '../shared/inline.js';
import { childNodes } from '../angular/walk.js';
import { childrenPassedOn, forwardedRefRead } from '../shared/forwarded-values.js';
import { addOriginalImport, moduleFacts, namesIn, NEXT_IMAGE_ONLY, ownTypeOnly, rewriteImportTypes, rewriteReexport, transformModuleBody, type ModuleFacts, type WebContext } from '../shared/module.js';
import { bareExpression, holdsMotionValue } from '../shared/motion-hooks.js';
import { inheritedAttrType, mapReactTypes, type TypeImport } from '../shared/react-types.js';
import { NameAllocator, asTuple, buildCore, cutLeftoverJsx, moduleLets, moduleSetters, namesBeside, orNull, reactiveDeps, refHolds, routeModuleWrites, replaceReturns, returnsValue, trimTrailingReturn, typedCall, type CoreModule } from '../shared/script.js';
import { SVG_TAGS, VOID_TAGS, componentStyle, escapeAttr, escapeText, genericsAttr, innerHtmlWarning, printExpr, printProgram } from '../shared/markup.js';
import { vueMotionAttrs } from './motion.js';
// M2: the line a bare layout or drag prop is reported at
import { DRAG_PROPS, elementLine, layoutDragParams } from '../shared/motion-layout.js';
import { VUE_DRAG, VUE_LAYOUT, VUE_LAYOUT_FILE, useVueLayout } from './motion-layout.js';
import { VUE_SLOT, VUE_SLOT_FILE, useVueSlot } from './slot.js';
import { CONTROLLED_FILE, DEFAULT_VALUE_FILE, useFieldFile, type FieldFile } from '../shared/field-helpers.js';
import { givenValue, heldOf, isGiven, isStill, passedChange, startsOn } from '../shared/fields.js';
import { VUE_CONTROLLED, VUE_DEFAULT_CHECKED, VUE_DEFAULT_VALUE } from './fields.js';
import { VUE_MARKUP_ARGS, VUE_MARKUP_ARGS_FILE, useVueMarkupArgs } from './markup-args.js';
import { PRESS_FOCUS_LISTENER, PRESS_FOCUS_SOURCE, RADIX_PROPS_SOURCE, vueRadixPart, vueRadixRenames, vueRadixRestType } from './radix/index.js';
import { readsPage } from '../shared/portal.js';
import { droppedSlotMessage, markupArgElement, renderProp as renderPropOf, rendersSlot, renderSignature, slotName } from '../../ir/render-props.js';
import { writeFragmentsInPlace } from '../shared/fragments.js';
// M4: the function a tree helper was lowered from
import { fragmentSource } from '../../ir/fragment-source.js';
import { contextModuleBody, defaultName, guardedContext, inlineDefault, linkContexts } from '../shared/context.js';
import { contextOfRead } from '../../ir/contexts.js';
import { childComponent, domElementType, forwardedElement, forwardsElement, handleMemberNamesAcross, handleMembers, handleProblem, handleType, handleValue, isAlwaysDrawn, passesHandle, passesHandleEach, readsReactive } from '../shared/handles.js';
import { propWrites } from '../shared/prop-writes.js';
import { vueDomEvent } from './events.js';
import { callbackRefDeps, settlesLikeReact } from '../shared/ref-callback.js';
import { isUiSdkPartTag } from '../../ir/ui-sdk.js';

const VUE_APIS = ['ref', 'computed', 'watch', 'watchEffect', 'watchPostEffect', 'onMounted', 'onUnmounted', 'useAttrs', 'useId', 'useSlots', 'reactive', 'inject', 'provide', 'shallowRef'] as const;
type VueApi = (typeof VUE_APIS)[number];

/** The render helpers a kept helper calls that lowering keeps only for it (KeptMarkup `calls`). */
type KeptHelperCalls = NonNullable<Extract<KeptMarkup, { kind: 'value' }>['calls']>;
/** `props.className` is `props.class` in Vue */
export const VUE_PROP_RENAMES = new Map([['className', 'class']]);

/** Script-side emission shared by components and composables. */
class VueScript {
  readonly vue = new Map<VueApi, string>();
  readonly helpers = new Set<'listRef' | 'callbackRef' | 'toPx' | 'toStyle' | 'slotText' | 'selectDefault' | 'radixProps' | 'focusOnPress' | 'slotChildren' | 'markupChild' | 'markupNodes' | 'domProps'>();
  readonly typeImports: TypeImport[] = [];
  readonly cores: { module: CoreModule; name: string }[] = [];
  readonly imports = new ImportSet();
  /** types copied from props declared in other files: their names are imported from there */
  readonly foreignTypes: { type: t.TSType; file: string }[] = [];
  constructor(
    readonly ir: FunctionIR,
    readonly alloc: NameAllocator,
    readonly ctx: WebContext,
    readonly facts: ModuleFacts,
    /** the output file this script goes into (imports are written relative to it) */
    readonly outPath: string,
  ) {}

  api(name: VueApi): string {
    let local = this.vue.get(name);
    if (!local) {
      local = this.alloc.has(name) ? this.alloc.alloc(`vue${name.charAt(0).toUpperCase()}${name.slice(1)}`) : name;
      this.alloc.reserve(local);
      this.vue.set(name, local);
    }
    return local;
  }

  r<T extends t.Node>(node: T, skip?: Set<string>): T {
    return this.slotReads(rewrite(node, { ir: this.ir, mode: 'vue-script', propRenames: VUE_PROP_RENAMES, ...(skip ? { skip } : {}) }));
  }

  /** The name `useSlots()` is kept under, once script code reads whether children were given. */
  private slotsName: string | null = null;

  /** The name `useSlots()` is kept under, declared once something reads the slots. */
  slotsLocal(): string {
    this.slotsName ??= this.alloc.alloc('slots');
    return this.slotsName;
  }

  /** The `useSlots()` name when something reads the slots already, else null. */
  slotsDeclared(): string | null {
    return this.slotsName;
  }

  /** Code that would have read the slots was not written: `useSlots()` is declared only if it was before. */
  restoreSlots(before: string | null): void {
    this.slotsName = before;
  }

  /**
   * `children` read in script code (`children || !errors?.length ? …`): Vue's children are the default slot, a
   * function exactly when the parent gave some, so a test of it reads the same through `useSlots()`.
   */
  private slotReads<T extends t.Node>(node: T): T {
    const children = childrenLocal(this.ir);
    if (!children) return node;
    for (const at of childrenTests(node, this.ir, children)) {
      this.slotsName ??= this.alloc.alloc('slots');
      const slot = t.memberExpression(t.identifier(this.slotsName), t.identifier('default'));
      const held = childAt(at.holder, at.key);
      if (Array.isArray(held) && at.index !== null) held[at.index] = slot;
      else setChildAt(at.holder, at.key, slot);
    }
    return node;
  }

  type(type: t.TSType | null): t.TSType | null {
    return type ? mapReactTypes(t.cloneNode(type, true), 'vue', this.facts.reactNames, this.typeImports) : null;
  }

  warn(code: string, message: string, severity: 'warning' | 'error' | 'info' = 'warning', line?: number): void {
    // an error about a component with no line of its own points at the component (see sparesUnusedComponents)
    const at = line ?? (severity === 'error' ? this.ir.line : undefined);
    this.ctx.diagnostics.push({ code, severity, message, file: this.ctx.sourceRel, target: 'vue', ...(at ? { line: at } : {}) });
  }

  private constDecl(name: string | t.LVal, init: t.Expression, kind: 'const' | 'let' = 'const'): t.VariableDeclaration {
    return t.variableDeclaration(kind, [t.variableDeclarator(typeof name === 'string' ? t.identifier(name) : name, init)]);
  }

  private computed(body: t.Expression | t.BlockStatement, type: t.TSType | null): t.CallExpression {
    return typedCall(this.api('computed'), this.type(type), [t.arrowFunctionExpression([], body)]);
  }

  items(): t.Statement[] {
    const out: t.Statement[] = [];
    for (const item of this.ir.items) out.push(...this.item(item).map((s) => mapReactTypes(s, 'vue', this.facts.reactNames, this.typeImports)));
    return out;
  }

  private item(item: ScriptItem): t.Statement[] {
    const b = (name: string) => this.ir.bindings.get(name);
    switch (item.kind) {
      // React state is only ever replaced by its setter, and holds the very object it was given. A `ref` gives back a proxy of
      // it, so `selected === item` would be false for the item that was selected. (One that is changed in place all the same is
      // looked into: see ir/changed-in-place)
      case 'state':
        return [this.constDecl(item.name, typedCall(this.api(item.plain || item.deep ? 'ref' : 'shallowRef'), this.type(item.type), item.init ? [this.r(item.init)] : []))];
      case 'reducer': {
        const types = reducerTypes(item);
        const value = t.memberExpression(t.identifier(item.name), t.identifier('value'));
        return [
          this.constDecl(item.name, typedCall(this.api(item.plain || item.deep ? 'ref' : 'shallowRef'), this.type(types.state), [this.r(item.init)])),
          t.functionDeclaration(t.identifier(item.dispatch), dispatchParams(types), t.blockStatement([t.expressionStatement(t.assignmentExpression('=', value, t.callExpression(this.r(item.reducer), reducerArguments(t.cloneNode(value), types))))])),
        ];
      }
      case 'ref': {
        const binding = b(item.name);
        const type = this.type(item.type);
        if (binding?.refKind === 'dom') {
          const elType = type ?? t.tsTypeReference(t.identifier('HTMLElement'));
          return [this.constDecl(item.name, typedCall(this.api('ref'), orNull(elType), [t.nullLiteral()]))];
        }
        const init = item.init ? this.r(item.init) : null;
        if (binding?.escapes) {
          const id = t.identifier(item.name);
          if (type) id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral([t.tsPropertySignature(t.identifier('current'), t.tsTypeAnnotation(refHolds(type, init)))]));
          return [this.constDecl(id, t.objectExpression([t.objectProperty(t.identifier('current'), init ?? t.identifier('undefined'))]))];
        }
        const id = t.identifier(item.name);
        if (type) id.typeAnnotation = t.tsTypeAnnotation(refHolds(type, init));
        return [t.variableDeclaration('let', [t.variableDeclarator(id, init)])];
      }
      case 'derived': {
        // a value that awaits (an async component, refused as async-component) cannot be a computed, whose getter is
        // not async: it stays a const of the setup script, where Vue allows `await`, so the refused file still compiles
        const reactive = item.names.some((n) => b(n)?.reactive) && !awaitsInPlace(item.init);
        if (!reactive) {
          const id = t.cloneNode(item.id, true) as t.LVal;
          if (t.isIdentifier(id) && id.typeAnnotation && t.isTSTypeAnnotation(id.typeAnnotation)) id.typeAnnotation = t.tsTypeAnnotation(this.type(id.typeAnnotation.typeAnnotation) ?? t.tsUnknownKeyword());
          return [t.variableDeclaration(item.declKind, [t.variableDeclarator(id, this.r(item.init))])];
        }
        if (t.isIdentifier(item.id)) return [this.constDecl(item.id.name, this.computed(this.r(item.init), item.type))];
        return this.destructuredComputed(item.id, this.r(item.init));
      }
      case 'block': {
        const reactive = b(item.name)?.reactive && !item.statements.some((s) => awaitsInPlace(s));
        const skip = new Set([item.name]);
        const statements = item.statements.map((s) => this.r(s, skip));
        const fnBody = t.blockStatement(item.returns ? statements : [...statements, t.returnStatement(t.identifier(item.name))]);
        if (reactive) return [this.constDecl(item.name, this.computed(fnBody, item.type))];
        if (!item.returns) return statements;
        return [this.constDecl(item.name, t.callExpression(t.parenthesizedExpression(t.arrowFunctionExpression([], fnBody)), []))];
      }
      case 'function': {
        const node = this.r(item.node);
        if (t.isFunctionDeclaration(node)) return [node];
        return [this.constDecl(item.name, node)];
      }
      case 'effect':
        return this.effect(item);
      case 'id':
        return [this.constDecl(item.name, t.callExpression(t.identifier(this.api('useId')), []))];
      case 'hook': {
        // motion-v's useInView watches the element Ref itself (not a { current } box, which it would take for the
        // element), and a `ref as RefObject<Element>` cast names React's types (read before the rewrite boxes it)
        const watched = item.source === 'motion' && item.hook === 'useInView' && t.isExpression(item.call.arguments[0]) ? bareExpression(item.call.arguments[0]) : null;
        const watchedRef = t.isIdentifier(watched) && this.ir.bindings.get(watched.name)?.refKind === 'dom' ? watched.name : null;
        // (a hook of the conversion reads `.current` of an element ref held in its options object: it gets a live box)
        const call = item.source === 'local' ? this.slotReads(rewrite(item.call, { ir: this.ir, mode: 'vue-script', propRenames: VUE_PROP_RENAMES, boxHeldRefs: true })) : this.r(item.call);
        if (item.source === 'local' && !item.live) this.checkHookArgs(item.call, item.hook);
        // Framer's useTransform reads its ranges and useSpring its options on every render; motion-v's read them once,
        // when the component is set up (`useTransform(x, [-distance, 0, distance], [size, big, size])` keeps the first size)
        // Where an exact form exists it is written instead: the ranges read inside motion-v's computed form, which a
        // Vue effect re-runs when a prop or state it reads changes (as Framer recomputes on render), and useSpring's
        // options as a computed (motion-v watches them)
        const live = item.source === 'motion' ? this.liveMotionArgs(item.call, call, item.hook) : false;
        if (item.source === 'motion' && !live && (item.hook === 'useTransform' || item.hook === 'useSpring')) this.checkHookArgs(item.call, item.hook);
        if (item.hook === 'useAnimation') {
          // motion-v names Framer's useAnimation useAnimationControls
          call.callee = t.identifier('useAnimationControls');
        }
        if (watchedRef) call.arguments[0] = t.identifier(watchedRef);
        // `const ctl = useSliderControl()` with refs among its members: reactive() reads them unwrapped (`ctl.value` is
        // the number, in script and template alike), as the React object held plain values
        if (item.id && item.wholeReactive) return [this.constDecl(item.id, t.callExpression(t.identifier(this.api('reactive')), [call]))];
        return item.id ? [this.constDecl(item.id, call)] : [t.expressionStatement(call)];
      }
      case 'statement': {
        // an assignment to a prop is refused (prop-write); written, Vue's compiler rejects the whole file
        if ('template' in this.ir && assignsProp(item.node, this.ir)) {
          const left = t.emptyStatement();
          t.addComment(left, 'leading', ' antheo-morph: not converted: this statement assigns to a prop (see the prop-write diagnostic) ');
          return [left];
        }
        return [this.r(item.node)];
      }
      case 'expose':
        return [t.expressionStatement(t.callExpression(t.identifier('defineExpose'), [this.r(item.object)]))];
      case 'context':
        return [this.constDecl(item.name, this.inject(item))];
      case 'forward': {
        const b = this.ir.bindings.get(item.ref);
        if (b?.refKind !== 'dom') {
          this.warn('imperative-handle', `The handle is ${item.ref}.current, which is not an element ref the template fills: not exposed.`, 'error');
          return [];
        }
        return [this.exposeElement(item.ref)];
      }
      case 'handle':
        return this.handle(item);
    }
  }

  /** The element a parent's ref reaches, exposed as `el`, with `focus` and `blur` (what a parent calls on an element). */
  exposeElement(ref: string): t.Statement {
    const value = (): t.OptionalMemberExpression => t.optionalMemberExpression(t.memberExpression(t.identifier(ref), t.identifier('value')), t.identifier('focus'), false, true);
    const options = t.identifier('options');
    options.optional = true;
    options.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('FocusOptions')));
    const focus = t.arrowFunctionExpression([options], t.optionalCallExpression(value(), [t.identifier('options')], false));
    const blurRead = value();
    blurRead.property = t.identifier('blur');
    const blur = t.arrowFunctionExpression([], t.optionalCallExpression(blurRead, [], false));
    return t.expressionStatement(
      t.callExpression(t.identifier('defineExpose'), [
        t.objectExpression([t.objectProperty(t.identifier('el'), t.identifier(ref), false, ref === 'el'), t.objectProperty(t.identifier('focus'), focus), t.objectProperty(t.identifier('blur'), blur)]),
      ]),
    );
  }

  /** A component the template renders, by tag (set by the emitter, which knows the graph). */
  childOf: (tag: string) => ComponentIR | null = () => null;

  /** A template ref for the element `ref={ref}` forwards to, declared once (see forwardStatements). */
  forwarded: { name: string; type: t.TSType } | null = null;

  forwardTarget(tag: string): string {
    if (!this.forwarded) {
      const name = this.alloc.alloc('el');
      this.alloc.reserve(name);
      this.forwarded = { name, type: domElementType(tag) };
    }
    return this.forwarded.name;
  }

  /**
   * The forwarded ref put on a child component that exposes an imperative handle (an object literal of members, see
   * handleMemberNames), always rendered while this one is: a template ref of the child, whose members this component
   * exposes as getters of the child's current ones, so a parent's ref reaches the same members React's ref.current had.
   */
  private passed: { name: string; tags: string[]; members: string[] } | null = null;

  /**
   * The ref may also go to one of several child components, exactly one of them rendered on every path (see
   * passesHandleEach): they share the one template ref (Vue empties it when a branch unmounts and fills it with the one
   * that mounts), and the members are the ones all of them expose.
   */
  passedHandle(tag: string): string | null {
    const ir = this.ir;
    const isComponent = (x: FunctionIR): x is ComponentIR => 'template' in x;
    if (!isComponent(ir) || !ir.forwardRef || itemsRead(ir, ir.forwardRef)) return null;
    const single = passesHandle(ir);
    const tags = single ? [single.node.tag] : [...new Set((passesHandleEach(ir) ?? []).map((n) => n.tag))];
    if (!tags.includes(tag)) return null;
    let members: string[] | null = null;
    for (const each of tags) {
      const child = this.childOf(each);
      const got = child ? handleMemberNamesAcross(child, (parent, inner) => this.childOfAny(parent, inner))?.map((m) => m.name) : null;
      if (!got || !got.every((m) => /^[A-Za-z_$][\w$]*$/.test(m))) return null;
      members ??= got;
    }
    if (!members) return null;
    if (!this.passed) {
      const name = this.alloc.alloc('inner');
      this.alloc.reserve(name);
      this.passed = { name, tags, members };
    }
    return this.passed.name;
  }

  /** Why a forwarded ref put on a child component is not passed on. */
  forwardProblem(tag: string): string {
    const child = this.childOf(tag);
    if (!child) return `<${tag}> is not a component of this conversion, so what its ref holds is unknown; a Vue parent's template ref on this component holds this component's instance, not <${tag}>'s.`;
    if (forwardsElement(child)) return `<${tag}> exposes its element as { el, focus, blur }; a Vue parent's template ref on this component holds this component's instance, not <${tag}>'s.`;
    return `a Vue parent's template ref on this component holds this component's instance, not <${tag}>'s (the ref is passed on only to one component that is always rendered, or to several of which exactly one is rendered on every path, each exposing the same handle written as an object literal).`;
  }

  /** A component another component of the graph renders (set by the emitter, which knows the graph). */
  childOfAny: (parent: ComponentIR, tag: string) => ComponentIR | null = () => null;

  forwardStatements(): t.Statement[] {
    const out: t.Statement[] = [];
    if (this.passed) {
      const { name, tags, members } = this.passed;
      const instances = tags.map((tag) => t.tsTypeReference(t.identifier('InstanceType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(tag))])));
      out.push(this.constDecl(name, typedCall(this.api('ref'), t.tsUnionType([...instances, t.tsNullKeyword()]), [t.nullLiteral()])));
      const current = t.memberExpression(t.identifier(name), t.identifier('value'));
      const getters = members.map((m) => t.objectMethod('get', t.identifier(m), [], t.blockStatement([t.returnStatement(t.optionalMemberExpression(t.cloneNode(current), t.identifier(m), false, true))])));
      out.push(t.expressionStatement(t.callExpression(t.identifier('defineExpose'), [t.objectExpression(getters)])));
    }
    if (!this.forwarded) return out;
    const { name, type } = this.forwarded;
    return [...out, this.constDecl(name, typedCall(this.api('ref'), t.tsUnionType([type, t.tsNullKeyword()]), [t.nullLiteral()])), this.exposeElement(name)];
  }

  /**
   * A handle that is not an object literal. Built from values that never change, it is exposed as it is; reading
   * reactive values, it is computed, and each member a parent reaches is a getter of the current handle's.
   */
  private handle(item: Extract<ScriptItem, { kind: 'handle' }>): t.Statement[] {
    const members = handleMembers(item, this.ir, this.ctx);
    const reactive = readsReactive(item.value, this.ir);
    const problem = handleProblem(members, reactive, false);
    if (problem || (reactive && !members)) {
      this.warn('imperative-handle', problem ?? 'useImperativeHandle: the handle is not converted.', 'error');
      return [];
    }
    const value = this.r(handleValue(item.value));
    if (!reactive || !members) return [t.expressionStatement(t.callExpression(t.identifier('defineExpose'), [value]))];
    const handle = this.alloc.alloc('handle');
    this.alloc.reserve(handle);
    const type = handleType(item, this.ir);
    const current = t.memberExpression(t.identifier(handle), t.identifier('value'));
    const getters = members.map((m) => {
      const key = /^[A-Za-z_$][\w$]*$/.test(m.name) ? t.identifier(m.name) : t.stringLiteral(m.name);
      const read = t.isIdentifier(key) ? t.memberExpression(t.cloneNode(current), t.identifier(m.name)) : t.memberExpression(t.cloneNode(current), t.stringLiteral(m.name), true);
      // a member only some forms of an untyped handle have: read where the current one has it
      const value = m.always || type ? read : t.conditionalExpression(t.binaryExpression('in', t.stringLiteral(m.name), t.cloneNode(current)), read, t.identifier('undefined'));
      return t.objectMethod('get', key, [], t.blockStatement([t.returnStatement(value)]));
    });
    return [this.constDecl(handle, typedCall(this.api('computed'), this.type(type), [t.arrowFunctionExpression([], value)])), t.expressionStatement(t.callExpression(t.identifier('defineExpose'), [t.objectExpression(getters)]))];
  }

  /**
   * `inject(Ctx, shallowRef(fallback))`: the provider's ref (see shared/context), or, with no provider above, a ref of
   * the default, so a consumer always reads `.value` and never holds a snapshot.
   */
  private inject(item: Extract<ScriptItem, { kind: 'context' }>): t.Expression {
    const ref = contextOfRead(item);
    if (!ref) return t.identifier('undefined');
    return this.injectRef(ref, item.context);
  }

  private injectRef(ref: ContextRef, local: string): t.Expression {
    let fallback = inlineDefault(ref.decl);
    if (!fallback) {
      const name = defaultName(ref.decl);
      fallback = t.identifier(name);
      // a context of another file: its default comes from there too (one of this file's is a module name already)
      const layout = ref.file === this.ctx.sourceFile ? null : this.ctx.layoutOf(ref.file);
      if (layout) this.imports.named(importPath(this.outPath, layout.modulePath), name);
    }
    return t.callExpression(t.identifier(this.api('inject')), [t.identifier(local), t.callExpression(t.identifier(this.api('shallowRef')), [fallback])]);
  }

  /** `provide(Ctx, …)` for each provider the markup had: the component's own ref, or a computed of the value. */
  provides(comp: ComponentIR): t.Statement[] {
    return comp.provides.flatMap((p): t.Statement[] => {
      if (p.when) {
        // a provider under a condition: its value while the condition holds, the one from above otherwise
        const above = this.alloc.alloc(`${p.context.local.charAt(0).toLowerCase()}${p.context.local.slice(1)}Above`);
        this.alloc.reserve(above);
        const choice = t.conditionalExpression(this.r(p.when), this.r(p.value), t.memberExpression(t.identifier(above), t.identifier('value')));
        return [this.constDecl(above, this.injectRef(p.context, p.context.local)), t.expressionStatement(t.callExpression(t.identifier(this.api('provide')), [t.identifier(p.context.local), t.callExpression(t.identifier(this.api('computed')), [t.arrowFunctionExpression([], choice)])]))];
      }
      const value = unwrap(p.value);
      const b = t.isIdentifier(value) ? this.ir.bindings.get(this.ir.refs.get(value) ?? '') : undefined;
      const isRef = !!b && (b.kind === 'state' || b.kind === 'reducer' || ((b.kind === 'derived' || b.kind === 'hook') && b.reactive));
      const provided = isRef && b ? t.identifier(b.name) : t.callExpression(t.identifier(this.api('computed')), [t.arrowFunctionExpression([], this.r(p.value))]);
      return [t.expressionStatement(t.callExpression(t.identifier(this.api('provide')), [t.identifier(p.context.local), provided]))];
    });
  }

  /** Whether an argument reads a prop or state (a value React passes anew on every render). */
  private readsReactive(e: t.Node): boolean {
    if (t.isFunction(e)) return false;
    if (t.isObjectExpression(e)) return e.properties.some((p) => (t.isObjectProperty(p) ? this.readsReactive(p.value) : t.isSpreadElement(p) ? this.readsReactive(p.argument) : false));
    for (const name of bindingsUsed(e, this.ir)) {
      const binding = this.ir.bindings.get(name);
      if (binding && (binding.kind === 'prop' || binding.kind === 'state' || binding.kind === 'reducer' || binding.kind === 'propsObject' || (binding.kind === 'derived' && binding.reactive))) return true;
    }
    return readsLiveMember(e, this.ir);
  }

  /**
   * Framer's `useTransform(x, inputRange, outputRange, options?)` and `useSpring(source, options)` read their ranges and
   * options on every render. With props or state among them, the exact motion-v form: `useTransform(() =>
   * transform(x.get(), inputRange, outputRange, options))` (motion-v's computed form runs in a Vue effect, so a prop it
   * reads recomputes the value at once, and `x.get()` subscribes to x), and `useSpring(source, computed(() =>
   * options))` (motion-v watches its options). Rewrites `call` (already written for the script); false when the call
   * is not one of these shapes (the caller then warns).
   */
  private liveMotionArgs(original: t.CallExpression, call: t.CallExpression, hook: string): boolean {
    const args = original.arguments;
    if (args.some((a) => !t.isExpression(a))) return false;
    if (hook === 'useTransform' && args.length === 2 && args[0] && args[1] && !t.isArrayExpression(args[0]) && (t.isArrowFunctionExpression(args[1]) || t.isFunctionExpression(args[1]))) {
      // `useTransform(x, (v) => …)` whose input is a prop (another motion value may be passed) or whose function reads
      // a prop or state: `useTransform(() => ((v) => …)(x.get()))`, recomputed when either changes
      const fn = args[1];
      const readsInBody = [...bindingsUsed(fn.body, this.ir)].some((name) => {
        const b = this.ir.bindings.get(name);
        return !!b && (b.kind === 'prop' || b.kind === 'state' || b.kind === 'reducer' || b.kind === 'propsObject' || (b.kind === 'derived' && b.reactive));
      });
      if (!this.readsReactive(args[0]) && !readsInBody) return false;
      const [x, written] = call.arguments;
      if (!t.isExpression(x) || !(t.isArrowFunctionExpression(written) || t.isFunctionExpression(written)) || fn.params.length !== 1) return false;
      call.arguments = [t.arrowFunctionExpression([], t.callExpression(t.parenthesizedExpression(written), [t.callExpression(t.memberExpression(t.parenthesizedExpression(x), t.identifier('get')), [])]))];
      return true;
    }
    if (hook === 'useTransform') {
      const [input, inRange, outRange] = args;
      if (args.length < 3 || args.length > 4 || !input || !inRange || !outRange || t.isFunction(inRange) || t.isArrayExpression(input) || t.isObjectExpression(unwrap(outRange as t.Expression))) return false;
      if (this.readsReactive(input) || !args.slice(1).some((a) => this.readsReactive(a))) return false;
      const written = call.arguments.filter((a): a is t.Expression => t.isExpression(a));
      const [x, ...rest] = written;
      if (!x || written.length !== args.length) return false;
      this.imports.named('motion-v', 'transform');
      const value = t.callExpression(t.identifier('transform'), [t.callExpression(t.memberExpression(x, t.identifier('get')), []), ...rest]);
      call.arguments = [t.arrowFunctionExpression([], value)];
      return true;
    }
    if (hook === 'useSpring') {
      const [source, options] = args;
      if (args.length !== 2 || !source || !options || this.readsReactive(source) || !this.readsReactive(options)) return false;
      const written = call.arguments[1];
      if (!t.isExpression(written)) return false;
      call.arguments[1] = t.callExpression(t.identifier(this.api('computed')), [t.arrowFunctionExpression([], written)]);
      return true;
    }
    return false;
  }

  /** A hook called with reactive values receives them once (composables run once per component). */
  checkHookArgs(call: t.CallExpression, hook: string): void {
    if (call.arguments.some((a) => this.readsReactive(a))) {
      this.warn('hook-args-once', `${hook}() is called with reactive values; a composable reads its arguments once, so later prop or state changes do not reach it.`);
    }
  }

  private destructuredComputed(pattern: t.LVal, init: t.Expression): t.Statement[] {
    const names = patternNames(pattern);
    // a ref read as it is (`theme.value`, from a context or a hook) needs no computed of its own to read from
    const direct = t.isMemberExpression(init) && !init.computed && t.isIdentifier(init.object) && t.isIdentifier(init.property, { name: 'value' });
    const out: t.Statement[] = [];
    let read: t.MemberExpression;
    if (direct) read = init;
    else {
      const source = this.alloc.alloc(`${names[0] ?? 'value'}Source`);
      out.push(this.constDecl(source, this.computed(init, null)));
      read = t.memberExpression(t.identifier(source), t.identifier('value'));
    }
    const { oracle, sourceFile } = this.ctx;
    // `a ?? 5` is a default of `a` where it is never null
    const isDefaulted = (p: t.Node): boolean => t.isAssignmentPattern(p) && t.isIdentifier(p.left) && !!oracle && !oracle.mayBeNull(sourceFile, p.left.loc);
    const simple = t.isObjectPattern(pattern)
      ? pattern.properties.every((p) => t.isObjectProperty(p) && t.isIdentifier(p.key) && !p.computed && (t.isIdentifier(p.value) || isDefaulted(p.value)))
      : t.isArrayPattern(pattern) && pattern.elements.every((el) => el === null || t.isIdentifier(el)) && oracle?.takenApart(sourceFile, pattern.loc) === 'list';
    if (!simple) {
      // rest, nested or defaulted shapes, and what is no list: each name re-destructures the source
      for (const name of names) {
        const body = t.blockStatement([t.variableDeclaration('const', [t.variableDeclarator(t.cloneNode(pattern, true), t.cloneNode(read))]), t.returnStatement(t.identifier(name))]);
        out.push(this.constDecl(name, this.computed(body, null)));
      }
      return out;
    }
    if (t.isObjectPattern(pattern)) {
      for (const p of pattern.properties) {
        if (!t.isObjectProperty(p) || !t.isIdentifier(p.key)) {
          this.warn('derived-pattern', 'A rest or computed key in a destructured derived value is not converted.', 'error');
          continue;
        }
        const access = t.memberExpression(t.cloneNode(read), t.identifier(p.key.name));
        if (t.isIdentifier(p.value)) out.push(this.constDecl(p.value.name, this.computed(access, null)));
        else if (t.isAssignmentPattern(p.value) && t.isIdentifier(p.value.left)) out.push(this.constDecl(p.value.left.name, this.computed(t.logicalExpression('??', access, this.r(p.value.right)), null)));
        else this.warn('derived-pattern', 'A nested pattern in a destructured derived value is not converted.', 'error');
      }
    } else if (t.isArrayPattern(pattern)) {
      pattern.elements.forEach((el, i) => {
        if (t.isIdentifier(el)) out.push(this.constDecl(el.name, this.computed(t.memberExpression(t.cloneNode(read), t.numericLiteral(i), true), null)));
        else if (el) this.warn('derived-pattern', 'A nested or rest element in a destructured derived value is not converted.', 'error');
      });
    }
    return out;
  }

  private effect(item: Extract<ScriptItem, { kind: 'effect' }>): t.Statement[] {
    let body: t.BlockStatement;
    if (item.core && this.ir.bindings.size && 'template' in this.ir) {
      const comp = this.ir as ComponentIR;
      const core = buildCore(comp, item, item.core, (name) => this.ctx.oracle?.typeOf(this.ctx.sourceFile, comp.name, name) ?? null);
      this.cores.push({ module: core, name: item.core.name });
      body = core.call(
        'vue',
        (name) => this.readBinding(name),
        t.tsNonNullExpression(t.memberExpression(t.identifier(item.core.elementRef), t.identifier('value'))),
        (name) => this.boxFor(name),
        (name) => this.setterFn(name),
      );
    } else body = this.r(item.body);
    const deps = item.deps;
    if (item.phase === 'render') return [t.expressionStatement(t.callExpression(t.identifier(this.api('watchEffect')), [t.arrowFunctionExpression([], body)]))];
    if (deps === null) {
      const onCleanup = t.identifier(namesBeside(body)('onCleanup'));
      const name = namesBeside(body, this.alloc);
      // asked before the returns are rewritten into onCleanup calls
      const uses = returnsValue(body);
      const cleaned = trimTrailingReturn(replaceReturns(body, (v) => cleanupWith(onCleanup, v, name)));
      return [t.expressionStatement(t.callExpression(t.identifier(this.api('watchPostEffect')), [t.arrowFunctionExpression(uses ? [onCleanup] : [], cleaned)]))];
    }
    const sources = reactiveDeps(deps, this.ir).map((d) => t.arrowFunctionExpression([], this.r(d)));
    if (!sources.length) {
      if (!returnsValue(body)) return [t.expressionStatement(t.callExpression(t.identifier(this.api('onMounted')), [t.arrowFunctionExpression([], body)]))];
      const cleanup = namesBeside(body, this.alloc)('cleanup');
      const decl = t.identifier(cleanup);
      decl.typeAnnotation = t.tsTypeAnnotation(t.tsUnionType([t.tsParenthesizedType(t.tsFunctionType(null, [], t.tsTypeAnnotation(t.tsVoidKeyword()))), t.tsUndefinedKeyword()]));
      const assigned = trimTrailingReturn(replaceReturns(body, (v) => [t.expressionStatement(t.assignmentExpression('=', t.identifier(cleanup), v))]));
      return [
        t.variableDeclaration('let', [t.variableDeclarator(decl)]),
        t.expressionStatement(t.callExpression(t.identifier(this.api('onMounted')), [t.arrowFunctionExpression([], assigned)])),
        t.expressionStatement(t.callExpression(t.identifier(this.api('onUnmounted')), [t.arrowFunctionExpression([], t.optionalCallExpression(t.identifier(cleanup), [], true))])),
      ];
    }
    const onCleanup = t.identifier(namesBeside(body)('onCleanup'));
    const name = namesBeside(body, this.alloc);
    const uses = returnsValue(body);
    const cb = trimTrailingReturn(replaceReturns(body, (v) => cleanupWith(onCleanup, v, name)));
    const source = sources.length === 1 && sources[0] ? sources[0] : t.arrayExpression(sources);
    const watchCall = t.callExpression(t.identifier(this.api('watch')), [
      source,
      t.arrowFunctionExpression(uses ? [t.identifier('_value'), t.identifier('_previous'), onCleanup] : [], cb),
      // React runs effects (layout ones too) after the DOM is updated; Vue's default 'pre' watcher runs before the
      // DOM shows the change, so it would read stale refs and layout. 'post' runs after the update, before paint.
      t.objectExpression([t.objectProperty(t.identifier('immediate'), t.booleanLiteral(true)), t.objectProperty(t.identifier('flush'), t.stringLiteral('post'))]),
    ]);
    // useEffect runs after the first render, when template refs are set: start watching once mounted
    return [t.expressionStatement(t.callExpression(t.identifier(this.api('onMounted')), [t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(watchCall)]))]))];
  }

  private readBinding(name: string): t.Expression {
    const b = this.ir.bindings.get(name);
    if (b && (b.kind === 'state' || b.kind === 'reducer' || ((b.kind === 'derived' || b.kind === 'hook') && b.reactive))) return t.memberExpression(t.identifier(name), t.identifier('value'));
    return t.identifier(name);
  }

  private boxFor(name: string): t.Expression {
    const b = this.ir.bindings.get(name);
    if (b?.refKind === 'dom') {
      const getter = t.objectMethod('get', t.identifier('current'), [], t.blockStatement([t.returnStatement(t.memberExpression(t.identifier(name), t.identifier('value')))]));
      return t.objectExpression([getter]);
    }
    return t.identifier(name);
  }

  private setterFn(name: string): t.Expression {
    const state = this.ir.bindings.get(name)?.state ?? name;
    return t.arrowFunctionExpression([t.identifier('value')], t.assignmentExpression('=', t.memberExpression(t.identifier(state), t.identifier('value')), t.identifier('value')));
  }

  /** Page globals a template expression reads (see templateGlobals): bound here to the page's own, `globalThis.CSS`. */
  readonly globalAliases = new Set<string>();

  helperStatements(): t.Statement[] {
    const out: t.Statement[] = [];
    for (const name of [...this.globalAliases].sort()) {
      out.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.memberExpression(t.identifier('globalThis'), t.identifier(name)))]));
    }
    if (this.slotsName) out.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(this.slotsName), t.callExpression(t.identifier(this.api('useSlots')), []))]));
    const parse = (src: string): t.Statement[] => parseSource(src, 'helper.ts').program.body;
    if (this.helpers.has('toStyle')) {
      this.typeImports.push({ source: 'vue', name: 'CSSProperties' });
      out.push(...parse(unitlessSource()));
      out.push(
        ...parse(
          "/** React's style rule: numbers get px, except unitless properties, zero and custom properties. */\nfunction toStyle(style: object | null | undefined): CSSProperties {\n  const out: Record<string, unknown> = {};\n  for (const [key, value] of Object.entries(style ?? {})) out[key] = typeof value === 'number' && value !== 0 && !key.startsWith('--') && !UNITLESS.has(key) ? `${value}px` : value;\n  return out as CSSProperties;\n}",
        ),
      );
    }
    if (this.helpers.has('selectDefault')) {
      out.push(
        ...parse(
          [
            "/** React's `defaultValue` on a <select> is the option it starts on: Vue sets that as `value`, once the options exist. */",
            'function selectDefault(attrs: Record<string, unknown>): Record<string, unknown> {',
            '  const { defaultValue, ...rest } = attrs;',
            '  return defaultValue === undefined || rest.value !== undefined ? rest : { ...rest, value: defaultValue };',
            '}',
          ].join('\n'),
        ),
      );
    }
    if (this.helpers.has('slotChildren')) {
      this.typeImports.push({ source: 'vue', name: 'VNode' });
      this.imports.named('vue', 'Comment');
      this.imports.named('vue', 'Fragment');
      this.imports.named('vue', 'isVNode');
      out.push(
        ...parse(
          [
            "/** The children React's Children API sees in a slot: a v-for list as its items, a v-if placeholder as an empty node (null). */",
            'function slotChildren(nodes: VNode[] | undefined): (VNode | null)[] {',
            '  return (nodes ?? []).flatMap((node): (VNode | null)[] => {',
            '    if (node.type === Comment) return [null];',
            '    // a v-for list is a keyed (128), unkeyed (256) or, over a constant list, stable (64) fragment with no key; a',
            "    // v-if branch's fragment has its branch's key and stays one child, as React's fragment (<>…</>) does",
            '    if (node.type === Fragment && Array.isArray(node.children) && (node.patchFlag & (128 | 256) || (node.patchFlag & 64 && node.key == null))) return slotChildren(node.children.filter(isVNode));',
            '    return [node];',
            '  });',
            '}',
          ].join('\n'),
        ),
      );
    }
    if (this.helpers.has('domProps')) {
      out.push(
        ...parse(
          [
            "/** React's DOM props spread on an element, as Vue reads them: an event under its DOM event's name, a style with React's px. */",
            "function domProps(props: object | null | undefined, change = 'change'): Record<string, unknown> {",
            '  const out: Record<string, unknown> = {};',
            '  for (const [key, value] of Object.entries(props ?? {})) {',
            '    if (/^on[A-Z]/.test(key)) {',
            '      let name = key.slice(2);',
            "      const capture = name.endsWith('Capture') && !/^(Got|Lost)PointerCapture$/.test(name);",
            '      if (capture) name = name.slice(0, -7);',
            "      const event = name === 'DoubleClick' ? 'dblclick' : name === 'Focus' ? 'focusin' : name === 'Blur' ? 'focusout' : name === 'Change' ? change : name.toLowerCase();",
            "      const passive = event === 'wheel' || event === 'touchstart' || event === 'touchmove';",
            "      out[`on${event.charAt(0).toUpperCase()}${event.slice(1)}${passive ? 'Passive' : ''}${capture ? 'Capture' : ''}`] = value;",
            "    } else if (key === 'style' && value && typeof value === 'object' && !Array.isArray(value)) out[key] = toStyle(value);",
            '    else out[key] = value;',
            '  }',
            '  return out;',
            '}',
          ].join('\n'),
        ),
      );
    }
    if (this.helpers.has('markupNodes')) {
      this.imports.named('vue', 'h');
      this.imports.named('vue', 'Fragment');
      this.typeImports.push({ source: 'vue', name: 'VNode' });
      this.typeImports.push({ source: 'vue', name: 'VNodeChild' });
      out.push(...parse(MARKUP_NODES_SOURCE));
    }
    if (this.helpers.has('markupChild')) {
      this.typeImports.push({ source: 'vue', name: 'FunctionalComponent' });
      this.typeImports.push({ source: 'vue', name: 'VNodeChild' });
      this.imports.named('vue', 'h');
      out.push(
        ...parse(
          [
            '/** A child React renders: markup held as a value (a functional component here) as that component, anything else as it is. */',
            'function markupChild(value: VNodeChild | FunctionalComponent): VNodeChild {',
            "  return typeof value === 'function' ? h(value) : value;",
            '}',
          ].join('\n'),
        ),
      );
    }
    if (this.helpers.has('listRef')) {
      this.imports.named('vue', 'queuePostFlushCb');
      this.typeImports.push({ source: 'vue', name: 'ComponentPublicInstance' });
      out.push(...parse(LIST_REF_SOURCE));
    }
    if (this.helpers.has('callbackRef')) {
      this.typeImports.push({ source: 'vue', name: 'Directive' });
      out.push(...parse(CALLBACK_REF_SOURCE));
    }
    if (this.helpers.has('radixProps')) out.push(...parse(RADIX_PROPS_SOURCE));
    if (this.helpers.has('focusOnPress')) out.push(...parse(PRESS_FOCUS_SOURCE));
    if (this.helpers.has('slotText')) {
      // (Vue's Slot type under another name where the file declares a Slot of its own)
      const slotType = this.alloc.has('Slot') ? 'VueSlot' : 'Slot';
      this.typeImports.push({ source: 'vue', name: 'Slot', ...(slotType !== 'Slot' ? { local: slotType } : {}) });
      out.push(
        ...parse(
          [
            "/** The text of what a parent wrote inside the component (React's children as a string). */",
            `function slotText(slot: ${slotType} | undefined): string | undefined {`,
            '  const nodes = slot?.();',
            "  return nodes ? nodes.map((node) => (typeof node.children === 'string' ? node.children : '')).join('') : undefined;",
            '}',
          ].join('\n'),
        ),
      );
    }
    // a string keeps its own type through the helper (`objectFit: fit` with `fit: 'cover' | 'contain'` is still an
    // ObjectFit to Vue's CSSProperties); a number becomes px
    if (this.helpers.has('toPx')) {
      out.push(
        ...parse(
          "/** React's rule for style numbers: px, except zero; any other value as it is. */\nfunction toPx(value: number): string;\nfunction toPx<T extends string | undefined>(value: T): T;\nfunction toPx(value: string | number | null | undefined): string | undefined;\nfunction toPx(value: string | number | null | undefined): string | undefined {\n  if (typeof value === 'number') return value === 0 ? '0' : `${value}px`;\n  return value ?? undefined;\n}",
        ),
      );
    }
    return out;
  }
}

/** A callback ref of React that does more than keep its element. Vue calls a function ref at every update of its component. */
const CALLBACK_REF_SOURCE = `/** React's callback ref with what it depends on: it gets the element when that comes, null when it goes, and both again when what it depends on is another. */
const vCallbackRef: Directive<any, [take: (element: any) => void, ...on: unknown[]]> = {
  mounted: (element, { value: [take] }) => take(element),
  updated(element, { value, oldValue }) {
    if (!oldValue || value.every((part, i) => Object.is(part, oldValue[i]))) return;
    oldValue[0](null);
    value[0](element);
  },
  beforeUnmount: (_, { value: [take] }) => take(null),
};`;

/**
 * A ref of React on an element a list draws. Vue puts the elements of a list into an array, and calls a function ref while
 * it draws, so one that comes in an earlier row is there before the one that goes from a later row is taken out.
 */
const LIST_REF_SOURCE = `/**
 * React's ref on an element of a list: the element is put into it when it comes, once those that go are taken out, and before
 * the effects that read it. Vue would keep an array of the elements.
 */
function listRef(put: (instance: Element | ComponentPublicInstance | null) => void) {
  const there = new WeakSet<object>();
  return () => {
    let own: Element | ComponentPublicInstance | null = null;
    return (instance: Element | ComponentPublicInstance | null) => {
      if (!instance) {
        if (own) there.delete(own);
        put(null);
        return;
      }
      own = instance;
      if (there.has(instance)) return;
      there.add(instance);
      queuePostFlushCb(Object.assign(() => put(instance), { id: -1 }));
    };
  };
}`;

interface Scope {
  rename: Map<string, t.Expression>;
  /** the types of names a row computed in script gives the template (for functions of them) */
  types?: Map<string, t.TSType>;
  loopNames: Set<string>;
  depth: number;
  /** the paths the enclosing v-if branches proved hold a value (`onRetry` inside `{onRetry && …}`) */
  facts?: ReadonlySet<string>;
  /** the tests of the enclosing v-if branches, outermost first: each held (its branch) or failed (an earlier branch) */
  tests?: { test: t.Expression; holds: boolean }[];
}

/**
 * Whether Vue would drop a space that React shows. Its compiler takes out white space at either end of an element, and
 * between two tags on different lines, where the formatter may well put them; a space in an expression stays.
 */
function lostSpace(text: string, before: string | undefined, after: string | undefined): boolean {
  return /^[ \t\r\n\f]+$/.test(text) && (before === undefined || after === undefined || (before.endsWith('>') && after.startsWith('<')));
}

const quoted = (space: string): string => `'${space.replace(/[\t\r\n\f]/g, (c) => JSON.stringify(c).slice(1, -1))}'`;

/** Prints one component's template, hoisting long handlers and loop locals into the script. */
class VueTemplate {
  readonly hoisted: t.Statement[] = [];
  /** setters handed on as values: one typed script function each, named as React named the setter */
  private readonly setterFunctions = new Set<string>();

  /** `onValueChange={setShape}`: `const setShape = (value: S | ((previous: S) => S)) => …` in the script, read by name. */
  private setterFunction(setter: string, fn: t.ArrowFunctionExpression): t.Expression {
    if (!this.setterFunctions.has(setter)) {
      this.setterFunctions.add(setter);
      this.hoisted.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(setter), fn)]));
    }
    return t.identifier(setter);
  }
  constructor(
    readonly comp: ComponentIR,
    readonly script: VueScript,
    readonly facts: ModuleFacts,
    readonly restSpread: string,
    readonly moduleWrites: { names: Set<string>; written: Set<string> } | null,
    /** private components written in place, and the module names their markup brings in */
    readonly inline: { comps: Map<string, ComponentIR>; used: Set<string> } = { comps: new Map(), used: new Set() },
  ) {}

  /** The local name of the conversion's Slot helper (targets/vue/slot), imported once. */
  private slotLocal: string | null = null;
  private slotHelper(): string {
    if (this.slotLocal) return this.slotLocal;
    const local = this.script.alloc.has(VUE_SLOT) ? this.script.alloc.alloc(`Radix${VUE_SLOT}`) : VUE_SLOT;
    this.script.alloc.reserve(local);
    const ctx = this.script.ctx;
    this.script.imports.named(importPath(this.script.outPath, ctx.helperPath?.(VUE_SLOT_FILE) ?? VUE_SLOT_FILE), VUE_SLOT, local);
    useVueSlot(ctx.diagnostics);
    this.slotLocal = local;
    return local;
  }

  /** the element whose attributes are written may be drawn by Radix's Slot (ElementNode.asChild) */
  private isSlot = false;

  /** What a callback ref does with an element, run where Vue sets its own refs: first in the flush after the patch; what goes is let go of at once. */
  private afterPatch(element: string, body: t.Statement[]): t.Statement[] {
    this.script.imports.named('vue', 'queuePostFlushCb');
    return [
      t.variableDeclaration('const', [t.variableDeclarator(t.identifier('run'), t.arrowFunctionExpression([], t.blockStatement(body)))]),
      t.ifStatement(
        t.identifier(element),
        t.expressionStatement(t.callExpression(t.identifier('queuePostFlushCb'), [t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('assign')), [t.identifier('run'), t.objectExpression([t.objectProperty(t.identifier('id'), t.numericLiteral(-1))])])])),
        t.expressionStatement(t.callExpression(t.identifier('run'), [])),
      ),
    ];
  }

  /**
   * <motion.div> is a component in Vue: its template ref is the component, the element is its $el. Gives what the element's
   * `ref` is bound to, which puts the element into `ref`.
   */
  private motionElement(ref: string, listed: boolean): string {
    const element = `(instance && '$el' in instance ? instance.$el : instance) as typeof ${ref}.value`;
    if (listed) return this.listRef(`${ref}.value`, element);
    const setter = this.script.alloc.alloc(`set${ref.charAt(0).toUpperCase()}${ref.slice(1)}`);
    this.script.typeImports.push({ source: 'vue', name: 'ComponentPublicInstance' });
    this.hoisted.push(...parseSource(`function ${setter}(instance: Element | ComponentPublicInstance | null) {\n  ${ref}.value = ${element};\n}`, 'helper.ts').program.body);
    return setter;
  }

  /** what fills each ref that stands on something inside a list, by what it does */
  private readonly listRefs = new Map<string, string>();

  /**
   * A ref on something a list draws, as the value of `:ref`. Vue collects the elements of a list in an array; React puts
   * them into the ref one by one (see LIST_REF_SOURCE). `place` is where the element goes, `value` what goes there when it is
   * not the element (or the instance) itself, read from `instance`.
   */
  private listRef(place: string, value = `instance as typeof ${place}`): string {
    const put = `(instance) => (${place} = ${value})`;
    const known = this.listRefs.get(put);
    if (known) return `${known}()`;
    const base = place.replace(/\W.*$/, '');
    const name = this.script.alloc.alloc(`set${base.charAt(0).toUpperCase()}${base.slice(1)}`);
    this.script.alloc.reserve(name);
    this.script.helpers.add('listRef');
    this.hoisted.push(...parseSource(`const ${name} = listRef(${put});`, 'helper.ts').program.body);
    this.listRefs.set(put, name);
    return `${name}()`;
  }

  /** A directive of a field, from the conversion's file of its own (targets/vue/fields). */
  private fieldDirective(file: FieldFile, name: string): void {
    const { ctx, outPath, imports } = this.script;
    imports.named(importPath(outPath, ctx.helperPath?.(file) ?? file), name);
    useFieldFile(ctx.diagnostics, file);
  }

  /** The local name of a reka-ui component (ir/radix), imported once; aliased when the file has the name already. */
  private rekaLocals = new Map<string, string>();
  private rekaLocal(name: string): string {
    const known = this.rekaLocals.get(name);
    if (known) return known;
    const local = this.script.alloc.has(name) || this.comp.name === name ? this.script.alloc.alloc(`${name}Primitive`) : name;
    this.script.alloc.reserve(local);
    this.script.imports.named('reka-ui', name, local);
    this.rekaLocals.set(name, local);
    return local;
  }

  /** A private component written where it is used: its markup, with the caller's directives on it. */
  private inlined(n: ElementNode, comp: ComponentIR, indent: string, scope: Scope, extra: string[]): string {
    for (const name of comp.moduleNames) this.inline.used.add(name);
    const nodes = expandUse(n, comp, this.comp.refs, (e) => this.script.ctx.oracle?.typeOfExpression(this.script.ctx.sourceFile, e.loc) ?? null).flatMap((x) => (x.type === 'fragment' ? x.children : [x]));
    const only = nodes.length === 1 ? nodes[0] : undefined;
    if (only?.type === 'element') return this.element(only, indent, scope, extra);
    if (extra.length) return `<template ${extra.join(' ')}>${this.children(nodes, indent, scope)}</template>`;
    return trimBlank(this.children(nodes, indent, scope));
  }

  private expr(e: t.Expression, scope: Scope, test = false): string {
    // children tested (`{children && <div>…</div>}`) are the default slot, which is not a prop in Vue
    // and read as a value (`text={children}`) they are the slot's text
    const rename = new Map(scope.rename);
    // `typeof count === 'number'` (the branch React renders a falsy number in) reads the prop's own value
    const valueTest = t.isBinaryExpression(e) && t.isUnaryExpression(e.left, { operator: 'typeof' });
    for (const p of this.comp.props) {
      if (rename.has(p.local) || scope.loopNames.has(p.local) || (valueTest && p.kind !== 'children')) continue;
      const slotOf = (key: string): t.Expression => (/^[A-Za-z_$][\w$]*$/.test(key) ? t.memberExpression(t.identifier('$slots'), t.identifier(key)) : t.memberExpression(t.identifier('$slots'), t.stringLiteral(key), true));
      if (p.kind === 'children') {
        const slot = slotOf('default');
        if (test) rename.set(p.local, slot);
        else rename.set(p.local, t.callExpression(t.identifier('slotText'), [slot]));
      } else if (test && renderSignature(p.type)) {
        // a render prop is a slot: tested, it is there when the caller fills the slot
        rename.set(p.local, slotOf(p.key));
      } else if (test && p.kind === 'node') {
        // markup arrives as the slot, text as the prop: either is there (the prop when it was passed, as React read it)
        rename.set(p.local, t.parenthesizedExpression(t.logicalExpression('??', t.identifier(p.local), slotOf(p.key))));
      }
    }
    const renamed = renameFree(test ? e : this.slotTests(e, scope, valueTest), rename);
    // the helper exists only if an expression that is printed reads the children as text
    t.traverseFast(renamed, (n) => {
      if (t.isCallExpression(n) && t.isIdentifier(n.callee, { name: 'slotText' })) this.script.helpers.add('slotText');
    });
    const holder = t.expressionStatement(rewrite(renamed, { ir: this.comp, mode: 'vue-template', propRenames: VUE_PROP_RENAMES, setterValue: (setter, fn) => this.setterFunction(setter, fn) }));
    if (this.moduleWrites) for (const n of routeModuleWrites([holder], this.moduleWrites.names, new Set(this.comp.bindings.keys()))) this.moduleWrites.written.add(n);
    holder.expression = this.templateGlobals(holder.expression, scope);
    return printExpr(stripTypes(holder.expression, true, (type) => ownTypeOnly(type, this.facts.ownTypes, this.script.ctx.moduleOf?.(this.script.ctx.sourceFile)?.moduleJsx.moduleNames) || domTypeOnly(type, this.facts.reactNames)));
  }

  /**
   * `className={icon ? 'with' : 'plain'}`: a value whose own tests ask for markup the component was given. It came as a
   * slot, which the prop of that name does not know of.
   */
  private slotTests(e: t.Expression, scope: Scope, valueTest: boolean): t.Expression {
    const given = this.comp.props.filter((p) => (p.kind === 'children' || (p.kind === 'node' && !valueTest) || !!renderSignature(p.type)) && !scope.rename.has(p.local) && !scope.loopNames.has(p.local));
    if (!given.some((p) => childrenTests(e, this.comp, p.local).length)) return e;
    const root = t.expressionStatement(cloneWithRefs(e, this.comp));
    for (const p of given) {
      for (const at of childrenTests(root, this.comp, p.local)) {
        const key = p.kind === 'children' ? 'default' : p.key;
        const slot = t.isValidIdentifier(key, false) ? t.memberExpression(t.identifier('$slots'), t.identifier(key)) : t.memberExpression(t.identifier('$slots'), t.stringLiteral(key), true);
        const held = childAt(at.holder, at.key);
        const read = (Array.isArray(held) && at.index !== null ? held[at.index] : held) as t.Expression;
        // (as in a test of the markup: text comes as the prop, elements as the slot)
        const asked = p.kind === 'node' && !renderSignature(p.type) ? t.parenthesizedExpression(t.logicalExpression('??', read, slot)) : slot;
        if (Array.isArray(held) && at.index !== null) held[at.index] = asked;
        else setChildAt(at.holder, at.key, asked);
      }
    }
    return root.expression;
  }

  /**
   * The page's globals a template expression reads (`CSS.escape(id)`, `document.activeElement` in a handler kept in a
   * loop): a Vue template sees only the component and a short list of globals, so each becomes a binding of the setup
   * script that holds the page's own (see VueScript.globalAliases).
   */
  private templateGlobals(given: t.Expression, scope: Scope): t.Expression {
    const declared = new Set<string>([...scope.loopNames, ...scope.rename.keys()]);
    t.traverseFast(given, (n) => {
      const names = t.isFunction(n) ? n.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))) : t.isVariableDeclarator(n) ? Object.keys(t.getBindingIdentifiers(n.id)) : t.isCatchClause(n) && n.param ? Object.keys(t.getBindingIdentifiers(n.param)) : [];
      names.forEach((x) => declared.add(x));
    });
    const mod = this.script.ctx.moduleOf?.(this.script.ctx.sourceFile);
    const ofModule = mod ? moduleNames(mod) : new Set<string>();
    const isOwn = (name: string): boolean => declared.has(name) || ofModule.has(name) || this.comp.bindings.has(name);
    const e = throughWindow(given, isOwn);
    t.traverse(e, (n, ancestors) => {
      if (!t.isIdentifier(n)) return;
      const parent = ancestors[ancestors.length - 1]?.node;
      if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return;
      if (parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed) return;
      if (parent && (t.isTSTypeReference(parent) || t.isTSQualifiedName(parent))) return;
      if (ancestors.some(({ node }) => t.isTSType(node))) return;
      const name = n.name;
      if (isOwn(name) || this.comp.refs.get(n) || VUE_TEMPLATE_GLOBALS.has(name)) return;
      if (isPageGlobal(name)) this.script.globalAliases.add(name);
    });
    return e;
  }

  private attr(name: string, e: t.Expression, scope: Scope): string {
    return `:${name}="${escapeAttr(this.expr(e, scope))}"`;
  }

  private usesLoopNames(e: t.Node, scope: Scope): boolean {
    if (!scope.loopNames.size && !scope.rename.size) return false;
    let found = false;
    // a loop's own names, and the row locals the template reads as `row.name`: both exist only inside the loop
    t.traverseFast(e, (n) => {
      if (t.isIdentifier(n) && (scope.loopNames.has(n.name) || scope.rename.has(n.name))) found = true;
    });
    return found;
  }

  /**
   * Markup a template has no form for, kept by lowering as React wrote it (`{active && (() => { …; return <b/>; })()}`,
   * TNode `unconverted` with `expr`): a setup function that returns it as a VNode written with `h()`, rendered with
   * `<component :is="renderBlock()" />`. The template calls it while the component renders, so it reads the props and
   * state it uses as the render does, follows them, and is computed again on every render as React computes it. Written
   * only when it reads no name of an enclosing loop or slot (those exist only in the template) and every element in it
   * has an exact `h()` form; the error lowering reported for it is then withdrawn. Null: not written, the error stays.
   */
  private renderPiece(e: t.Expression, diagnostic: Diagnostic, scope: Scope): string | null {
    if (this.usesLoopNames(e, scope) || this.readsHeldMarkup(e) || this.readsUnknownNames(e)) return null;
    // an immediately called function (`(() => { … })()`) is the function's own body
    const call = unwrap(e);
    const callee = t.isCallExpression(call) && !call.arguments.length && t.isExpression(call.callee) ? unwrap(call.callee) : null;
    const iife = (t.isArrowFunctionExpression(callee) || t.isFunctionExpression(callee)) && !callee.params.length && !callee.async && !callee.generator ? callee : null;
    const body = iife ? (t.isBlockStatement(iife.body) ? iife.body.body : [t.returnStatement(iife.body)]) : [t.returnStatement(e)];
    // the function runs only inside the v-if branches around it: their tests, stated again at its top, always pass and
    // give the type checker the narrowing React's code had there (only tests that read values and call nothing, so
    // reading them again changes nothing)
    const tests = scope.tests ?? [];
    const guards = tests.filter((g) => plainTest(g.test)).map((g) => t.ifStatement(g.holds ? negated(g.test) : g.test, t.returnStatement(t.nullLiteral())));
    // a function made inside it that reads a tested name: React's const keeps the narrowing there, a ref's `.value`
    // does not, so the output would not type-check; left unconverted
    const tested = new Map<string, t.Identifier>();
    for (const g of tests) t.traverseFast(g.test, (n) => void (t.isIdentifier(n) && !tested.has(n.name) && tested.set(n.name, n)));
    const closed = new Set<string>();
    const declared = new Set<string>();
    for (const s of body) {
      t.traverseFast(s, (n) => {
        if (t.isFunction(n)) t.traverseFast(n.body, (m) => void (t.isIdentifier(m) && tested.has(m.name) && closed.add(m.name)));
        if (t.isFunction(n)) for (const p of n.params) for (const b of Object.keys(t.getBindingIdentifiers(p))) declared.add(b);
        if (t.isVariableDeclarator(n)) for (const b of Object.keys(t.getBindingIdentifiers(n.id))) declared.add(b);
        if (t.isCatchClause(n) && n.param) for (const b of Object.keys(t.getBindingIdentifiers(n.param))) declared.add(b);
      });
    }
    // such a name is read once, at the top, into a const (`const activeNow = active.value`), and the guards and the body
    // read that const: React's closures made during a render see that render's value, and the const keeps the narrowing.
    // Only a binding of the component, which is never assigned in the piece, and only when nothing in it declares the name.
    const snapshots: [string, string, t.Identifier][] = [];
    for (const name of closed) {
      const source = tested.get(name);
      let assigned = false;
      for (const s of body) {
        t.traverseFast(s, (n) => {
          const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
          if (target && t.isIdentifier(target, { name })) assigned = true;
        });
      }
      if (!source || !this.comp.bindings.has(name) || declared.has(name) || assigned) return null;
      snapshots.push([name, this.script.alloc.alloc(`${name}Now`), source]);
    }
    const copy = cloneWithRefs(t.blockStatement([...guards, ...body]), this.comp);
    if (snapshots.length) {
      const names = new Map(snapshots.map(([name, local]) => [name, local]));
      transform(copy, (n, parent) => {
        if (!t.isIdentifier(n) || !names.has(n.name)) return null;
        if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
        if (parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed) return null;
        if (parent && t.isObjectProperty(parent) && parent.shorthand) parent.shorthand = false;
        return t.identifier(names.get(n.name) ?? n.name);
      });
      copy.body.unshift(...snapshots.map(([, local, source]) => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), cloneWithRefs(source, this.comp))])));
    }
    // paths the guards do not narrow (a test that calls something) are stated as known, as hoisted handlers state them
    if (scope.facts?.size && guards.length < tests.length) assertPaths(copy, scope.facts);
    const written = this.renderBody(copy);
    if (!written) return null;
    const name = this.script.alloc.alloc('renderBlock');
    this.hoisted.push(t.functionDeclaration(t.identifier(name), [], written));
    // M4: a list it draws may move a focused element
    this.drawsScriptMarkup = true;
    withdraw(this.script.ctx.diagnostics, diagnostic);
    return `<component :is="${name}()" />`;
  }

  /**
   * A value of the component computed from others (`const picture = isPerState(art) ? art[key] : art`) that React's
   * types say may be an element: it holds markup a prop's data passed (a functional component in Vue) as often as text,
   * so it renders as markup where it is one, as data reads already do (ir/markup-values), never as its source text.
   */
  private derivedMarkup(e: t.Expression, scope?: Scope): boolean {
    // a prop read as a value (`{header}` where the component also tests it in script) holds what its caller passed: the
    // caller passes markup to it as a functional component (VueTemplate.valueSlots), as data reads hold it
    const binding = this.comp.bindings.get(t.isIdentifier(e) ? e.name : '')?.kind;
    // a name of the module holding an element (`const IconChevron = svg(<path … />)`, which the module's data holds as a
    // functional component, ModuleIR.markupValues) renders as one: it printed the function's code as text
    if (t.isIdentifier(e) && e.loc && binding === undefined && !scope?.loopNames.has(e.name) && !scope?.rename.has(e.name)) {
      const held = this.script.ctx.oracle?.elementKind(this.script.ctx.sourceFile, e.loc);
      return !!held && held.element && !held.unknown;
    }
    if (!t.isIdentifier(e) || !e.loc || (binding !== 'derived' && binding !== 'prop')) return false;
    // children and markup props that arrive as slots are read through the slot, never as a value that holds markup
    const declared = binding === 'prop' ? this.comp.props.find((p) => p.local === e.name) : undefined;
    if (declared && (declared.kind === 'children' || declared.kind === 'node')) return false;
    const kind = this.script.ctx.oracle?.elementKind(this.script.ctx.sourceFile, e.loc);
    return !!kind && kind.element && !kind.unknown;
  }

  /** Render helpers written as setup functions (by React's name, or null when one could not be written). */
  private readonly helperFns = new Map<string, string | null>();

  /**
   * A value that calls a render helper (`{cell(r, c)}`, TNode `expr` with `kept`): the helper becomes a setup function
   * that returns one VNode, written with `h()`, and the template renders its call with `<component :is="cell(r, c)" />`,
   * the arguments read in the template where the loop names exist. Null: not written, the error stays.
   */
  private keptRead(n: Extract<TNode, { type: 'expr' }>, scope: Scope): string | null {
    const kept = this.comp.keptMarkup?.find((k) => k.kind === 'expression' && k.id === n.kept);
    if (kept?.kind !== 'expression') return null;
    const call = unwrap(kept.expr);
    const listed = t.isCallExpression(call) ? this.mappedHelper(call, kept.diagnostic, scope) : null;
    if (listed) return listed;
    if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || !call.arguments.every((a): a is t.Expression => t.isExpression(a))) return null;
    const helperName = call.callee.name;
    const helper = this.comp.keptMarkup?.find((k) => k.kind === 'value' && k.item.kind === 'function' && k.item.name === helperName);
    if (helper?.kind !== 'value' || helper.item.kind !== 'function') return null;
    if (call.arguments.some((a) => this.readsHeldMarkup(a))) return null;
    const name = this.helperFn(helper.item, helper.diagnostic, helper.calls);
    if (!name) return null;
    withdraw(this.script.ctx.diagnostics, kept.diagnostic);
    const written = t.callExpression(t.identifier(name), call.arguments);
    return `<component :is="${escapeAttr(this.expr(written, scope))}" />`;
  }

  /**
   * The component's template, with its early returns (`if (variant === 'compact') { const label = …; return <b/>; }`,
   * kept `statement` entries) in front: each is a render function written with `h()`, rendered with
   * `<component :is="renderEarly()" v-if="test" />`, the next one `v-else-if`, and the markup React returns last
   * `v-else`. React leaves the rest of the body when a test holds; in Vue the tests are read while the component
   * renders, in the same order, and the code after them that Vue keeps in setup is lazy computeds, plain values and
   * functions, which run only when read. Only when every kept statement is such an early return (a test that reads
   * values and calls nothing, no else, a block that ends in a return) and no render-time statement or watcher follows
   * one; otherwise the template is printed as before and the errors stay.
   */
  root(node: TNode, indent: string, scope: Scope): string {
    const statements = (this.comp.keptMarkup ?? []).filter((k): k is Extract<KeptMarkup, { kind: 'statement' }> => k.kind === 'statement');
    const early = statements.length ? this.earlyReturns(statements) : null;
    if (!early) return this.node(node, indent, scope);
    const lines = early.map((e, i) => `<component :is="${e.name}()" ${i ? 'v-else-if' : 'v-if'}="${escapeAttr(this.expr(e.test, scope, true))}" />`);
    return [...lines, `<template v-else>${this.children([node], indent, scope)}</template>`].join(`\n${indent}`);
  }

  private earlyReturns(statements: Extract<KeptMarkup, { kind: 'statement' }>[]): { name: string; test: t.Expression }[] | null {
    const shapes: { test: t.Expression; body: t.Statement[]; kept: Extract<KeptMarkup, { kind: 'statement' }> }[] = [];
    for (const k of statements) {
      const s = k.node;
      if (!t.isIfStatement(s) || s.alternate || !plainTest(s.test)) return null;
      const body = t.isBlockStatement(s.consequent) ? s.consequent.body : [s.consequent];
      const last = body[body.length - 1];
      if (!t.isReturnStatement(last) || !last.argument) return null;
      // after it, nothing React would skip that Vue runs anyway: a render-time statement or watcher
      const at = k.after ? this.comp.items.indexOf(k.after) : -1;
      if (k.after && at < 0) return null;
      if (this.comp.items.slice(at + 1).some((i) => i.kind === 'statement' || (i.kind === 'effect' && i.phase === 'render'))) return null;
      shapes.push({ test: s.test, body, kept: k });
    }
    const out: { name: string; test: t.Expression; fn: t.FunctionDeclaration; kept: Extract<KeptMarkup, { kind: 'statement' }> }[] = [];
    for (const { test, body, kept } of shapes) {
      // the test, stated again at its top, always passes and gives the type checker React's narrowing there
      const block = t.blockStatement([t.ifStatement(negated(test), t.returnStatement(t.nullLiteral())), ...body]);
      if (this.readsHeldMarkup(block) || this.readsUnknownNames(t.arrowFunctionExpression([], block))) return null;
      const written = this.renderBody(cloneWithRefs(block, this.comp));
      if (!written) return null;
      const name = this.script.alloc.alloc('renderEarly');
      out.push({ name, test, fn: t.functionDeclaration(t.identifier(name), [], written), kept });
    }
    for (const o of out) {
      this.hoisted.push(o.fn);
      withdraw(this.script.ctx.diagnostics, o.kept.diagnostic);
    }
    return out.map((o) => ({ name: o.name, test: o.test }));
  }

  /** Kept values written as render functions, by React's name (null: tried, not written). */
  private readonly valueFns = new Map<string, string | null>();

  /**
   * A value the render body builds out of elements (`const rows = []; for (…) rows.push(<li/>)`, a memo returning a
   * list; TNode `unconverted` with `value`), rendered once by the template: its code becomes a setup function written
   * with `h()`, and the template renders its call with `<component :is="renderRows()" />`. React computes the value on
   * every render and renders it at that one place; the template calls the function while the component renders, so it
   * reads the props, state and slots it uses as the render does and follows them. Only when that template node is the
   * value's one read (no script code, handler, other kept code or second node reads it, so building it here builds it
   * as often as React shows it), outside a loop, and when its code writes nothing outside itself (it runs only while
   * its branch shows). Null: not written, the error stays.
   */
  private keptValue(name: string, scope: Scope): string | null {
    if (this.valueFns.has(name)) return null;
    this.valueFns.set(name, null);
    const kept = this.comp.keptMarkup?.find((k) => k.kind === 'value' && k.names.includes(name));
    if (kept?.kind !== 'value' || kept.item.kind === 'function' || scope.loopNames.size) return null;
    const item = kept.item;
    let body: t.Statement[];
    if (item.kind === 'block' && (item.members || kept.names.length !== 1 || kept.names[0] !== item.name)) return null;
    if (item.kind === 'block') body = item.returns ? item.statements : [...item.statements, t.returnStatement(t.identifier(item.name))];
    else if (t.isIdentifier(item.id) && kept.names.length === 1) body = [t.returnStatement(item.init)];
    else return null;
    if (this.valueReads(kept) !== 1) return null;
    const block = t.blockStatement(body);
    if (this.usesLoopNames(block, scope) || this.readsHeldMarkup(block, kept.names) || this.readsUnknownNames(t.arrowFunctionExpression([], block)) || writesOutside(block, this.comp)) return null;
    const written = this.renderBody(cloneWithRefs(block, this.comp), new Set(kept.names));
    if (!written) return null;
    const fn = this.script.alloc.alloc(`render${name.charAt(0).toUpperCase()}${name.slice(1)}`);
    this.hoisted.push(t.functionDeclaration(t.identifier(fn), [], written));
    withdraw(this.script.ctx.diagnostics, kept.diagnostic);
    // M4: a list it draws may move a focused element
    this.drawsScriptMarkup = true;
    this.valueFns.set(name, fn);
    return `<component :is="${fn}()" />`;
  }

  /**
   * How many template nodes render a kept value; -1 when anything else reads it (script code, a handler, an attribute,
   * other kept code, or a render helper's markup, which Vue writes in place at each call).
   */
  private valueReads(kept: Extract<KeptMarkup, { kind: 'value' }>): number {
    const names = new Set(kept.names);
    let renders = 0;
    let other = false;
    const seen = new WeakSet<object>();
    const visit = (v: unknown, helper: boolean): void => {
      if (Array.isArray(v)) {
        for (const x of v) visit(x, helper);
        return;
      }
      if (!v || typeof v !== 'object' || seen.has(v) || v === kept) return;
      seen.add(v);
      const type: unknown = Reflect.get(v, 'type');
      if (typeof type === 'string' && type in t.VISITOR_KEYS && t.isNode(v)) {
        t.traverseFast(v, (n) => {
          if (t.isIdentifier(n) && names.has(this.comp.refs.get(n) ?? n.name)) other = true;
        });
        return;
      }
      if (type === 'unconverted' && names.has(String(Reflect.get(v, 'value')))) {
        if (helper) other = true;
        else renders++;
      }
      for (const x of Object.values(v)) visit(x, helper);
    };
    visit([this.comp.items, this.comp.template, this.comp.markupValues ?? [], this.comp.provides, (this.comp.keptMarkup ?? []).filter((k) => k !== kept)], false);
    visit(this.comp.fragments, true);
    return other ? -1 : renders;
  }

  /**
   * `{PARTS[id].map(part)}`: a render helper handed to `.map` as its callback (React renders the list of what it
   * returns). The helper is a setup function written with `h()` (helperFn), and a second one returns the list in a
   * fragment, `h(Fragment, null, PARTS[id].map(part))`, which the template renders with `<component :is>` while the
   * component renders; each element keeps the key the helper gives it. Only when the list reads no name that exists
   * only in the template (a loop's). Null: not written, the error stays.
   */
  private mappedHelper(call: t.CallExpression, diagnostic: Diagnostic, scope: Scope): string | null {
    const callee = call.callee;
    const fnArg = call.arguments[0];
    if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property, { name: 'map' }) || call.arguments.length !== 1 || !t.isIdentifier(fnArg) || !t.isExpression(callee.object)) return null;
    const helper = this.comp.keptMarkup?.find((k) => k.kind === 'value' && k.item.kind === 'function' && k.item.name === fnArg.name);
    if (helper?.kind !== 'value' || helper.item.kind !== 'function') return null;
    const list = callee.object;
    if (this.usesLoopNames(list, scope) || this.readsHeldMarkup(list) || this.readsUnknownNames(list)) return null;
    const name = this.helperFn(helper.item, helper.diagnostic, helper.calls);
    if (!name) return null;
    const fn = this.script.alloc.alloc(`render${fnArg.name.charAt(0).toUpperCase()}${fnArg.name.slice(1)}List`);
    const listed = t.callExpression(t.memberExpression(cloneWithRefs(list, this.comp), t.identifier('map')), [t.identifier(name)]);
    const body = this.script.r(t.blockStatement([t.returnStatement(t.callExpression(t.identifier('h'), [t.identifier('Fragment'), t.nullLiteral(), listed]))]), new Set([name]));
    this.script.imports.named('vue', 'h');
    this.script.imports.named('vue', 'Fragment');
    this.hoisted.push(t.functionDeclaration(t.identifier(fn), [], body));
    withdraw(this.script.ctx.diagnostics, diagnostic);
    return `<component :is="${fn}()" />`;
  }

  /** Component functions that run React's element tools, as React wrote them (see emitVue), by name. */
  toolFns: Map<string, t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration> = new Map();
  /** Those the template wrote as render functions: the setup script leaves out their React form. */
  readonly dropped = new Set<string>();

  /**
   * A call of a component function that runs React's element tools on the children (`{renderChildren()}` where
   * `renderChildren = () => Children.map(children, (child) => isValidElement(child) && child.type === Icon ?
   * cloneElement(child, { size }) : child)`): it builds the markup React renders there, so it is written as a render
   * function (render-fn/h: `slotChildren`, `isVNode`, `cloneVNode` with known keys) and the template renders its call
   * with `<component :is>`. Only when nothing but such template calls reads the function (no script code, handler or
   * attribute), so leaving its React form out of the setup changes nothing else. Null: not written.
   */
  private toolHelper(e: t.Expression, scope: Scope): string | null {
    const call = unwrap(e);
    if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || !call.arguments.every((a): a is t.Expression => t.isExpression(a))) return null;
    const fnName = call.callee.name;
    const node = this.toolFns.get(fnName);
    const item = this.comp.items.find((i): i is Extract<ScriptItem, { kind: 'function' }> => i.kind === 'function' && i.name === fnName);
    if (!node || !item || (this.comp.refs.get(call.callee) ?? fnName) !== fnName || scope.loopNames.has(fnName) || !this.onlyTemplateCalls(fnName, item)) return null;
    if (call.arguments.some((a) => this.readsHeldMarkup(a))) return null;
    this.dropped.add(fnName);
    const name = this.helperFn({ kind: 'function', name: fnName, node }, null);
    if (!name) {
      this.dropped.delete(fnName);
      return null;
    }
    return `<component :is="${escapeAttr(this.expr(t.callExpression(t.identifier(name), call.arguments), scope))}" />`;
  }

  /** M4: a render function draws markup built in script (a list whose keyed elements may move): see restoreFocus. */
  drawsScriptMarkup = false;

  /**
   * M4. React's commit puts the focus back on the element that had it when the update moved that element (a keyed
   * element of a list reordered): the DOM drops the focus of a node it moves. The component does the same around its
   * own updates. Written only for a component whose render functions draw markup built in script.
   */
  restoreFocus(): void {
    if (!this.drawsScriptMarkup) return;
    const saved = this.script.alloc.alloc('focusedBefore');
    this.script.imports.named('vue', 'onBeforeUpdate');
    this.script.imports.named('vue', 'onUpdated');
    const el = t.identifier('el');
    const element = t.tsTypeAnnotation(t.tsUnionType([t.tsTypeReference(t.identifier('Element')), t.tsNullKeyword()]));
    const declared = t.identifier(saved);
    declared.typeAnnotation = element;
    const active = t.memberExpression(t.identifier('document'), t.identifier('activeElement'));
    this.hoisted.push(
      t.variableDeclaration('let', [t.variableDeclarator(declared, t.nullLiteral())]),
      t.expressionStatement(t.callExpression(t.identifier('onBeforeUpdate'), [t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', t.identifier(saved), active))]))])),
      t.expressionStatement(
        t.callExpression(t.identifier('onUpdated'), [
          t.arrowFunctionExpression(
            [],
            t.blockStatement([
              t.variableDeclaration('const', [t.variableDeclarator(el, t.identifier(saved))]),
              t.expressionStatement(t.assignmentExpression('=', t.identifier(saved), t.nullLiteral())),
              t.ifStatement(
                t.logicalExpression('&&', t.logicalExpression('&&', t.binaryExpression('instanceof', t.identifier('el'), t.identifier('HTMLElement')), t.binaryExpression('!==', t.identifier('el'), t.cloneNode(active))), t.memberExpression(t.identifier('el'), t.identifier('isConnected'))),
                t.expressionStatement(t.callExpression(t.memberExpression(t.identifier('el'), t.identifier('focus')), [])),
              ),
            ]),
          ),
        ]),
      ),
    );
  }

  /** M4: the errors writeFragmentsInPlace reported for render helpers it could not write in place, by helper. */
  treeFailures = new Map<string, Diagnostic[]>();
  /** M4: the helpers of treeFailures whose every call the template drew (helperDrawn) or did not (helperLeft). */
  readonly helperDrawn = new Set<string>();
  readonly helperLeft = new Set<string>();

  /**
   * M4. A call of a render helper that writeFragmentsInPlace could not write in place: one that renders itself (a
   * tree, `renderNode(node, 0)` whose markup calls `renderNode(child, depth + 1)`), renders a component picked from
   * its arguments, or computes a value it reads more than once outside a loop. The helper is written as a setup
   * function with `h()` from the function React wrote (helperFn), calling itself as React's did, and the template
   * renders the call with `<component :is>` while the component renders. Each call builds its elements anew with the
   * values of that render (a handler closes over its own `node` and the state it read), and each element keeps the key
   * React gives it. Null when the helper or this call has no exact `h()` form; the errors are withdrawn only when every
   * call of the helper was drawn (withdrawDrawnHelpers).
   */
  private treeCall(n: Extract<TNode, { type: 'render' }>, scope: Scope): string | null {
    const def = this.comp.fragments.find((f) => f.name === n.name);
    const source = def ? fragmentSource(def) : undefined;
    const written = def && source && this.treeFailures.has(n.name) ? this.drawHelperCall(n, def, source, scope) : null;
    if (written) this.helperDrawn.add(n.name);
    else this.helperLeft.add(n.name);
    return written;
  }

  private drawHelperCall(n: Extract<TNode, { type: 'render' }>, def: ComponentIR['fragments'][number], source: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration, scope: Scope): string | null {
    const own = [def.name, ...def.params.map((p) => p.name), ...def.locals.flatMap((l) => l.declarations.flatMap((d) => Object.keys(t.getBindingIdentifiers(d.id))))];
    // the call's arguments are the template's values (a loop item may share a name with the helper's parameter)
    if (n.args.some((a) => this.readsHeldMarkup(a, own))) return null;
    const name = this.helperFn({ kind: 'function', name: def.name, node: source }, null, [], own);
    if (!name) return null;
    this.drawsScriptMarkup = true;
    // it may call itself: the type checker needs what it returns written (a VNode, or nothing)
    const fn = this.hoisted.find((h): h is t.FunctionDeclaration => t.isFunctionDeclaration(h) && h.id?.name === name);
    if (fn && !fn.returnType) {
      fn.returnType = t.tsTypeAnnotation(t.tsUnionType([t.tsTypeReference(t.identifier('VNode')), t.tsNullKeyword()]));
      this.script.typeImports.push({ source: 'vue', name: 'VNode' });
    }
    return `<component :is="${escapeAttr(this.expr(t.callExpression(t.identifier(name), n.args.map((a) => t.cloneNode(a, true))), scope))}" />`;
  }

  /** M4. The errors of the helpers whose every call the template drew, withdrawn (see treeCall). */
  withdrawDrawnHelpers(): void {
    for (const [name, diagnostics] of this.treeFailures) {
      if (!this.helperDrawn.has(name) || this.helperLeft.has(name)) continue;
      for (const d of diagnostics) withdraw(this.script.ctx.diagnostics, d);
    }
  }

  /** Whether the only reads of a component function are template value nodes that call it. */
  private onlyTemplateCalls(name: string, own: ScriptItem): boolean {
    let other = false;
    const reads = (node: t.Node): void => {
      t.traverseFast(node, (n) => {
        if (t.isIdentifier(n) && n.name === name) other = true;
      });
    };
    const seen = new WeakSet<object>();
    const visit = (v: unknown): void => {
      if (Array.isArray(v)) {
        for (const x of v) visit(x);
        return;
      }
      if (!v || typeof v !== 'object' || seen.has(v) || v === own) return;
      seen.add(v);
      const type: unknown = Reflect.get(v, 'type');
      if (typeof type === 'string' && type in t.VISITOR_KEYS && t.isNode(v)) return reads(v);
      if (type === 'expr') {
        const e: unknown = Reflect.get(v, 'expr');
        const call = t.isNode(e) && t.isExpression(e) ? unwrap(e) : null;
        if (call && t.isCallExpression(call) && t.isIdentifier(call.callee, { name })) {
          for (const a of call.arguments) reads(a);
          return;
        }
      }
      for (const x of Object.values(v)) visit(x);
    };
    visit([this.comp.items, this.comp.template, this.comp.fragments, this.comp.markupValues ?? [], this.comp.provides, this.comp.keptMarkup ?? []]);
    return !other;
  }

  // M4: `ownNames`, a render helper's own name, parameters and values (a tree's), which its body reads as its own
  private helperFn(item: Extract<ScriptItem, { kind: 'function' }>, diagnostic: Diagnostic | null, calls: KeptHelperCalls = [], ownNames: readonly string[] = []): string | null {
    const known = this.helperFns.get(item.name);
    if (known !== undefined) return known;
    this.helperFns.set(item.name, null);
    const fn = item.node;
    // the helper's own name, as its declaration or a recursive call, is no read of held markup
    const params = fn.params;
    const bodyNode = fn.body;
    if (fn.async || fn.generator || !params.every((p) => t.isIdentifier(p) || t.isObjectPattern(p) || t.isArrayPattern(p) || t.isAssignmentPattern(p))) return null;
    // an element constant of the module the helper renders (`{IconChevron}`) is written in place, as the template writes it
    const own = this.inlineModuleConstants(t.isBlockStatement(bodyNode) ? bodyNode : t.blockStatement([t.returnStatement(bodyNode)]), params);
    const probe = t.arrowFunctionExpression(params, own);
    // the component's other render helpers it calls that lowering kept only for it (KeptMarkup `calls`): each is
    // written the same way, before it, and called by its written name
    const renames = this.calledHelpers(own, calls);
    if (!renames) return null;
    // M4: a tree helper's own names (ownNames) are no held markup and no unknown names
    if (this.readsHeldMarkup(own, ownNames) || this.readsUnknownNames(probe, new Set([...renames.keys(), ...ownNames]))) return null;
    const copy = cloneWithRefs(own, this.comp);
    if ([...renames].some(([from, to]) => from !== to)) {
      t.traverseFast(copy, (n) => {
        if (t.isCallExpression(n) && t.isIdentifier(n.callee) && renames.has(n.callee.name)) n.callee = t.identifier(renames.get(n.callee.name) ?? n.callee.name);
      });
    }
    const written = this.renderBody(copy);
    if (!written) return null;
    // a function whose React form the setup leaves out keeps its name
    const name = this.script.alloc.has(item.name) && !this.dropped.has(item.name) ? this.script.alloc.alloc(item.name) : item.name;
    this.script.alloc.reserve(name);
    const typedParams = params.map((p) => cloneWithRefs(p, this.comp));
    for (const param of typedParams) this.vnodeTypes(param);
    this.hoisted.push(t.functionDeclaration(t.identifier(name), typedParams, written));
    if (diagnostic) withdraw(this.script.ctx.diagnostics, diagnostic);
    this.helperFns.set(item.name, name);
    return name;
  }

  /**
   * The render helpers (of `calls`) a helper's body calls, each written as a setup function (helperFn), by React's
   * name to the written one. Only calls whose result React renders as it is: a markup child (`<span>{quiet(n)}</span>`)
   * or the value the body returns, where the VNode the written helper returns renders as React renders what the
   * original returned (an element, a list, text or nothing). Null when one is read any other way (`quiet(n).length`, a
   * test, passed on as a value, a name the body shadows) or cannot be written.
   */
  private calledHelpers(body: t.BlockStatement, calls: KeptHelperCalls): Map<string, string> | null {
    const out = new Map<string, string>();
    if (!calls.length) return out;
    const byName = new Map(calls.map((c) => [c.name, c]));
    const used = new Set<string>();
    let wrong = false;
    const visit = (n: t.Node, parent: t.Node | null, grand: t.Node | null): void => {
      if (wrong) return;
      if (t.isIdentifier(n) && byName.has(n.name)) {
        const property = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed;
        const key = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed;
        if (property || key) return;
        const call = parent && t.isCallExpression(parent) && parent.callee === n ? parent : null;
        // the call's own place: a JSX child, or what a function returns
        const rendered = !!call && !!grand && ((t.isJSXExpressionContainer(grand) && grand.expression === call) || (t.isReturnStatement(grand) && grand.argument === call) || (t.isArrowFunctionExpression(grand) && grand.body === call));
        if (!rendered || (this.comp.refs.get(n) ?? null) !== n.name) wrong = true;
        else used.add(n.name);
        return;
      }
      for (const field of t.VISITOR_KEYS[n.type] ?? []) {
        const child: unknown = Reflect.get(n, field);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, n, parent);
      }
    };
    // a JSX child's container sits in an element's or fragment's children, never an attribute's value
    const attributeValues = new WeakSet<t.Node>();
    t.traverseFast(body, (n) => {
      if (t.isJSXAttribute(n) && n.value) attributeValues.add(n.value);
    });
    visit(body, null, null);
    if (wrong) return null;
    for (const name of used) {
      const c = byName.get(name);
      if (!c) return null;
      let inAttribute = false;
      t.traverseFast(body, (n) => {
        if (attributeValues.has(n)) t.traverseFast(n, (m) => void (t.isIdentifier(m, { name }) && (inAttribute = true)));
      });
      if (inAttribute) return null;
      const written = this.helperFn({ kind: 'function', name, node: c.node }, null, calls);
      if (!written) return null;
      out.set(name, written);
    }
    return out;
  }

  /**
   * A body of React code that returns markup, written for the setup script: state and props read as the script reads
   * them, children as the default slot's nodes, markup with `h()` (render-fn/h), and each value it returns made one
   * VNode for `:is`. Null when some markup has no exact form (its errors are reported) or a name is shadowed.
   */
  private renderBody(copy: t.BlockStatement, skip?: Set<string>): t.BlockStatement | null {
    const problems: Diagnostic[] = [];
    const slotsBefore = this.script.slotsDeclared();
    const imports: [string, string][] = [['vue', 'h']];
    const helpers: ('toPx' | 'toStyle' | 'slotChildren' | 'markupChild')[] = [];
    const rewritten = this.script.r(copy, skip);
    // children read as markup (`{children}`, `Children.map(children, …)`) are what the default slot renders now: a
    // test of them was already made a test of the slot (VueScript.slotReads)
    const children = childrenLocal(this.comp);
    if (children) {
      let shadowed = false;
      t.traverseFast(rewritten, (n) => {
        const declared = t.isFunction(n) ? n.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))) : t.isVariableDeclarator(n) ? Object.keys(t.getBindingIdentifiers(n.id)) : [];
        if (declared.includes(children)) shadowed = true;
      });
      if (shadowed) return null;
      transform(rewritten, (n, parent) => {
        if (!t.isIdentifier(n, { name: children })) return null;
        if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
        if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) return null;
        return slotNodes(this.script.slotsLocal());
      });
    }
    const hctx = this.hContext(problems, imports, helpers);
    const written = writeMarkup(rewritten, hctx);
    const errors = problems.filter((p) => p.severity === 'error');
    if (!written || errors.length) {
      this.script.ctx.diagnostics.push(...errors);
      this.script.restoreSlots(slotsBefore);
      return null;
    }
    // what it returns is what `:is` renders: an element as it is, nothing as null, anything else (text, a list) in a
    // fragment, since `:is` given a string would look up a component by that name
    for (const r of ownReturns(written)) {
      const value = r.argument;
      if (!value || t.isIdentifier(value, { name: 'undefined' })) r.argument = t.nullLiteral();
      else if (!t.isNullLiteral(value) && !(t.isCallExpression(value) && t.isIdentifier(value.callee, { name: 'h' }))) {
        imports.push(['vue', 'Fragment']);
        // a value read from data or a prop's function (`c.cell(r)`) that React's types say may be an element: markup a
        // caller's data holds may be a functional component, rendered as the template renders it (markupChild)
        const held = (t.isCallExpression(value) || t.isMemberExpression(value) || t.isOptionalCallExpression(value) || t.isOptionalMemberExpression(value)) && hctx.markupChild(value);
        if (held) helpers.push('markupChild');
        r.argument = t.callExpression(t.identifier('h'), [t.identifier('Fragment'), t.nullLiteral(), t.arrayExpression([held ? t.callExpression(t.identifier('markupChild'), [value]) : value])]);
      }
    }
    for (const [from, imported] of imports) this.script.imports.named(from, imported);
    for (const helper of helpers) this.script.helpers.add(helper);
    this.script.ctx.diagnostics.push(...problems);
    this.vnodeTypes(written);
    return written;
  }

  /**
   * React's markup types in render-function code are VNode types: what a render function holds is a VNode, not the
   * functional component the template path makes of markup held as a value (`ReactNode` is `VNodeChild`,
   * `ReactElement` and `JSX.Element` are `VNode`).
   */
  private vnodeTypes(node: t.Node): void {
    const name = (n: t.TSEntityName): string => (t.isIdentifier(n) ? n.name : `${name(n.left)}.${n.right.name}`);
    t.traverseFast(node, (n) => {
      if (!t.isTSTypeReference(n)) return;
      const written = name(n.typeName).replace(/^React\./, '');
      const vue = written === 'ReactNode' ? 'VNodeChild' : written === 'ReactElement' || written === 'JSX.Element' ? 'VNode' : null;
      if (!vue) return;
      n.typeName = t.identifier(vue);
      n.typeParameters = null;
      this.script.typeImports.push({ source: 'vue', name: vue });
    });
  }

  /**
   * Whether an expression reads markup the Vue output holds in another form (a render helper written in place in the
   * template, a value built out of elements, module markup inlined or kept as a functional component): a render
   * function calling it would get no VNode. Also a parameter or local of a render helper: the expression sits in the
   * helper, whose markup the template writes in place with the call's arguments.
   */
  /**
   * A copy of a helper's body with each element constant of the module it reads (`const IconCheck = <svg … />`, then
   * `{status === 'done' ? IconCheck : null}`) written in place, as lowering writes it in the template: the constant reads
   * only module names, and React renders the one element wherever it is read, the same markup each time. The body as it
   * is when it reads none; a name the component or the helper declares too is left alone.
   */
  private inlineModuleConstants(body: t.BlockStatement, params: t.Node[]): t.BlockStatement {
    const ctx = this.script.ctx;
    const constants = ctx.moduleOf?.(ctx.sourceFile)?.moduleJsx.constants;
    if (!constants?.size) return body;
    const declared = new Set<string>(params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))));
    t.traverseFast(body, (n) => {
      const names = t.isFunction(n) ? n.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))) : t.isVariableDeclarator(n) ? Object.keys(t.getBindingIdentifiers(n.id)) : [];
      for (const name of names) declared.add(name);
    });
    const map = new Map<string, t.Expression>();
    for (const [name, value] of constants) if (!declared.has(name) && !this.comp.bindings.has(name)) map.set(name, value);
    let reads = false;
    t.traverseFast(body, (n) => void (t.isIdentifier(n) && map.has(n.name) && (reads = true)));
    return reads ? renameFree(cloneWithRefs(body, this.comp), map) : body;
  }

  private readsHeldMarkup(e: t.Node, own: readonly string[] = []): boolean {
    const ctx = this.script.ctx;
    const mod = ctx.moduleOf?.(ctx.sourceFile) ?? null;
    const held = new Set<string>([
      ...this.comp.fragments.map((f) => f.name),
      // a render helper's parameters and locals: written in place, the template reads the call's arguments instead,
      // while the kept expression still names the parameters
      ...this.comp.fragments.flatMap((f) => [...f.params.map((p) => p.name), ...f.locals.flatMap((l) => l.declarations.flatMap((d) => Object.keys(t.getBindingIdentifiers(d.id))))]),
      ...(this.comp.markupValues ?? []).map((v) => v.name),
      ...(this.comp.keptMarkup ?? []).flatMap((k) => (k.kind === 'value' ? k.names : [])),
      ...this.comp.items.flatMap((i) => (i.kind === 'function' && containsJSX(i.node) ? [i.name] : i.kind === 'derived' && containsJSX(i.init) ? i.names : [])),
      ...(mod ? [...mod.moduleJsx.renderFns.keys(), ...mod.moduleJsx.constants.keys(), ...mod.moduleJsx.maps.keys(), ...(mod.markupValues ?? []).map((v) => v.name)] : []),
    ]);
    // the value's own name, which its code declares and fills
    for (const name of own) held.delete(name);
    let found = false;
    const visit = (n: t.Node, parent: t.Node | null): void => {
      if (found) return;
      // a member's name (`c.cell(r)`) or an object key is no read of the name
      const property = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed;
      const key = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed;
      if (t.isIdentifier(n) && held.has(n.name) && !property && !key) found = true;
      for (const field of t.VISITOR_KEYS[n.type] ?? []) {
        const child: unknown = Reflect.get(n, field);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, n);
      }
    };
    visit(e, null);
    return found;
  }

  /**
   * Whether an expression reads a name the setup script does not have: one bound by code around it in the template
   * (a `.map` callback's item or locals, a render helper's parameters, a function lowering left out) rather than by
   * the component (its bindings), the module (its names and imports), the expression itself or the browser.
   */
  private readsUnknownNames(e: t.Node, helpers: ReadonlySet<string> = new Set()): boolean {
    const ctx = this.script.ctx;
    const mod = ctx.moduleOf?.(ctx.sourceFile) ?? null;
    const known = new Set<string>([...(mod?.moduleJsx.moduleNames ?? []), ...(mod?.imports.flatMap((d) => d.specifiers.map((s) => s.local.name)) ?? [])]);
    const declaredHere = new Set<string>();
    t.traverseFast(e, (n) => {
      const declared = t.isFunction(n) ? [...n.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))), ...(t.isFunctionDeclaration(n) && n.id ? [n.id.name] : [])] : t.isVariableDeclarator(n) ? Object.keys(t.getBindingIdentifiers(n.id)) : t.isCatchClause(n) && n.param ? Object.keys(t.getBindingIdentifiers(n.param)) : [];
      for (const name of declared) {
        known.add(name);
        declaredHere.add(name);
      }
    });
    const resolves = (id: t.Identifier | t.JSXIdentifier): boolean => {
      const own = t.isIdentifier(id) ? this.comp.refs.get(id) : undefined;
      // a name of the component lowering left out of its bindings resolves only when the code declares it itself (a
      // kept value's own name)
      if (own) return this.comp.bindings.has(own) || helpers.has(own) || (own === id.name && declaredHere.has(own));
      return known.has(id.name) || (!this.comp.bindings.has(id.name) && isPageGlobal(id.name));
    };
    let unknown = false;
    const visit = (n: t.Node, parent: t.Node | null): void => {
      if (unknown || t.isTSType(n) || t.isTSTypeAnnotation(n) || t.isTSTypeParameterInstantiation(n) || t.isTSTypeParameterDeclaration(n)) return;
      if (t.isIdentifier(n)) {
        const property = parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed;
        const key = parent && (t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed;
        if (!property && !key && !resolves(n)) unknown = true;
        return;
      }
      // a component tag (`<Badge/>`, `<Icons.Close/>`) names a binding too
      if (t.isJSXOpeningElement(n)) {
        let root: t.JSXIdentifier | null = null;
        if (t.isJSXIdentifier(n.name) && /^[A-Z_$]/.test(n.name.name)) root = n.name;
        else if (t.isJSXMemberExpression(n.name)) {
          let object: t.JSXMemberExpression['object'] = n.name.object;
          while (t.isJSXMemberExpression(object)) object = object.object;
          root = object;
        }
        if (root && !resolves(root)) unknown = true;
      }
      for (const field of t.VISITOR_KEYS[n.type] ?? []) {
        const child: unknown = Reflect.get(n, field);
        for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, n);
      }
    };
    visit(e, null);
    return unknown;
  }

  /** What the render-function writer (render-fn/h) asks of this component. */
  private hContext(problems: Diagnostic[], imports: [string, string][], helpers: ('toPx' | 'toStyle' | 'slotChildren' | 'markupChild')[]): HContext {
    const ctx = this.script.ctx;
    const mod = ctx.moduleOf?.(ctx.sourceFile) ?? null;
    const layout = ctx.layoutOf(ctx.sourceFile);
    const radix = new Set(mod?.imports.filter((d) => /^@radix-ui\/|^radix-ui$/.test(d.source.value)).flatMap((d) => d.specifiers.map((s) => s.local.name)) ?? []);
    // React's own names by local name: `React` for the namespace or default import
    const reactImports = new Map<string, string>();
    for (const d of mod?.imports ?? []) {
      if (d.source.value !== 'react') continue;
      for (const s of d.specifiers) reactImports.set(s.local.name, t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : 'React');
    }
    const push = (code: string, severity: 'warning' | 'error', message: string, line?: number): void => {
      problems.push({ code, severity, message, file: ctx.sourceRel, target: 'vue', ...(line ? { line } : {}) });
    };
    return {
      refKind: (name) => {
        const b = this.comp.bindings.get(name);
        return b?.refKind === 'dom' && (b.kind === 'ref' || b.kind === 'hook') ? 'dom' : null;
      },
      isMotion: (name) => mod?.motionNames.has(name) ?? false,
      isMotionValue: (name) => holdsMotionValue(this.comp, name),
      tagProblem: (tag) => {
        if (radix.has(tag.split('.')[0] ?? tag)) return "is a Radix part (reka-ui's components are written for templates)";
        // React 19's `<Ctx value={v}>`: the context object itself, which Vue provides with provide() in a setup
        if (mod?.contexts.some((c) => c.name === tag)) return "is a React context used as its provider (Vue provides values with provide() in a component's setup)";
        const own = mod?.components.some((c) => c.name === tag) ?? false;
        if (this.inline.comps.has(tag) || (own && !layout?.components.has(tag))) return 'is written in place in Vue, so there is no component to pass to h()';
        return null;
      },
      uiSdkPart: (tag) => isUiSdkPartTag(mod ?? null, tag),
      markupProp: (tag, prop) => {
        const child = this.script.childOf(tag);
        return child ? (rendersSlot(child, prop) ? 'slot' : 'value') : null;
      },
      use: (source, name) => void imports.push([source, name]),
      helper: (name) => void helpers.push(name),
      markupChild: (e) => {
        // the values the child may be (through `&&`, `||`, `??` and `?:`): markup written there is a VNode already, any
        // other value may be markup held as a value where React's types say it may be an element
        const leaves = (x: t.Expression): t.Expression[] => {
          const v = unwrap(x);
          // (`a && b` renders `a` only while it is falsy, which markup held as a value never is)
          if (t.isLogicalExpression(v)) return v.operator === '&&' ? leaves(v.right) : [...leaves(v.left), ...leaves(v.right)];
          if (t.isConditionalExpression(v)) return [...leaves(v.consequent), ...leaves(v.alternate)];
          return [v];
        };
        return leaves(e).some((v) => {
          if (t.isJSXElement(v) || t.isJSXFragment(v)) return false;
          // a value that is never markup by its form (text, a number, a sum)
          if (t.isStringLiteral(v) || t.isNumericLiteral(v) || t.isBooleanLiteral(v) || t.isNullLiteral(v) || t.isTemplateLiteral(v) || t.isBinaryExpression(v) || t.isUnaryExpression(v) || (t.isIdentifier(v) && v.name === 'undefined')) return false;
          // the code was already written for the script (state `badge` read as `badge.value`): React's types are asked
          // of the name as React wrote it
          if (v.loc) return !!ctx.oracle?.elementKind(ctx.sourceFile, v.loc).element;
          // (the rewritten read carries no place in the source: `badge.value` is the component's `badge`, whose declared
          // type React's checker gives)
          const name = t.isMemberExpression(v) && !v.computed && t.isIdentifier(v.property, { name: 'value' }) && t.isIdentifier(v.object) ? v.object.name : t.isIdentifier(v) ? v.name : null;
          const type = name && this.comp.bindings.has(name) ? (ctx.oracle?.typeOf(ctx.sourceFile, this.comp.name, name) ?? null) : null;
          // a name React's types cannot be asked about may be markup held as a value: markupChild renders either (code
          // this writer made itself, the default slot's nodes, is no such name)
          if (!type || t.isTSAnyKeyword(type) || t.isTSUnknownKeyword(type)) return t.isIdentifier(v) || t.isMemberExpression(v) || t.isOptionalMemberExpression(v);
          let element = false;
          t.traverseFast(type, (n) => {
            const ref = t.isTSTypeReference(n) ? n.typeName : null;
            const last = t.isIdentifier(ref) ? ref.name : t.isTSQualifiedName(ref) ? ref.right.name : '';
            if (/^(ReactNode|ReactElement|ReactPortal|ReactChild|Element)$/.test(last)) element = true;
          });
          return element;
        });
      },
      reactApi: (e) => {
        const name = t.isIdentifier(e) ? (reactImports.get(e.name) ?? null) : t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.object) && reactImports.get(e.object.name) === 'React' && t.isIdentifier(e.property) ? e.property.name : null;
        return name === 'Children' || name === 'isValidElement' || name === 'cloneElement' ? name : null;
      },
      childrenNodes: (e) => {
        // the children prop, already read as the default slot's nodes (renderPiece), or `props.children`
        const declared = this.script.slotsDeclared();
        if (declared && t.isOptionalCallExpression(e) && printExpr(e) === printExpr(slotNodes(declared))) return e;
        const reads = this.comp.propsObject && t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.object, { name: this.comp.propsObject }) && t.isIdentifier(e.property, { name: 'children' });
        return reads ? slotNodes(this.script.slotsLocal()) : null;
      },
      warn: (code, message, line) => push(code, 'warning', message, line),
      refuse: (code, message, line) => push(code, 'error', message, line),
    };
  }

  /** A handler: names and short expressions inline; functions that write state or run statements become script functions. */
  handler(e: t.Expression, event: string, scope: Scope, listener = false): string {
    const written = unwrap(e);
    if ((t.isArrowFunctionExpression(written) || t.isFunctionExpression(written)) && !this.usesLoopNames(written, scope) && (t.isBlockStatement(written.body) || writesState(written, this.comp) || printExpr(written).length > 60)) {
      const name = this.script.alloc.alloc(`handle${event.charAt(0).toUpperCase()}${event.slice(1).replace(/-(\w)/g, (_, c: string) => c.toUpperCase())}`);
      // moved out of its v-if branch, the function no longer follows the test that proved a value there (as it did in
      // React, where it was written inside the branch): its reads of those paths state it
      const fn = scope.facts?.size ? cloneWithRefs(written, this.comp) : written;
      if (scope.facts?.size) assertPaths(fn.body, scope.facts);
      // what a component's callback gives back is the component's to use (`await onCreate(name)`)
      const body = t.isBlockStatement(fn.body) ? fn.body : t.blockStatement([listener || givesNothing(fn.body, this.comp) || this.isVoid(fn.body) ? t.expressionStatement(fn.body) : t.returnStatement(fn.body)]);
      const decl = t.functionDeclaration(t.identifier(name), fn.params, body, false, fn.async);
      this.hoisted.push(this.script.r(decl));
      return name;
    }
    // a listener that only calls (`() => toggle(row.id)`) is an inline statement in Vue: `@click="toggle(row.id)"`
    if (listener && t.isArrowFunctionExpression(written) && !written.params.length && !written.async && (t.isCallExpression(written.body) || t.isOptionalCallExpression(written.body) || t.isAssignmentExpression(written.body))) return this.expr(written.body, scope);
    return this.expr(e, scope);
  }

  /** Whether React's types say an expression gives nothing (`void`). */
  private isVoid(e: t.Expression): boolean {
    const { oracle, sourceFile } = this.script.ctx;
    const type = e.loc ? (oracle?.typeOfExpression(sourceFile, e.loc) ?? null) : null;
    return t.isTSVoidKeyword(type) || t.isTSUndefinedKeyword(type);
  }

  /** A value as the text React draws for it. */
  private shown(e: t.Expression, scope: Scope): string {
    const form = textForm(e, this.script.ctx);
    const value = this.expr(e, scope);
    // (in the branch of `typeof count === 'number'` it is no boolean)
    const isNumber = (scope.tests ?? []).some(({ test, holds }) => holds && t.isBinaryExpression(test, { operator: '===' }) && t.isUnaryExpression(test.left, { operator: 'typeof' }) && t.isStringLiteral(test.right, { value: 'number' }) && t.isNodesEquivalent(unwrap(test.left.argument), unwrap(e)));
    if (form === 'boolean') return isNumber ? value : `typeof ${value} === 'boolean' ? '' : ${value}`;
    if (form === 'mixed-list') return `${value}?.filter((x) => typeof x !== 'boolean').join('')`;
    return form ? `${/^[\w$.[\]()]+$/.test(value) ? value : `(${value})`}${form === 'maybe-list' ? '?.' : '.'}join('')` : value;
  }

  private isElementish(n: TNode): boolean {
    if (n.type === 'text' || n.type === 'expr' || n.type === 'unconverted' || n.type === 'render') return false;
    if (n.type === 'fragment') return n.children.every((c) => this.isElementish(c));
    return true;
  }

  children(nodes: TNode[], indent: string, scope: Scope): string {
    const flat = nodes.flatMap((n) => (n.type === 'fragment' ? n.children : [n]));
    if (!flat.length) return '';
    const inner = indent + '  ';
    if (flat.every((n) => this.isElementish(n))) {
      return flat.map((n) => `\n${inner}${this.node(n, inner, scope)}`).join('') + `\n${indent}`;
    }
    const parts = flat.map((n) => this.node(n, indent, scope));
    return parts.map((part, i) => (flat[i]!.type === 'text' && lostSpace(part, parts[i - 1], parts[i + 1]) ? `{{ ${quoted(part)} }}` : part)).join('');
  }

  node(n: TNode, indent: string, scope: Scope, extra: string[] = []): string {
    switch (n.type) {
      case 'text':
        return escapeText(n.value, false);
      case 'unconverted':
      {
        const kept = n.kept ? this.comp.keptMarkup?.find((k) => k.kind === 'expression' && k.id === n.kept) : undefined;
        const written = kept?.kind === 'expression' ? this.renderPiece(kept.expr, kept.diagnostic, scope) : n.value ? this.keptValue(n.value, scope) : null;
        return written ?? `<!-- antheo-morph: not converted: ${n.reason.replace(/--/g, '- -')} -->`;
      }
      case 'render':
        // a call writeFragmentsInPlace could not write in place (reported there); M4: a tree is drawn by a function
        return this.treeCall(n, scope) ?? `<!-- antheo-morph: not converted: a call of ${n.name} -->`;
      case 'expr': {
        // a call of a module function that builds elements (module-builders): what it returns, rendered as React renders a child
        if (buildsModuleElements(n, this.script.ctx.sourceFile)) {
          this.script.helpers.add('markupNodes');
          return `<component :is="${escapeAttr(`markupNodes(${this.expr(n.expr, scope)})`)}" />`;
        }
        const kept = n.kept ? this.keptRead(n, scope) : this.toolFns.size ? this.toolHelper(n.expr, scope) : null;
        if (kept) return kept;
        if (n.markup || this.derivedMarkup(n.expr, scope)) {
          // markup held as a value is a functional component; anything else it may hold renders as text
          const value = escapeAttr(this.expr(n.expr, scope));
          // under its element test (`isValidElement(x) ? x : …`) it is only ever markup
          if (n.markup === 'element') return `<component :is="${value}" />`;
          return `<component :is="${value}" v-if="typeof ${value} === 'function'" /><template v-else>{{ ${this.expr(n.expr, scope)} }}</template>`;
        }
        return `{{ ${this.shown(n.expr, scope)} }}`;
      }
      case 'fragment':
        if (extra.length) return `<template ${extra.join(' ')}>${this.children(n.children, indent, scope)}</template>`;
        return trimBlank(this.children(n.children, indent, scope));
      case 'element':
        return this.element(n, indent, scope, extra);
      case 'if':
        return this.ifNode(n.branches, indent, scope);
      case 'for':
        return this.forNode(n, indent, scope);
      case 'slot':
        return this.slot(n, indent, scope, extra);
      case 'keyed': {
        if (this.stepIn.delete(n)) return `<template v-if="true">${this.node(n, indent, scope, extra)}</template>`;
        const only = n.children.length === 1 ? n.children[0] : undefined;
        const keyAttr = this.attr('key', n.key, scope);
        if (only && only.type === 'element') return this.element(only, indent, scope, [...extra, keyAttr]);
        this.script.warn('keyed-fragment', 'A key on a fragment re-creates its children through a wrapping <template v-if>.', 'info');
        return `<template ${[...extra, 'v-if="true"', keyAttr].join(' ')}>${this.children(n.children, indent, scope)}</template>`;
      }
      case 'presence': {
        const attrs = this.attrs(n.attrs, 'AnimatePresence', true, scope);
        this.script.imports.named('motion-v', 'AnimatePresence');
        return `<AnimatePresence${attrs.length ? ' ' + attrs.join(' ') : ''}${extra.length ? ' ' + extra.join(' ') : ''}>${this.children(n.children, indent, scope)}</AnimatePresence>`;
      }
    }
  }

  /** keyed parts of a row that Vue would take for the row's own key where they stand (`markRowParts`) */
  private readonly stepIn = new Set<TNode>();

  /**
   * The parts of a row that is more than one element. Vue refuses a key on any of them, taking it for the loop's own in
   * the wrong place, so each that has one goes a step further in.
   */
  private markRowParts(parts: TNode[]): void {
    const all = parts.flatMap(function flat(p): TNode[] {
      return p.type === 'fragment' ? p.children.flatMap(flat) : [p];
    });
    if (all.length > 1) for (const p of all) if (p.type === 'keyed') this.stepIn.add(p);
  }

  private carrier(children: TNode[], directive: string, indent: string, scope: Scope): string {
    const only = children.length === 1 ? children[0] : undefined;
    if (only && (only.type === 'element' || only.type === 'slot' || (only.type === 'keyed' && only.children.length === 1 && only.children[0]?.type === 'element'))) return this.node(only, indent, scope, [directive]);
    return `<template ${directive}>${this.children(children, indent, scope)}</template>`;
  }

  private ifNode(branches: { test: t.Expression | null; children: TNode[] }[], indent: string, scope: Scope): string {
    return branches
      .map((b, i) => {
        const directive = b.test === null ? 'v-else' : `${i === 0 ? 'v-if' : 'v-else-if'}="${escapeAttr(this.expr(b.test, scope, true))}"`;
        // Vue needs keys unique across v-if branches: prefix a branch's key with its position
        const children = b.children.map((c) => (c.type === 'keyed' && branches.length > 1 ? { ...c, key: t.templateLiteral([t.templateElement({ raw: `${i}:`, cooked: `${i}:` }), t.templateElement({ raw: '', cooked: '' }, true)], [c.key]) } : c));
        // what this branch's test, and the failed tests before it, prove (for the handlers hoisted out of it)
        const facts = new Set(scope.facts);
        for (const before of branches.slice(0, i)) if (before.test) nonNullFacts(before.test, false, facts);
        if (b.test) nonNullFacts(b.test, true, facts);
        const tests = [...(scope.tests ?? []), ...branches.slice(0, i).flatMap((before) => (before.test ? [{ test: before.test, holds: false }] : [])), ...(b.test ? [{ test: b.test, holds: true }] : [])];
        return this.carrier(children, directive, indent, { ...scope, facts, tests });
      })
      .join(`\n${indent}`);
  }

  private forNode(n: Extract<TNode, { type: 'for' }>, indent: string, scope: Scope): string {
    let children = n.children;
    let key = n.key;
    const only = children.length === 1 ? children[0] : undefined;
    if (!key && only?.type === 'keyed') {
      key = only.key;
      children = only.children;
    }
    this.markRowParts(children);
    const itemNames = n.item ? patternNames(n.item) : [];
    const loopNames = new Set([...scope.loopNames, ...itemNames, ...(n.index ? [n.index] : [])]);
    if (n.locals.length) {
      return this.forWithLocals(n, children, key, indent, scope);
    }
    const alias = n.item ? printExpr(stripTypes(t.cloneNode(n.item, true))) : '_item';
    const head = n.index ? `(${alias}, ${n.index})` : alias;
    // a loop's own names typed for script code of the rows inside (a row helper taking them as parameters): the index
    // is a number, the item has the type React's checker gave it
    const types = new Map(scope.types);
    if (n.index) types.set(n.index, t.tsNumberKeyword());
    const itemType = n.item && t.isIdentifier(n.item) && n.item.loc ? this.script.ctx.oracle?.typeAtLocation(this.script.ctx.sourceFile, n.item.loc.start.line, n.item.loc.start.column) : null;
    const mapped = itemType ? this.script.type(itemType) : null;
    if (mapped && n.item && t.isIdentifier(n.item)) types.set(n.item.name, mapped);
    const inner: Scope = { rename: scope.rename, loopNames, depth: scope.depth + 1, ...(types.size ? { types } : {}) };
    const directive = `v-for="${escapeAttr(`${head} in ${this.expr(n.iterable, scope)}`)}"${key ? ' ' + this.attr('key', key, inner) : ''}`;
    return this.carrier(children, directive, indent, inner);
  }

  /** `.map((x, i) => { const a = ..; return <el/> })`: Vue has no template locals, so rows are computed in the script. */
  private forWithLocals(n: Extract<TNode, { type: 'for' }>, children: TNode[], key: t.Expression | null, indent: string, scope: Scope): string {
    const localNames = n.locals.flatMap((l) => patternNames(l));
    const itemNames = n.item ? patternNames(n.item) : [];
    // a row carries what its markup reads (a value only other values use stays inside the mapper)
    const read = new Set<string>();
    const collect = (v: unknown): void => {
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v)) v.forEach(collect);
      else if (t.isNode(v)) namesIn([v], read);
      else {
        // a component tag (`<Icon/>`) reads its name too
        const tag: unknown = Reflect.get(v, 'tag');
        if (Reflect.get(v, 'type') === 'element' && typeof tag === 'string') read.add(tag.split('.')[0] ?? tag);
        Object.values(v).forEach(collect);
      }
    };
    collect(children);
    if (key) namesIn([key], read);
    const exported = [...new Set([...itemNames, ...(n.index ? [n.index] : []), ...localNames])].filter((name) => read.has(name));
    const tagHint = children.find((c): c is ElementNode => c.type === 'element')?.tag.replace(/[^A-Za-z]/g, '') ?? 'row';
    const listName = this.script.alloc.alloc(`${tagHint.charAt(0).toLowerCase()}${tagHint.slice(1)}Rows`);
    const row = this.script.alloc.alloc('row');
    const params: t.FunctionParameter[] = [n.item ? (t.cloneNode(n.item, true) as t.FunctionParameter) : t.identifier('_item')];
    if (n.index) params.push(t.identifier(n.index));
    const mapper = t.arrowFunctionExpression(
      params,
      t.blockStatement([...n.locals.map((l) => cloneWithRefs(l, this.comp)), t.returnStatement(t.objectExpression(exported.map((name) => t.objectProperty(t.identifier(name), t.identifier(name), false, true))))]),
    );
    // names of enclosing template loops the rows read (`s` of an outer v-for): they exist only in the template, so
    // the rows become a function of them, called from the template with the outer row's values
    const declared = new Set([...itemNames, ...(n.index ? [n.index] : []), ...localNames]);
    const outerNames = new Set([...scope.loopNames, ...scope.rename.keys()]);
    const outer = [...namesIn([n.iterable, ...n.locals])].filter((name) => outerNames.has(name) && !declared.has(name) && !this.comp.bindings.has(name));
    const listExpr = t.callExpression(t.memberExpression(t.callExpression(t.memberExpression(t.identifier('Array'), t.identifier('from')), [cloneWithRefs(n.iterable, this.comp)]), t.identifier('map')), [mapper]);
    // the mapper's own params and locals shadow component bindings; rewrite reads of component bindings only
    const rewritten = rewrite(outer.length ? listExpr : renameFree(listExpr, scope.rename), { ir: this.comp, mode: 'vue-script' });
    let source: string;
    if (outer.length) {
      // an outer name that is a field of an outer list of rows is typed by that list
      const typed = outer.map((name) => {
        const id = t.identifier(name);
        const type = scope.types?.get(name);
        if (type) id.typeAnnotation = t.tsTypeAnnotation(t.cloneNode(type, true));
        return id;
      });
      this.hoisted.push(t.functionDeclaration(t.identifier(listName), typed, t.blockStatement([t.returnStatement(rewritten)])));
      source = `${listName}(${outer.map((name) => this.expr(t.identifier(name), scope)).join(', ')})`;
    } else {
      this.hoisted.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(listName), t.callExpression(t.identifier(this.script.api('computed')), [t.arrowFunctionExpression([], rewritten)]))]));
      source = listName;
    }
    const rename = new Map(scope.rename);
    for (const name of exported) rename.set(name, t.memberExpression(t.identifier(row), t.identifier(name)));
    // the type of one row: `(typeof liRows.value)[number]`, or `ReturnType<typeof liRows>[number]`
    const rowType = t.tsIndexedAccessType(
      outer.length ? t.tsTypeReference(t.identifier('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.identifier(listName))])) : t.tsTypeQuery(t.tsQualifiedName(t.identifier(listName), t.identifier('value'))),
      t.tsNumberKeyword(),
    );
    const types = new Map(scope.types);
    for (const name of exported) types.set(name, t.tsIndexedAccessType(rowType, t.tsLiteralType(t.stringLiteral(name))));
    const inner: Scope = { rename, loopNames: new Set([...scope.loopNames, row]), depth: scope.depth + 1, types };
    const directive = `v-for="${escapeAttr(`${row} in ${source}`)}"${key ? ' ' + this.attr('key', key, inner) : ''}`;
    return this.carrier(children, directive, indent, inner);
  }

  /**
   * A render prop called with an element the component built (MarkupArg): its slot, called by the conversion's
   * `MarkupArgs` with that element as a functional component. The element is the helper's slot of the same name,
   * written here in the component's own template, binding first (after its listeners, which run first, as React runs
   * the element's handler before a part's) the attributes a caller's part gives it, so its own win.
   */
  private markupArgs(n: Extract<TNode, { type: 'slot' }>, key: (i: number) => string, scope: Scope, extra: string[]): string {
    const passed = new Map((n.markup ?? []).map((m, k) => [m.index, k] as const));
    const values = (n.args ?? []).flatMap((a, i) => (passed.has(i) ? [] : [`${key(i)}: ${this.expr(a, scope)}`]));
    const slots = (n.markup ?? []).map((m, k) => {
      const template = n.fallback[k];
      if (!template) return '';
      const attrs = this.script.alloc.alloc(`${key(m.index)}Attrs`);
      this.script.alloc.reserve(attrs);
      const element = markupArgElement(template);
      if (element) {
        const spread: AttrNode = { kind: 'spread', expr: t.identifier(attrs), uiSdk: true };
        element.attrs = [...element.attrs.filter((a) => a.kind === 'event'), spread, ...element.attrs.filter((a) => a.kind !== 'event')];
      }
      const inner: Scope = { ...scope, loopNames: new Set([...scope.loopNames, attrs]) };
      return `<template #${key(m.index)}="${attrs}">${this.children([template], '', inner)}</template>`;
    });
    const local = this.markupArgsHelper();
    const slot = /^[A-Za-z_$][\w$]*$/.test(n.name) ? `$slots.${n.name}` : `$slots[${JSON.stringify(n.name)}]`;
    const head = [...extra, `:render="${escapeAttr(slot)}"`, ...(values.length ? [`:values="${escapeAttr(`{ ${values.join(', ')} }`)}"`] : [])];
    return `<${local} ${head.join(' ')}>${slots.join('')}</${local}>`;
  }

  /** The local name of the conversion's MarkupArgs helper (targets/vue/markup-args), imported once. */
  private markupArgsLocal: string | null = null;
  private markupArgsHelper(): string {
    if (this.markupArgsLocal) return this.markupArgsLocal;
    const local = this.script.alloc.has(VUE_MARKUP_ARGS) ? this.script.alloc.alloc(`Morph${VUE_MARKUP_ARGS}`) : VUE_MARKUP_ARGS;
    this.script.alloc.reserve(local);
    const ctx = this.script.ctx;
    this.script.imports.defaultImport(importPath(this.script.outPath, ctx.helperPath?.(VUE_MARKUP_ARGS_FILE) ?? VUE_MARKUP_ARGS_FILE), local);
    useVueMarkupArgs(ctx.diagnostics);
    this.markupArgsLocal = local;
    return local;
  }

  private slot(n: Extract<TNode, { type: 'slot' }>, indent: string, scope: Scope, extra: string[]): string {
    const name = n.name === 'default' ? '' : ` name="${n.name}"`;
    const prop = this.comp.props.find((p) => p.local === n.prop);
    if (n.args) {
      // a render prop called with values: the slot passes them as its props, named as the prop's type names them
      const params = prop ? renderPropOf(this.comp, prop.key)?.params : undefined;
      const key = (i: number): string => params?.[i]?.name ?? `arg${i}`;
      if (n.markup?.length) return this.markupArgs(n, key, scope, extra);
      const bound = n.args.map((a, i) => this.attr(key(i), a, scope));
      return `<slot${name}${[...extra, ...bound].map((x) => ` ${x}`).join('')} />`;
    }
    // a node prop given as a value: markup held as a value (a functional component) renders, anything else is text
    const held = `<component :is="${n.prop}" v-if="typeof ${n.prop} === 'function'" />`;
    const fallback =
      prop?.kind === 'node'
        ? n.fallback.length
          ? `${held}<template v-else-if="${n.prop} !== undefined">{{ ${n.prop} }}</template><template v-else>${this.children(n.fallback, indent, scope)}</template>`
          : `${held}<template v-else>{{ ${n.prop} }}</template>`
        : this.children(n.fallback, indent, scope);
    return `<slot${name}${extra.length ? ' ' + extra.join(' ') : ''}>${fallback}</slot>`;
  }

  private isDynamicTag(tag: string): boolean {
    const b = this.comp.bindings.get(tag);
    return !!b && b.kind !== 'function';
  }

  /**
   * createPortal(children, container): `<Teleport>`. A container the page names (`document.body`, an element found by
   * id or selector) becomes the selector Teleport takes; any other value is passed as it is, computed in the script
   * when it reads the page (a template cannot reach `document`).
   */
  private teleport(n: ElementNode, container: t.Expression, indent: string, scope: Scope, extra: string[]): string {
    const c = unwrap(container);
    const docCall = (method: string): string | null => {
      if (!t.isCallExpression(c) || !t.isMemberExpression(c.callee) || !t.isIdentifier(c.callee.object, { name: 'document' }) || !t.isIdentifier(c.callee.property, { name: method })) return null;
      const arg = c.arguments[0];
      return c.arguments.length === 1 && t.isStringLiteral(arg) ? arg.value : null;
    };
    const id = docCall('getElementById');
    const selector = t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object, { name: 'document' }) && t.isIdentifier(c.property) && /^(body|head|documentElement)$/.test(c.property.name) ? (c.property.name === 'documentElement' ? 'html' : c.property.name) : id !== null && /^[A-Za-z][\w-]*$/.test(id) ? `#${id}` : docCall('querySelector');
    let to: string;
    if (selector !== null) to = `to="${escapeAttr(selector)}"`;
    else if (readsPage(c)) {
      const name = this.script.alloc.alloc('teleportTarget');
      this.hoisted.push(this.script.r(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), t.callExpression(t.identifier(this.script.api('computed')), [t.arrowFunctionExpression([], cloneWithRefs(container, this.comp))]))])));
      to = `:to="${name}"`;
    } else to = this.attr('to', container, scope);
    return `<Teleport ${[...extra, to].join(' ')}>${this.children(n.children, indent, scope)}</Teleport>`;
  }

  private element(n: ElementNode, indent: string, scope: Scope, extra: string[]): string {
    if (n.portal) return this.teleport(n, n.portal, indent, scope, extra);
    const inlined = n.component ? this.inline.comps.get(n.tag) : undefined;
    // markup its props' data holds would be functional components of its own setup, which a component written in place has not
    if (inlined?.markupValues?.length) this.script.warn('jsx-in-expression', `<${n.tag}> is written in place, where the markup its props' data holds (${inlined.markupValues.map((v) => v.name).join(', ')}) has no setup to live in: not converted.`, 'error');
    if (inlined) return this.inlined(n, inlined, indent, scope, extra);
    let tag = n.tag;
    let component = n.component;
    const attrsList = [...extra];
    if (component && tag === this.facts.nextImage) {
      tag = 'img';
      component = false;
      n.attrs = n.attrs.filter((a) => !('name' in a) || !NEXT_IMAGE_ONLY.test(a.name));
    } else if (component && tag === this.facts.nextLink) {
      tag = 'a';
      component = false;
      n.attrs = n.attrs.filter((a) => !('name' in a) || !/^(prefetch|replace|scroll|shallow|passHref|legacyBehavior)$/.test(a.name));
    }
    // a Radix part (ir/radix): reka-ui's counterpart, its props renamed and its callbacks printed as its events
    const radix = n.radix ? vueRadixPart(n) : null;
    if (radix) {
      tag = this.rekaLocal(radix.map.name);
      n.attrs = radix.attrs;
      // a known difference between reka-ui's part and Radix's is said wherever the part is used
      if (radix.map.differs) this.script.warn('radix-behaviour', `<${n.tag}> (Radix ${n.radix?.pkg} ${n.radix?.part}): ${radix.map.differs}.`, 'warning', this.script.ir.line);
    }
    // the attributes are the element's own (a DOM element's), whichever of the two renders
    const domTag = tag;
    if (n.asChild) {
      // Radix's Slot (ir/as-child): the element, or the one element given as children with these attributes merged on
      attrsList.unshift(`:is="${escapeAttr(`${this.expr(n.asChild, scope)} ? ${this.slotHelper()} : '${tag}'`)}"`);
      tag = 'component';
    } else if (component && (this.isDynamicTag(tag.split('.')[0]!) || scope.rename.has(tag) || scope.loopNames.has(tag.split('.')[0]!))) {
      // a tag held in a variable, or picked per row in a loop (`row.Icon`, `tools.map(({ Icon }) => <Icon />)`)
      const [object = tag, ...path] = scope.rename.has(tag) ? [tag] : tag.split('.');
      attrsList.unshift(`:is="${escapeAttr(this.expr(path.reduce<t.Expression>((from, key) => t.memberExpression(from, t.identifier(key)), t.identifier(object)), scope))}"`);
      tag = 'component';
    } else if (!component && (tag === 'style' || tag === 'script' || tag.includes('-'))) {
      // Vue templates refuse <style> and <script>, and take the tag of a custom element for a component nobody registered:
      // render them as dynamic elements
      attrsList.unshift(`is="${tag}"`);
      tag = 'component';
    }
    // M2: `drag` (and `layout` without `layoutId`) through v-motion-drag / v-motion-layout, motion's own engines as React
    // plays them, not motion-v's; an element whose Framer props are all of those is a plain element, as on Svelte and
    // Angular (layoutId stays with motion-v, which plays it as React does)
    const played = n.motion ? layoutDragParams(n, this.comp.items) : null;
    const ownLayout = !!played?.layout && !n.motion?.layoutId;
    const own = (name: string): boolean => (!!played?.drag && DRAG_PROPS.has(name)) || (ownLayout && (name === 'layout' || name === 'transition'));
    const plain = !!played && (!!played.drag || ownLayout) && Object.keys(n.motion ?? {}).every(own);
    if (n.motion) {
      if (!plain) {
        this.script.imports.named('motion-v', 'motion');
        tag = `motion.${tag}`;
      }
      let motionProps = n.motion;
      const helper = importPath(this.script.outPath, this.script.ctx.helperPath?.(VUE_LAYOUT_FILE) ?? VUE_LAYOUT_FILE);
      if (played?.drag) {
        for (const w of played.warnings) if (w.of === 'drag') this.script.warn('motion-prop', w.message, 'warning', w.line);
        if (!plain) this.script.warn('motion-prop', `<motion.${n.tag}> drags with motion's drag() while motion-v plays its other Framer props: the two keep their own values of the element (measured with whileDrag played beside motion-v: 0.92% of React's change at release), so the drag is not played as React plays it.`, 'warning', n.motion.drag?.loc?.start.line ?? elementLine(n));
        motionProps = Object.fromEntries(Object.entries(motionProps).filter(([name]) => !DRAG_PROPS.has(name)));
        this.script.imports.named(helper, VUE_DRAG);
        attrsList.push(`v-motion-drag="${escapeAttr(this.expr(played.drag, scope))}"`);
      }
      if (played?.layout && plain) {
        for (const w of played.warnings) if (w.of === 'layout') this.script.warn('motion-prop', w.message, 'warning', w.line);
        motionProps = {};
        this.script.imports.named(helper, VUE_LAYOUT);
        attrsList.push(`v-motion-layout="${escapeAttr(this.expr(played.layout, scope))}"`);
      }
      if (played && (played.drag || (played.layout && plain))) useVueLayout(this.script.ctx.diagnostics, played.features.filter((f) => f !== 'layout' || plain));
      attrsList.push(
        ...vueMotionAttrs(
          motionProps,
          (e) => this.expr(e, scope),
          (e, event) => this.handler(e, event, scope),
          // M2: a warning located at the prop's line when it has one
          (m, line) => this.script.warn('motion-prop', m, 'warning', line),
          elementLine(n),
        ),
      );
    }
    // (a Radix part's spread is renamed for reka-ui below: attributes are not folded into it)
    if (heldOf(n)) {
      this.fieldDirective(CONTROLLED_FILE, VUE_CONTROLLED);
      attrsList.push('v-controlled');
    }
    this.isSlot = !!n.asChild;
    attrsList.push(...this.attrs(n.attrs, n.asChild ? domTag : tag, component, scope, !radix));
    this.isSlot = false;
    // props spread onto the part arrive under Radix's names: renamed for reka-ui as they pass, and a wrapper's rest props
    // that React typed as this part's props are reka's props of the part (targets/vue/radix)
    const spreadAt = radix ? attrsList.findIndex((a) => a.startsWith('v-bind="')) : -1;
    if (radix && spreadAt >= 0) {
      const renames = vueRadixRenames(radix.map);
      let spread = (attrsList[spreadAt] ?? '').slice(8, -1);
      if (renames) {
        this.script.helpers.add('radixProps');
        spread = `radixProps(${spread}, ${escapeAttr(renames)})`;
      }
      const restType = n.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(unwrap(a.expr), { name: this.comp.rest ?? '' })) ? vueRadixRestType(this.comp, n) : null;
      if (restType) {
        this.script.typeImports.push({ source: 'reka-ui', name: restType });
        spread = `${spread} as ${restType}`;
      }
      attrsList[spreadAt] = `v-bind="${spread}"`;
    }
    if (radix?.map.pressFocus) {
      this.script.helpers.add('focusOnPress');
      attrsList.push(PRESS_FOCUS_LISTENER);
    }
    for (const ev of radix?.events ?? []) if (ev.typeImport) this.script.typeImports.push({ source: 'reka-ui', name: ev.typeImport });
    for (const ev of radix?.events ?? []) attrsList.push(`@${ev.event}="${escapeAttr(this.handler(ev.handler, ev.label, scope, true))}"`);
    const slotProps = n.attrs.filter((a): a is Extract<AttrNode, { kind: 'slotProp' }> => a.kind === 'slotProp' && !(component && this.valueSlot(a, tag, scope, attrsList)));
    const inside: TNode[] = [...n.children];
    // the children a use gives only while a test holds, to a component that asks whether it was given some
    const given = component && !slotProps.some((s) => s.name === 'children') ? childrenWhile(n, this.comp, this.script.childOf(n.tag), this.script.childOfAny) : null;
    const bothWays = component && !given ? givenBothWays(n, this.comp, this.script.childOf(n.tag), this.script.childOfAny) : null;
    if (bothWays) this.script.warn('children-both-ways', bothWays, 'warning', n.children.flatMap((c) => (c.type === 'if' ? [c.branches[0]?.test?.loc?.start.line] : []))[0]);
    if (given) {
      slotProps.push(given);
      inside.length = 0;
    }
    const htmlAttr = n.attrs.find((a) => a.kind === 'html');
    let content = '';
    const inner = indent + '  ';
    if (slotProps.length) {
      const named = slotProps.map((s) => `\n${inner}${this.slotTemplate(s, tag, component, inner, scope)}`).join('');
      const rest = inside.length ? `\n${inner}<template #default>${this.children(inside, inner, scope)}</template>` : '';
      content = named + rest + `\n${indent}`;
    } else if (!htmlAttr) content = this.children(inside, indent, scope);
    const head = attrsList.length ? ` ${attrsList.join(' ')}` : '';
    const wrapped = head.length > 100 ? `\n${inner}${attrsList.join(`\n${inner}`)}\n${indent}` : head;
    const selfClose = !content && (VOID_TAGS.has(tag) || component || SVG_TAGS.has(n.tag) || tag === 'component');
    if (selfClose) return `<${tag}${wrapped}${wrapped.endsWith('\n' + indent) ? '/>' : ' />'}`;
    return `<${tag}${wrapped}>${content}</${tag}>`;
  }

  /**
   * Markup passed to a prop the receiving component reads as a value and renders where it reads it (`{header}`, with
   * `header !== undefined` tests in its script): a slot would never reach it, so the markup is passed as the value
   * itself, a functional component of this setup (`:header="cdPlayerHeader"`), which the receiver renders with
   * `<component :is>` (VueTemplate.derivedMarkup). Only when every read of the prop in the receiver is that render or
   * a test that a function answers as an element does (`!== undefined`, `!x`, `x && …`, a dependency list), and the
   * markup has a render-function form. Pushes the attribute and returns true; false leaves the slot path (and its error).
   */
  private valueSlot(s: Extract<AttrNode, { kind: 'slotProp' }>, tag: string, scope: Scope, attrsList: string[]): boolean {
    if (s.render) return false;
    const receiver = this.script.childOf(tag);
    if (!receiver || rendersSlot(receiver, s.name)) return false;
    const prop = receiver.props.find((p) => p.key === s.name);
    if (!prop || prop.kind === 'children') return false;
    // the receiver renders it where React's types say it may be an element: printed as markup there (derivedMarkup)
    const renders = markupRenders(receiver, prop.local);
    const oracle = this.script.ctx.oracle;
    if (!renders?.length || !oracle || !renders.every((r) => {
      const kind = oracle.elementKind(receiver.file, r.loc);
      return kind.element && !kind.unknown;
    })) return false;
    // the markup reads no name of a loop around it (those exist only in the template)
    const probe: TNode = s.children.length === 1 && s.children[0] ? s.children[0] : { type: 'fragment', children: s.children };
    let loopRead = false;
    walkTNodeExpressions(probe, (e) => void (this.usesLoopNames(e, scope) && (loopRead = true)));
    if (loopRead) return false;
    const fn = renderFunction(probe, (node) => cloneWithRefs(node, this.comp));
    if (!fn) return false;
    const name = this.script.alloc.alloc(`${tag.charAt(0).toLowerCase()}${tag.slice(1).replace(/\W/g, '')}${s.name.charAt(0).toUpperCase()}${s.name.slice(1)}`);
    const id = t.identifier(name);
    id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('FunctionalComponent')));
    this.script.imports.named('vue', 'h');
    this.script.typeImports.push({ source: 'vue', name: 'FunctionalComponent' });
    this.hoisted.push(t.variableDeclaration('const', [t.variableDeclarator(id, this.script.r(fn))]));
    const value = s.when ? `${this.expr(s.when, scope, true)} ? ${name} : undefined` : name;
    attrsList.push(`:${s.name}="${escapeAttr(value)}"`);
    return true;
  }

  /**
   * Markup passed to a component prop: `<template #art>`, under `v-if` when React passes it only while a test holds,
   * and with the render function's parameters as slot props (`#actions="{ picked }"`, named as the receiving
   * component's prop type names them) for a render prop.
   */
  private slotTemplate(s: Extract<AttrNode, { kind: 'slotProp' }>, tag: string, component: boolean, indent: string, scope: Scope): string {
    const when = s.when ? ` v-if="${escapeAttr(this.expr(s.when, scope, true))}"` : '';
    const receiver = component ? this.script.childOf(tag) : null;
    if (receiver && !rendersSlot(receiver, s.name)) {
      this.script.warn('slot-prop', droppedSlotMessage(tag, s.name), 'error');
      return `<!-- antheo-morph: not converted: markup for ${s.name} -->`;
    }
    // a UI SDK part's render element (targets/vue/ui-sdk): the slot's scope names the props the element binds
    const uiSdk = s.uiSdkScope;
    if (uiSdk) {
      const inner: Scope = { ...scope, loopNames: new Set([...scope.loopNames, uiSdk]) };
      // an element a render prop handed over (`render={root}`): its functional component, given the part's props
      if (s.uiSdkValue) {
        const value = escapeAttr(this.expr(s.uiSdkValue, scope));
        return `<template #render="${escapeAttr(`{ props: ${uiSdk} }`)}"><component :is="${value}" v-if="typeof ${value} === 'function'" v-bind="${uiSdk}" /></template>`;
      }
      return `<template #render="${escapeAttr(`{ props: ${uiSdk} }`)}">${this.children(s.children, indent, inner)}</template>`;
    }
    if (!s.render) return `<template${when} #${slotName(s.name)}>${this.children(s.children, indent, scope)}</template>`;
    const child = component ? this.script.childOf(tag) : null;
    const signature = child ? renderPropOf(child, s.name) : null;
    const params = s.render.params;
    if (!signature || signature.params.length < params.length) {
      this.script.warn('render-prop', `"${s.name}" on <${tag}> passes a render function, but <${tag}>'s own type of "${s.name}" (its parameters, which name the slot props in Vue) is not visible: it is not converted.`, 'error');
      return `<!-- antheo-morph: not converted: the render prop ${s.name} -->`;
    }
    const fields = params.map((p, i) => {
      const name = signature.params[i]?.name ?? `arg${i}`;
      const pattern = stripTypes(t.cloneNode(p, true));
      return t.isIdentifier(pattern) && pattern.name === name ? name : `${name}: ${printExpr(pattern)}`;
    });
    const loopNames = new Set([...scope.loopNames, ...params.flatMap((p) => patternNames(p))]);
    const inner: Scope = { ...scope, loopNames };
    const head = fields.length ? `="${escapeAttr(`{ ${fields.join(', ')} }`)}"` : '';
    return `<template${when} #${slotName(s.name)}${head}>${this.children(s.children, indent, inner)}</template>`;
  }

  /**
   * Whether a JSX spread on an element may hold `key` (React's name: `className`, `style`): by the shape written (an
   * object literal, a choice between literals, null) or else by React's checker. Unknown counts as may.
   */
  private spreadMayHold(e: t.Expression, key: string): boolean {
    const x = unwrap(e);
    // the component's rest never holds a prop destructured by name, whatever its type says (an index signature)
    if (t.isIdentifier(x) && x.name === this.comp.rest && this.comp.props.some((p) => p.key === key)) return false;
    if (t.isNullLiteral(x) || t.isBooleanLiteral(x) || (t.isIdentifier(x) && x.name === 'undefined')) return false;
    if (t.isObjectExpression(x)) {
      return x.properties.some((p) => {
        if (t.isSpreadElement(p)) return this.spreadMayHold(p.argument, key);
        if (p.computed) return true;
        return (t.isIdentifier(p.key) && p.key.name === key) || (t.isStringLiteral(p.key) && p.key.value === key);
      });
    }
    if (t.isConditionalExpression(x)) return this.spreadMayHold(x.consequent, key) || this.spreadMayHold(x.alternate, key);
    if (t.isLogicalExpression(x)) return (x.operator !== '&&' && this.spreadMayHold(x.left, key)) || this.spreadMayHold(x.right, key);
    return this.script.ctx.oracle?.mayHoldProperty(this.script.ctx.sourceFile, x.loc, key) ?? true;
  }

  /**
   * React gives an element the last of its `className` / `style` and a spread that holds the same key (`{...rest}`
   * after `className={…}`, or before it): one replaces the other. Vue merges `class` and `style` from a separate
   * attribute and `v-bind="object"` (both apply). Where a spread on the element may hold the key, the attribute is
   * written into the one spread object at its place, so the object's own JavaScript order decides as in React. A handler
   * is the same: Vue would call its own and the one in the object (`<button {...props} onClick={…}>`), React the last.
   * Returns the attributes with each such one folded into the (first) spread; unchanged when no spread may hold one.
   */
  private foldIntoSpread(attrs: AttrNode[], scope: Scope, tag: string, component: boolean): AttrNode[] {
    // (a UI SDK part's props: Vue joins classes and merges styles across v-bind and the attributes after it, as React does)
    const spreads = attrs.filter((a): a is Extract<AttrNode, { kind: 'spread' }> => a.kind === 'spread' && !a.uiSdk);
    if (!spreads.length) return attrs;
    const reactKey = (a: AttrNode): string | null => {
      if (a.kind === 'style') return 'style';
      if (a.kind === 'event') return `${a.react}${a.capture ? 'Capture' : ''}`;
      if ((a.kind === 'static' || a.kind === 'expr') && (a.name === 'class' || a.name === 'style')) return a.name === 'class' ? 'className' : 'style';
      return null;
    };
    const folded = new Set<AttrNode>(attrs.filter((a) => {
      const key = reactKey(a);
      return key !== null && spreads.some((s) => this.spreadMayHold(s.expr, key));
    }));
    if (!folded.size) return attrs;
    const props: (t.ObjectProperty | t.SpreadElement)[] = [];
    for (const a of attrs) {
      if (a.kind === 'spread') props.push(t.spreadElement(a.expr));
      else if (a.kind === 'event' && folded.has(a)) {
        const h = this.handler(component ? a.handler : elementEventReads(a.handler, a.name, tag, this.comp), component ? a.name.slice(2) : a.name, scope, false);
        const passed = component ? this.passedDomListener(tag, a.name, a.capture, attrs) : null;
        const dom = vueDomEvent(a.name);
        const [event = '', ...modifiers] = (passed ?? `${dom.event}${a.capture ? '.capture' : ''}${dom.passive ? '.passive' : ''}`).split('.');
        const upper = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
        const key = component && !passed ? a.name : `on${upper(event)}${modifiers.includes('passive') ? 'Passive' : ''}${modifiers.includes('capture') ? 'Capture' : ''}`;
        const add = (name: string, text: string): void => {
          const prop = t.objectProperty(t.identifier(name), t.nullLiteral());
          this.foldedText.set(prop, text);
          props.push(prop);
        };
        // a caller's `onFocus` comes in under that name and is heard as `focusin` here: it is the same one to React
        const other = !component && !a.capture && /^on(Focus|Blur)$/.test(a.react) ? a.react : null;
        const later = attrs.slice(attrs.indexOf(a)).some((x) => x.kind === 'spread');
        if (other && !later) add(other, 'undefined');
        // (nothing inside a field or a button takes the focus, so the two are the same event there)
        add(other && later && /^(input|textarea|select|button)$/.test(tag) ? other : key, h);
      } else if (folded.has(a)) {
        const key = a.kind === 'static' || a.kind === 'expr' ? a.name : 'style';
        const prop = t.objectProperty(t.identifier(key), t.nullLiteral());
        // the value as the attribute would print it (a style with React's px added)
        this.foldedText.set(prop, a.kind === 'static' ? JSON.stringify(a.value) : a.kind === 'style' ? this.styleValue(a.expr, scope) : a.kind === 'expr' ? this.expr(a.expr, scope) : 'null');
        props.push(prop);
      }
    }
    const merged: AttrNode = { kind: 'spread', expr: t.objectExpression(props) };
    // at the first spread's place: an attribute between it and a folded one keeps its order against the spread
    const first = attrs.findIndex((a) => a.kind === 'spread');
    return attrs.flatMap((a, i): AttrNode[] => (i === first ? [merged] : a.kind === 'spread' || folded.has(a) ? [] : [a]));
  }

  /**
   * React's DOM props spread on an element (`<button {...row.props}>`, `<div {...ctl.pointerHandlers}>`), written
   * with React's names. Vue reads an `on…` key of a bound object by hyphenating it (`onPointerEnter` listens to an
   * event named "pointer-enter", which never fires), takes `onFocus` / `onBlur` as the non-bubbling events, a style
   * object without React's px, and `onChange` as the change event where React listens to input. A spread that may
   * hold such a key (by its written keys, or React's checker; unknown counts) is renamed as it arrives (domProps). The
   * component's own rest is not: Vue's callers pass it Vue's names.
   */
  private domSpreads(attrs: AttrNode[], tag: string): AttrNode[] {
    const textField = tag === 'textarea' || (tag === 'input' && !attrs.some((a) => a.kind === 'static' && a.name === 'type' && !['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(a.value)));
    const change = textField ? 'input' : 'change';
    const misread = (key: string): boolean => {
      if (key === 'style') return true;
      if (!/^on[A-Z]/.test(key)) return false;
      let name = key.slice(2);
      const capture = name.endsWith('Capture') && !/^(Got|Lost)PointerCapture$/.test(name);
      if (capture) name = name.slice(0, -7);
      const react = name === 'DoubleClick' ? 'dblclick' : name === 'Focus' ? 'focusin' : name === 'Blur' ? 'focusout' : name === 'Change' ? change : name.toLowerCase();
      const vue = name.replace(/\B([A-Z])/g, '-$1').toLowerCase();
      return react !== vue || vueDomEvent(react).passive;
    };
    const mayMisread = (e: t.Expression): boolean => {
      const x = unwrap(e);
      if (t.isIdentifier(x) && x.name === this.comp.rest) return false;
      if (t.isNullLiteral(x) || t.isBooleanLiteral(x) || (t.isIdentifier(x) && x.name === 'undefined')) return false;
      if (t.isObjectExpression(x)) {
        return x.properties.some((p) => {
          if (t.isSpreadElement(p)) return mayMisread(p.argument);
          if (p.computed) return true;
          const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
          return key === null || misread(key);
        });
      }
      if (t.isConditionalExpression(x)) return mayMisread(x.consequent) || mayMisread(x.alternate);
      if (t.isLogicalExpression(x)) return (x.operator !== '&&' && mayMisread(x.left)) || mayMisread(x.right);
      const keys = this.script.ctx.oracle?.propertiesOf(this.script.ctx.sourceFile, x.loc);
      return !keys || [...keys.keys()].some(misread);
    };
    const wrap = (e: t.Expression): t.Expression => {
      if (!mayMisread(e)) return e;
      this.script.helpers.add('domProps');
      this.script.helpers.add('toStyle');
      return t.callExpression(t.identifier('domProps'), change === 'input' ? [e, t.stringLiteral('input')] : [e]);
    };
    return attrs.map((a): AttrNode => {
      if (a.kind !== 'spread' || a.uiSdk) return a;
      const inner = unwrap(a.expr);
      // a merged object (foldIntoSpread): each spread in it on its own; attributes folded in keep their place
      if (t.isObjectExpression(inner) && inner.properties.some((p) => t.isObjectProperty(p) && this.foldedText.has(p))) {
        for (const p of inner.properties) if (t.isSpreadElement(p)) p.argument = wrap(p.argument);
        return a;
      }
      return { kind: 'spread', expr: wrap(a.expr) };
    });
  }

  /**
   * A DOM event of more than one word passed to a component of this conversion that does not take it by name
   * (`<Row onPointerEnter={…}>`, Row spreading its rest on an element): it reaches Row's attrs and, through
   * `v-bind`, the element. Vue reads an attrs key by hyphenating it (`onPointerEnter` listens to "pointer-enter",
   * which never fires), so the caller writes the listener as Vue's own (`@pointerenter`, attrs key `onPointerenter`).
   * The listener as written (`pointerenter.capture`), or null to pass the prop as it is.
   */
  private passedDomListener(tag: string, name: string, capture: boolean, attrs: readonly AttrNode[]): string | null {
    // (a text field at the end of it listens to each letter, as React's onChange does)
    if (name === 'onChange' && passedChange(this.script.childOf(tag), attrs, this.script.childOfAny) === 'input') return `input${capture ? '.capture' : ''}`;
    if (!/^on[A-Z][a-z]+[A-Z]/.test(name) || /^on(Got|Lost)PointerCapture$/.test(name)) return null;
    const child = this.script.childOf(tag);
    if (!child || !child.rest || child.props.some((p) => p.key === name)) return null;
    const react = name.slice(2);
    const event = react === 'DoubleClick' ? 'dblclick' : react.toLowerCase();
    if (!isDomEventProp(`on${react}`)) return null;
    const dom = vueDomEvent(event);
    return `${dom.event}${capture ? '.capture' : ''}${dom.passive ? '.passive' : ''}`;
  }

  /** Attributes written into a spread object by foldIntoSpread, with their printed values. */
  private readonly foldedText = new WeakMap<t.ObjectProperty, string>();

  attrs(attrs: AttrNode[], tag: string, component: boolean, scope: Scope, fold = true): string[] {
    const out: string[] = [];
    if (fold) attrs = this.foldIntoSpread(attrs, scope, tag, component);
    if (fold && !component) attrs = this.domSpreads(attrs, tag);
    // Vue allows one v-bind="object" per element: several JSX spreads merge into one, in order
    const spreads = attrs.filter((a): a is Extract<AttrNode, { kind: 'spread' }> => a.kind === 'spread');
    if (spreads.length > 1) {
      const merged: AttrNode = { kind: 'spread', expr: t.objectExpression(spreads.map((s) => t.spreadElement(s.expr))) };
      const first = attrs.indexOf(spreads[0] as AttrNode);
      attrs = attrs.flatMap((a, i): AttrNode[] => (a.kind === 'spread' ? (i === first ? [merged] : []) : [a]));
    }
    for (const a of attrs) {
      if (isGiven(a) && startsOn(a, attrs, true, attrs.every(isStill) ? tag : '')) {
        const [directive, name] = a.name === 'checked' ? [VUE_DEFAULT_CHECKED, 'v-default-checked'] : [VUE_DEFAULT_VALUE, 'v-default-value'];
        this.fieldDirective(DEFAULT_VALUE_FILE, directive);
        out.push(`${name}="${escapeAttr(this.expr(givenValue(a), scope))}"`);
        continue;
      }
      switch (a.kind) {
        case 'static':
          out.push(`${a.name}="${escapeAttr(a.value)}"`);
          break;
        case 'bool':
          out.push(component ? `:${a.name}="true"` : a.name);
          break;
        case 'expr':
          if (component && t.isIdentifier(unwrap(a.expr))) {
            const b = this.comp.bindings.get((unwrap(a.expr) as t.Identifier).name);
            // (a UI SDK part's value ref is a plain `{ current }` object, which a template does not unwrap)
            const uiSdkBox = b?.kind === 'ref' && b.refKind !== 'dom' && b.escapes && isUiSdkPartTag(this.script.ctx.moduleOf?.(this.script.ctx.sourceFile) ?? null, tag);
            if (uiSdkBox) {
              // nothing to say
            } else if (b && (b.kind === 'ref' || (b.kind === 'hook' && b.refKind === 'dom'))) {
              this.script.warn('ref-prop', `A ref passed to <${tag}> as "${a.name}": Vue templates unwrap refs, so the child receives the element (or null), not the ref.`);
            } else if (b && reactRefType(this.script.ctx.oracle?.typeOfExpression(this.script.ctx.sourceFile, a.expr.loc) ?? null)) {
              // a ref object that reaches the component another way (a hook's result): React's type says it is one
              this.script.warn('ref-prop', `A ref passed to <${tag}> as "${a.name}": Vue templates unwrap refs, so the child receives the element (or null), not the ref, and a ref={${a.name}} there never fills it.`, 'warning', a.expr.loc?.start.line);
            }
          }
          out.push(this.attr(a.name, a.expr, scope));
          break;
        case 'spread': {
          const inner = unwrap(a.expr);
          const isRest = t.isIdentifier(inner) && this.comp.rest === inner.name;
          if (t.isIdentifier(inner) && this.comp.bindings.get(inner.name)?.kind === 'propsObject') {
            // React's props object holds only the keys the caller passed; Vue's holds every declared prop, undefined
            // when not passed, and a later v-bind sets those over the attributes written before it
            const held = this.script.ctx.oracle?.propertiesOf(this.script.ctx.sourceFile, a.expr.loc) ?? null;
            const has = (key: string): boolean => this.comp.declared.has(key) || !!held?.has(key);
            const before = attrs.slice(0, attrs.indexOf(a)).filter((x) => 'name' in x && has(x.name === 'class' ? 'className' : x.name)).map((x) => ('name' in x ? x.name : ''));
            if (before.length) this.script.warn('props-spread', `{...${inner.name}} on <${tag}> comes after ${before.map((n) => `"${n}"`).join(', ')}: React's props object holds only the props the caller passed, so those stay unless the caller passed them; Vue's holds every declared prop (undefined when not passed), and v-bind sets them over the ones written before it.`, 'warning', a.expr.loc?.start.line);
          }
          let spread: string;
          if (t.isObjectExpression(inner)) {
            // merged spreads: the component's rest props stand for its attrs
            // (and attributes folded in at their place, foldIntoSpread; an object written in the source keeps its own
            // properties)
            const parts = inner.properties.map((p) => {
              // (a rest written as an object, `{ ...rest, ...attrs }`, gives its own parts)
              const restParts = /^\{ (.*) \}$/.exec(this.restSpread)?.[1];
              if (t.isSpreadElement(p)) return t.isIdentifier(p.argument) && p.argument.name === this.comp.rest ? (restParts ?? `...(${this.restSpread})`) : `...${this.expr(p.argument, scope)}`;
              const text = t.isObjectProperty(p) ? this.foldedText.get(p) : undefined;
              if (text !== undefined && t.isObjectProperty(p) && t.isIdentifier(p.key)) return `${p.key.name}: ${text}`;
              return `...${this.expr(t.objectExpression([p]), scope)}`;
            });
            spread = `{ ${parts.filter(Boolean).join(', ')} }`;
          } else spread = isRest ? this.restSpread : this.expr(a.expr, scope);
          // a spread may carry React's `defaultValue`, which a <select> has no DOM property for: Vue would set an
          // attribute that selects nothing
          if (!component && tag === 'select') {
            this.script.helpers.add('selectDefault');
            spread = `selectDefault(${spread})`;
          }
          out.push(`v-bind="${escapeAttr(spread)}"`);
          break;
        }
        case 'event': {
          const h = this.handler(component ? a.handler : elementEventReads(a.handler, a.name, tag, this.comp), component ? a.name.slice(2) : a.name, scope, !component);
          const passed = component ? this.passedDomListener(tag, a.name, a.capture, attrs) : null;
          if (passed) out.push(`@${passed}="${escapeAttr(h)}"`);
          else if (component) out.push(`:${a.name}="${escapeAttr(h)}"`);
          else {
            // React's onFocus / onBlur bubble and its wheel and touch listeners are passive (targets/vue/events)
            const dom = vueDomEvent(a.name);
            // a handler React gets as the value of an expression (`onPointerMove={onCardMove(i)}`, `cond ? a : b`): Vue
            // reads `@x="…"` that is neither a function nor a path to one as a statement run on each event, which would
            // only build the handler and drop it; bound as the listener prop (`:onPointermove`), the value is the
            // listener, computed while the component renders as React computes it (no listener when it is undefined)
            if (isHandlerValue(unwrap(a.handler)) && /^[a-z]+$/.test(dom.event)) {
              out.push(`:on${dom.event.charAt(0).toUpperCase()}${dom.event.slice(1)}${dom.passive ? 'Passive' : ''}${a.capture ? 'Capture' : ''}="${escapeAttr(h)}"`);
              break;
            }
            out.push(`@${dom.event}${a.capture ? '.capture' : ''}${dom.passive ? '.passive' : ''}="${escapeAttr(h)}"`);
          }
          break;
        }
        case 'ref': {
          const e = unwrap(a.expr);
          const b = t.isIdentifier(e) ? this.comp.bindings.get(e.name) : undefined;
          const picked = !component && t.isConditionalExpression(e) ? conditionalRef(e, this.comp) : null;
          const listed = scope.depth > 0;
          // the name the element comes in by, which nothing the callback reads may have (`const [el, setEl] = useState(null)`)
          const given = ['el', 'node', 'element'].find((name) => !this.comp.bindings.has(name) && !scope.loopNames.has(name)) ?? 'refElement';
          const child = component && !(t.isIdentifier(e) && (b?.kind === 'ref' || b?.kind === 'prop' || e.name === this.comp.forwardRef)) ? this.script.childOf(tag) : null;
          const takesElement = child && forwardsElement(child) && !tag.startsWith('motion.') ? child : null;
          if ((t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) && t.isIdentifier(e.params[0]) && !settlesLikeReact(e)) {
            this.script.warn('ref-callback', `The callback ref on <${tag}> is a new function on every render, so React calls it with null and then again with the ${component ? 'handle' : 'element'} each time this component re-renders${component ? ' (and whenever the child rebuilds its handle)' : ''}; Vue calls it again with the ${component ? 'handle' : 'element'} only when this component re-renders in Vue, and with null only on unmount, and this body does not end in the same state both ways (it is not a plain store, map set/delete or write to the element).`, 'warning', e.loc?.start.line);
          }
          if (t.isIdentifier(e) && b?.refKind === 'dom' && (b.kind === 'ref' || b.kind === 'hook') && tag.startsWith('motion.')) {
            out.push(`:ref="${escapeAttr(this.motionElement(e.name, listed))}"`);
          } else if (!component && t.isIdentifier(e) && b?.kind === 'ref' && b.refKind !== 'dom' && b.escapes) {
            // a ref object the setup declares as a plain `{ current }` (it escapes: `inputRef={all}` on a component
            // written in place here), on an element: Vue fills a template ref only when it is a Vue ref, so the element
            // is stored in `.current` as React stores it, and emptied when it goes
            if (listed) {
              out.push(`:ref="${this.listRef(`${e.name}.current`)}"`);
              break;
            }
            const cast = t.tsAsExpression(t.identifier(given), t.tsUnionType([domElementType(tag), t.tsNullKeyword()]));
            KEPT_CASTS.add(cast);
            const fill = t.arrowFunctionExpression([t.identifier(given)], t.assignmentExpression('=', t.memberExpression(t.identifier(e.name), t.identifier('current')), cast));
            out.push(this.attr('ref', fill, scope));
          } else if (!component && callbackRefDeps(e, this.comp)) {
            this.script.helpers.add('callbackRef');
            const deps = callbackRefDeps(e, this.comp) ?? [];
            out.push(`v-callback-ref="${escapeAttr(`[${[e, ...deps].map((part) => this.expr(part, scope)).join(', ')}]`)}"`);
          } else if (t.isIdentifier(e) && b && (b.kind === 'ref' || (b.kind === 'hook' && !b.hookFunction))) {
            // a child that hands its ref one of its elements exposes { el, focus, blur }: anything else read through
            // the ref reads the handle, not the element
            const child = component ? this.script.childOf(tag) : null;
            const reads = child && forwardsElement(child) ? elementReads(this.comp, e.name).filter((m) => m !== 'el' && m !== 'focus' && m !== 'blur') : [];
            // (a ref that is handed to a hook is read there)
            const other = child && forwardsElement(child) && b.escapes && !reads.length ? [WHOLE_ELEMENT] : reads;
            // the child forwards an element that is always there (`forwardRef((p, ref) => <div ref={ref}>…`): the ref holds
            // that element as React's does, read from the handle when Vue fills the ref (and null when it goes)
            const root = child && other.length && b.kind === 'ref' && b.refKind === 'dom' ? forwardedElement(child) : null;
            if (child && root && !root.node.component && isAlwaysDrawn(child, root.node)) {
              const cast = t.tsAsExpression(t.identifier('instance'), t.tsUnionType([t.tsTypeLiteral([Object.assign(t.tsPropertySignature(t.identifier('el'), t.tsTypeAnnotation(t.tsUnionType([domElementType(root.node.tag), t.tsNullKeyword()]))), { optional: true })]), t.tsNullKeyword()]));
              KEPT_CASTS.add(cast);
              const read = t.logicalExpression('??', t.optionalMemberExpression(t.parenthesizedExpression(cast), t.identifier('el'), false, true), t.nullLiteral());
              if (listed) out.push(`:ref="${this.listRef(`${e.name}.value`, printExpr(read))}"`);
              else out.push(`:ref="${escapeAttr(`(instance) => (${e.name} = ${printExpr(read)})`)}"`);
              break;
            }
            if (other.length) this.script.warn('forward-ref', `${e.name} is put on <${tag}>, which exposes its element as \`el\` with focus() and blur(): ${e.name}.current${other[0] === WHOLE_ELEMENT ? '' : `.${other[0]}`} is that handle, not the element (read ${e.name}.value?.el${other[0] === WHOLE_ELEMENT ? '' : `.${other[0]}`}).`, 'warning', e.loc?.start.line);
            out.push(listed ? `:ref="${this.listRef(`${e.name}.value`)}"` : `ref="${e.name}"`);
          }
          else if (t.isIdentifier(e) && this.comp.forwardRef === e.name) {
            // the forwarded ref: a template ref of this component's own, exposed to the parent as `el`
            const passed = component ? this.script.passedHandle(tag) : null;
            const own = (name: string): string => (listed ? `:ref="${this.listRef(`${name}.value`)}"` : `ref="${name}"`);
            if (passed) out.push(own(passed));
            else if (component) this.script.warn('forward-ref', `The ref is forwarded to <${tag}>, another component: ${this.script.forwardProblem(tag)}`);
            // the parent calls `focus()` on what it gets: the element, not the component of motion-v or the Slot
            else if (tag.startsWith('motion.') || this.isSlot) out.push(`:ref="${escapeAttr(this.motionElement(this.script.forwardTarget(tag), listed))}"`);
            else out.push(own(this.script.forwardTarget(tag)));
          } else if (t.isIdentifier(e) && b?.kind === 'prop') out.push(this.attr('ref', a.expr, scope));
          else if ((t.isIdentifier(e, { name: 'undefined' }) && !b) || t.isNullLiteral(e)) {
            // `ref={undefined}` (a component written in place whose caller passes no ref prop): React attaches no ref,
            // and neither does Vue without the attribute
          } else if (takesElement) {
            // `<Field ref={take} />` on a component that hands its ref an element: Vue gives the callback the component,
            // whose `el` it is once Vue has filled the refs of the same flush
            const element = domElementType(forwardedElement(takesElement)?.node.tag ?? '');
            const held = t.tsTypeLiteral([Object.assign(t.tsPropertySignature(t.identifier('el'), t.tsTypeAnnotation(t.tsUnionType([element, t.tsNullKeyword()]))), { optional: true })]);
            const cast = printExpr(t.tsAsExpression(t.identifier('instance'), t.tsUnionType([held, t.tsNullKeyword()])));
            const take = this.expr(a.expr, scope);
            const deps = callbackRefDeps(e, this.comp);
            if (deps && !listed) {
              const holder = this.script.alloc.alloc(`${tag.charAt(0).toLowerCase()}${tag.slice(1).replace(/\W/g, '')}Ref`);
              for (const name of ['shallowRef', 'watch']) this.script.imports.named('vue', name);
              const on = deps.map((dep) => `, () => ${printExpr(this.script.r(dep))}`).join('');
              this.hoisted.push(
                ...parseSource(
                  `const ${holder} = shallowRef<${printExpr(held)} | null>(null);\nwatch([() => ${holder}.value?.el ?? null${on}], ([element], _, onCleanup) => {\n  if (!element) return;\n  ${take}(element);\n  onCleanup(() => ${take}(null));\n}, { flush: 'post' });`,
                  'helper.ts',
                ).program.body,
              );
              out.push(`ref="${holder}"`);
              break;
            }
            this.script.imports.named('vue', 'queuePostFlushCb');
            out.push(`:ref="${escapeAttr(`(instance) => { const run = () => { (${take})((${cast})?.el ?? null); }; if (instance) queuePostFlushCb(run); else run(); }`)}"`);
          } else if (!component && (t.isIdentifier(e) || t.isMemberExpression(e)) && b?.kind !== 'ref') {
            // a callback ref (`ref={take}`, typed for its element in React): Vue hands any element or instance, which on
            // this element is the element React promised
            const el = t.identifier(given);
            const cast = t.tsAsExpression(t.identifier(given), t.tsUnionType([domElementType(tag), t.tsNullKeyword()]));
            KEPT_CASTS.add(cast);
            out.push(this.attr('ref', t.arrowFunctionExpression([el], t.callExpression(a.expr, [cast])), scope));
          } else if (!component && (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) && e.params.length === 1 && t.isIdentifier(e.params[0])) {
            // an inline callback ref (`ref={(el) => { refs.current[i] = el; }}`): its element, as React typed it
            const param = e.params[0].name;
            const single = t.isExpression(e.body) ? e.body : e.body.body.length === 1 && t.isExpressionStatement(e.body.body[0]) ? e.body.body[0].expression : null;
            // every row stores its element in the same place (`ref={(el) => { field.current = el; }}`): what goes empties it
            // before what comes is put there, whichever row Vue draws first
            const onePlace = listed && !!single && settlesLikeReact(e) && t.isAssignmentExpression(unwrap(single)) && ![...namesIn([single])].some((name) => scope.loopNames.has(name) || scope.rename.has(name));
            // Vue's compiler cannot read a cast in what is assigned to a `let` of the script, so the cast gets a const
            const isLet = !!single && t.isAssignmentExpression(single) && t.isMemberExpression(single.left) && t.isIdentifier(single.left.object) && this.comp.bindings.get(single.left.object.name)?.kind === 'ref';
            if (isLet && !this.usesLoopNames(e, scope)) {
              // `let` in the script, which only the script can type: the callback is a function of it
              const name = this.script.alloc.alloc(`keep${tag.charAt(0).toUpperCase()}${tag.slice(1).replace(/\W/g, '')}`);
              const element = domElementType(tag);
              const typed = Object.assign(t.identifier(param), { typeAnnotation: t.tsTypeAnnotation(t.tsUnionType([element, t.tsNullKeyword()])) });
              const written = this.script.r(t.arrowFunctionExpression([t.identifier(param)], cloneWithRefs(e.body, this.comp)), new Set([param]));
              if (t.isArrowFunctionExpression(written)) {
                written.params = [typed];
                if (onePlace) written.body = t.blockStatement(this.afterPatch(param, t.isBlockStatement(written.body) ? written.body.body : [t.expressionStatement(written.body)]));
              }
              this.hoisted.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), written)]));
              const cast = t.tsAsExpression(t.identifier(given), t.tsUnionType([element, t.tsNullKeyword()]));
              KEPT_CASTS.add(cast);
              out.push(this.attr('ref', t.arrowFunctionExpression([t.identifier(given)], t.callExpression(t.identifier(name), [cast])), scope));
              break;
            }
            if (!single || onePlace || isLet) {
              // statements that test the element (`if (el) map.set(k, el)`): the element is a const of the body, typed
              // once, so the tests narrow it as they did in React
              const words = new Set<string>();
              t.traverseFast(e.body, (n) => void (t.isIdentifier(n) && words.add(n.name)));
              let raw = 'node';
              for (let i = 2; words.has(raw) || raw === param; i++) raw = `node${i}`;
              const cast = t.tsAsExpression(t.identifier(raw), t.tsUnionType([domElementType(tag), t.tsNullKeyword()]));
              KEPT_CASTS.add(cast);
              const own = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(param), cast)]);
              // a ref that acts on its element (`el.focus()`): React calls it once the whole commit is in the DOM; Vue
              // calls a function ref while it patches, before the parent's attributes (an ancestor's `inert`, say), so
              // it runs where Vue sets its own refs, first in the flush after the patch (Vue's setRef does so too)
              let acts = onePlace;
              t.traverseFast(e.body, (n) => {
                if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && (t.isMemberExpression(n.callee) || t.isOptionalMemberExpression(n.callee)) && t.isIdentifier(n.callee.object, { name: param })) acts = true;
              });
              const copied = cloneWithRefs(e.body, this.comp);
              const body = t.isBlockStatement(copied) ? copied.body : [t.expressionStatement(copied)];
              if (acts) {
                out.push(this.attr('ref', t.arrowFunctionExpression([t.identifier(raw)], t.blockStatement([own, ...this.afterPatch(param, body)])), scope));
                break;
              }
              out.push(this.attr('ref', t.arrowFunctionExpression([t.identifier(raw)], t.blockStatement([own, ...body])), scope));
              break;
            }
            const typed = (): t.Expression => {
              const cast = t.tsAsExpression(t.identifier(param), t.tsUnionType([domElementType(tag), t.tsNullKeyword()]));
              KEPT_CASTS.add(cast);
              return t.parenthesizedExpression(cast);
            };
            const body = transform(cloneWithRefs(e.body, this.comp), (n, parent) => {
              if (!t.isIdentifier(n, { name: param })) return null;
              if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
              if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) return null;
              return typed();
            });
            out.push(this.attr('ref', t.arrowFunctionExpression([t.identifier(param)], t.isBlockStatement(body) || t.isExpression(body) ? body : e.body), scope));
          } else if (component && (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) && e.params.length === 1 && t.isIdentifier(e.params[0]) && this.handleRefType(tag, e.params[0])) {
            // an inline callback ref on a child that exposes a handle (`ref={(h) => { if (h) map.set(id, h); … }}`): Vue
            // hands the child's exposed members, the handle React typed the parameter as
            const param = e.params[0].name;
            const type = this.handleRefType(tag, e.params[0]) ?? t.tsUnknownKeyword();
            if (t.isBlockStatement(e.body)) {
              // statements that test the handle: it is a const of the body, typed once, so the tests narrow it
              const words = new Set<string>();
              t.traverseFast(e.body, (n) => void (t.isIdentifier(n) && words.add(n.name)));
              let raw = 'instance';
              for (let i = 2; words.has(raw) || raw === param; i++) raw = `instance${i}`;
              const cast = t.tsAsExpression(t.identifier(raw), type);
              KEPT_CASTS.add(cast);
              const own = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(param), cast)]);
              out.push(this.attr('ref', t.arrowFunctionExpression([t.identifier(raw)], t.blockStatement([own, ...cloneWithRefs(e.body, this.comp).body])), scope));
              break;
            }
            const typed = (): t.Expression => {
              const cast = t.tsAsExpression(t.identifier(param), t.cloneNode(type, true));
              KEPT_CASTS.add(cast);
              return t.parenthesizedExpression(cast);
            };
            const body = transform(cloneWithRefs(e.body, this.comp), (n, parent) => {
              if (!t.isIdentifier(n, { name: param })) return null;
              if (parent && (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return null;
              if (parent && t.isObjectProperty(parent) && parent.key === n && !parent.computed) return null;
              return typed();
            });
            out.push(this.attr('ref', t.arrowFunctionExpression([t.identifier(param)], t.isBlockStatement(body) || t.isExpression(body) ? body : e.body), scope));
          } else if (picked) {
            // a ref given only while a test holds (`ref={after ? afterEl : undefined}`): React fills it while the test
            // holds and empties it when it stops; a callback ref there does the same (Vue calls the one it drops with null)
            const cast = t.tsAsExpression(t.identifier(given), t.tsUnionType([domElementType(tag), t.tsNullKeyword()]));
            KEPT_CASTS.add(cast);
            const fill = t.arrowFunctionExpression([t.identifier(given)], t.assignmentExpression('=', t.memberExpression(t.identifier(picked.name), t.identifier('current')), cast));
            const none = t.identifier('undefined');
            if (listed) {
              const test = this.expr(picked.test, scope, true);
              const set = this.listRef(`${picked.name}.current`);
              out.push(`:ref="${escapeAttr(picked.whenTrue ? `${test} ? ${set} : undefined` : `${test} ? undefined : ${set}`)}"`);
              break;
            }
            out.push(this.attr('ref', picked.whenTrue ? t.conditionalExpression(picked.test, fill, none) : t.conditionalExpression(picked.test, none, fill), scope));
          } else out.push(this.attr('ref', a.expr, scope));
          break;
        }
        case 'style':
          out.push(this.style(a.expr, scope));
          break;
        case 'html':
          this.script.warn('inner-html', innerHtmlWarning(tag, a.expr, 'v-html'), 'warning', a.expr.loc?.start.line);
          out.push(`v-html="${escapeAttr(this.expr(a.expr, scope))}"`);
          break;
        case 'slotProp':
          break;
      }
    }
    return out;
  }

  /**
   * The type React gives a callback ref's parameter on a child component whose handle Vue exposes member for member
   * (handleMemberNamesAcross), with inline `import()` types pointing at the output files; null otherwise.
   */
  private handleRefType(tag: string, param: t.Identifier): t.TSType | null {
    const child = this.script.childOf(tag);
    if (!child || forwardsElement(child) || !handleMemberNamesAcross(child, (parent, inner) => this.script.childOfAny(parent, inner))) return null;
    const type = this.script.ctx.oracle?.typeOfExpression(this.script.ctx.sourceFile, param.loc) ?? null;
    return type ? rewriteImportTypes(type, this.script.ctx) : null;
  }

  /** React adds px to numeric style values and Vue does not: literal numbers are converted here, others at run time. */
  private style(e: t.Expression, scope: Scope): string {
    return `:style="${escapeAttr(this.styleValue(e, scope))}"`;
  }

  /** The style value as the template prints it (unescaped): React's px added, see style(). */
  private styleValue(e: t.Expression, scope: Scope): string {
    const obj = unwrap(e);
    if (t.isObjectExpression(obj) && obj.properties.every((p) => t.isObjectProperty(p) && styleKey(p) !== null)) {
      for (const p of obj.properties as t.ObjectProperty[]) {
        const key = styleKey(p) ?? '';
        const num = numericLiteral(p.value);
        if (num !== null) {
          const v = reactStyleValue(key, num);
          p.value = typeof v === 'number' ? t.numericLiteral(v) : t.stringLiteral(v);
        } else if (!isUnitless(key) && t.isExpression(p.value) && !isStringy(unwrap(p.value)) && !(t.isIdentifier(p.value) && holdsMotionValue(this.comp, p.value.name))) {
          // (a motion value, `style={{ x }}` with `x = useMotionValue(0)`, is motion-v's to apply: it adds px as Framer does)
          this.script.helpers.add('toPx');
          p.value = t.callExpression(t.identifier('toPx'), [p.value]);
        }
        if (p.computed && styleKey(p) !== null) {
          p.key = t.stringLiteral(key);
          p.computed = false;
        }
      }
      return this.expr(obj, scope);
    }
    this.script.helpers.add('toStyle');
    return `toStyle(${this.expr(e, scope)})`;
  }
}

/** The props declaration: a type alias with every declared and inherited prop, and the destructuring with defaults. */
/**
 * `defineSlots<{ actions?(props: { picked: Row[] }): unknown; default?(): unknown }>()` for a component that calls a
 * render prop: its slot props keep the parameter types of the prop's React type. Every slot the template renders is
 * listed (the declaration is the whole slots type). Null when no render prop is called.
 */
/**
 * `cond ? someRef : undefined` (or the other way round) on an element, with `someRef` a ref object of the component
 * (`{ current }`, not a template ref): the test, the ref and whether it is given when the test holds.
 */
/**
 * A handler written as an expression whose value is the function (`select(i)`, `open ? close : undefined`), which Vue's
 * `@x="…"` would run as a statement on each event instead of calling.
 */
function isHandlerValue(e: t.Expression): boolean {
  return t.isCallExpression(e) || t.isOptionalCallExpression(e) || t.isConditionalExpression(e) || t.isLogicalExpression(e);
}

function conditionalRef(e: t.ConditionalExpression, comp: ComponentIR): { test: t.Expression; name: string; whenTrue: boolean } | null {
  const empty = (x: t.Expression): boolean => t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' });
  const refOf = (x: t.Expression): string | null => {
    const b = t.isIdentifier(x) ? comp.bindings.get(x.name) : undefined;
    return t.isIdentifier(x) && b?.kind === 'ref' && b.refKind !== 'dom' ? x.name : null;
  };
  const [yes, no] = [unwrap(e.consequent), unwrap(e.alternate)];
  const whenTrue = refOf(yes);
  if (whenTrue && empty(no)) return { test: e.test, name: whenTrue, whenTrue: true };
  const whenFalse = refOf(no);
  if (whenFalse && empty(yes)) return { test: e.test, name: whenFalse, whenTrue: false };
  return null;
}

function slotsDeclaration(comp: ComponentIR, script: VueScript): t.Statement | null {
  const used = new Map<string, Extract<TNode, { type: 'slot' }>>();
  const walk = (n: TNode): void => {
    if (n.type === 'slot' && !used.has(n.name)) used.set(n.name, n);
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? [...n.fallback] : 'children' in n ? [...n.children] : [];
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') kids.push(...a.children);
    kids.forEach(walk);
  };
  walk(comp.template);
  for (const f of comp.fragments) walk(f.template);
  if (![...used.values()].some((n) => n.args)) return null;
  const members = [...used.values()].map((n) => {
    const prop = comp.props.find((p) => p.local === n.prop);
    const params = n.args && prop ? (renderPropOf(comp, prop.key)?.params ?? []) : [];
    const fields = params.map((p) => {
      const sig = t.tsPropertySignature(t.identifier(p.name), t.tsTypeAnnotation(script.type(p.type) ?? t.tsUnknownKeyword()));
      sig.optional = p.optional;
      return sig;
    });
    const props = t.identifier('props');
    props.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral(fields));
    const method = t.tsMethodSignature(/^[A-Za-z_$][\w$]*$/.test(n.name) ? t.identifier(n.name) : t.stringLiteral(n.name), null, fields.length ? [props] : [], t.tsTypeAnnotation(t.tsUnknownKeyword()));
    method.optional = true;
    return method;
  });
  const call = t.callExpression(t.identifier('defineSlots'), []);
  call.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeLiteral(members)]);
  return t.expressionStatement(call);
}

/** Whether the props rest is read only as `{...rest}` on the markup (not in script code, not by member). */
function restOnlySpread(comp: ComponentIR, rest: string): boolean {
  if (itemsRead(comp, rest)) return false;
  let other = false;
  const spreads = new Set<t.Node>();
  const visit = (value: unknown): void => {
    if (other || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(visit);
    if (t.isNode(value)) {
      t.traverseFast(value, (n) => {
        if (t.isIdentifier(n) && comp.refs.get(n) === rest && !spreads.has(n)) other = true;
      });
      return;
    }
    if (Reflect.get(value, 'kind') === 'spread') {
      const expr: unknown = Reflect.get(value, 'expr');
      if (t.isNode(expr) && t.isIdentifier(expr) && comp.refs.get(expr) === rest) spreads.add(expr);
    }
    Object.values(value).forEach(visit);
  };
  visit(comp.template);
  visit(comp.fragments);
  return !other;
}

/** Whether code reads the rest for something other than a declared prop: a member no one declared, or all of it (`{ className, ...others } = rest`). */
function readBeyond(comp: ComponentIR, rest: string, declared: ReadonlySet<string>): boolean {
  let beyond = false;
  const isRest = (n: unknown): boolean => t.isIdentifier(n as t.Node) && comp.refs.get(n as t.Identifier) === rest;
  const known = new Set<t.Node>();
  const visit = (value: unknown): void => {
    if (beyond || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(visit);
    if (t.isNode(value)) {
      t.traverseFast(value, (n) => {
        if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && isRest(n.object)) {
          const key = !n.computed && t.isIdentifier(n.property) ? n.property.name : t.isStringLiteral(n.property) ? n.property.value : null;
          if (key !== null && declared.has(key === 'className' ? 'class' : key)) known.add(n.object);
        }
        if (isRest(n) && !known.has(n)) beyond = true;
      });
      return;
    }
    if (Reflect.get(value, 'kind') === 'spread') {
      const expr: unknown = Reflect.get(value, 'expr');
      if (isRest(expr)) known.add(expr as t.Node);
    }
    Object.values(value).forEach(visit);
  };
  visit(comp.items);
  visit(comp.template);
  visit(comp.fragments);
  return beyond;
}

function propsDeclaration(comp: ComponentIR, script: VueScript): { statements: t.Statement[]; restSpread: string } {
  const members: t.TSPropertySignature[] = [];
  // a prop whose markup the component renders as a named slot (the prop its fallback): a caller converted to Vue hands
  // the markup as the slot, so the prop itself may be missing (its type holds undefined already)
  const slotProps = new Set<string>();
  const findSlots = (n: TNode): void => {
    if (n.type === 'slot') slotProps.add(n.prop);
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(findSlots);
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(findSlots);
  };
  findSlots(comp.template);
  // Vue camelizes every prop's name (`aria-label` is the prop `ariaLabel`, which a caller still writes `aria-label`): a
  // destructured prop of such a name is declared and read by its camel-case name, or it reads undefined
  const vueKey = (key: string): string => (comp.propsStyle === 'destructured' && /^[a-z][\w]*(-[a-z0-9]\w*)+$/.test(key) ? key.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase()) : key);
  const add = (name: string, type: t.TSType | null, optional: boolean, doc: string | null): void => {
    const key = vueKey(name);
    const sig = t.tsPropertySignature(/^[A-Za-z_$][\w$]*$/.test(key) ? t.identifier(key) : t.stringLiteral(key), t.tsTypeAnnotation(type ?? t.tsUnknownKeyword()));
    sig.optional = optional || (slotProps.has(key) && !!type && t.isTSUnionType(type) && type.types.some((x) => t.isTSUndefinedKeyword(x)));
    if (doc) t.addComment(sig, 'leading', doc.slice(2, -2), false);
    members.push(sig);
  };
  const seen = new Set<string>();
  const destructured = new Map(comp.props.map((p) => [p.key, p]));
  for (const [key, m] of comp.declared) {
    if (key === 'children' || key === 'ref' || key === 'key') continue;
    seen.add(key);
    // a render prop is a scoped slot, not a prop
    if (renderSignature(m.type)) continue;
    const kind = destructured.get(key)?.kind;
    const outKey = key === 'className' ? 'class' : key;
    const type = kind === 'node' && !m.type ? t.tsUnionType([t.tsStringKeyword(), t.tsNumberKeyword()]) : script.type(m.type);
    add(outKey, type, m.optional, null);
  }
  // props types from other files (an imported interface, Omit<...>): flattened, so Vue resolves them without help
  for (const h of comp.propsHeritage) {
    // a type from a package (`VariantProps<typeof variants>`): its members as React's checker lists them
    const checked = script.ctx.types.members(h, script.ctx.sourceFile) ? null : (script.ctx.oracle?.membersOfType(script.ctx.sourceFile, h.loc) ?? null);
    const resolved = checked ? new Map([...checked].map(([key, m]) => [key, { type: m.type, optional: m.optional, file: script.ctx.sourceFile }])) : script.ctx.types.members(h, script.ctx.sourceFile);
    if (!resolved) {
      // Vue cannot resolve it either: leave it out of the props type, declare what the component reads, warn
      script.warn('props-type-unresolved', 'Part of the props type cannot be resolved for Vue; the props the component reads are declared as unknown and the rest pass through as attributes.');
      continue;
    }
    for (const [key, m] of resolved) {
      if (seen.has(key) || key === 'children' || key === 'ref' || key === 'key') continue;
      seen.add(key);
      const kind = destructured.get(key)?.kind;
      let type = kind === 'node' && !m.type ? t.tsUnionType([t.tsStringKeyword(), t.tsNumberKeyword()]) : script.type(m.type);
      // React's types the declaring file imports from react (`header?: ReactNode` in types.ts) are mapped as that file
      // maps them, never imported from it (its module does not export React's names)
      const declaring = m.file !== script.ctx.sourceFile ? (script.ctx.moduleOf?.(m.file) ?? null) : null;
      if (type && declaring) type = mapReactTypes(type, 'vue', moduleFacts(declaring).reactNames, script.typeImports);
      if (type && m.file !== script.ctx.sourceFile) script.foreignTypes.push({ type, file: m.file });
      add(key === 'className' ? 'class' : key, type, m.optional, null);
    }
  }
  for (const p of comp.props) {
    if (seen.has(p.key) || p.key === 'children' || p.key === 'ref' || p.key === 'key') continue;
    const outKey = p.key === 'className' ? 'class' : p.key;
    // a React component's style is an object (its code spreads and reads it), never a string
    if (p.key === 'style') {
      script.typeImports.push({ source: 'vue', name: 'CSSProperties' });
      add('style', t.tsTypeReference(t.identifier('CSSProperties')), true, null);
      continue;
    }
    // an inherited HTML attribute: the type React's own attributes give it (`type` on a button is 'button' | 'submit' | …)
    const inferred = p.key === 'className' ? null : (script.ctx.oracle?.typeOf(script.ctx.sourceFile, comp.name, p.local) ?? null);
    add(outKey, (inferred && script.type(inferred)) ?? inheritedAttrType(p.key, p.defaultValue), true, null);
  }
  const statements: t.Statement[] = [];
  const literal = t.tsTypeLiteral(members);
  const propsType = literal;
  // the module's own code may declare a `Props` of its own (both script blocks share one scope): a free name then
  const propsName = script.alloc.alloc('Props');
  statements.push(t.tsTypeAliasDeclaration(t.identifier(propsName), null, propsType));
  const defineProps = t.callExpression(t.identifier('defineProps'), []);
  defineProps.typeParameters = t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(propsName))]);
  // Vue turns an absent optional boolean prop into false, React leaves it undefined (`showTime ?? true` reads true):
  // a boolean without a default of its own gets `undefined` as its default, which Vue then keeps
  const booleans = new Set<string>();
  for (const m of members) {
    const key = t.isIdentifier(m.key) ? m.key.name : t.isStringLiteral(m.key) ? m.key.value : null;
    const type = m.typeAnnotation?.typeAnnotation;
    const parts = type && t.isTSUnionType(type) ? type.types : type ? [type] : [];
    if (key && m.optional && parts.some((x) => t.isTSBooleanKeyword(x) || (t.isTSLiteralType(x) && t.isBooleanLiteral(x.literal)))) booleans.add(key);
  }
  let attrsName = 'attrs';
  let restSpread: string | null = null;
  let restDeclaration: t.VariableDeclaration | null = null;
  if (comp.propsStyle === 'object' && comp.propsObject) {
    const keep = [...booleans].map((key) => t.objectProperty(/^[A-Za-z_$][\w$]*$/.test(key) ? t.identifier(key) : t.stringLiteral(key), t.identifier('undefined')));
    const declared = keep.length ? t.callExpression(t.identifier('withDefaults'), [defineProps, t.objectExpression(keep)]) : defineProps;
    statements.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(comp.propsObject), declared)]));
  } else if (comp.propsStyle === 'destructured') {
    const props: (t.ObjectProperty | t.RestElement)[] = [];
    for (const p of comp.props) {
      if (p.key === 'children' || p.key === 'ref' || p.key === 'key' || renderSignature(p.type ?? comp.declared.get(p.key)?.type)) continue;
      const key = p.key === 'className' ? 'class' : vueKey(p.key);
      const keyNode = /^[A-Za-z_$][\w$]*$/.test(key) ? t.identifier(key) : t.stringLiteral(key);
      const fallback = p.defaultValue ? t.cloneNode(p.defaultValue, true) : booleans.has(key) ? t.identifier('undefined') : null;
      const value = fallback ? t.assignmentPattern(t.identifier(p.local), fallback) : t.identifier(p.local);
      props.push(t.objectProperty(keyNode, value, false, t.isIdentifier(keyNode) && keyNode.name === p.local && !fallback));
    }
    // the rest is declared whenever the component has one: its own leftover props, and those of an imported props
    // type (flattened into Props above), are what its code reads through it
    // React's rest holds only the props a caller passed. Vue's lists every declared prop, the absent ones as undefined
    // (booleans as false), so `{ ...DEFAULTS, ...rest }` would lose its defaults: the declared rest is filtered into the
    // one the component reads. Booleans left in it are taken out with an `undefined` default first, so they stay absent.
    const restBooleans: [string, string][] = [];
    let declaredRest: string | null = null;
    const named = new Set(comp.props.filter((p) => p.key !== 'children' && p.key !== 'ref' && p.key !== 'key').map((p) => (p.key === 'className' ? 'class' : p.key)));
    // every declared prop is destructured by name and the rest is only spread on markup: it holds attributes alone
    const memberKeys = members.map((m) => (t.isIdentifier(m.key) ? m.key.name : t.isStringLiteral(m.key) ? m.key.value : ''));
    const attrsOnly = !!comp.rest && memberKeys.every((k) => named.has(k)) && restOnlySpread(comp, comp.rest);
    if (comp.rest && attrsOnly && comp.rest !== 'attrs') attrsName = script.alloc.alloc('attrs');
    if (comp.rest && !attrsOnly) {
      for (const key of booleans) {
        if (named.has(key) || !/^[A-Za-z_$][\w$]*$/.test(key)) continue;
        const local = script.alloc.alloc(key);
        restBooleans.push([key, local]);
        props.push(t.objectProperty(t.identifier(key), t.assignmentPattern(t.identifier(local), t.identifier('undefined')), false, local === key));
      }
      // a rest that is called `attrs` itself, or anything else the component calls so, keeps its name
      attrsName = script.alloc.alloc('attrs');
      declaredRest = script.alloc.alloc(`${comp.rest}Declared`);
      props.push(t.restElement(t.identifier(declaredRest)));
      // the rest keeps the name the component gave it (`...props`): its code reads it by that name
      // code that looks for more in the rest than the declared props gets the attributes too, as React's rest has them
      const holdsAttributes = readBeyond(comp, comp.rest, new Set(memberKeys));
      restSpread = holdsAttributes ? comp.rest : `{ ...${comp.rest}, ...${attrsName} }`;
      const all = restBooleans.length
        ? t.objectExpression([t.spreadElement(t.identifier(declaredRest)), ...restBooleans.map(([key, local]) => t.objectProperty(t.identifier(key), t.identifier(local), false, key === local))])
        : t.identifier(declaredRest);
      const entries = t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('entries')), [all]);
      const kept = t.callExpression(t.memberExpression(entries, t.identifier('filter')), [
        t.arrowFunctionExpression([t.arrayPattern([null, t.identifier('value')])], t.binaryExpression('!==', t.identifier('value'), t.identifier('undefined'))),
      ]);
      const omitted = [...named].map(vueKey);
      const restType = omitted.length
        ? t.tsTypeReference(t.identifier('Omit'), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(propsName)), t.tsUnionType(omitted.map((k) => t.tsLiteralType(t.stringLiteral(k))))]))
        : t.tsTypeReference(t.identifier(propsName));
      const passed = t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('fromEntries')), [kept]);
      const anything = t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsAnyKeyword()]));
      const filtered = holdsAttributes
        ? t.tsAsExpression(t.objectExpression([t.spreadElement(passed), t.spreadElement(t.identifier(attrsName))]), t.tsIntersectionType([restType, anything]))
        : t.tsAsExpression(passed, restType);
      restDeclaration = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(comp.rest), t.callExpression(t.identifier(script.api('computed')), [t.arrowFunctionExpression([], filtered)]))]);
      t.addComment(restDeclaration, 'leading', ' the props that were passed, as the React rest holds them', true);
    }
    if (props.length) statements.push(t.variableDeclaration('const', [t.variableDeclarator(t.objectPattern(props), defineProps)]));
    else statements.push(t.expressionStatement(defineProps));
    if (restDeclaration) statements.push(restDeclaration);
  }
  if (comp.rest) {
    statements.unshift(t.expressionStatement(t.callExpression(t.identifier('defineOptions'), [t.objectExpression([t.objectProperty(t.identifier('inheritAttrs'), t.booleanLiteral(false))])])));
    // what a parent set beyond the declared props: any attribute, whatever its value (the declared ones, `class`
    // among them, keep their own types)
    const attrs = t.identifier(attrsName);
    attrs.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()])));
    statements.push(t.variableDeclaration('const', [t.variableDeclarator(attrs, t.callExpression(t.identifier(script.api('useAttrs')), []))]));
    script.alloc.reserve(attrsName);
  }
  // a ref forwarded to nothing (handed to useImperativeHandle, or unused) needs nothing; one forwarded to an element is
  // exposed as `el` (see shared/handles)
  if (comp.forwardRef && forwardedElement(comp)?.node.component === false) script.warn('forward-ref', "A parent's template ref on this component reaches { el, focus, blur }: the forwarded element is `el`.", 'info');
  for (const w of propWrites(comp)) {
    script.warn('prop-write', `${comp.name} assigns to its prop "${w.name}", which React recomputes on every render; Vue props are read-only (a destructured prop cannot be assigned): not converted. Compute a new name from the prop instead (\`const shown = typeof ${w.name} === 'string' ? … : ${w.name}\`).`, 'error', w.line);
  }
  for (const p of comp.props) {
    if (p.kind !== 'children') continue;
    // a test of whether children were given reads the default slot (VueScript.slotReads); any other read sees nothing,
    // and a function handed them (`labelFrom(children)`) computes from nothing what React computed from the text
    const passed = childrenPassedOn(comp, p.local);
    if (passed) script.warn('children-in-script', `${comp.name} hands its children to a function in script code (${p.local} as an argument); in Vue the children are a slot, so the function gets nothing of what React passes (the text or element given): not converted. Take the text as a prop instead of children.`, 'error', passed.loc?.start.line);
    else if (childrenReadAsValue(comp, p.local)) script.warn('children-in-script', `"${p.local}" is read in script code; in Vue the children are a slot, so that code sees nothing.`);
  }
  // the forwarded ref read as a value in script code: there is none to read in Vue
  const forwardedRead = forwardedRefRead(comp);
  if (forwardedRead) script.warn('forward-ref', `${comp.name} reads its forwarded ref (${comp.forwardRef}) as a value in script code; a Vue parent's template ref reaches this component's exposed handle, and no ref object or callback is passed in to write: not converted.`, 'error', forwardedRead.loc?.start.line);
  // a markup prop the template renders as a slot (kind 'node': markup arrives as the slot, text as the prop), read in
  // script code (`header !== undefined ? 28 : 0`): given markup, that code sees undefined where React saw the element
  for (const p of comp.props) {
    // only where the template renders the slot: a prop never rendered as one gets markup as a value (or a caller error)
    if (p.kind !== 'node' || p.key === 'children' || !rendersSlot(comp, p.key)) continue;
    const read = scriptReadOf(comp, p.local);
    if (read) script.warn('slot-in-script', `"${p.key}" is read in script code; in Vue markup passed for it arrives as a slot, which that code does not see (it sees undefined where React sees the element; text passed for it reads the same).`, 'warning', read.loc?.start.line);
  }
  return { statements, restSpread: restSpread ?? attrsName };
}

const NL = String.fromCharCode(10);

/** The name Vue gives a component by its file (`FNode.vue` is `FNode`), under which its own template finds it. */
const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.vue$/, '');

/** A setup whose component is known by `name`: the name joins the options the setup states already, or states them. */
function namedItself(body: t.Statement[], name: string): t.Statement[] {
  const named = t.objectProperty(t.identifier('name'), t.stringLiteral(name));
  for (const s of body) {
    if (!t.isExpressionStatement(s) || !t.isCallExpression(s.expression) || !t.isIdentifier(s.expression.callee, { name: 'defineOptions' })) continue;
    const [options] = s.expression.arguments;
    if (t.isObjectExpression(options)) options.properties.unshift(named);
    return body;
  }
  return [t.expressionStatement(t.callExpression(t.identifier('defineOptions'), [t.objectExpression([named])])), ...body];
}

/** Whether code awaits in its own body (an `await` inside a function it declares is that function's). */
function awaitsInPlace(node: t.Node): boolean {
  let found = false;
  const visit = (n: t.Node): void => {
    if (found || t.isFunction(n) || t.isClass(n)) return;
    if (t.isAwaitExpression(n) || (t.isForOfStatement(n) && n.await)) {
      found = true;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
    }
  };
  visit(node);
  return found;
}

/** React's element tools the render-function writer has a Vue form for (render-fn/h). */
const ELEMENT_TOOLS = new Set(['Children', 'cloneElement', 'isValidElement']);

const MUTATORS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'set', 'add', 'delete', 'clear']);

/**
 * Whether code writes to anything it does not declare itself: an assignment or update of an outer name or a member of
 * one (`ref.current = …`, `refs.current[i] = el`), or a mutating method called on one (`seen.add(x)`, `list.push(x)`).
 */
function writesOutside(block: t.BlockStatement, ir: FunctionIR): boolean {
  const declared = new Set<string>();
  t.traverseFast(block, (n) => {
    const ids = t.isVariableDeclarator(n) ? [n.id] : t.isFunction(n) ? [...n.params, ...(t.isFunctionDeclaration(n) && n.id ? [n.id] : [])] : t.isCatchClause(n) && n.param ? [n.param] : [];
    for (const id of ids) for (const b of Object.keys(t.getBindingIdentifiers(id))) declared.add(b);
  });
  const root = (e: t.Node): string | null => {
    let at: t.Node = e;
    while (t.isMemberExpression(at) || t.isOptionalMemberExpression(at) || t.isTSNonNullExpression(at)) at = t.isTSNonNullExpression(at) ? at.expression : at.object;
    return t.isIdentifier(at) ? at.name : null;
  };
  // a ref callback or an event handler runs after the render, when the element mounts or the event fires (as React
  // runs them): what it writes is no write of the render
  const later = new Set<t.Node>();
  t.traverseFast(block, (n) => {
    if (t.isJSXAttribute(n) && t.isJSXIdentifier(n.name) && (n.name.name === 'ref' || /^on[A-Z]/.test(n.name.name)) && t.isJSXExpressionContainer(n.value)) later.add(n.value.expression);
  });
  let found = false;
  const check = (n: t.Node): void => {
    // a setter or dispatch called while rendering
    const callee = t.isCallExpression(n) && t.isIdentifier(n.callee) ? ir.bindings.get(ir.refs.get(n.callee) ?? '')?.kind : undefined;
    if (callee === 'setter' || callee === 'dispatch') found = true;
    const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
    if (target) {
      const names: (string | null)[] = t.isIdentifier(target) || t.isMemberExpression(target) || t.isOptionalMemberExpression(target) ? [root(target)] : Object.keys(t.getBindingIdentifiers(target));
      if (names.some((name) => !name || !declared.has(name))) found = true;
    }
    if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && (t.isMemberExpression(n.callee) || t.isOptionalMemberExpression(n.callee)) && t.isIdentifier(n.callee.property) && !n.callee.computed && MUTATORS.has(n.callee.property.name)) {
      const name = root(n.callee.object);
      if (!name || !declared.has(name)) found = true;
    }
  };
  const visit = (n: t.Node): void => {
    if (later.has(n)) return;
    check(n);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
    }
  };
  visit(block);
  return found;
}

/** Whether code assigns to a prop of the component (reported as prop-write: a Vue prop is read-only). */
function assignsProp(node: t.Node, ir: FunctionIR): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
    const name = target && t.isIdentifier(target) ? ir.refs.get(target) : undefined;
    if (name && ir.bindings.get(name)?.kind === 'prop') found = true;
  });
  return found;
}

/** Type names that need no import. */
/** Types the props of another file name that are Vue's own (React's style types, mapped): imported from 'vue'. */
const VUE_TYPES = new Set(['CSSProperties', 'StyleValue']);

const GLOBAL_TYPES = new Set(['Record', 'Partial', 'Required', 'Readonly', 'Pick', 'Omit', 'Array', 'ReadonlyArray', 'Promise', 'Map', 'Set', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'FocusEvent', 'Event', 'WheelEvent', 'TouchEvent', 'DragEvent', 'CSSProperties', 'StyleValue', 'Element', 'SVGElement', 'HTMLDivElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLCanvasElement', 'HTMLImageElement', 'HTMLSpanElement', 'Date', 'RegExp', 'Function', 'ReturnType', 'Parameters', 'NonNullable', 'Exclude', 'Extract']);

/**
 * A handler written in place on an element with an untyped event parameter (`onChange={(e) => set(e.target.checked)}`):
 * React typed the event by that element, so `e.currentTarget` (and, for onChange, React's ChangeEvent, `e.target`) is
 * the element. Vue types the parameter as the plain DOM event; those reads state the element React's type named.
 */
function elementEventReads(handler: t.Expression, event: string, tag: string, ir: FunctionIR): t.Expression {
  const fn = unwrap(handler);
  if (!(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn))) return handler;
  const [param] = fn.params;
  if (!t.isIdentifier(param) || tag.startsWith('motion.') || !/^[a-z][a-z0-9]*$/.test(tag)) return handler;
  const name = param.name;
  const members = new Set(event === 'change' || event === 'input' || event === 'onChange' ? ['currentTarget', 'target'] : ['currentTarget']);
  let shadowed = false;
  t.traverseFast(fn.body, (n) => {
    if ((t.isFunction(n) && n.params.some((p) => t.isIdentifier(p, { name }))) || (t.isVariableDeclarator(n) && t.isIdentifier(n.id, { name }))) shadowed = true;
  });
  if (shadowed) return handler;
  let changed = false;
  const body = transform(cloneWithRefs(fn.body, ir), (n, parent) => {
    if (parent && t.isTSAsExpression(parent)) return null;
    if (!(t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) || n.computed || !t.isIdentifier(n.object, { name }) || !t.isIdentifier(n.property) || !members.has(n.property.name)) return null;
    changed = true;
    const cast = t.tsAsExpression(t.memberExpression(t.identifier(name), t.identifier(n.property.name)), domElementType(tag));
    KEPT_CASTS.add(cast);
    return t.parenthesizedExpression(cast);
  });
  // React's `e.nativeEvent` is the DOM event Vue hands the handler
  t.traverseFast(body, (n) => {
    if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.object, { name }) && t.isIdentifier(n.property, { name: 'nativeEvent' })) changed = true;
  });
  if (!changed || !(t.isBlockStatement(body) || t.isExpression(body))) return handler;
  const native = nativeEventReads(body, name);
  if (!(t.isBlockStatement(native) || t.isExpression(native))) return handler;
  const out = t.isArrowFunctionExpression(fn) ? t.arrowFunctionExpression(fn.params, native, fn.async) : t.functionExpression(fn.id, fn.params, t.isBlockStatement(native) ? native : t.blockStatement([t.returnStatement(native)]), fn.generator, fn.async);
  out.loc = fn.loc;
  return out;
}

/** Whether a type the checker printed is React's ref object (`React.RefObject<…>`, `MutableRefObject<…>`, `| null` allowed). */
function reactRefType(type: t.TSType | null): boolean {
  if (!type) return false;
  const parts = t.isTSUnionType(type) ? type.types.filter((x) => !t.isTSNullKeyword(x) && !t.isTSUndefinedKeyword(x)) : [type];
  return parts.length > 0 && parts.every((p) => {
    if (!t.isTSTypeReference(p)) return false;
    const name = t.isIdentifier(p.typeName) ? p.typeName.name : t.isIdentifier(p.typeName.right) ? p.typeName.right.name : '';
    return name === 'RefObject' || name === 'MutableRefObject';
  });
}

const DOM_EVENTS = new Set(['Event', 'UIEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'FocusEvent', 'WheelEvent', 'TouchEvent', 'DragEvent', 'InputEvent', 'CompositionEvent', 'AnimationEvent', 'TransitionEvent', 'ClipboardEvent', 'SubmitEvent', 'ToggleEvent']);

/** Whether a parameter's type is the DOM's own event (or a union or intersection of them, `| undefined` allowed). */
function domEventType(type: t.TSType): boolean {
  if (t.isTSParenthesizedType(type)) return domEventType(type.typeAnnotation);
  if (t.isTSUnionType(type)) return type.types.some((x) => !t.isTSUndefinedKeyword(x) && !t.isTSNullKeyword(x)) && type.types.every((x) => t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x) || domEventType(x));
  if (t.isTSIntersectionType(type)) return type.types.some(domEventType) && type.types.every((x) => domEventType(x) || t.isTSTypeLiteral(x));
  return t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && DOM_EVENTS.has(type.typeName.name);
}

/** `e.nativeEvent` → `e` in a function body whose own parameter `e` is the DOM event (not where a nested function rebinds it). */
function nativeEventReads<T extends t.Node>(body: T, name: string): T {
  const reads = new Set<t.Node>();
  t.traverse(body, (n, ancestors) => {
    if (!(t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) || n.computed || !t.isIdentifier(n.object, { name }) || !t.isIdentifier(n.property, { name: 'nativeEvent' })) return;
    const shadowed = ancestors.some(({ node }) => t.isFunction(node) && node.params.some((p) => name in t.getBindingIdentifiers(p)));
    if (!shadowed) reads.add(n);
  });
  if (!reads.size) return body;
  return transform(body, (n) => (reads.has(n) ? t.identifier(name) : null)) as T;
}

/**
 * Whether a cast written in the source names only the DOM's own element, node and event types (`e.target as HTMLElement`,
 * `as Node | null`): lib.dom declares them in every output, so a Vue template of a `lang="ts"` component keeps the cast.
 */
function domTypeOnly(type: t.TSType, reactNames: Set<string>): boolean {
  const parts = t.isTSUnionType(type) ? type.types : [type];
  return parts.every((p) => t.isTSNullKeyword(p) || (t.isTSTypeReference(p) && !p.typeParameters && t.isIdentifier(p.typeName) && !reactNames.has(p.typeName.name) && (/^(HTML[A-Za-z]*Element|SVG[A-Za-z]*Element|Element|Node|EventTarget|Text)$/.test(p.typeName.name) || DOM_EVENTS.has(p.typeName.name))));
}

function printStatements(stmts: t.Statement[]): string {
  return printProgram(stmts);
}

export interface VueModuleOutput {
  files: EmittedFile[];
}

/**
 * Emits one lowered module as Vue files. A file with components becomes one main SFC holding the file's own code
 * (types, constants, composables, canvas loops) in a `<script lang="ts">` block and its stylesheet in `<style>`;
 * small private components are written in place; only components that must stand alone get an SFC beside it.
 */
export function emitVue(mod: ModuleIR, layout: ModuleLayout, ctx: WebContext): EmittedFile[] {
  for (const [alias, name] of mod.aliases) {
    if (!mod.exportedNames.has(alias) || !layout.components.has(alias)) continue;
    ctx.diagnostics.push({ code: 'component-alias', severity: 'info', message: `${alias} is another name for ${name}: a component file exports only its component, so ${alias} is ${name}'s file, imported under that name.`, file: ctx.sourceRel, target: ctx.target });
  }
  const facts = moduleFacts(mod);
  const files: EmittedFile[] = [];
  const moduleTypeImports: TypeImport[] = [];
  // contexts: reads and providers linked to their declarations, each declaration an InjectionKey (see shared/context)
  linkContexts(mod, ctx);
  keepProvidersFiled(mod, layout, ctx.target);
  // Vue's Ref under another name where the file imports React's (which maps to a `{ current }` box)
  const vueRef = facts.reactNames.has('Ref') ? 'VueRef' : 'Ref';
  const contexts = contextModuleBody(mod, 'vue', vueRef);
  mod.moduleBody = contexts.body;
  for (const name of contexts.imports.types) moduleTypeImports.push(name === 'VueRef' ? { source: 'vue', name: 'Ref', local: 'VueRef' } : { source: 'vue', name });
  // a pure module function kept as code that returns markup (exported, or read by module code): it returns functional
  // components, Vue's markup held as a value, which templates render with `<component :is>` (see renderHelperValue)
  const elementValues = reactValues(mod);
  let renderHelpers = 0;
  // a module name `h` would hide Vue's
  const moduleH = mod.moduleBody.some((s) => 'h' in t.getOuterBindingIdentifiers(s)) || mod.imports.some((d) => d.specifiers.some((sp) => sp.local.name === 'h'));
  // only a pure one: a template may read its call more than once (ModuleIR.pureFunctions)
  const pureHelper = (s: t.Statement): boolean => {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    const names = decl ? Object.keys(t.getOuterBindingIdentifiers(decl)) : [];
    return names.length === 1 && !!mod.pureFunctions?.has(names[0] ?? '');
  };
  mod.moduleBody = mod.moduleBody.map((s) => {
    const value = containsJSX(s) && !moduleH && pureHelper(s) ? renderHelperValue(s, (callee) => isElementTest(callee, elementValues)) : null;
    if (value) renderHelpers++;
    return value ?? s;
  });
  // module functions that build elements in statements, rendered only as a component's child: render-function code
  // (module-builders)
  const builders = layout.kind === 'module' ? null : planElementBuilders(mod, facts.reactNames, moduleLets(mod.moduleBody), moduleH, ctx.oracle, ctx.sourceFile);
  if (builders) {
    const taken = builders.statements;
    facts.moduleMarkup = (stmt) => taken.get(stmt) ?? null;
    renderHelpers += taken.size;
    for (const name of builders.types) moduleTypeImports.push({ source: 'vue', name });
  }
  // the file's own functions and types are handed to Vue's event props too (`@mousedown="stopEvent"`): see nativeEventParams
  const moduleStatements = nativeEventParams(transformModuleBody(mod.moduleBody, ctx, facts, moduleTypeImports));
  // every name the module body declares, its types too (Babel lists no binding for an interface or a type alias):
  // a component file of the module that reads one imports it from the main file, which exports it
  const moduleLocal = new Set(mod.moduleBody.flatMap((s) => {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    return t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl) || t.isTSEnumDeclaration(decl) ? [decl.id.name] : Object.keys(t.getOuterBindingIdentifiers(s));
  }));
  const importedLocals = mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name));
  const mutableModuleNames = moduleLets(mod.moduleBody);
  // React's element test is the one the templates use (markup held as a value is a functional component, a function), and other React runtime values are reported
  const rv = reactValues(mod);
  // a component's function that runs React's element tools (Children, cloneElement, isValidElement) and nothing else of
  // React's: kept as React wrote it, before the element tests are rewritten for templates, so a template that renders
  // its call writes it as a render function (VueTemplate.toolHelper)
  const toolFns = new Map<ComponentIR, Map<string, t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>>();
  for (const comp of mod.components) {
    for (const item of comp.items) {
      if (item.kind !== 'function') continue;
      const probe: ComponentIR = { ...comp, items: [item], template: { type: 'fragment', children: [] }, fragments: [], props: [] };
      const reads = [...reactRuntimeReads(probe, rv).keys()];
      if (!reads.length || !reads.every((r) => ELEMENT_TOOLS.has(r))) continue;
      const own = toolFns.get(comp) ?? new Map<string, t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>();
      own.set(item.name, cloneWithRefs(item.node, comp));
      toolFns.set(comp, own);
    }
  }
  // each component's react-runtime errors, by the React name they report (withdrawn when no read is left)
  const runtimeErrors = new Map<FunctionIR, [string, Diagnostic][]>();
  for (const fn of [...mod.components, ...mod.hooks]) {
    replaceElementTests(fn, rv, (arg) => t.binaryExpression('===', t.unaryExpression('typeof', arg), t.stringLiteral('function')));
    const before = ctx.diagnostics.length;
    reportReactRuntime(fn, rv, ctx);
    const names = [...reactRuntimeReads(fn, rv).keys()];
    const pushed = ctx.diagnostics.slice(before);
    if (pushed.length === names.length) {
      runtimeErrors.set(
        fn,
        names.flatMap((name, i): [string, Diagnostic][] => {
          const diagnostic = pushed[i];
          return diagnostic ? [[name, diagnostic]] : [];
        }),
      );
    }
  }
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
  const writtenModuleNames = new Set<string>();
  for (const s of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl) || t.isTSEnumDeclaration(decl)) moduleLocal.add(decl.id.name);
  }

  const addTypeImports = (set: ImportSet, list: TypeImport[]): void => {
    for (const ti of list) set.type(ti.source, ti.name, ti.local ?? ti.name);
  };

  const hookStatements = (exportNames: Set<string>): { statements: t.Statement[]; imports: [VueApi, string][]; typeImports: TypeImport[]; sets: ImportSet[] } => {
    const statements: t.Statement[] = [];
    const sets: ImportSet[] = [];
    // every hook may name an API its own way (`vueRef` beside a `ref` parameter): each pair is imported
    const apis: [VueApi, string][] = [];
    const typeImports: TypeImport[] = [];
    for (const hook of mod.hooks) {
      // a Vue API keeps one local name across the file: the hooks avoid every name a component binds too
      const alloc = new NameAllocator([...hook.bindings.keys(), ...moduleLocal, ...importedLocals, ...mod.hooks.map((h) => h.name), ...mod.components.flatMap((c) => [...c.bindings.keys()])]);
      // a ref the hook returns may be put on an element by its caller (`ref="canvas"`): Vue fills only a real ref,
      // so it is one (`ref<El | null>(null)`, read through .value), not a { current } object
      // Only a ref returned as itself (`return ref`, `{ ref }`, `[ref, …]`) and starting empty, as element refs do: a
      // ref read inside a returned function, or one holding a value, stays what it is
      if (hook.returns) {
        const r = unwrap(hook.returns);
        const direct = t.isObjectExpression(r) ? r.properties.map((p) => (t.isObjectProperty(p) ? p.value : null)) : t.isArrayExpression(r) ? r.elements : [r];
        for (const n of direct) {
          const name = n && t.isIdentifier(n) ? hook.refs.get(n) : undefined;
          const b = name ? hook.bindings.get(name) : undefined;
          const item = hook.items.find((i): i is Extract<ScriptItem, { kind: 'ref' }> => i.kind === 'ref' && i.name === name);
          const empty = !item?.init || t.isNullLiteral(item.init) || t.isIdentifier(item.init, { name: 'undefined' });
          if (b?.kind === 'ref' && empty) {
            b.refKind = 'dom';
            b.escapes = false;
          }
        }
      }
      const script = new VueScript(hook, alloc, ctx, facts, layout.modulePath);
      // a type the checker wrote inline (`import('@/x/types').Point`) points at the output file
      const stmt = rewriteImportTypes(emitHook(hook, script), ctx);
      nativeEventParams([stmt]);
      statements.push(exportNames.has(hook.name) && !t.isExportNamedDeclaration(stmt) ? t.exportNamedDeclaration(stmt as t.Declaration) : stmt);
      for (const pair of script.vue) apis.push(pair);
      typeImports.push(...script.typeImports);
      sets.push(script.imports);
    }
    return { statements, imports: apis, typeImports, sets };
  };

  const vueImport = (set: ImportSet, apis: Iterable<[VueApi, string]>): void => {
    for (const [api, local] of apis) set.named('vue', api, local);
  };

  if (layout.kind === 'module') {
    const hooks = hookStatements(new Set());
    const outPath = layout.modulePath;
    const set = new ImportSet();
    for (const decl of mod.imports) addOriginalImport(decl, set, outPath, ctx);
    for (const s of hooks.sets) for (const d of s.declarations()) addDeclaration(set, d);
    if (renderHelpers) set.named('vue', 'h');
    vueImport(set, hooks.imports);
    addTypeImports(set, [...moduleTypeImports, ...hooks.typeImports]);
    const reexports = mod.reexports.flatMap((r) => rewriteReexport(r, outPath, ctx));
    const body = [...moduleStatements, ...hooks.statements, ...reexports];
    files.push({ path: outPath, contents: printStatements([...set.declarations(namesIn(body)), ...body]), kind: 'module' });
    return files;
  }

  const inlineComps = new Map(mod.components.filter((c) => layout.inlined.has(c.name)).map((c) => [c.name, c]));
  /** names the other component files read from the main file, which it therefore exports */
  const fromMain = new Set<string>(layout.defaultValue ? [layout.defaultValue] : []);

  /** Imports of the original file needed at `outPath`, the other component files it renders, and (outside the main file) the main file's names. */
  const importsFor = (outPath: string, used: Set<string>, self: string, isMain: boolean): ImportSet => {
    const set = new ImportSet();
    for (const decl of mod.imports) addOriginalImport(decl, set, outPath, ctx);
    // (a component that draws itself is known in its own file by what the file is called)
    for (const [name, file] of layout.components) if (used.has(name) && (name !== self || !file.endsWith(`/${name}.vue`) && file !== `${name}.vue`)) set.defaultImport(importPath(outPath, file), name);
    if (isMain) return set;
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
  /** `const name: FunctionalComponent = () => h(…)` for each markup value the module's data holds (see vue/render-fn). */
  const markupValueStatements = (): t.Statement[] =>
    (mod.markupValues ?? []).flatMap((v) => {
      const fn = renderFunction(v.template);
      if (!fn) {
        ctx.diagnostics.push({ code: 'module-jsx', severity: 'error', message: `The markup the file's data holds as ${v.name} has no render-function form here (a style number computed at run time, a ref, a slot or a motion element): not converted.`, file: ctx.sourceRel, target: 'vue' });
        return [];
      }
      const id = t.identifier(v.name);
      id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('FunctionalComponent')));
      return [t.variableDeclaration('const', [t.variableDeclarator(id, fn)])];
    });

  const mainModuleScript = (outPath: string): { statements: t.Statement[]; apis: [VueApi, string][]; typeImports: TypeImport[]; sets: ImportSet[] } => {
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
    return { statements, apis: hooks.imports, typeImports: hooks.typeImports, sets: hooks.sets };
  };

  /** One SFC: the main file also carries the module's own code and the stylesheet. */
  const emitComponent = (comp: ComponentIR, outPath: string, isMain: boolean): EmittedFile => {
    // the forwarded ref's own name never reaches the output unless script code reads it (it becomes `el`, or a handle)
    const forwardName = comp.forwardRef && !itemsRead(comp, comp.forwardRef) ? comp.forwardRef : null;
    const alloc = new NameAllocator([...[...comp.bindings.keys()].filter((n) => n !== forwardName), ...moduleLocal, ...importedLocals, ...mod.components.map((c) => c.name), ...mod.hooks.map((h) => h.name)]);
    const script = new VueScript(comp, alloc, ctx, facts, outPath);
    script.childOf = (tag) => childComponent(mod, tag, ctx);
    script.childOfAny = (parent, tag) => {
      const own = parent.file === ctx.sourceFile ? mod : (ctx.moduleOf?.(parent.file) ?? null);
      return own ? childComponent(own, tag, { ...ctx, sourceFile: parent.file }) : null;
    };
    const propsFrom = ctx.diagnostics.length;
    const props = propsDeclaration(comp, script);
    const propsProblems = ctx.diagnostics.slice(propsFrom);
    const items = script.items();
    if (cutLeftoverJsx(items)) script.warn('jsx-in-script', `${comp.name} builds elements in script code, which have no form outside a template.`, 'error');
    // render helpers: each call written in place
    // M4: a tree's error, withdrawn when the template draws it with a render function (treeCall)
    const treeFailures = new Map<string, Diagnostic[]>();
    for (const f of writeFragmentsInPlace(comp)) {
      script.warn('jsx-in-script', f.reason, 'error');
      const d = ctx.diagnostics[ctx.diagnostics.length - 1];
      if (d && comp.fragments.some((x) => x.name === f.name)) treeFailures.set(f.name, [...(treeFailures.get(f.name) ?? []), d]);
    }
    const inlineUsed = new Set<string>();
    const template = new VueTemplate(comp, script, facts, props.restSpread, isMain ? null : { names: mutableModuleNames, written: writtenModuleNames }, { comps: inlineComps, used: inlineUsed });
    // M4: the tree errors treeCall withdraws
    template.treeFailures = treeFailures;
    template.toolFns = toolFns.get(comp) ?? new Map();
    const markup = template.root(comp.template, '  ', { rename: new Map(), loopNames: new Set() , depth: 0 });
    // M4: React's focus put back after an update that moved the focused element; helper errors of drawn helpers go
    template.restoreFocus();
    template.withdrawDrawnHelpers();
    if (template.dropped.size) {
      // the functions the template wrote as render functions: their React form leaves the setup, and a react-runtime
      // error whose React name no other code of the component reads is withdrawn (the render function wrote it)
      const declares = (s: t.Statement): string[] => (t.isFunctionDeclaration(s) && s.id ? [s.id.name] : t.isVariableDeclaration(s) ? s.declarations.flatMap((d) => Object.keys(t.getBindingIdentifiers(d.id))) : []);
      const kept = items.filter((s) => !declares(s).some((n) => template.dropped.has(n)));
      items.splice(0, items.length, ...kept);
      const left = reactRuntimeReads({ ...comp, items: comp.items.filter((i) => !(i.kind === 'function' && template.dropped.has(i.name))) }, rv);
      for (const [name, diagnostic] of runtimeErrors.get(comp) ?? []) if (!left.has(name)) withdraw(ctx.diagnostics, diagnostic);
      // children read only by those functions are read during render now, as the default slot's nodes
      const rest: ComponentIR = { ...comp, items: comp.items.filter((i) => !(i.kind === 'function' && template.dropped.has(i.name))) };
      for (const p of comp.props) {
        if (p.kind !== 'children' || childrenReadAsValue(rest, p.local)) continue;
        for (const d of propsProblems) if (d.code === 'children-in-script' && (d.message.startsWith(`"${p.local}" `) || d.message.includes(`(${p.local} as an argument)`))) withdraw(ctx.diagnostics, d);
      }
    }
    // render props are scoped slots: their props keep the types React gave the function's parameters
    const slots = slotsDeclaration(comp, script);
    if (slots) props.statements.push(slots);
    // markup a prop's data holds (ComponentIR.markupValues): functional components of the setup; each reads the
    // component's values where it renders, so it follows them as the template does
    const ownMarkup: t.Statement[] = [];
    for (const v of comp.markupValues ?? []) {
      const fn = renderFunction(v.template, (node) => cloneWithRefs(node, comp));
      const id = t.identifier(v.name);
      if (!fn) {
        script.warn('jsx-in-expression', `The markup ${comp.name} passes in a prop's data as ${v.name} has no render-function form here (a style number computed at run time, a ref, a slot or a motion element): not converted.`, 'error');
        ownMarkup.push(t.variableDeclaration('const', [t.variableDeclarator(id, t.nullLiteral())]));
        continue;
      }
      id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('FunctionalComponent')));
      script.imports.named('vue', 'h');
      script.typeImports.push({ source: 'vue', name: 'FunctionalComponent' });
      ownMarkup.push(t.variableDeclaration('const', [t.variableDeclarator(id, script.r(fn))]));
    }
    // a type the checker wrote inline (`import('@/x/types').Point`) points at the output file
    let body = nativeEventParams([...props.statements, ...script.helperStatements(), ...script.forwardStatements(), ...items, ...ownMarkup, ...script.provides(comp), ...template.hoisted.map((s) => mapReactTypes(s, 'vue', facts.reactNames, script.typeImports))].map((s) => rewriteImportTypes(s, ctx)));
    // another component file writes the main file's module variables through setters it exports
    if (!isMain) for (const name of routeModuleWrites(body, mutableModuleNames, new Set(comp.bindings.keys()))) writtenModuleNames.add(name);
    const moduleScript: t.Statement[] = [];
    const extraTypes: TypeImport[] = [];
    let moduleApis: [VueApi, string][] = [];
    const moduleSets: ImportSet[] = [];
    if (isMain) {
      const main = mainModuleScript(outPath);
      // the module's markup values, functional components declared before the data that holds them
      const values = markupValueStatements();
      if (values.length || renderHelpers) {
        const set = new ImportSet();
        set.named('vue', 'h');
        moduleSets.push(set);
        // a render helper names the type only where its own types say so (mapReactTypes imports it then)
        if (values.length) extraTypes.push({ source: 'vue', name: 'FunctionalComponent' });
      }
      moduleScript.push(...values);
      moduleScript.push(...main.statements);
      moduleApis = main.apis;
      moduleSets.push(...main.sets);
      extraTypes.push(...moduleTypeImports, ...main.typeImports);
    }
    // canvas and animation loops, framework-free, at the top of the file that runs them
    for (const core of script.cores) moduleScript.push(...core.module.statements.map((st) => rewriteImportTypes(mapReactTypes(st, 'vue', facts.reactNames, extraTypes), ctx)));
    const generic = comp.typeParams ? ` generic="${genericsAttr(comp.typeParams, (type) => mapReactTypes(type, 'vue', facts.reactNames, extraTypes))}"` : '';
    // nothing the file declares stays unless the script or the template reads it
    const templateNames = wordsIn(generic, markupNames(markup, 'vue'));
    const pureCalls = new Set([...script.vue].filter(([api]) => api === 'ref' || api === 'computed' || api === 'useId' || api === 'useAttrs' || api === 'reactive' || api === 'inject' || api === 'shallowRef').map(([, local]) => local));
    const [prunedModule = [], prunedBody = []] = pruneUnused([moduleScript, body], templateNames, { calls: pureCalls, props: { calls: new Set(['defineProps', 'withDefaults']), whenUnread: 'call' } });
    moduleScript.splice(0, moduleScript.length, ...prunedModule);
    body = prunedBody;
    // a name the component declares itself shadows the module's: never import it into the component
    const used = namesIn(body);
    namesIn(moduleScript, used);
    const own = !comp.bindings.has(comp.name) && fileName(outPath) !== comp.name;
    // a component that renders itself finds its own tag by the file's name, or by the name its options give; its script
    // (a render function) reads itself as any other component file
    if (own && templateNames.has(comp.name)) body = namedItself(body, comp.name);
    const readsItself = own && used.has(comp.name);
    // names only the markup reads (components, motion) appear in no script statement
    for (const name of templateNames) used.add(name);
    // (the markup reads the component's own names too: a prop or a local of a module function's name, `text`, is the
    // component's, in its script and in its markup)
    for (const name of [...comp.bindings.keys(), ...(comp.props ?? []).map((p) => p.local)]) if (!comp.moduleNames.has(name) && name !== forwardName) used.delete(name);
    // one import set for the whole SFC: Vue merges both script blocks into one module, so nothing may be imported twice
    const imports = importsFor(outPath, used, comp.name, isMain);
    if (readsItself) imports.defaultImport(importPath(outPath, outPath), comp.name);
    for (const d of script.imports.declarations()) addDeclaration(imports, d);
    for (const set of moduleSets) for (const d of set.declarations()) addDeclaration(imports, d);
    vueImport(imports, script.vue);
    vueImport(imports, moduleApis);
    addTypeImports(imports, [...script.typeImports, ...extraTypes]);
    // type names used by props flattened from another file come from that file's module
    for (const { type, file } of script.foreignTypes) {
      const layoutOfFile = ctx.layoutOf(file);
      if (!layoutOfFile) continue;
      t.traverseFast(type, (n) => {
        if (!t.isTSTypeReference(n) || !t.isIdentifier(n.typeName)) return;
        const name = n.typeName.name;
        if (imports.locals().has(name) || moduleLocal.has(name) || comp.bindings.has(name)) return;
        // React's style types under their Vue names are Vue's own, imported from 'vue' like any other Vue type
        if (VUE_TYPES.has(name)) {
          imports.type('vue', name);
          used.add(name);
          return;
        }
        if (GLOBAL_TYPES.has(name)) return;
        // a name that file imports itself comes from where it imports it (that file's module does not export it)
        let from = importedThrough(file, name, ctx);
        for (let hop = 0, next = from; hop < 4 && next; hop++) {
          next = importedThrough(next.file, next.imported, ctx);
          if (next) from = next;
        }
        if (from) {
          const origin = ctx.layoutOf(from.file);
          if (!origin) return;
          imports.type(importPath(outPath, origin.modulePath), from.imported, name);
          used.add(name);
          return;
        }
        imports.type(importPath(outPath, layoutOfFile.modulePath), name);
        used.add(name);
      });
    }
    const declarations = imports.declarations(used);
    const parts: string[] = [];
    if (moduleScript.length) {
      parts.push(`<script lang="ts">${NL}${printStatements([...declarations, ...moduleScript])}${NL}</script>${NL}`);
      // the template sees the module script's names (its constants, the components it imports) only beside a setup
      // script: with nothing to set up, the setup script declares the component's name
      if (body.length) parts.push(`<script setup lang="ts"${generic}>${NL}${printStatements(body)}${NL}</script>${NL}`);
      else parts.push(`<script setup lang="ts"${generic}>${NL}defineOptions({ name: '${comp.name}' });${NL}</script>${NL}`);
    } else if (declarations.length || body.length) parts.push(`<script setup lang="ts"${generic}>${NL}${printStatements([...declarations, ...body])}${NL}</script>${NL}`);
    // a component with nothing to set up is a bare template, but Vue's tooling (compileScript, the bundler) wants a
    // script: its name is the one thing worth declaring there (devtools, KeepAlive's include)
    else parts.push(`<script setup lang="ts">${NL}defineOptions({ name: '${comp.name}' });${NL}</script>${NL}`);
    parts.push(`<template>${NL}  ${markup}${NL}</template>${NL}`);
    if (isMain) {
      const style = componentStyle('vue', layout.styles);
      if (style) parts.push(style);
    }
    return { path: outPath, contents: parts.join(NL), kind: 'component' };
  };

  // the other component files first: the main file then knows which of its names they read
  const main = mod.components.find((c) => c.name === layout.mainComponent);
  for (const comp of mod.components) {
    const outPath = layout.components.get(comp.name);
    if (outPath && comp !== main) files.push(emitComponent(comp, outPath, false));
  }
  if (main) files.unshift(emitComponent(main, layout.modulePath, true));
  return files;
}

/** Exports a declaration that another component file of the same source imports. */
function exportIfLocal(s: t.Statement): t.Statement {
  if (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) return s;
  if (t.isVariableDeclaration(s) || t.isFunctionDeclaration(s) || t.isClassDeclaration(s) || t.isTSInterfaceDeclaration(s) || t.isTSTypeAliasDeclaration(s) || t.isTSEnumDeclaration(s)) {
    return t.exportNamedDeclaration(s);
  }
  return s;
}

function addDeclaration(set: ImportSet, d: t.ImportDeclaration): void {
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

/** A custom hook as a composable: same body rules as a component, returning refs as refs. */
function emitHook(hook: HookIR, script: VueScript): t.Statement {
  const items = script.items();
  const cut = cutLeftoverJsx(items);
  const params = hook.params.filter((p): p is t.FunctionParameter => !t.isTSParameterProperty(p)).map((p) => script.r(mapReactTypes(t.cloneNode(p, true), 'vue', script.facts.reactNames, script.typeImports)) as t.FunctionParameter);
  const body: t.Statement[] = [...items];
  if (hook.returns) body.push(t.returnStatement(composableReturn(hook, script, hook.returns)));
  if (cutLeftoverJsx(body) + cut) script.warn('jsx-in-script', `${hook.name} returns or builds elements, which have no form outside a template.`, 'error');
  const fn = t.functionDeclaration(t.identifier(hook.name), params, t.blockStatement(body));
  if (hook.typeParams) fn.typeParameters = mapReactTypes(t.cloneNode(hook.typeParams, true), 'vue', script.facts.reactNames, script.typeImports);
  return hook.exported ? t.exportNamedDeclaration(fn) : fn;
}

function composableReturn(hook: HookIR, script: VueScript, ret: t.Expression): t.Expression {
  const value = (e: t.Expression): t.Expression => {
    // a context the hook checked is there: returned as React's types see it after the check
    if (guardedContext(hook, e) && t.isIdentifier(e)) {
      const vueRef = script.facts.reactNames.has('Ref') ? 'VueRef' : 'Ref';
      script.typeImports.push(vueRef === 'Ref' ? { source: 'vue', name: 'Ref' } : { source: 'vue', name: 'Ref', local: 'VueRef' });
      const narrowed = t.tsTypeReference(t.identifier('NonNullable'), t.tsTypeParameterInstantiation([t.tsTypeQuery(t.tsQualifiedName(t.identifier(e.name), t.identifier('value')))]));
      return t.tsAsExpression(t.identifier(e.name), t.tsTypeReference(t.identifier('Readonly'), t.tsTypeParameterInstantiation([t.tsTypeReference(t.identifier(vueRef), t.tsTypeParameterInstantiation([narrowed]))])));
    }
    // a state setter returned by name (`set: setValue`) has no declaration in Vue: the function that sets the ref
    const setter = t.isIdentifier(e) && hook.bindings.get(hook.refs.get(e) ?? '')?.kind === 'setter';
    if (t.isIdentifier(e) && hook.refs.get(e) && !setter) return e;
    if (t.isFunction(e) || setter) return script.r(e);
    const reads = [...bindingsUsed(e, hook)].some((n) => {
      const b = hook.bindings.get(n);
      return b && (b.reactive || b.kind === 'state' || b.kind === 'reducer');
    }) || readsLiveMember(e, hook);
    const rewritten = script.r(e);
    return reads ? t.callExpression(t.identifier(script.api('computed')), [t.arrowFunctionExpression([], rewritten)]) : rewritten;
  };
  const r = unwrap(ret);
  // a tuple computed in the script (`[value === undefined ? own : value, set] as const` reading a live argument): the
  // value is a computed of the whole tuple, which a caller cannot destructure; each member is returned on its own,
  // a reactive one as a computed of its place, so `const [page, setPage] = useValue(…)` works as in React
  const held = t.isIdentifier(r) ? hook.bindings.get(hook.refs.get(r) ?? '') : undefined;
  if (t.isIdentifier(r) && hook.returnShape.kind === 'array' && held?.reactive && held.kind !== 'function') {
    const at = (i: number): t.Expression => t.memberExpression(t.memberExpression(t.identifier(r.name), t.identifier('value')), t.numericLiteral(i), true);
    const members = hook.returnShape.members.map((m, i) => (m.reactive ? t.callExpression(t.identifier(script.api('computed')), [t.arrowFunctionExpression([], at(i))]) : at(i)));
    return t.tsAsExpression(t.arrayExpression(members), t.tsTypeReference(t.identifier('const')));
  }
  if (t.isObjectExpression(r)) {
    for (const p of r.properties) {
      if (t.isObjectProperty(p) && t.isExpression(p.value)) {
        const v = value(p.value);
        if (v !== p.value) p.shorthand = false;
        p.value = v;
      }
    }
    return r;
  }
  if (t.isArrayExpression(r)) {
    r.elements = r.elements.map((el) => (el && t.isExpression(el) ? value(el) : el));
    return asTuple(r);
  }
  return value(r);
}

/**
 * React types an event by the element it is bound on (`KeyboardEvent<HTMLDivElement>`: `currentTarget` is that div);
 * Vue's event props take the plain DOM event. Such a parameter is typed as the DOM event, and its `currentTarget` (and,
 * for change and input events, `target`) reads say which element it is, as React's type did.
 */
function nativeEventParams(statements: t.Statement[]): t.Statement[] {
  // `Event & { currentTarget: El }`, or a union of such with the same element (`PointerEvent<El> | MouseEvent<El>` in
  // React): the DOM event (the union of them) and the element each target member names
  const split = (ann: t.TSType): { event: t.TSType; targets: Map<string, t.TSType> } | null => {
    const inner = t.isTSParenthesizedType(ann) ? ann.typeAnnotation : ann;
    if (t.isTSUnionType(inner)) {
      // an optional parameter's `| undefined` (or `| null`) stays as it is
      const isEmpty = (x: t.TSType): boolean => t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x);
      const empty = inner.types.filter(isEmpty);
      const parts = inner.types.filter((x) => !isEmpty(x)).map(split);
      const [first] = parts;
      if (!first || !parts.every((x): x is NonNullable<typeof x> => x !== null)) return null;
      const key = (m: Map<string, t.TSType>): string => [...m].map(([k, v]) => `${k}:${printExpr(t.tsAsExpression(t.identifier('x'), v))}`).sort().join(',');
      if (!parts.every((x) => key(x.targets) === key(first.targets))) return null;
      return { event: t.tsUnionType([...parts.map((x) => x.event), ...empty]), targets: first.targets };
    }
    if (!t.isTSIntersectionType(inner) || inner.types.length !== 2) return null;
    const [event, extra] = inner.types;
    if (!event || !t.isTSTypeReference(event) || !t.isTSTypeLiteral(extra)) return null;
    const targets = new Map<string, t.TSType>();
    for (const m of extra.members) {
      if (t.isTSPropertySignature(m) && t.isIdentifier(m.key) && (m.key.name === 'currentTarget' || m.key.name === 'target') && m.typeAnnotation) targets.set(m.key.name, m.typeAnnotation.typeAnnotation);
    }
    return targets.size && targets.size === extra.members.length ? { event, targets } : null;
  };
  const fix = (fn: t.Function): void => {
    for (const p of fn.params) {
      const ann = t.isIdentifier(p) && p.typeAnnotation && t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null;
      if (t.isIdentifier(p) && ann && domEventType(ann)) {
        // React's `e.nativeEvent` is the DOM event, which is what Vue hands the handler
        fn.body = nativeEventReads(fn.body, p.name);
      }
      const parts = ann ? split(ann) : null;
      if (!t.isIdentifier(p) || !parts) continue;
      const { event, targets } = parts;
      const name = p.name;
      // an optional event whose element is read (`e?.currentTarget.x`): a cast would cut the optional chain, so the
      // parameter keeps React's type
      if (t.isTSUnionType(event) && event.types.some((x) => t.isTSUndefinedKeyword(x) || t.isTSNullKeyword(x))) {
        let read = false;
        t.traverseFast(fn.body, (n) => {
          if ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.object, { name }) && t.isIdentifier(n.property) && !n.computed && targets.has(n.property.name)) read = true;
        });
        if (read) continue;
      }
      p.typeAnnotation = t.tsTypeAnnotation(event);
      t.traverseFast(fn.body, (n) => {
        // a read already cast (this pass put it there) stays as it is
        if (t.isTSAsExpression(n)) return;
        for (const key of t.VISITOR_KEYS[n.type] ?? []) {
          const swap = (child: unknown): unknown => {
            if (!t.isMemberExpression(child as t.Node) && !t.isOptionalMemberExpression(child as t.Node)) return child;
            const m = child as t.MemberExpression;
            if (m.computed || !t.isIdentifier(m.object, { name }) || !t.isIdentifier(m.property)) return child;
            const type = targets.get(m.property.name);
            return type ? t.parenthesizedExpression(t.tsAsExpression(m, t.cloneNode(type, true))) : child;
          };
          const value = childAt(n, key);
          if (Array.isArray(value)) setChildAt(n, key, value.map(swap));
          else setChildAt(n, key, swap(value));
        }
      });
    }
  };
  // a function type with such a parameter (`onClick?: (event: MouseEvent & { currentTarget: … }) => void`) takes the
  // plain DOM event too, as what Vue hands on
  const plain = (fn: t.TSFunctionType): void => {
    for (const p of fn.parameters) {
      const ann = t.isIdentifier(p) && p.typeAnnotation && t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null;
      const parts = ann ? split(ann) : null;
      if (parts && t.isIdentifier(p)) p.typeAnnotation = t.tsTypeAnnotation(parts.event);
    }
  };
  for (const s of statements) {
    t.traverseFast(s, (n) => {
      if (t.isFunction(n)) fix(n);
      if (t.isTSFunctionType(n)) plain(n);
    });
  }
  return statements;
}

/**
 * An effect's returned cleanup, handed to Vue's onCleanup. A function written in place goes as it is; anything else (a
 * core's return value, which may be nothing) goes only when it is a function.
 */
function cleanupWith(onCleanup: t.Identifier, value: t.Expression, name: (base: string) => string): t.Statement[] {
  if (t.isArrowFunctionExpression(value) || t.isFunctionExpression(value)) return [t.expressionStatement(t.callExpression(t.cloneNode(onCleanup), [value]))];
  const stop = name('stop');
  return [
    t.variableDeclaration('const', [t.variableDeclarator(t.identifier(stop), value)]),
    t.ifStatement(t.binaryExpression('===', t.unaryExpression('typeof', t.identifier(stop)), t.stringLiteral('function')), t.expressionStatement(t.callExpression(t.cloneNode(onCleanup), [t.identifier(stop)]))),
  ];
}

/** What reads the element a ref holds as a whole (`observer.observe(x.current)`), among the members elementReads gives. */
const WHOLE_ELEMENT = '';

/** The members a component's code reads on a ref's element (`x.current.value`, `x.current?.focus()`), in its script and in its markup. */
function elementReads(comp: ComponentIR, name: string): string[] {
  const out = new Set<string>();
  // the ref's box read as React wrote it (`ref.current`) or as the setup script already rewrote it (`ref.value`, a new
  // identifier of the same name that no longer maps to the binding)
  const isBox = (n: t.Node | null | undefined): boolean =>
    (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && (t.isIdentifier(n.property, { name: 'current' }) || t.isIdentifier(n.property, { name: 'value' })) && t.isIdentifier(n.object) && (comp.refs.get(n.object) ?? n.object.name) === name;
  const nodes = [...comp.items.flatMap((item) => Object.values(item).filter((value) => t.isNode(value))), ...templateExpressions(comp.template)];
  // local names a function body sets to the ref's value (`const el = ref.current`)
  const aliases = new Set<string>();
  const holder = (n: t.Node): t.Identifier | null => (t.isVariableDeclarator(n) && t.isIdentifier(n.id) && isBox(n.init) ? n.id : null);
  for (const node of nodes) t.traverseFast(node, (n) => void (holder(n) && aliases.add(holder(n)!.name)));
  const isTest = (parent: t.Node | null, key: string): boolean => (t.isLogicalExpression(parent, { operator: '&&' }) && key === 'left') || t.isUnaryExpression(parent, { operator: '!' }) || ((t.isIfStatement(parent) || t.isConditionalExpression(parent)) && key === 'test') || (t.isBinaryExpression(parent) && (t.isNullLiteral(parent.left) || t.isNullLiteral(parent.right)));
  const read = (n: t.Node, parent: t.Node | null, key: string): void => {
    if (isBox(n) || (t.isIdentifier(n) && aliases.has(n.name) && !(t.isVariableDeclarator(parent) && key === 'id') && !((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'property') && !(t.isObjectProperty(parent) && key === 'key'))) {
      const isObject = (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'object';
      if (isObject) out.add(!parent.computed && t.isIdentifier(parent.property) ? parent.property.name : WHOLE_ELEMENT);
      else if (!isTest(parent, key) && !(parent && holder(parent)) && !(t.isAssignmentExpression(parent) && key === 'left')) out.add(WHOLE_ELEMENT);
    }
    for (const { node, key: at } of childNodes(n)) read(node, n, at);
  };
  for (const node of nodes) read(node, null, '');
  return [...out];
}

/** The local name of a component's `children` prop, if it has one. */
function childrenLocal(ir: FunctionIR): string | undefined {
  const isComponent = (x: FunctionIR): x is ComponentIR => 'template' in x;
  return isComponent(ir) ? ir.props.find((p) => p.key === 'children')?.local : undefined;
}

/** Whether script code reads the children as a value (not only tests whether they were given). */
function childrenReadAsValue(comp: ComponentIR, local: string): boolean {
  let reads = 0;
  let tests = 0;
  for (const item of comp.items) {
    for (const value of Object.values(item)) {
      const roots: unknown[] = Array.isArray(value) ? value : [value];
      for (const root of roots) {
        if (!t.isNode(root)) continue;
        t.traverseFast(root, (n) => void (t.isIdentifier(n) && comp.refs.get(n) === local && reads++));
        tests += childrenTests(root, comp, local).length;
      }
    }
  }
  return reads > tests;
}

/** Whether any script item reads a component binding. */
function itemsRead(comp: ComponentIR, name: string): boolean {
  let found = false;
  const check = (node: t.Node | null | undefined): void => {
    if (!node || found) return;
    t.traverseFast(node, (n) => {
      if (t.isIdentifier(n) && comp.refs.get(n) === name) found = true;
    });
  };
  for (const item of comp.items) {
    if (item.kind === 'derived') check(item.init);
    else if (item.kind === 'block') item.statements.forEach(check);
    else if (item.kind === 'function') check(item.node);
    else if (item.kind === 'effect') check(item.body);
    else if (item.kind === 'hook') check(item.call);
    else if (item.kind === 'statement') check(item.node);
    else if (item.kind === 'state') check(item.init);
  }
  return found;
}

/**
 * Where a file of the conversion takes a name it imports by name (`import type { Layer } from './layer'`): the project
 * file and the name it exports there. Null when the file declares the name itself, or imports it from a package.
 */
function importedThrough(file: string, name: string, ctx: WebContext): { file: string; imported: string } | null {
  const mod = ctx.moduleOf?.(file);
  if (!mod) return null;
  for (const decl of mod.imports) {
    for (const s of decl.specifiers) {
      if (s.local.name !== name || !t.isImportSpecifier(s)) continue;
      const from = resolveLocal(file, decl.source.value, ctx.project);
      return from ? { file: from, imported: t.isIdentifier(s.imported) ? s.imported.name : s.imported.value } : null;
    }
  }
  return null;
}

/** The return statements of a function body that return from it (not from a function nested in it). */
function ownReturns(body: t.BlockStatement): t.ReturnStatement[] {
  const out: t.ReturnStatement[] = [];
  const visit = (n: t.Node): void => {
    if (t.isFunction(n) || t.isClass(n)) return;
    if (t.isReturnStatement(n)) out.push(n);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
    }
  };
  for (const s of body.body) visit(s);
  return out;
}

/** A test that only reads values (names, members, literals and operators, no call, assignment or update). */
function plainTest(e: t.Expression): boolean {
  let plain = true;
  t.traverseFast(e, (n) => {
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isFunction(n) || t.isTaggedTemplateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isJSX(n)) plain = false;
  });
  return plain;
}

/** A test turned around, written as a person would (`a === b` for `!(a !== b)`, `x` for `!x`). */
function negated(test: t.Expression): t.Expression {
  const e = unwrap(test);
  if (t.isUnaryExpression(e, { operator: '!' })) return e.argument;
  const flip: Partial<Record<string, '===' | '!==' | '==' | '!='>> = { '===': '!==', '!==': '===', '==': '!=', '!=': '==' };
  const op = t.isBinaryExpression(e) ? flip[e.operator] : undefined;
  if (t.isBinaryExpression(e) && op && t.isExpression(e.left)) return t.binaryExpression(op, e.left, e.right);
  return t.unaryExpression('!', t.isIdentifier(e) || t.isMemberExpression(e) ? e : t.parenthesizedExpression(e));
}

/** What the default slot renders: `slots.default?.()`. */
function slotNodes(slots: string): t.OptionalCallExpression {
  return t.optionalCallExpression(t.memberExpression(t.identifier(slots), t.identifier('default')), [], true);
}

/** The globals a Vue template reads directly (Vue's own list, `GLOBALS_ALLOWED` in @vue/shared); any other is the component's. */
const VUE_TEMPLATE_GLOBALS = new Set('Infinity,undefined,NaN,isFinite,isNaN,parseFloat,parseInt,decodeURI,decodeURIComponent,encodeURI,encodeURIComponent,Math,Number,Date,Array,Object,Boolean,String,RegExp,Map,Set,JSON,Intl,BigInt,console,Error,Symbol'.split(','));


/** Removes a diagnostic the output no longer earns (the same object lowering reported). */
function withdraw(list: Diagnostic[], diagnostic: Diagnostic): void {
  const at = list.indexOf(diagnostic);
  if (at >= 0) list.splice(at, 1);
}

/** Calls `visit` on every expression a template holds (values, tests, attributes, loops), outermost first. */
function walkTNodeExpressions(node: unknown, visit: (e: t.Expression) => void): void {
  if (Array.isArray(node)) {
    for (const x of node) walkTNodeExpressions(x, visit);
    return;
  }
  if (!node || typeof node !== 'object') return;
  if (t.isNode(node)) {
    if (t.isExpression(node)) visit(node);
    return;
  }
  for (const value of Object.values(node)) walkTNodeExpressions(value, visit);
}

/**
 * The bare renders (`{header}`) of a component's prop `local`, when it reads it only where a functional component behaves as React's element does: a
 * bare render of it in its template (`{header}`), a test of whether it is there (`x !== undefined`, `x == null`, `!x`,
 * `x && …`, a condition or branch test) or a dependency list. Anything else (passed on, called, `typeof`, a member, kept
 * in another name) could tell the two apart. Returns the bare renders, or null when some other read exists.
 */
function markupRenders(comp: ComponentIR, local: string): t.Identifier[] | null {
  let ok = true;
  const renders: t.Identifier[] = [];
  const check = (root: t.Node, key: string): void => {
    if (!ok) return;
    if (t.isIdentifier(root, { name: local })) {
      if (key !== 'deps' && key !== 'test') ok = false;
      return;
    }
    t.traverse(root, (n, ancestors) => {
      if (!t.isIdentifier(n, { name: local })) return;
      const at = ancestors[ancestors.length - 1];
      const parent = at?.node;
      if (!parent) return;
      // a property's key or a member's name is not a read
      if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent) || t.isObjectProperty(parent)) && !parent.computed && (at.key === 'property' || at.key === 'key')) return;
      const nothing = (e: t.Node): boolean => t.isNullLiteral(e) || t.isIdentifier(e, { name: 'undefined' });
      if (t.isBinaryExpression(parent) && ['===', '!==', '==', '!='].includes(parent.operator) && nothing(at.key === 'left' ? parent.right : parent.left)) return;
      if (t.isUnaryExpression(parent, { operator: '!' })) return;
      // `typeof x === 'number'` (React's falsy-number branch): an element and a function both answer false; only
      // 'object' and 'function' tell them apart
      const outer = ancestors[ancestors.length - 2]?.node;
      if (t.isUnaryExpression(parent, { operator: 'typeof' }) && t.isBinaryExpression(outer) && ['===', '!==', '==', '!='].includes(outer.operator)) {
        const other = outer.left === parent ? outer.right : outer.left;
        if (t.isStringLiteral(other) && other.value !== 'object' && other.value !== 'function') return;
      }
      if (t.isLogicalExpression(parent, { operator: '&&' }) && at.key === 'left') return;
      if ((t.isConditionalExpression(parent) || t.isIfStatement(parent)) && at.key === 'test') return;
      ok = false;
    });
  };
  const walk = (value: unknown, key: string, inTemplate: boolean): void => {
    if (!ok || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const x of value) walk(x, key, inTemplate);
      return;
    }
    if (t.isNode(value)) {
      check(value, key);
      return;
    }
    if (value instanceof Map || value instanceof Set || value instanceof WeakMap) return;
    // the template's bare render of it (`{header}`) is the render the receiver prints as markup
    const bare: unknown = inTemplate && Reflect.get(value, 'type') === 'expr' ? Reflect.get(value, 'expr') : null;
    if (t.isNode(bare) && t.isIdentifier(bare, { name: local })) {
      renders.push(bare);
      return;
    }
    for (const [k, v] of Object.entries(value)) walk(v, k, inTemplate);
  };
  walk(comp.template, '', true);
  for (const f of comp.fragments) walk(f.template, '', true);
  for (const item of comp.items) walk(item, '', false);
  return ok ? renders : null;
}

/** The first read of a component's name `local` in its script code (its items), or null. */
function scriptReadOf(comp: ComponentIR, local: string): t.Identifier | null {
  let found: t.Identifier | null = null;
  const walk = (value: unknown): void => {
    if (found || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const x of value) walk(x);
      return;
    }
    if (t.isNode(value)) {
      t.traverseFast(value, (n) => {
        if (!found && t.isIdentifier(n) && comp.refs.get(n) === local) found = n;
      });
      return;
    }
    if (value instanceof Map || value instanceof Set || value instanceof WeakMap) return;
    for (const v of Object.values(value)) walk(v);
  };
  for (const item of comp.items) walk(item);
  return found;
}
