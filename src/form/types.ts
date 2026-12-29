import type * as t from '@babel/types';

/**
 * The neutral form of a component file: what it does, written the same way whichever framework it was written in.
 *
 * One reader per framework fills it (src/readers/<framework>): React, React Native, Vue, Svelte, Angular. Two things are
 * built on it:
 * - Proof (src/proof) reads a React file and a converted file with two different readers and matches them part by part.
 *   Its React reader shares no code with the compiler's own lowering (src/ir/lower), so a mistake there cannot hide itself.
 * - Any (src/writers/react) prints a form back as ordinary React, which the compiler then takes to every target.
 *
 * Code inside the form is Babel nodes in one neutral vocabulary, so equal behaviour is equal code:
 * - Every name a component declares is unique in it and is read as a plain identifier: `count`, never `count.value`
 *   (Vue), `count()` (Angular, Solid) or `props.count`. A reader renames an inner local that shadows one, or a target's
 *   own name for it (`countRef`), back to the name of the thing it holds. `FormComponent.names` says what each one is.
 * - Writing a state cell is the call `$write(cell, value)`. A write computed from the latest value (React's
 *   `setCount((c) => c + 1)`, Vue's `count.value += 1`) is `$write(count, $latest(count) + 1)`.
 * - A plain read of a cell means what `FormUnit.reads` says: in React it is the value of the render the code belongs to,
 *   in Vue, Svelte and Angular the value at that moment. The two agree until a write, an await or an unknown call that
 *   may write comes between; Proof must show that none does, and says so where one can.
 * - An element ref or a value ref is read and written through `.current` in every framework.
 * - Calling a function prop or emitting an event is a call of the prop: `onChange?.(next)`.
 * - Attributes have their HTML names (`class`, `for`, `tabindex`, `aria-checked`), events their DOM names (`click`).
 * - Markup held by code (a table of icons, a helper that returns an element) is `$markup(…)`: a call that carries the
 *   nodes themselves (names.ts), so JSX, a render function or a snippet inside an expression is the same thing. A reader
 *   puts markup in the view itself wherever it can be followed there; `$markup` is what is left.
 *
 * Optional fields (`deps`, `given`, `after`, `locals`, `trusted`) say something only when they are present. A reader
 * that finds the thing they describe must fill them; one that never meets it leaves them out.
 */

/** A place in a source file. Lines count from 1, columns from 0. */
export interface At {
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export type FormSource = 'react' | 'react-native' | 'vue' | 'svelte' | 'angular';

/** Something a reader found and could not put into the form. Nothing that depends on it can be proved or printed. */
export interface Unread {
  /** a stable code (`vue-custom-directive`, `svelte-legacy-reactive`) */
  code: string;
  /** one plain sentence: what it is and why it was not read */
  message: string;
  at: At;
}

export interface FormUnit {
  file: string;
  source: FormSource;
  /** whether a plain read of a cell inside a handler or effect is the render's value or the value at that moment */
  reads: 'snapshot' | 'live';
  /** imports the component's code still needs; the framework's own (`ref`, `useState`, `computed`) are left out */
  imports: FormImport[];
  /** module level code that is neither a component, a hook nor a type: constants, helpers, tables */
  module: t.Statement[];
  /** interfaces and type aliases */
  types: t.Statement[];
  contexts: FormContext[];
  components: FormComponent[];
  hooks: FormHook[];
  /** style sheets written in the file (a `<style>` block, `styles` in Angular) */
  styles: { css: string; scoped: boolean; at: At }[];
  unread: Unread[];
  /** what the reader took on trust: true of ordinary code, but nothing in the files shows it. Proof lists these as outside. */
  trusted?: Unread[];
}

export interface FormImport {
  /** a package, or a path as written */
  from: string;
  /** the name it is exported under: 'default', '*' for a namespace, '' for an import for effect only */
  imported: string;
  local: string;
  typeOnly: boolean;
}

export interface FormContext {
  name: string;
  exported: boolean;
  type: t.TSType | null;
  fallback: t.Expression | null;
  at: At;
}

export type NameKind =
  | 'prop'
  /** the object that gathers the props nobody named (`...rest`, `$attrs`) */
  | 'rest'
  | 'cell'
  | 'derived'
  /** an element ref */
  | 'element'
  /** a value ref: a box that is written without showing anything new */
  | 'box'
  | 'function'
  | 'id'
  | 'context'
  /** what a hook or composable gave back, or a member taken from it */
  | 'hook';

/** What the setup code of a component or hook does, in order. */
export type FormStep =
  /**
   * `lazy`: the first value is computed by a function run once (`useState(() => …)`).
   * `wraps`: reading it gives a proxy of the object put in, not the object itself (`ref`, `$state`), so `===` with that
   * object is false. Left out where it gives what was put in (React, `shallowRef`, `$state.raw`, a signal).
   */
  | { kind: 'cell'; name: string; init: t.Expression | null; lazy: boolean; type: t.TSType | null; wraps?: true; at: At }
  /** a state changed by actions; `reduce(state, action)` */
  | { kind: 'reducer'; name: string; dispatch: string; reduce: t.Expression; init: t.Expression; at: At }
  /**
   * `deps`: what a memo is told to follow, as written ('mount' for an empty list); between changes of these the value is
   * the old one, whatever else it reads. Left out when the framework follows what the value reads.
   * `given`: this is reached only when the condition holds (it stands after an early return), and may throw when it does not.
   */
  | { kind: 'derived'; name: string; value: t.Expression; memo: boolean; type: t.TSType | null; deps?: t.Expression[] | 'mount'; given?: t.Expression; at: At }
  /** `names` read out of one value (`const { a, b } = split(x)`) */
  | { kind: 'taken'; pattern: t.LVal; names: string[]; value: t.Expression; given?: t.Expression; at: At }
  | { kind: 'element'; name: string; type: t.TSType | null; at: At }
  | { kind: 'box'; name: string; init: t.Expression | null; type: t.TSType | null; at: At }
  /** `deps`: the function is kept, with the values it was made with, until one of these changes (`useCallback`) */
  | { kind: 'function'; name: string; node: t.FunctionExpression | t.ArrowFunctionExpression; deps?: t.Expression[] | 'mount'; at: At }
  /**
   * `when`: before the browser paints, after it, or while rendering. `before-update` is Vue's plain `watch`: once while the
   * component is set up, before anything of it is on the page, and then after each change of `deps` but before the page
   * shows it, so element refs still show the page as it was. `deps`: what makes it run again; 'mount' for once,
   * 'every' for after every render, 'tracked' when the framework follows what the body reads. The body may return its
   * cleanup, as React's does; a framework's own form (`onCleanup`, `onScopeDispose`) is read into that return.
   */
  | { kind: 'effect'; when: 'before-paint' | 'after-paint' | 'render' | 'before-update'; deps: t.Expression[] | 'mount' | 'every' | 'tracked'; body: t.BlockStatement; given?: t.Expression; at: At }
  | { kind: 'id'; name: string; at: At }
  | { kind: 'context'; name: string; context: string; at: At }
  /** what every component inside this one finds in the context; `given` as in `derived` */
  | { kind: 'provide'; context: string; value: t.Expression; given?: t.Expression; at: At }
  | { kind: 'hook'; names: string[]; pattern: t.LVal | null; call: t.CallExpression; at: At }
  /** what a parent reaches through a ref */
  | { kind: 'expose'; members: t.ObjectExpression; deps?: t.Expression[] | 'mount'; at: At }
  /** plain code that runs once per instance and declares nothing the view reads */
  | { kind: 'run'; statements: t.Statement[]; at: At };

export interface FormProp {
  /**
   * The public name in React's spelling (`onCheckedChange`, `className`, `children`). Code reads the prop by `propLocal(name)`
   * (names.ts), which is the same name wherever JavaScript allows it. A parent's ref that code uses as a value is a prop
   * called `ref`, as in React 19.
   */
  name: string;
  type: t.TSType | null;
  optional: boolean;
  fallback: t.Expression | null;
  /**
   * given as markup (`children`, a slot, a snippet, projected content); `args` for one that is called with values. The
   * type is there when it also allows a text (`Snippet | string`): a slot that is `called` then shows the markup, and
   * one that is not shows the text.
   */
  markup: boolean;
  /** code asks a parent whether it gave any, which says it by a yes or no of its own (Angular's `hasChildren`) */
  asked?: true;
  args?: string[];
  /** an output of Angular or an event of Vue: a parent listens to it, and which function listens is nothing the component can see */
  listener?: true;
  at: At;
}

export interface FormComponent {
  name: string;
  exported: boolean;
  isDefault: boolean;
  /** `true`: the default export is the only way to it, and no other file finds it by its name */
  defaultOnly?: true;
  /** the name other files import it by, when that is not `name` */
  exportedAs?: string;
  /** the type written for all props together (`ButtonProps`), kept for printing */
  propsType?: t.TSType | null;
  props: FormProp[];
  /** the name of the gathered rest props, when there is one, and the element whose attributes they extend */
  rest: string | null;
  attributesOf: string | null;
  /**
   * what a caller gives beyond the declared props lands on the root of the view by itself (Vue, unless `inheritAttrs` is
   * off). React has no such rule: there, a prop nobody takes is dropped.
   */
  fallthrough?: true;
  typeParams: t.TSTypeParameterDeclaration | null;
  /** the element or handle a parent's ref reaches: an element or box name, or 'expose' */
  forwards: string | null;
  /** the type written for what that ref holds (`forwardRef<HTMLInputElement, Props>`) */
  refType?: t.TSType;
  steps: FormStep[];
  names: Map<string, NameKind>;
  view: FormNode;
  at: At;
}

export interface FormHook {
  name: string;
  exported: boolean;
  exportedAs?: string;
  /** `<T>`, and the type it is written to give back; left out when the source has none */
  typeParams?: t.TSTypeParameterDeclaration;
  returnType?: t.TSType;
  params: t.Function['params'];
  steps: FormStep[];
  names: Map<string, NameKind>;
  returns: t.Expression | null;
  at: At;
}

export interface FormAttr {
  /** the HTML name; for a component, the prop's React name; '...' for a spread */
  name: string;
  /** `true` for a bare attribute (`disabled`) */
  value: t.Expression | true;
  /** for a spread: the names of React that are given under another name, each with that one (`checked` as `modelValue`) */
  renamed?: Readonly<Record<string, string>>;
  at: At;
}

export interface FormEvent {
  /** the DOM name (`click`, `keydown`, `pointermove`); for a component, the prop's React name (`onValueChange`) */
  name: string;
  handler: t.Expression;
  capture: boolean;
  passive: boolean;
  /** what the framework's own modifiers do (`@click.stop.prevent`), in the order they run */
  first: ('stop' | 'prevent' | 'self' | 'once')[];
  /** how many of the element's `attrs` are written before it: a spread after it can replace it, one before it cannot */
  after?: number;
  at: At;
}

/** One animation library element's props, under the names Framer Motion gives them, whichever binding wrote them. */
export interface FormMotion {
  /** `after` as in FormEvent */
  props: { name: string; value: t.Expression; after?: number; at: At }[];
}

export type FormNode =
  | {
      kind: 'element';
      tag: string;
      attrs: FormAttr[];
      events: FormEvent[];
      ref: t.Expression | null;
      motion: FormMotion | null;
      children: FormNode[];
      at: At;
    }
  | {
      kind: 'component';
      /** the name it is written by (`Button`, `Dialog.Root`), or the expression that picks it */
      name: string;
      picks: t.Expression | null;
      props: FormAttr[];
      events: FormEvent[];
      ref: t.Expression | null;
      /** when an animation library wraps the component (`motion.create(Card)`): what it is given, kept from `props` */
      motion?: FormMotion | null;
      /**
       * Markup given to it, by prop name; `children` for its content; `args` for one called with values. `called`: it is
       * given as a function that takes nothing, which in React is not the same as the markup itself. `after` as in
       * FormEvent, left out for the content between the tags, which nothing can replace.
       */
      slots: { name: string; args: string[]; called?: true; after?: number; children: FormNode[] }[];
      at: At;
    }
  /** text exactly as the page shows it, after the framework's own whitespace rule */
  | { kind: 'text'; value: string; at: At }
  /** a value shown as text, or markup held as a value */
  | { kind: 'value'; expr: t.Expression; at: At }
  /**
   * What two branches have in the same place stays as it is, with its state, when the other branch is shown. A framework
   * that builds a branch anew has a `keyed` there, around each element or component this could be seen on.
   */
  | { kind: 'when'; branches: { test: t.Expression | null; children: FormNode[] }[]; at: At }
  | { kind: 'each'; list: t.Expression; item: t.LVal | null; index: string | null; key: t.Expression | null; locals: t.VariableDeclaration[]; children: FormNode[]; at: At }
  /** the component's own markup prop shown here; `called`: it is a function, and is called with nothing */
  | { kind: 'slot'; name: string; args: t.Expression[]; called?: true; fallback: FormNode[]; at: At }
  /** `locals`: constants worked out where the nodes stand (a helper's body, `{@const}`, `@let`), in scope for `children` */
  | { kind: 'group'; locals?: t.VariableDeclaration[]; children: FormNode[]; at: At }
  /** remounted whenever the key changes */
  | { kind: 'keyed'; key: t.Expression; children: FormNode[]; at: At }
  /** children keep playing their exit before they leave (AnimatePresence and its counterparts) */
  | { kind: 'presence'; attrs: FormAttr[]; children: FormNode[]; at: At }
  | { kind: 'portal'; to: t.Expression | null; children: FormNode[]; at: At }
  /** an element's inner HTML */
  | { kind: 'html'; value: t.Expression; at: At };

/** What a reader is given and gives back. `files` holds the text of every file of the conversion, by path. */
export interface ReaderInput {
  file: string;
  code: string;
  files: ReadonlyMap<string, string>;
}
export type FormReader = (input: ReaderInput) => FormUnit;
