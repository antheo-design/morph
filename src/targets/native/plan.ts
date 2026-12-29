import type * as t from '@babel/types';
import type { Diagnostic, EmittedFile } from '../../types.js';
import type { ModuleIR } from '../../ir/model.js';
import type { TypeOracle } from '../../ir/oracle.js';
import type { Project } from '../../analyzer/deps.js';

/**
 * React Native output is the React source itself, changed by a plan. State, effects, hooks, memo, context and exports stay
 * as the author wrote them, because React Native is React; what changes is what an element is, how it looks, how it moves,
 * how events reach it and which module an import comes from.
 *
 * Each pass (passes.ts) first analyses the untouched source and records what it decided here, keyed by the offset of the
 * JSX element's opening tag; then, in the same order, each pass applies its part to the tree. Nothing is decided while
 * applying, so passes built by different people can read each other's decisions but never undo each other's edits.
 */

/** Where converted code will run. The capability table (machine/) is keyed by it. */
export interface NativeMachine {
  /** Expo SDK and what it pins */
  sdk: 58 | 59;
  reactNative: '0.88' | '0.89';
  /** Expo Go holds a fixed set of native modules; a custom build can hold any */
  build: 'expo-go' | 'custom';
  /** React Native's release level; `canary` turns on features that are off by default */
  level: 'stable' | 'canary';
  /** the lowest Android API level the app runs on */
  androidApi: number;
  os: readonly ('ios' | 'android')[];
}

/** How a thing is done on the phone, best first. Every element ends in exactly one. */
export type NativeForm = 'native' | 'reanimated' | 'skia' | 'module' | 'web-view';

export interface ElementPlan {
  /** offset of the opening tag in the source, which is this plan's key */
  start: number;
  /** the web tag or component name as written (`div`, `motion.span`, `Dialog.Root`) */
  source: string;
  /** the component it becomes, as an import of the output, and how it is done */
  host: { name: string; from: string; form: NativeForm; /** for a part of a library: what its helper calls it (`Thumb`), whatever the source does */ part?: string } | null;
  /** a part of a library that only holds what is inside it: there is no element for a style to reach */
  isNoElement?: boolean;
  /** it holds text itself: text inside it needs no wrapper */
  isText: boolean;
  /** what its classes and style ask for that a style alone does not do (look pass) */
  look: ElementLook | null;
  /** an `<svg>` whose size its style and its attributes say together, or only in part */
  isSizedByStyle?: boolean;
  /** animation (motion pass) */
  motion: MotionPlan | null;
  /** attributes the elements pass replaces, by React name; null removes one */
  attrs: Map<string, t.Expression | null>;
  /** handlers of Reanimated that something inside the element is given, for what it hears of that on the web */
  told?: Set<string>;
  /** parents the passes put around it, outermost first (a mask, a clip, a blur target, a portal host) */
  wraps: WrapPlan[];
  /** those as they are written, the outermost first */
  around?: t.JSXElement[];
  /** the boxes that `::before` and `::after` are, once the look pass has written them */
  parts?: Map<string, t.JSXElement>;
  /** `position: fixed`: it stands over the app, wherever it is in the tree */
  isOver?: boolean;
  /** siblings painted under or over its content (a Skia skin, a `::before`) */
  layers: LayerPlan[];
  /** a box in the middle of a sentence: it stands in the line, on its baseline */
  inSentence: boolean;
  /** the way it scrolls: its host is a ScrollView, or one stands in it around its children (the look pass puts it there) */
  scroll: 'x' | 'y' | 'both' | null;
  /**
   * How its children stand. `items`: each is an item of its own (a flex or grid box). `line`: all are boxes that stand in
   * a line and wrap, as inline boxes do on the web. `blocks`: one under the other.
   */
  children: 'items' | 'line' | 'blocks' | null;
  /** for a `line`: white space stood between its boxes, which shows as a space of the font (about a quarter of its size) */
  spaced: boolean;
  /** the `hidden` attribute, and for text and a `<br>` also its style: always, or while the expression holds */
  hidden: t.Expression | true | null;
  /** elements the elements pass made inside it, which take the text style it hands down (filled while it applies) */
  runs: TextRun[];
}

/** An element made for what stood in a box without an element of its own. */
export interface TextRun {
  /**
   * `text`: a Text around text. `content`: a Content helper, for children that may be text. `line`: a row of inline boxes.
   * `scope`: a TextScope around what is in the box, for the words of components in it (made by the look pass).
   */
  kind: 'text' | 'content' | 'line' | 'scope';
  element: t.JSXElement;
}

/**
 * Something code asks of an element's node that a phone's node does not have: a write (`ref.current.style.height = …`), a
 * scroll (`scrollIntoView()`), a question about the document (`closest('button')`), a handler (`addEventListener`), an
 * animation (`animate()`), or anything else a browser's element has.
 */
export interface NodeWrite {
  /** the expression that asks: an assignment, a call, or the member that is read */
  node: t.Node;
  /** the plan of the element whose ref it is, when the ref belongs to one element of this file */
  element: ElementPlan | null;
  what: 'style' | 'class' | 'attribute' | 'content' | 'scroll' | 'query' | 'listener' | 'animation' | 'other';
  /** the style property, class, attribute, event or method; null when it is computed */
  name: string | null;
  /** the pass that made it something else; the elements pass reports the writes nobody took */
  takenBy: string | null;
  /** why nobody could take it, where a pass knows more than that */
  why?: string;
  /** it means nothing on a phone, as a cursor does, so nothing is lost with it */
  isIdle?: boolean;
}

export interface WrapPlan {
  by: string;
  name: string;
  from: string;
  props: Map<string, t.Expression>;
}

export interface LayerPlan {
  by: string;
  place: 'under' | 'over';
  element: t.JSXElement;
}

/** What moves of a `::before` or an `::after`, and what is told of it. */
export interface PartMoves extends Pick<ElementLook, 'changes' | 'animations'> {
  attrs: Map<string, t.Expression | null>;
}

/**
 * What the look pass leaves to others. The styles themselves are no part of the plan: the look pass writes them, and
 * what another pass takes from this list it leaves out of them.
 */
export interface ElementLook {
  /** properties with a `transition` whose value changes while the component is on screen */
  changes: LookChange[];
  /** `@keyframes` that run on it */
  animations: LookAnimation[];
  /** what no style of React Native paints */
  paints: LookPaint[];
  /** the states of a library's part that these ask for, each by the name its style is given it by */
  states?: Map<string, string>;
  /** what of these the `::before` and the `::after` of it do, each a box of its own */
  parts?: Map<string, PartMoves>;
}

/**
 * A time in seconds, or code for one that is only known when the app runs: it gives milliseconds (`i * 150` of
 * `${i * 150}ms`), or, when it `isText`, what CSS reads (`'0.3s'`).
 */
export type Span = number | { code: t.Expression; isText: boolean };

/** An easing as CSS writes it: `ease-in-out`, `cubic-bezier(…)`, `linear(…)` or `steps(…)`; or code that gives such a text. */
export type Ease = string | { code: t.Expression };

/** How long a change takes, how late it begins, and its CSS easing. */
export interface LookTiming {
  seconds: Span;
  delay: Span;
  ease: Ease;
}

/**
 * A timing that depends on something itself, as `dragging ? 'none' : 'transform 300ms'` does: null where the change is
 * there at once. `key` is the same for every change that asks the same.
 */
export type TimingChoice = { timing: LookTiming | null } | { key: string; test: () => t.Expression; yes: TimingChoice; no: TimingChoice };

/**
 * A style property that moves to its new value on the web. The pass that animates it sets `takenBy` while analysing: then
 * the look pass leaves the property out of `style`. What nobody takes is written in the style and changes at once.
 */
export interface LookChange extends LookTiming {
  /** the React Native style property, in its shortest form (`borderColor` for four sides that agree), `transform` as one */
  property: string;
  /** whose style it is: the element's own, or that of the words in it (the `text` and `content` of its runs) */
  of: 'box' | 'words';
  /**
   * What it changes with: a state of the component or of the element, a prop, or a prop that picks one of several looks
   * (`variant`, `size`), which hardly ever changes while it is on screen.
   */
  by: 'state' | 'prop' | 'choice';
  /** its value now, as code for the element's place: `open ? 1 : 0` */
  value: () => t.Expression;
  /** its value while a finger is on the element (`active:scale-95`); null when that changes nothing */
  pressed: (() => t.Expression) | null;
  /**
   * For a `transform` that some state does not say: the same steps doing nothing (`[{ rotate: '0deg' }]`). CSS takes
   * `none` for that, and without it nobody can tell which way half a turn goes.
   */
  rest: t.Expression | null;
  /** its timings, when they differ with the state it goes to; `seconds`, `delay` and `ease` are the first that moves */
  choices: TimingChoice | null;
  /** it is there at once for people who ask for less motion (`motion-reduce:transition-none`) */
  still: boolean;
  /** for one that is `still`: whether people ask for less motion, as code for the element's place */
  isStill: (() => t.Expression) | null;
  /** the classes it is written with, for messages */
  written: string;
  takenBy: string | null;
  /**
   * What takes it moves whatever the style says, as Reanimated's `transitionProperty` does: the look pass goes on writing
   * the property where it stands among the others, so that what comes later still wins over it.
   */
  stays: boolean;
}

export interface LookAnimation {
  name: string;
  /** the style at each point, from 0 to 1, as React Native properties */
  steps: { at: number; style: ReadonlyMap<string, t.Expression>; ease: string | null }[];
  seconds: Span;
  delay: Span;
  ease: Ease;
  times: number | 'infinite';
  direction: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  fill: 'none' | 'forwards' | 'backwards' | 'both';
  /** when it runs; null for always */
  while: (() => t.Expression) | null;
  /** when it stands where it is (`animation-play-state: paused`); nothing for never */
  paused?: (() => t.Expression) | null;
  /** the name of `@keyframes` that a `<style>` has only when the app runs, and what the variables they ask for are here; it has no steps */
  named?: { name: t.Expression; variables: readonly (readonly [name: string, value: t.Expression])[] };
  written: string;
  takenBy: string | null;
}

export interface LookPaint {
  /** the CSS property: `backdrop-filter`, `background-image`, `background-clip`, `mask-image`, `clip-path`, `filter` */
  property: string;
  /** its value, every variable put in and colours as they are written */
  css: string;
  /** what to paint, in colours and sizes a phone knows; null when that cannot be read */
  paint: Paint | null;
  /** `before` and `after` for the parts of an element, else empty */
  part: string;
  /** whether that part is a box of its own, and not words beside others */
  isBox?: boolean;
  /** when it shows; null for always */
  while: (() => t.Expression) | null;
  written: string;
  takenBy: string | null;
}

export type Paint =
  /** what is behind the element, blurred by so many points */
  | { kind: 'frost'; blur: number | t.Expression }
  /** words cut out of a gradient, or an element faded by one, as React Native writes gradients; as code for one that is only known when the app runs */
  | { kind: 'cut' | 'fade'; gradient: string | t.Expression }
  /** words cut out of pictures, or of gradients no style of a phone draws */
  | { kind: 'cut'; gradient: null; layers: Extract<Paint, { kind: 'layers' }> }
  /** `@keyframes` that move the sides an element is cut at (`inset()`): the box it is seen through moves by them */
  | { kind: 'wipe'; run: LookAnimation }
  /** a mask that leaves the edge of a box and nothing inside it, as thick as its padding */
  | { kind: 'ring' }
  /** a mask of pictures, tiles or several layers: each list of it as CSS has it, as code */
  | { kind: 'mask'; image: t.Expression; size?: t.Expression; position?: t.Expression; repeat?: t.Expression; all?: true; /** some layer of it is drawn with Skia */ sketched?: true }
  /** a `conic-gradient()`; its middle and its stops as shares */
  | { kind: 'sweep'; from: number; at: readonly [number, number]; colors: string[]; positions: number[] }
  /** gradients no style of a phone draws, or that lie among such: each part of a `background` as CSS has it, as code */
  | { kind: 'layers'; image: t.Expression; size?: t.Expression; position?: t.Expression; repeat?: t.Expression; origin?: t.Expression; clip?: t.Expression; /** how they mix with what is under them, and the colour under all of them */ blend?: t.Expression; color?: t.Expression; /** `@keyframes` that change the gradients (`PaintRun` of native-runtime/skin-run) */ run?: t.Expression }
  /** the part of the element that is seen, in points and shares; as code for one that is only known when the app runs */
  | { kind: 'clip'; shape: string | t.Expression }
  /** each line of its words has a background, a border and a padding of its own (`box-decoration-break: clone`) */
  | { kind: 'lines' }
  /** a line around the letters of a text, half in them and half outside; `under`: the letters are filled over it */
  | { kind: 'outline'; width: number | t.Expression; color: string | t.Expression; under?: true }
  /** an empty box with blurred edges, and its background when that is a gradient */
  | { kind: 'glow'; blur: number; gradient: { to: number | readonly [number, number]; colors: string[]; positions: number[] } | null }
  /** a `filter` that a style draws on Android only, and which sides of its box are as long as what is in it, and which of those may be made longer by what is around it; what it does is in the style */
  | { kind: 'filter'; fits?: 'height' | 'width' | 'both'; fills?: 'height' | 'width' | 'both'; /** code writes to the style of the element */ tells?: true };

/** What starts a track. */
export type MotionTrigger = 'mount' | 'change' | 'hover' | 'press' | 'focus' | 'in-view' | 'exit' | 'drag' | 'scroll' | 'loop' | 'layout';

export type MotionTiming =
  /** Motion's own spring and inertia maths, ported (native-runtime/motion-*.ts), never Reanimated's withSpring or withDecay */
  | { kind: 'spring'; options: t.Expression | null }
  | { kind: 'inertia'; options: t.Expression | null }
  | { kind: 'tween'; seconds: t.Expression; ease: t.Expression | null }
  | { kind: 'instant' };

export interface MotionTrack {
  property: string;
  from: t.Expression | null;
  to: t.Expression;
  on: MotionTrigger;
  timing: MotionTiming;
  delay: t.Expression | null;
  repeat: { count: t.Expression; mode: 'loop' | 'reverse' | 'mirror' } | null;
}

/** An element's animation, from Framer props, CSS transitions and `@keyframes` alike. */
export interface MotionPlan {
  from: ('framer' | 'transition' | 'keyframes')[];
  tracks: MotionTrack[];
  /** the element is in a loop, so its hooks live in a small component of its own */
  ownComponent: boolean;
  presence: { mode: 'sync' | 'wait' | 'popLayout' } | null;
  layout: { id: t.Expression | null; kind: 'size' | 'position' | 'both' } | null;
  drag: { axis: 'x' | 'y' | 'both'; options: Map<string, t.Expression> } | null;
}

/** What a pass can see and use while it works on one file. */
export interface NativeContext {
  conversion: NativeConversion;
  project: Project;
  machine: NativeMachine;
  /** the source file, absolute, and relative to the project */
  file: string;
  rel: string;
  /** where the output goes, relative to the output folder */
  out: string;
  code: string;
  /** the parsed source; passes change it only in `apply` */
  ast: t.File;
  /** the lowered module: bindings, which props hold markup, hook results. Read only. */
  ir: ModuleIR;
  oracle: TypeOracle;
  elements: Map<number, ElementPlan>;
  /** writes to nodes through refs, found by the elements pass for the look, browser and motion passes to take over */
  writes: NodeWrite[];
  /** the plan of an element, made on first use */
  plan: (element: t.JSXElement) => ElementPlan;
  report: (code: string, severity: Diagnostic['severity'], message: string, node?: t.Node | null) => void;
  /**
   * Asks for a name from a package or an output file and gives the local name to write, free of clashes with the source.
   * `name` is 'default' for a default import and '*' for a namespace. The import itself is written once, at the end.
   */
  use: (from: string, name: string, options?: { as?: string; type?: boolean }) => string;
  /** the same for a helper of the output (native-runtime/<piece>): the file is added to the output with what it needs */
  helper: (piece: string, name: string, options?: { as?: string; type?: boolean }) => string;
  /** The module path of a helper, for an import of the source that becomes one of it (`imports`); the helper is then part of the output. */
  helperPath: (piece: string) => string;
  /**
   * What an import of the source becomes, by the path or package as written: another module, or null when every use of it
   * was replaced. Local files and `@/` aliases need no entry. Imports nothing uses after the passes are left out anyway.
   */
  imports: Map<string, string | null>;
  /** the names of what a part of a library says of itself once it is there: null until then */
  told: Set<string>;
  /** the names of what tells an element where it stands and what is in it, once it is on the screen */
  placed: Set<string>;
  prelude: {
    /** statements for module level, after the imports */
    module: t.Statement[];
    /** statements for the top of a component or hook, by the offset of its function */
    component: Map<number, t.Statement[]>;
  };
}

/** What the passes share across the files of one conversion. */
export interface NativeConversion {
  project: Project;
  machine: NativeMachine;
  /** every code file, by absolute path, dependencies first */
  files: Map<string, NativeContext>;
  /** every style sheet the files import, dependencies first */
  css: { file: string; rel: string; code: string }[];
  /** the style a package ships for what it draws, which every sheet of the project comes after */
  packageRules: Set<string>;
  /** rules the source has no sheet for: the classes `next/font` makes (fonts.ts) */
  rules: string[];
  /** npm packages the output needs, by name, with the range Expo's SDK pins; filled from the imports that are written */
  packages: Map<string, string>;
  /** adds a file of its own to the output */
  write: (file: EmittedFile) => void;
  /** gives a helper other contents in this output, when something asks for it: `text-page` holds the project's own page */
  replaceHelper: (piece: string, code: string) => void;
  /** whether a helper is part of the output so far */
  hasHelper: (piece: string) => boolean;
}

/**
 * One concern of the conversion. The driver (emit.ts) runs, for all passes in order: `begin`; then `analyse` on every file;
 * then `apply` on every file; then `finish`. So while a pass applies, everything every pass decided is already known.
 */
export interface NativePass {
  name: string;
  begin?: (conversion: NativeConversion) => void | Promise<void>;
  /** decide: read the source, write the plan; the tree must not change */
  analyse?: (ctx: NativeContext) => void | Promise<void>;
  /** apply this pass's part of the plan to the tree */
  apply?: (ctx: NativeContext) => void;
  finish?: (conversion: NativeConversion) => void;
}
