import * as t from '@babel/types';
import { returnsOf } from '../../elements/shows.js';
import { bare, viewOf } from '../../elements/file.js';
import type { NativeContext, NativeConversion } from '../../plan.js';
import type { Look } from '../engine.js';
import { PASSES, type LookElement } from '../read/tree.js';

/**
 * Components that draw several elements, or at times none, where the output puts a box around each child: the cells of a
 * Grid, the items of a List with markers. React tells nobody what a component draws, so the Grid and the List draw such a
 * component in their own place (`inCells` in native-runtime/look-items.tsx). One that uses hooks has to be drawn by React,
 * and that is told.
 */
interface Use {
  ctx: NativeContext;
  use: LookElement;
  fn: t.Function;
  isGrid: boolean;
}

const uses = new WeakMap<NativeConversion, Use[]>();

/** Finds the components of a file that stand in a Grid or a List, while its classes are still there to be read. */
export function readCells(ctx: NativeContext, look: Look): void {
  const { conversion } = ctx;
  const list = uses.get(conversion) ?? [];
  uses.set(conversion, list);
  const view = viewOf(ctx);
  for (const use of look.file(ctx).elements) {
    const fn = use.source && use.tag === null ? look.componentOf(view, use.source) : null;
    if (!fn) continue;
    const boxes = look.boxesAround(use) ?? [];
    const isGrid = boxes.some((box) => box.tag !== null && look.isGrid(box));
    if (isGrid || boxes.some((box) => box.file?.ctx.elements.get(box.start)?.host?.name === 'List')) list.push({ ctx, use, fn, isGrid });
  }
}

/** How many elements something draws: none is 0, one is 1, and 2 is any number above. */
interface Drawn {
  least: number;
  most: number;
  /** nobody can say it from the code */
  isOpen: boolean;
  /** what it draws stands in something that only React can draw */
  isHeld: boolean;
}

const drawn = (least: number, most: number, isOpen = false, isHeld = false): Drawn => ({ least, most, isOpen, isHeld });
const ONE = drawn(1, 1);
const either = (a: Drawn, b: Drawn): Drawn => drawn(Math.min(a.least, b.least), Math.max(a.most, b.most), a.isOpen || b.isOpen, a.isHeld || b.isHeld);
const both = (list: readonly Drawn[]): Drawn => list.reduce((a, b) => drawn(Math.min(2, a.least + b.least), Math.min(2, a.most + b.most), a.isOpen || b.isOpen, a.isHeld || b.isHeld), drawn(0, 0));

class Counter {
  private readonly known = new Map<t.Function, Drawn>();

  constructor(private readonly conversion: NativeConversion, private readonly look: Look) {}

  of(fn: t.Function): Drawn {
    const known = this.known.get(fn);
    if (known) return known;
    // until it is known, one that draws itself draws one
    this.known.set(fn, ONE);
    const all = returnsOf(fn).map((value) => this.value(value));
    const count = all.length ? all.reduce(either) : ONE;
    this.known.set(fn, count);
    return count;
  }

  /** The component an element is, when it is one of the project. */
  behind(node: t.JSXElement): t.Function | null {
    for (const ctx of this.conversion.files.values()) {
      const element = this.look.element(ctx, node);
      if (element?.source) return element.tag === null ? this.look.componentOf(viewOf(ctx), element.source) : null;
    }
    return null;
  }

  private value(value: t.Expression): Drawn {
    const node = bare(value);
    if (t.isJSXElement(node)) return this.element(node);
    if (t.isJSXFragment(node)) return this.children(node.children);
    if (t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isIdentifier(node, { name: 'undefined' })) return drawn(0, 0);
    if (t.isConditionalExpression(node)) return either(this.value(node.consequent), this.value(node.alternate));
    if (t.isLogicalExpression(node)) return either(node.operator === '&&' ? drawn(0, 0) : this.value(node.left), this.value(node.right));
    if (t.isArrayExpression(node)) return both(node.elements.map((one) => (t.isExpression(one) ? this.value(one) : drawn(0, 2))));
    if (t.isCallExpression(node) && t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.property, { name: 'map' })) return drawn(0, 2);
    if (t.isStringLiteral(node) || t.isTemplateLiteral(node) || t.isNumericLiteral(node)) return ONE;
    return drawn(0, 2, true);
  }

  private children(children: t.JSXElement['children']): Drawn {
    return both(children.flatMap((one): Drawn[] => {
      if (t.isJSXText(one)) return one.value.trim() ? [ONE] : [];
      if (t.isJSXExpressionContainer(one)) return t.isJSXEmptyExpression(one.expression) ? [] : [this.value(one.expression)];
      return [t.isJSXSpreadChild(one) ? drawn(0, 2, true) : t.isJSXFragment(one) ? this.children(one.children) : this.element(one)];
    }));
  }

  private element(node: t.JSXElement): Drawn {
    const { name } = node.openingElement;
    const last = t.isJSXMemberExpression(name) ? name.property.name : t.isJSXIdentifier(name) ? name.name : '';
    if (last === 'Fragment') return this.children(node.children);
    if (PASSES.test(last)) return { ...this.children(node.children), isHeld: true };
    const fn = this.behind(node);
    return fn ? this.of(fn) : ONE;
  }
}

/** Says which components a Grid or a List draws itself, when every pass has written what it writes. */
export function writeCells(conversion: NativeConversion, look: Look): void {
  const counter = new Counter(conversion, look);
  const named = new Map<t.Function, { ctx: NativeContext; name: string } | null>();
  /** marks it with those it draws in its own place; false when React has to draw one of them */
  const mark = (fn: t.Function, seen: ReadonlySet<t.Function> = new Set()): boolean => {
    const { least, most, isHeld } = counter.of(fn);
    if (seen.has(fn) || (least === 1 && most === 1)) return true;
    if (isHeld) return false;
    let at = named.get(fn);
    if (at === undefined) named.set(fn, (at = usesHooks(fn) ? null : whereIs(fn, conversion)));
    return at !== null && inPlaceOf(fn).every((node) => {
      const inner = counter.behind(node);
      return !inner || mark(inner, new Set([...seen, fn]));
    });
  };
  for (const { ctx, use, fn, isGrid } of uses.get(conversion) ?? []) {
    const { least, most, isOpen } = counter.of(fn);
    if (mark(fn) || isOpen || !use.source || (most < 2 && !(isGrid && least === 0))) continue;
    const [what, box] = [most > 1 ? 'several elements' : 'nothing at times', isGrid ? 'cell' : 'item'];
    ctx.report('native-grid', 'warning', `<${use.source.name}> draws ${what} where it stands here, and a phone gives it one ${box}: React alone can draw a component with hooks, memo or a provider. ${most > 1 ? `Let it draw one element, or put its elements here themselves.` : `Ask here whether it is there: {isThere && <${use.source.name} />}.`}`, use.source.node);
  }
  for (const at of named.values()) if (at) at.ctx.ast.program.body.push(t.expressionStatement(t.callExpression(t.identifier(at.ctx.helper('look-items', 'inCells')), [t.identifier(at.name)])));
}

/** The elements a component draws at its top, through fragments, conditions and lists. */
function inPlaceOf(fn: t.Function): t.JSXElement[] {
  const found: t.JSXElement[] = [];
  const visit = (node: t.Node | null | undefined): void => {
    if (!node) return;
    if (t.isJSXElement(node) && !/(?:^|\.)Fragment$/.test(t.isJSXIdentifier(node.openingElement.name) ? node.openingElement.name.name : '')) return void found.push(node);
    for (const key of t.VISITOR_KEYS[node.type] ?? []) for (const one of [(node as unknown as Record<string, t.Node | t.Node[] | null>)[key]].flat()) visit(one);
  };
  for (const value of returnsOf(fn)) visit(value);
  return found;
}

function usesHooks(fn: t.Function): boolean {
  let does = false;
  t.traverseFast(fn.body, (node) => {
    if (!t.isCallExpression(node)) return;
    const name = t.isIdentifier(node.callee) ? node.callee.name : t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.property) ? node.callee.property.name : '';
    if (/^use(?:[A-Z]|$)/.test(name)) does = true;
  });
  return does || fn.async === true || fn.type === 'ClassMethod';
}

/** The name a file has for a component that is a plain function. */
function whereIs(fn: t.Function, conversion: NativeConversion): { ctx: NativeContext; name: string } | null {
  for (const ctx of conversion.files.values()) {
    for (const statement of ctx.ast.program.body) {
      const said = (t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)) && statement.declaration ? statement.declaration : statement;
      if (said === fn) return t.isFunctionDeclaration(said) && said.id ? { ctx, name: said.id.name } : null;
      if (!t.isVariableDeclaration(said)) continue;
      for (const { id, init } of said.declarations) if (init && bare(init) === fn && t.isIdentifier(id)) return { ctx, name: id.name };
    }
  }
  return null;
}
