import type * as t from '@babel/types';
import type { Diagnostic, PropInfo } from '../types.js';

/**
 * dom: attached to an element with `ref={x}`; value: a mutable box read and written through `.current`;
 * either may `escape` (passed whole to a function, a child or returned), in which case targets keep an object.
 */
export type RefKind = 'dom' | 'value';

export type BindingKind =
  | 'prop'
  | 'propsObject'
  | 'rest'
  | 'state'
  | 'setter'
  | 'reducer'
  | 'dispatch'
  | 'derived'
  | 'ref'
  | 'function'
  | 'id'
  | 'hook'
  | 'param';

export interface Binding {
  name: string;
  kind: BindingKind;
  /** reads of this name follow reactive state (computed in Vue, $derived in Svelte) */
  reactive: boolean;
  refKind?: RefKind;
  /** the ref object is passed whole somewhere, so it must stay an object */
  escapes?: boolean;
  /** for setters: the state they write */
  state?: string;
  /** for hook results: reactive in the hook's own signature (a ref in Vue, a getter in Svelte) */
  fromHook?: string;
  /**
   * For a hook result that is markup the hook returned (moved to where it renders, see HookMarkup): the member it is
   * (HOOK_VALUE_MARKUP for the hook's whole value, the name then holding the values the markup reads), and, when it was
   * destructured (`const { defs } = useGlass()`), the local that holds each key the markup reads.
   */
  hookMarkup?: { member: string; locals?: Map<string, string> };
  /** for a hook result: it is a function the hook declares (a callback ref, when a ref is given it) */
  hookFunction?: boolean;
  /** for a name holding a hook's object: the members that are functions the hook declares */
  hookFunctions?: string[];
  /** for the same: those of them that are the same function at every render */
  hookFixedFunctions?: string[];
  /** for a name holding a hook's object: the members the hook returns live (its state, values derived from it) */
  hookReactiveMembers?: string[];
  /** for useCallback functions: the dependencies React re-created it on, which an effect listing the function follows */
  deps?: t.Expression[];
}

export interface PropDecl {
  /** the prop's public name, as React callers pass it */
  key: string;
  /** the local name inside the component */
  local: string;
  /** where the component reads it, for a prop that was read from the rest and has no name of its own there (ir/whole-props) */
  readAt?: t.SourceLocation;
  defaultValue: t.Expression | null;
  kind: PropInfo['kind'];
  type: t.TSType | null;
  optional: boolean;
  /** destructured but not declared in the component's own interface (inherited HTML attributes) */
  inherited: boolean;
  /** the JSDoc comment above it in the interface */
  doc: string | null;
  /** a default made of markup (`icon = <Clock/>`): shown as the slot's fallback instead of a prop default */
  templateDefault: t.Expression | null;
}

export interface CoreExtraction {
  /** the function exported by the core module */
  name: string;
  /** the element ref passed as the first argument */
  elementRef: string;
  /** component bindings read inside the effect, passed in an options object */
  inputs: string[];
  /** setters called inside, passed as callbacks */
  setters: string[];
  /** value refs read or written inside, passed as `{ current }` boxes */
  boxes: string[];
}

export type ScriptItem =
  /**
   * `typeFrom`: a source expression whose checked type is the state's (a store read typed by its snapshot), see pipeline.
   * `plain`: it never holds an object, so it is no matter whether what comes out is the very thing that was put in.
   * `givenBare`: the first value is an expression that may be a function React calls (see ir/starting-functions).
   * `deep`: what it holds is changed in place and shown, so the target has to look into it (see ir/changed-in-place).
   */
  | { kind: 'state'; name: string; setter: string | null; init: t.Expression | null; type: t.TSType | null; typeFrom?: t.Node; plain?: boolean; deep?: boolean; givenBare?: true }
  | { kind: 'reducer'; name: string; dispatch: string; reducer: t.Expression; /** the function a reducer given by name is, when the file declares it */ declared?: t.Function; init: t.Expression; plain?: boolean; deep?: boolean }
  | { kind: 'ref'; name: string; init: t.Expression | null; type: t.TSType | null }
  | { kind: 'derived'; id: t.LVal; names: string[]; init: t.Expression; memo: boolean; type: t.TSType | null; declKind: 'const' | 'let' | 'var'; /** a useMemo's dependency list */ deps?: t.Expression[] }
  /**
   * a value built by statements: either they end by returning it (`returns`), or they declare and mutate `name`.
   * `members`: the statements compute several values of the component at once (`let a, b; if (…) { a = …; b = …; }`)
   * and return them as one object (`return { a, b }`) named `name`; each member is declared right after the block as a
   * derived value reading `name.member`.
   */
  | { kind: 'block'; name: string; statements: t.Statement[]; type: t.TSType | null; returns?: boolean; members?: string[]; /** a useMemo's dependency list */ deps?: t.Expression[] }
  | { kind: 'function'; name: string; node: t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression; /** the type its declaration gives it (`const onKeys: KeyHandler = (e) => …`), which types its parameters */ type?: t.TSType | null; /** React's useEffectEvent: a call that comes later reads what is there by then */ latest?: boolean }
  /**
   * `returnsExpression`: the callback was an expression (`() => stop`, `() => subscribe(fn)`), lowered as `return <it>`
   * because its value may be the cleanup React runs; a pass with React's types (ir/effect-returns) keeps the return only
   * when the value can be a function.
   */
  | { kind: 'effect'; phase: 'effect' | 'layout' | 'render'; deps: t.Expression[] | null; body: t.BlockStatement; core: CoreExtraction | null; returnsExpression?: boolean }
  | { kind: 'id'; name: string }
  /** `live`: its arguments are passed live (see ir/live-args), so a target reads them where the hook uses them */
  | { kind: 'hook'; hook: string; call: t.CallExpression; id: t.LVal | null; source: 'local' | 'motion'; live?: boolean; /** kept whole (`const ctl = useThing()`) while it returns reactive members */ wholeReactive?: boolean; /** it gives a list of which some members change */ liveList?: boolean }
  /** `guard`: a check that a provider is above (`if (!ctx) throw …`), which needs running only once, at setup */
  | { kind: 'statement'; node: t.Statement; guard?: boolean }
  /** useImperativeHandle: the methods a parent reaches through a ref (defineExpose in Vue, exports in Svelte) */
  | { kind: 'expose'; object: t.ObjectExpression }
  /**
   * useImperativeHandle whose handle is not an object literal: a value (`() => api`), a spread (`({ ...base, x })`), a
   * choice (`open ? a : b`) or a block that returns one. `members` are the names a parent can reach, null when the
   * handle does not show them (its type may: `type`, the handle type written on the call, the factory or the ref).
   */
  | { kind: 'handle'; value: t.Expression | t.BlockStatement; members: HandleMember[] | null; type: t.TSType | null }
  /** useImperativeHandle whose handle is one of the component's own element refs (`() => inputRef.current!`) */
  | { kind: 'forward'; ref: string }
  /**
   * `useContext(Ctx)` / `use(Ctx)`: the value of the nearest provider above, or the context's default. `name` is the
   * binding it declares (a made-up one when the call was destructured or read in an expression); `context` is the local
   * name the call reads. Reads of `name` follow the provider's value as it changes (see targets/shared/context).
   */
  | { kind: 'context'; name: string; context: string; hook: 'useContext' | 'use'; call: t.CallExpression; /** a guard after it throws unless it holds a value (`if (!ctx) throw …`): later reads see it narrowed */ guarded?: boolean };

/** A member of an imperative handle a parent can reach. */
export interface HandleMember {
  name: string;
  /** every form of the handle has it (a choice between two literals may have it on one side only) */
  always: boolean;
  /** known to be a function (a method, an arrow, a function the component declares) */
  fn: boolean;
}

/**
 * `const Ctx = createContext<T>(fallback)` at module level. The module statement stays in `moduleBody`; each target
 * writes its own declaration in its place (a Vue InjectionKey, a Svelte typed context, an Angular InjectionToken).
 */
export interface ContextDecl {
  name: string;
  exported: boolean;
  /** the value type as written (`createContext<T>`), or null when React infers it from the default */
  type: t.TSType | null;
  /** what a consumer with no provider above reads */
  defaultValue: t.Expression;
  /** the module statement that declares it */
  statement: t.Statement;
}

/** A context a function reads or provides, resolved to its declaration (this module's or an imported one's). */
export interface ContextRef {
  decl: ContextDecl;
  /** the absolute source file that declares it */
  file: string;
  /** the name this module reads it by */
  local: string;
}

/** `<Ctx.Provider value={v}>` (or React 19's `<Ctx value={v}>`) written as no element: the component provides `value`. */
export interface ProvideDecl {
  context: ContextRef;
  value: t.Expression;
  /**
   * the provider sits under conditions (`{spin ? art : <Ctx.Provider value={still}>{art}</Ctx.Provider>}`): the
   * component provides `value` while `when` holds and the value from above otherwise. Set only for targets that print it.
   */
  when?: t.Expression;
}

export type AttrNode =
  /** `starts`: React's `defaultValue` or `defaultChecked`, which a field only starts on (targets/shared/fields) */
  | { kind: 'static'; name: string; value: string; starts?: true }
  /** `held`: React's controlled `value` or `checked`, which a handler may refuse to follow (targets/shared/fields) */
  | { kind: 'expr'; name: string; expr: t.Expression; starts?: true; held?: true }
  | { kind: 'bool'; name: string; starts?: true }
  /** `uiSdk`: a UI SDK part's props spread onto its render element by the conversion (ir/ui-sdk), spread as they are */
  | { kind: 'spread'; expr: t.Expression; uiSdk?: boolean }
  | { kind: 'event'; name: string; react: string; capture: boolean; handler: t.Expression }
  | { kind: 'ref'; expr: t.Expression }
  | { kind: 'style'; expr: t.Expression }
  | { kind: 'html'; expr: t.Expression }
  /**
   * Markup passed to a component prop. `when`: the markup is passed only while it holds (`art={ink ? <Drawing/> :
   * undefined}`): React passes undefined otherwise, and the component tests the prop. `render`: a render prop
   * (`actions={(picked) => <Bar/>}`): `children` is its markup, reading the function's parameters (scoped slot props
   * in Vue, snippet parameters in Svelte); the function node is kept for its parameters and their types.
   */
  | { kind: 'slotProp'; name: string; children: TNode[]; when?: t.Expression; render?: t.ArrowFunctionExpression | t.FunctionExpression; /** a UI SDK part's render element: the name its scope gives the part's props (ir/ui-sdk) */ uiSdkScope?: string; /** a UI SDK part's render given an element a render prop handed over (`render={root}`): that value, rendered with the part's props (targets/vue/ui-sdk, targets/svelte/ui-sdk) */ uiSdkValue?: t.Expression };

export interface ElementNode {
  type: 'element';
  tag: string;
  /** the line of its opening tag in the React source; unset for an element a pass made */
  line?: number;
  component: boolean;
  /** `motion.div` and friends: the plain tag in `tag`, Framer props in `motion` */
  motion: Record<string, t.Expression> | null;
  attrs: AttrNode[];
  children: TNode[];
  /**
   * `createPortal(children, container)`: no element of its own (`tag` is 'portal', `attrs` empty). Its children render
   * under `container` (an element, `document.body`) instead of in place, and leave it when the component unmounts or
   * the condition around them turns false. Vue: `<Teleport>`; Svelte: an attachment that moves them and removes them.
   */
  portal?: t.Expression;
  /**
   * Radix's Slot (`const Comp = asChild ? Slot.Root : 'button'; <Comp …/>`, see ir/as-child): while this holds, the
   * element (`tag`) is not rendered; the one element the component is given as children is, with this element's
   * attributes merged onto it as Radix merges them (its own attributes win, class names joined, styles merged with its
   * own winning, a handler both have runs its own first). Vue: a Slot helper; Svelte: a `child` snippet the caller
   * passes, given the attributes as `props`.
   */
  asChild?: t.Expression;
  /** What stands around the one element a caller gives a Slot (as-child.ts slotsApart): the attributes that go on that element. */
  slotted?: AttrNode[];
  /**
   * Handlers a target took out of `attrs` to print them as events of a directive (Angular, for the parts of a library).
   * They still run as the element's do, so whoever follows what a handler reads or calls looks here too.
   */
  apart?: Extract<AttrNode, { kind: 'event' }>[];
}

export type TNode =
  | ElementNode
  | { type: 'text'; value: string }
  /**
   * `markup`: the value may be markup held as a value (a React element in data: a snippet in Svelte, a functional
   * component in Vue), set by ir/markup-values from React's types; it renders as markup, the rest of it as text.
   * `'element'`: a branch that React's `isValidElement` test chose holds it, so it is only ever markup there
   */
  | {
      type: 'expr';
      expr: t.Expression;
      markup?: boolean | 'element';
      /**
       * the id of the `expression` entry of the component's `keptMarkup` when this value reads markup held by a render
       * helper or a value as a value (`{cell(r, c)}`, reported as jsx-in-script): every target prints the node as before,
       * a target that can render such a value renders the entry instead
       */
      kept?: string;
    }
  | {
      type: 'if';
      branches: { test: t.Expression | null; children: TNode[] }[];
      /**
       * `{count && <Badge/>}`: React renders the first test's own value when it is falsy and a number (`0`, `NaN`). Set by
       * lowering when the test may be a number; ir/falsy turns it into a branch that renders the number (or drops it when
       * the type checker shows the test is never one) before any target sees the template.
       */
      rendersFalsy?: boolean;
      /** `{count || null}`: the one branch renders its own test, which matters only for a number (see ir/falsy) */
      dropsFalsy?: boolean;
      /** `on ? <p/> : null`: null or undefined where no branch holds, which a component given it as children may ask for */
      leavesNothing?: true;
    }
  | {
      type: 'for';
      iterable: t.Expression;
      item: t.LVal | null;
      index: string | null;
      key: t.Expression | null;
      locals: t.VariableDeclaration[];
      children: TNode[];
    }
  /**
   * a prop's markup rendered; `args`: a render prop called with them (`{actions(picked)}`, see ir/render-props).
   * `markup`: the arguments that are elements the component built (`{part(root)}` with `const root = <div>…</div>`):
   * each names its argument by position and the markup by a name, and that markup is the `fallback` node at the same
   * position in the list (a render prop called with values has no fallback of its own), so every walk of the markup
   * sees it where the component renders the slot. Each target passes it as its value of an element (see MarkupArg).
   */
  | { type: 'slot'; name: string; prop: string; fallback: TNode[]; args?: t.Expression[]; markup?: MarkupArg[] }
  | { type: 'fragment'; children: TNode[] }
  | { type: 'keyed'; key: t.Expression; children: TNode[] }
  | { type: 'presence'; attrs: AttrNode[]; children: TNode[] }
  /** a call of a render helper written once as a fragment (see FragmentDef), with the values it passes */
  | { type: 'render'; name: string; args: t.Expression[] }
  /**
   * something the compiler could not convert: printed as a comment, reported as an error. `kept`: the id of the
   * `expression` entry of the component's `keptMarkup` that holds the markup React renders here (`{(() => { … return
   * <b/>; })()}`); `value`: the name rendered where the template renders a value script code builds out of elements
   * (a `value` entry of `keptMarkup`). Both are plain strings, so code that walks the template sees no source node
   * here; the entry is looked up in the component that owns the template (an inlined private component's node finds
   * nothing in its host and stays unconverted).
   */
  | { type: 'unconverted'; reason: string; kept?: string; value?: string };

/**
 * Code of a component that builds elements where a template has no form for it, kept as React wrote it so a target that
 * can hold elements as values (Vue render functions, Svelte data, Angular templates) can write it. Lowering leaves it
 * out of `items` and reports it with `diagnostic` (an error) exactly as before; every target that does not write it
 * keeps that error. A target that writes it removes that very object from its diagnostics list
 * (`ctx.diagnostics.indexOf(kept.diagnostic)`: the pipeline passes the IR's own diagnostic objects).
 *
 * The code is the source's own nodes, not copies: its identifiers keep their `refs` entries (a target rewrites state
 * reads and setter calls through them) and the JSX keeps its `loc` (for TypeOracle questions).
 *
 * - `value`: a value built out of elements (`const rows = []; for (…) rows.push(<li/>)`, a memo or function that returns
 *   markup and is read as a value): the item lowering would have written (`block`, `derived` or `function`), declaring
 *   `names`. The names keep their `bindings` as before; `reactive` says whether the code reads reactive state, worked
 *   out as for a block (`computeReactivity`), stored here so the bindings stay exactly as other targets see them.
 * - `statement`: a statement of the render body that builds elements and declares no value (`if (…) { …; return
 *   <button/>; }`, a loop pushing elements into a value declared above it).
 * - `expression`: markup the template renders in a place it has no form for (jsx-in-expression): `expr` as React wrote
 *   it (parentheses and TS casts unwrapped); the template's `unconverted` node names it by `id`.
 *
 * `after`: the item of `items` it followed in the source once lowering is done (null: it comes first), so a target can
 * put it back in place.
 */
export type KeptMarkup =
  | {
      kind: 'value';
      item: Extract<ScriptItem, { kind: 'block' | 'derived' | 'function' }>;
      names: string[];
      reactive: boolean;
      after: ScriptItem | null;
      diagnostic: Diagnostic;
      /**
       * A kept render helper's calls of the component's other render helpers that no template node calls (`cell`
       * returning `<span>{quiet(r.value)}</span>`): lowering keeps them nowhere else, so a target that writes the helper
       * writes these too, or does not write it. Transitive; absent when there are none.
       */
      calls?: { name: string; node: t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration }[];
    }
  | { kind: 'statement'; node: t.Statement; reactive: boolean; after: ScriptItem | null; diagnostic: Diagnostic }
  | { kind: 'expression'; id: string; expr: t.Expression; reactive: boolean; diagnostic: Diagnostic };

/**
 * An element a component builds and hands to a render prop as it is (`part ? <>{part(root)}</> : root`, with `const root =
 * <div ref={rootRef}>…</div>`): React's caller renders it (`{root}`) or gives it to a part (`render={root}`). The markup is
 * the component's own, live with its state, refs and children; each target passes it as the value it holds an element
 * in: a functional component rendering a slot of the conversion's `markup-args.ts` (Vue), a snippet (Svelte), the
 * component's `<ng-template>` as a markup value `{ template, context }` (Angular). A caller binds a part's props on it:
 * Vue and Svelte hand them to the value, which spreads them first on its one element; Angular binds the part to the
 * element that template renders.
 */
export interface MarkupArg {
  /** the argument's position in the call */
  index: number;
  /** the name the markup is held under (the local's, or a free one), unique in the component */
  name: string;
}

/**
 * A render helper of a component, as markup with parameters: `const row = (step: Step, sub: boolean) => { const time =
 * timeOf(step); return <div>…</div>; }`. Its markup reads its parameters, its own values and the component's bindings.
 * The template renders it through `render` nodes: Svelte as a snippet (`{#snippet row(step, sub)}` and `{@render}`),
 * Vue and Angular write its markup at each call with the arguments in place of the parameters.
 */
export interface FragmentDef {
  name: string;
  /** as written, with their types (`child?: Child`) */
  params: t.Identifier[];
  /** the values it declares before its markup, in order: one `const name = value` each */
  locals: t.VariableDeclaration[];
  template: TNode;
  /** it renders itself, directly or through another fragment (a tree) */
  recursive: boolean;
}

export interface FunctionIR {
  /** a component: the line its function starts on in its source file (an error about the component points there) */
  line?: number;
  name: string;
  file: string;
  items: ScriptItem[];
  bindings: Map<string, Binding>;
  /** reference identifiers that resolve to this function's own bindings */
  refs: WeakMap<t.Node, string>;
  /** names of local functions in scope that write state (a call may change reactive values) */
  diagnostics: Diagnostic[];
  /** module-level names this function reads */
  moduleNames: Set<string>;
  /** a component's code that builds elements where a template has no form for it, in source order (see KeptMarkup) */
  keptMarkup?: KeptMarkup[];
}

export interface ComponentIR extends FunctionIR {
  type: 'component';
  /** the callback props it calls while it goes away, for the targets that asked (see ir/told-while-leaving) */
  toldWhileLeaving?: Set<string>;
  /**
   * Markup a prop's data holds, written in the component's markup (`art={ink ? { list: draw(gem) } : undefined}`): the
   * data holds each one's name instead (`{ list: artList }`). Svelte declares each as a snippet of the component's
   * markup, Vue as a functional component of its setup; other targets report it. `moduleNames`: module names it reads.
   */
  markupValues?: MarkupValue[];
  exported: boolean;
  isDefault: boolean;
  propsStyle: 'destructured' | 'object' | 'none';
  propsObject: string | null;
  props: PropDecl[];
  rest: string | null;
  /** the props interface members the component declares itself, kept for the targets' own interfaces */
  propsType: t.TSType | null;
  propsTypeName: string | null;
  /** every member the props type declares (destructured or not), from the component's own module */
  declared: Map<string, { type: t.TSType | null; optional: boolean; doc: string | null }>;
  /** props types the module imports or cannot see into (kept as intersections by the targets) */
  propsHeritage: t.TSType[];
  /** 'button' when the props extend React.ButtonHTMLAttributes<HTMLButtonElement>, etc. */
  /** `anyElement`: the attributes are written for any element (`HTMLAttributes<HTMLElement>`), not `element`'s own */
  extendsHtml: { react: string; element: string; anyElement?: boolean; /** those of the tag a type parameter names (`ComponentProps<T>`) */ anyTag?: boolean } | null;
  forwardRef: string | null;
  /** `function Select<T>(...)`: the component is generic */
  typeParams: t.TSTypeParameterDeclaration | null;
  template: TNode;
  /** the render helpers its template calls with arguments, written once (see FragmentDef) */
  fragments: FragmentDef[];
  /** the contexts its markup provides (filled by ir/contexts once the graph is known), in markup order, outermost first */
  provides: ProvideDecl[];
  /** the type a parent's ref holds, when written (`forwardRef<Handle, Props>`, `ref: ForwardedRef<Handle>`, `ref?: Ref<Handle>`) */
  handleType: t.TSType | null;
  /**
   * The prop that switches the component's Radix Slot on (`asChild`), when it renders one (ElementNode.asChild reads
   * it): a caller in the same conversion that sets it passes its one child element to be merged (Svelte: as the
   * `child` snippet).
   */
  asChildProp?: string;
}

export interface HookIR extends FunctionIR {
  type: 'hook';
  exported: boolean;
  params: t.Function['params'];
  /** what the hook returns, keyed by name when it returns an object literal or an array */
  returns: t.Expression | null;
  /** `fn`: the member is a function the hook declares (`useCallback`, an arrow, a method), so a component's `ref={…}` given it is a callback ref */
  returnShape: { kind: 'object' | 'array' | 'value'; members: { name: string; reactive: boolean; isRef: boolean; fn?: true; /** the same function at every render */ fixed?: true }[] };
  typeParams: t.TSTypeParameterDeclaration | null;
  returnType: t.TSType | null;
  /** markup it returned among its values, moved to the components that render it (see HookMarkup) */
  markupMembers?: HookMarkup[];
}

/** A source file, lowered: its components and hooks, and the module-level code left around them. */
export interface ModuleIR {
  file: string;
  /**
   * React's type declarations the project compiles with are 19 or later: `RefObject<T>` is `{ current: T }` there
   * (null only when T holds it); before 19 it is `{ readonly current: T | null }`. Unset when unknown.
   */
  reactTypes19?: boolean;
  components: ComponentIR[];
  hooks: HookIR[];
  /** top-level statements that are neither components nor hooks (imports excluded) */
  moduleBody: t.Statement[];
  imports: t.ImportDeclaration[];
  /** `export { X } from` and `export * from` statements */
  reexports: (t.ExportNamedDeclaration | t.ExportAllDeclaration)[];
  /** names exported from this file */
  exportedNames: Set<string>;
  defaultExport: string | null;
  diagnostics: Diagnostic[];
  /** local names bound to framer-motion's `motion` */
  motionNames: Set<string>;
  /** module-level element constants, render helpers and maps of elements, inlined where components render them */
  moduleJsx: ModuleJsx;
  /**
   * another name for a component of the file (`export const PrismSpillCard = PrismSpill`), by alias: the component's
   * file is that name too, as a component file exports nothing but its component
   */
  aliases: Map<string, string>;
  /**
   * Markup the module's data holds as values (`const TABS = [{ icon: <Layers size={14} /> }]`): the data holds each
   * one's name instead. Svelte declares each as a top-level snippet of the main component (the module script reads
   * it), Vue as a functional component (`() => h(Layers, { size: 14 })`). `moduleNames`: the module names it reads.
   */
  markupValues?: MarkupValue[];
  /**
   * Module functions kept as code whose call has no effect but its value (no writes, no calls but to others like it):
   * a template may read such a call more than once. Set by the pipeline (ir/markup-values pureModuleFunctions).
   */
  pureFunctions?: Set<string>;
  /**
   * Svelte: the module's render helpers kept as code (exported, or called by another helper) as top-level snippets of
   * the main component, exported from its module script, each with a predicate of the same arguments (`shows`, its
   * name) that says whether the helper renders anything, as the helper's own empty returns decide (ir/helper-snippets).
   */
  snippetHelpers?: { defs: FragmentDef[]; exported: Set<string>; shows: Map<string, { name: string; arity: number }> };
  /** Svelte: why a helper kept as code that builds markup is not such a snippet, by name (its module-jsx error says so) */
  snippetRefusals?: Map<string, string>;
  /** `createContext` declarations at module level */
  contexts: ContextDecl[];
  /**
   * compound components (`Object.assign(CardRoot, { Header })`, `Card.Header = Header`): root component → member →
   * part component; the declarations leave the module body and `<Card.Header>` is the part (see ir/compounds)
   */
  compounds?: Map<string, Map<string, string>>;
}

export interface ModuleJsx {
  constants: Map<string, t.Expression>;
  renderFns: Map<string, t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>;
  maps: Map<string, Map<string, t.Expression>>;
  /**
   * the maps that are arrays of elements (`const HAIR = [null, <path/>, <circle/>]`), keyed by position in `maps`, with
   * their length: `HAIR[i % HAIR.length]` picks one by its index
   */
  lists?: Map<string, number>;
  /** every module-level name, so inlined markup can import what it uses */
  moduleNames: Set<string>;
  /** module-level `const` names bound to an object literal (`const ICONS = { … }`): reading a key of one cannot throw */
  constObjects?: Set<string>;
  /**
   * components of the file whose whole markup calls a function they are given with their other props or children
   * (`function AsPart({ part, children }) { return <>{part(children)}</>; }`), by name: the prop holding the function
   * and the props it is called with, in order. An element of one is written as that call (see ir/lower appliedRenderProp).
   */
  applies?: Map<string, { fn: string; args: string[] }>;
}

/** One markup value of a module (see ModuleIR.markupValues). */
export interface MarkupValue {
  name: string;
  template: TNode;
  moduleNames: string[];
}

/** A hook's public shape, as seen by its callers in other files. */
/**
 * Markup a hook returned as one of its values (`input: <input type="hidden" … />`), moved out of the hook: `expr` is
 * the markup as written, reading the hook's values by their names; `reads` gives the key each of them is returned
 * under now (`committed` → `value`). A component writes it where it renders `{result.input}` (see lowering).
 */
export interface HookMarkup {
  /** the key it was returned under; for markup returned as the hook's whole value, HOOK_VALUE_MARKUP */
  member: string;
  expr: t.Expression;
  /** each value of the hook it reads, by its local name in the hook, and the key the hook now returns it under */
  reads: Map<string, string>;
  /** names of the hook's module it reads (constants, imports, components) */
  moduleReads?: string[];
  /** for an exported hook, how a file that renders the markup imports each of those names (none for React's Fragment) */
  imports?: HookMarkupImport[];
}

/** A name an exported hook's markup reads from its module, as another file imports it. */
export interface HookMarkupImport {
  local: string;
  /** the name it is exported under ('default', '*' for a namespace) */
  imported: string;
  /** a package, or an absolute file path without its extension (the hook's file, or a file it imports from) */
  source: string;
}

/** The member name a hook's markup has when the hook returns it as its whole value (`return <svg … />`). */
export const HOOK_VALUE_MARKUP = '';

export interface HookSignature {
  name: string;
  returnShape: HookIR['returnShape'];
  file: string;
  /** markup it returned, moved to where components render it */
  markup?: HookMarkup[];
  /** how it takes each parameter after ir/live-args */
  params?: import('./live-args.js').ParamMode[];
}
