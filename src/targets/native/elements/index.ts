import * as t from '@babel/types';
import type { NativeContext, NativePass } from '../plan.js';
import { lookOf, startLook } from '../look/engine.js';
import { applyElements, decideChildren } from './apply.js';
import { textOfAttribute, viewOf, type FileView, type SourceElement } from './file.js';
import { spellOut } from './spelled.js';
import { placeCanvases } from './canvases.js';
import { takeDrags } from './drags.js';
import { reportCreated } from './dynamic.js';
import { takeHands } from './hand.js';
import { takeListeners } from './heard.js';
import { placeHands } from './hand-place.js';
import { decideHosts, type Host } from './hosts.js';
import { applyKin, findKin } from './kin.js';
import { applyQuestions, takeQuestions } from './known.js';
import { svgSpreads, translateSpreads } from './icons.js';
import { measureLines } from './lines.js';
import { nestedPresses } from './nested.js';
import { applyPlays, takePlays } from './plays.js';
import { findWrites } from './refs.js';
import { applyGeometry, applyShapes, takeShapes } from './shapes.js';
import { findMouseReads, settleReads, settleWrites } from './settle.js';
import { shownIn } from './shows.js';
import { isSvgPart, SVG_TAGS } from './svg.js';
import { stylesAtRun } from './style-at-run.js';
import { tagRule } from './tags.js';
import { applyTypes } from './types.js';
import { namesInAttributes, removeUnused } from './unused.js';
import { applyWords, takeWords } from './words.js';

export { hostName, rootRuns } from './apply.js';

const inAttributes = new WeakMap<NativeContext, ReturnType<typeof namesInAttributes>>();
const decided = new WeakMap<NativeContext, { hosts: ReadonlyMap<t.Node, Host>; spreads: readonly t.JSXSpreadAttribute[] }>();

/** What each web element is on the phone: hosts, text, attributes, accessibility, forms, events, types. */
export const elementsPass: NativePass = {
  name: 'elements',
  async begin(conversion) {
    // what code writes to an element stands in its style before anything reads it
    for (const ctx of conversion.files.values()) spellOut(viewOf(ctx));
    placeCanvases(conversion);
    takeListeners(conversion);
    takeHands(conversion);
    // whether words are part of a sentence hangs on what code does to them, also where another file shows them
    for (const ctx of conversion.files.values()) findWrites(viewOf(ctx));
    // what a box is depends on what its styles say
    await startLook(conversion);
  },
  analyse(ctx) {
    const view = viewOf(ctx);
    const shown = shownIn(view);
    takeWords(view);
    takeShapes(view);
    takeQuestions(view);
    takePlays(view);
    takeDrags(view);
    // read before any pass changes the tree: what a child shows is asked again while applying
    t.traverseFast(ctx.ast, (node) => {
      if (t.isJSXFragment(node)) shown.children(node, view.program.scope);
    });
    for (const element of view.elements) shown.children(element.node, element.scope);
    nestedPresses(ctx.conversion);
    reportCreated(view);
    const hosts = decideHosts(view);
    decided.set(ctx, { hosts, spreads: svgSpreads(view) });
    decideChildren(ctx, hosts);
    for (const element of view.elements) reportTag(view, element);
    reportHeadings(view);
  },
  apply(ctx) {
    const found = decided.get(ctx);
    if (!found) return;
    lookOf(ctx.conversion).findItems();
    const view = viewOf(ctx);
    const names = namesInAttributes(view);
    findMouseReads(view);
    findKin(view);
    applyWords(view);
    applyShapes(view);
    applyGeometry(view);
    applyQuestions(view);
    applyPlays(view);
    settleWrites(view, names);
    settleReads(view);
    applyElements(ctx, found.hosts);
    translateSpreads(view, found.spreads);
    applyTypes(view);
    removeUnused(view, names, 'functions');
    inAttributes.set(ctx, names);
  },
};

/** Last of all: every style and every scope of variables is written by now, so what hangs on a hand is known. */
export const handsPass: NativePass = {
  name: 'hands',
  finish(conversion) {
    applyKin(conversion);
    for (const ctx of conversion.files.values()) {
      measureLines(ctx);
      placeHands(ctx);
      const names = inAttributes.get(ctx);
      if (names) removeUnused(viewOf(ctx), names, 'all');
    }
  },
};

/** A phone's screen readers know headings but not their levels, which matters once a file has more than one. */
function reportHeadings(view: FileView): void {
  const headings = view.elements.filter((e) => /^h[1-6]$/.test(e.tag ?? ''));
  const deeper = headings.find((e) => e.tag !== headings[0]?.tag);
  if (deeper) view.ctx.report('native-heading', 'info', `Headings are read out without their level: <${headings[0]?.tag}> and <${deeper.tag}> sound the same on a phone.`, deeper.node);
}

/** Tags a phone has nothing for. */
function reportTag(view: FileView, element: SourceElement): void {
  const { tag, node } = element;
  if (tag === null || SVG_TAGS.has(tag) || isSvgPart(view, element)) return;
  const rule = tagRule(tag);
  if (tag === 'style' && stylesAtRun(view.ctx).get(node)?.isAll) return;
  if (!rule) view.ctx.report('native-element', 'error', `<${tag}> is a custom element, which only a browser runs: what is inside it shows, the element itself does nothing. Use a React component in its place.`, node);
  else if (rule.kind === 'none') view.ctx.report('native-element', 'error', `<${tag}> does not show on a phone: ${rule.why}.`, node);
  else if (rule.kind === 'nothing' && (tag === 'style' || tag === 'script')) {
    view.ctx.report('native-element', 'warning', tag === 'style' ? 'The rules of this <style> are put together when the app runs, or are there only at times, so they style nothing on a phone: put them in a style sheet the file imports.' : 'A <script> element does not run on a phone: call its code from the component.', node);
  } else if (tag === 'datalist') view.ctx.report('native-element', 'warning', 'The suggestions of a <datalist> do not show: a phone\'s keyboard makes its own.', node);
  else if (tag === 'col' && view.parentOf(element)?.tag !== 'colgroup') view.ctx.report('native-table', 'warning', 'What this <col> says about its column is left out: put it in a <colgroup>.', node);
  else if (tag === 'input' && textOfAttribute(node, 'type') === 'image') view.ctx.report('native-element', 'warning', 'The picture of this button does not show: only its alt text does.', node);
}
