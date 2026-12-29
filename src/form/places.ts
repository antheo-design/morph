import * as t from '@babel/types';
import { atOf } from './at.js';
import type { At, FormComponent, FormHook, FormNode, FormStep, FormUnit } from './types.js';
import { walkCode, walkNode } from './walk.js';

/**
 * Where the parts of a form stood in their source, as one list in a fixed order, so a form can be kept as text without them
 * and get them back. Every `at` has an entry, and so have the statements of the module, its types, every ref on an
 * element and every key, which have no `at` of their own. The code of a part is moved to where the part begins; inside a piece of code
 * the lines are those of its text, so a place in there is close to the one in the source and not always the same.
 */
export function placesOf(part: FormUnit | FormComponent | FormHook, file: string): string {
  const out: string[] = [];
  eachPlace(part, (spot) => void out.push(textOf(spot.get(file))));
  return out.join(' ');
}

/** Puts a list back. Gives what is wrong with it, or null; nothing is changed when something is. */
export function putPlaces(part: FormUnit | FormComponent | FormHook, list: string, file: string): string | null {
  const places = list === '' ? [] : list.split(' ').map((text) => placeFrom(text, file));
  const bad = places.indexOf(null);
  if (bad >= 0) return `the place ${JSON.stringify(list.split(' ')[bad]!.slice(0, 40))} is not written line:column-line:column`;
  const spots: Spot[] = [];
  eachPlace(part, (spot) => void spots.push(spot));
  if (spots.length !== places.length) return `there are ${places.length} places for ${spots.length} parts`;
  spots.forEach((spot, i) => spot.put(places[i]!));
  return null;
}

interface Spot {
  get(file: string): At;
  put(at: At): void;
}

const textOf = (at: At): string => `${at.line}:${at.column}-${at.endLine}:${at.endColumn}`;

function placeFrom(text: string, file: string): At | null {
  const found = /^(\d{1,7}):(\d{1,7})-(\d{1,7}):(\d{1,7})$/.exec(text);
  if (!found) return null;
  const [line, column, endLine, endColumn] = found.slice(1).map(Number) as [number, number, number, number];
  return { file, line, column, endLine, endColumn };
}

/**
 * The order: of a file its types, module statements, contexts, style sheets and notes; of a component or hook itself, its
 * props, its steps, then its view. Markup that code holds follows the part whose code it is. A node of a view comes before
 * its key, attributes, animation props, events and ref, and those before what is in it.
 */
function eachPlace(part: FormUnit | FormComponent | FormHook, visit: (spot: Spot) => void): void {
  const inMarkup = { node: (n: FormNode): void => nodePlaces(n, visit) };
  const piece = (holder: { at: At }, codes: readonly (t.Node | null | undefined)[]): void => {
    visit(held(holder, codes));
    for (const c of codes) if (c) walkCode(c, inMarkup);
  };
  const steps = (list: readonly FormStep[]): void => list.forEach((s) => piece(s, codeOf(s)));
  if ('components' in part) {
    for (const s of [...part.types, ...part.module]) {
      visit(standing(s));
      walkCode(s, inMarkup);
    }
    for (const c of part.contexts) piece(c, [c.type, c.fallback]);
    for (const s of [...part.styles, ...(part.trusted ?? [])]) visit(held(s, []));
  } else if ('view' in part) {
    piece(part, [part.propsType, part.typeParams, part.refType]);
    for (const p of part.props) piece(p, [p.type, p.fallback]);
    steps(part.steps);
    walkNode(part.view, inMarkup);
  } else {
    piece(part, [...part.params, part.typeParams, part.returnType, part.returns]);
    steps(part.steps);
  }
}

function nodePlaces(n: FormNode, visit: (spot: Spot) => void): void {
  visit(held(n, ownCode(n)));
  if ((n.kind === 'each' || n.kind === 'keyed') && n.key) keyPlaces(n.key, visit);
  const attrs = n.kind === 'element' || n.kind === 'presence' ? n.attrs : n.kind === 'component' ? n.props : [];
  for (const a of attrs) visit(held(a, [a.value === true ? null : a.value]));
  if (n.kind !== 'element' && n.kind !== 'component') return;
  for (const p of n.motion?.props ?? []) visit(held(p, [p.value]));
  for (const e of n.events) visit(held(e, [e.handler]));
  if (n.ref) visit(standing(n.ref));
}

/**
 * A key is written on what a row shows, some way into the row. Rows of two kinds have a key on each, which the form has as one
 * choice between them, so each side of a choice has a place too.
 */
function keyPlaces(key: t.Expression, visit: (spot: Spot) => void): void {
  visit(standing(key));
  if (!t.isConditionalExpression(key)) return;
  keyPlaces(key.consequent, visit);
  keyPlaces(key.alternate, visit);
}

/** The code a node has beside that of its attributes and of what is in it. */
function ownCode(n: FormNode): (t.Node | null)[] {
  switch (n.kind) {
    case 'component':
      return [n.picks];
    case 'value':
      return [n.expr];
    case 'when':
      return n.branches.map((b) => b.test);
    case 'each':
      return [n.list, n.item, ...n.locals];
    case 'slot':
      return n.args;
    case 'group':
      return n.locals ?? [];
    case 'portal':
      return [n.to];
    case 'html':
      return [n.value];
    default:
      return [];
  }
}

function codeOf(step: FormStep): t.Node[] {
  return Object.values(step)
    .flat()
    .filter((v): v is t.Node => !!v && typeof v === 'object' && 'type' in v);
}

/** Something with an `at`, and the code that moves with it. */
function held(holder: { at: At }, codes: readonly (t.Node | null | undefined)[]): Spot {
  return {
    get: () => holder.at,
    put(at) {
      holder.at = at;
      for (const c of codes) if (c) moveTo(c, at);
    },
  };
}

/** Code that stands for itself: its place is its own, from the first comment above it. */
function standing(code: t.Node): Spot {
  return {
    get(file) {
      const at = atOf(code, file);
      const first = code.leadingComments?.[0]?.loc?.start;
      return first && first.line <= at.line ? { ...at, line: first.line, column: first.column } : at;
    },
    put(at) {
      moveTo(code, at);
      if (code.loc) code.loc = { ...code.loc, end: { ...code.loc.end, line: at.endLine, column: at.endColumn } };
    },
  };
}

/** Moves a piece of code as a whole, so that it begins at a place. Its offsets are gone: they were those of its own text. */
function moveTo(code: t.Node, at: At): void {
  const from = (code.leadingComments?.[0] ?? code).loc?.start;
  if (!from) return;
  const { line, column } = from;
  type Position = t.SourceLocation['start'];
  const moved = (p: Position): Position => ({ ...p, line: p.line - line + at.line, column: p.line === line ? p.column - column + at.column : p.column });
  const place = (loc: t.SourceLocation): t.SourceLocation => ({ ...loc, filename: at.file, start: moved(loc.start), end: moved(loc.end) });
  // a comment hangs on two nodes, and Babel lets some nodes share a place
  const comments = new Set<t.Comment>();
  t.traverseFast(code, (n) => {
    if (n.loc) n.loc = place(n.loc);
    delete n.start;
    delete n.end;
    for (const c of [...(n.leadingComments ?? []), ...(n.innerComments ?? []), ...(n.trailingComments ?? [])]) comments.add(c);
  });
  for (const c of comments) if (c.loc) c.loc = place(c.loc);
}
