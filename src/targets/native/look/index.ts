import type * as t from '@babel/types';
import type { NativeContext, NativeConversion, NativePass } from '../plan.js';
import { hearContainers } from './write/containers.js';
import { viewOf } from '../elements/file.js';
import { hasPartStates, isPartState } from './cascade/match.js';
import { lookOf, settleHanded, startLook, type Look } from './engine.js';
import { Moves } from './moves.js';
import { reportLosses, reportStill } from './report.js';
import { Applier } from './write/apply.js';
import { Asking, type OwnStates } from './write/asking.js';
import { readCells } from './write/cells.js';
import { depthsOf, type Depths } from './write/compose.js';
import { Decider, type Decision } from './write/decide.js';
import { FreeStyles } from './write/free.js';
import { keepAsked, keepHeld, keepInsides, keepMarks, readGroups, writeGroups, writeHeld } from './write/groups.js';
import { writePage } from './write/page.js';
import { Shapes } from './write/shapes.js';
import { StyleBook } from './write/sheet.js';
import { tidy } from './write/tidy.js';
import { writeSnaps } from './write/snap.js';
import { writeSticky } from './write/sticky.js';
import { writeSpares, writeZooms } from './write/zoom.js';
import { writeScenes } from './write/scene.js';
import { writeTables } from './write/table.js';
import { VarScopes } from './write/vars.js';
import { whenever } from './write/when.js';
import type { LookElement } from './read/tree.js';
import { leavesOf, vary, World, type Settle } from './world.js';

interface Work {
  decisions: Decision[];
  book: StyleBook;
  asking: Asking;
  free: FreeStyles;
  moves: Moves;
  shapes: Shapes;
  settle: (element: LookElement) => Settle;
}

const works = new WeakMap<NativeContext, Work>();
const taken = new WeakMap<NativeConversion, Depths>();

/** Every style a component has on the web, as native style worked out while compiling. */
export const lookPass: NativePass = {
  name: 'look',
  async begin(conversion) {
    await startLook(conversion);
  },
  analyse(ctx) {
    settleHanded(ctx.conversion);
    const look = lookOf(ctx.conversion);
    const file = look.file(ctx);
    look.marks.read();
    const book = new StyleBook(ctx);
    const classes = look.classes;
    const asking = new Asking(ctx, file, book, (element) => statesOf(ctx, element), () => classes.hook(ctx));
    const settle = (element: LookElement): Settle => decider.settle(element, hasPartStates(element) ? 'style' : 'inside');
    const moves = new Moves(look, asking, book, settle);
    const shapes = new Shapes(ctx, look, asking, book, moves, settle);
    const decider: Decider = new Decider(ctx, viewOf(ctx), look, asking, classes, book, moves, shapes);
    const decisions = file.elements.flatMap((element) => decider.decide(element) ?? []);
    for (const element of file.elements) if (element.source && (element.tag === 'br' || ctx.elements.get(element.start)?.isText)) ctx.plan(element.source.node).hidden = hiddenWhen(look, asking, book, element, decider.settle(element, 'inside'));
    reportLosses(ctx, look, file, decider);
    const free = new FreeStyles(ctx, viewOf(ctx), look, asking, book);
    free.analyse(decisions);
    readGroups(ctx, file);
    readCells(ctx, look);
    works.set(ctx, { decisions, book, asking, free, moves, shapes, settle });
  },
  apply(ctx) {
    const work = works.get(ctx);
    if (!work) return;
    const { decisions, book, asking, free, moves } = work;
    reportStill(ctx, lookOf(ctx.conversion).file(ctx), moves);
    const depths = depthsIn(ctx.conversion);
    free.apply(depths);
    new Applier(ctx, book, asking, depths, (element) => lookOf(ctx.conversion).legendOf(element)).apply(decisions, lookOf(ctx.conversion).file(ctx));
  },
  finish(conversion) {
    const look = lookOf(conversion);
    writePage(conversion, look);
    const scopes = new Map([...conversion.files.values()].flatMap((ctx): [NativeContext, VarScopes][] => {
      const work = works.get(ctx);
      return work ? [[ctx, new VarScopes(ctx, look, look.file(ctx), work.asking, work.book)]] : [];
    }));
    // what is asked of elements around a component has to be known before any of them is written
    for (const ctx of conversion.files.values()) works.get(ctx)?.shapes.write();
    // what one element hands down may ask for what another has to
    for (let asked = -1; asked !== look.fromAround.asked.size; ) {
      asked = look.fromAround.asked.size;
      for (const one of scopes.values()) one.settle();
    }
    for (const ctx of conversion.files.values()) {
      const work = works.get(ctx);
      if (!work) continue;
      keepAsked(ctx, work.asking);
      keepMarks(ctx, look, work.asking, work.book, work.settle);
      keepInsides(ctx, look, work.asking, work.book, work.settle);
      keepHeld(ctx, look, work.asking, work.book, work.settle);
      // passes after this one asked for values too, so the hooks and the style sheets are written last
      work.free.finish();
      work.asking.finish();
      work.book.finish();
      const contain = hearContainers(ctx, look, work.asking, work.settle);
      writeGroups(ctx);
      writeHeld(ctx, work.asking);
      work.asking.writeHeres();
      scopes.get(ctx)?.write();
      contain();
      work.asking.writeHelds();
      tidy(ctx);
      writeTables(ctx);
      writeZooms(ctx);
      writeSpares(ctx);
      writeSticky(ctx);
      writeSnaps(ctx);
      writeScenes(ctx);
    }
    // the hooks above are what asks for the table of classes
    look.classes.finish();
  },
};

/**
 * How the elements that are given a style write their own sides. React Native lets `paddingVertical` win over `padding`
 * wherever both stand, so a style that is handed to such an element has to name its sides as closely.
 */
function depthsIn(conversion: NativeConversion): Depths {
  const known = taken.get(conversion);
  if (known) return known;
  const depths = new Map<string, number>();
  for (const ctx of conversion.files.values()) {
    for (const { own } of works.get(ctx)?.decisions ?? []) for (const w of own) if (w.kind === 'style' && w.then.some((one) => one.kind === 'style')) depthsOf(w.parts, depths);
  }
  taken.set(conversion, depths);
  return depths;
}

/** When a line break or some words are not there: `<br className="hidden sm:inline"/>` breaks no line on a narrow screen. */
function hiddenWhen(look: Look, asking: Asking, book: StyleBook, element: LookElement, settle: Settle): t.Expression | true | null {
  const tree = vary((world) => look.read(element, world).word('display') === 'none', (a, b) => a === b, World.open.settledBy(settle));
  if (!leavesOf(tree).some(Boolean)) return null;
  return whenever(book, asking.site(element, 'inside'), tree, (gone) => gone) ?? true;
}

const PRESSED: OwnStates = new Set(['pressed']);
const CHOICE: OwnStates = new Set(['checked', 'indeterminate', 'pressed']);
const FOCUSED: OwnStates = new Set(['focused']);

/** The states a host gives to a `style` that is a function. */
function statesOf(ctx: NativeContext, element: LookElement): OwnStates | null {
  const host = ctx.elements.get(element.start)?.host;
  if (hasPartStates(element)) return { has: isPartState };
  if (/^(?:Pressable|Button|Anchor)$/.test(host?.name ?? '')) return PRESSED;
  if (host?.name === 'TextField') return FOCUSED;
  return host?.name === 'Checkbox' || host?.name === 'Radio' ? CHOICE : null;
}
