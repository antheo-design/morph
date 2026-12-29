import * as t from '@babel/types';
import { inScope, markJsxValue, namesOf, NO_SCOPE, type Scope } from './scope.js';
import type { FormNode } from './types.js';
import { walkCode, walkNode, type CodeVisitor, type NameRole, type Place } from './walk.js';

/** A piece of code or a node of a view: the tools here work on both, and on views held by code. */
export type Piece = t.Node | FormNode;

const isNode = (piece: Piece): piece is FormNode => 'kind' in piece && !('type' in piece);

/** Walks either kind of piece with nothing in scope, so a name found in scope is one the piece declares itself. */
export function walkPiece<P extends Piece>(piece: P, visitor: CodeVisitor, scope: Scope = NO_SCOPE): P {
  if (!isNode(piece)) return walkCode(piece as t.Node, visitor, scope) as P;
  walkNode(piece, visitor, scope);
  return piece;
}

/** A deep copy that keeps every place in the source, and the markup inside code. */
export function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v: unknown) => copy(v)) as T;
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) out[key] = key === 'loc' ? v : copy(v);
  return out as T;
}

/** The names a piece reads or writes that it does not declare itself, in the order they first appear. */
export function freeNames(...pieces: Piece[]): Set<string> {
  const free = new Set<string>();
  for (const piece of pieces) {
    walkPiece(piece, {
      name(node, place) {
        if (place.role !== 'declare' && !inScope(place.scope, node.name)) free.add(node.name);
      },
    });
  }
  return free;
}

/** Every name written in a piece, declared or not: what a new name must stay clear of. */
export function allNames(...pieces: Piece[]): Set<string> {
  const names = new Set<string>();
  for (const piece of pieces) {
    walkPiece(piece, {
      name: (node) => void names.add(node.name),
      label: (name) => void names.add(name),
    });
  }
  return names;
}

/** `value`, or `value2`, `value3`, … when that is taken. */
export function freshName(base: string, taken: { has(name: string): boolean }): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}

/** Whether a piece assigns to a name it does not declare itself (`x = 1`, `x++`, `[x] = pair`). */
export function writesTo(piece: Piece, name: string): boolean {
  let written = false;
  walkPiece(piece, {
    name(node, place) {
      if (node.name === name && place.role === 'write' && !inScope(place.scope, name)) written = true;
    },
  });
  return written;
}

/** Gives a name another one wherever the piece reads or writes it from outside. An inner local called `to` steps aside. */
export function renameFree<P extends Piece>(piece: P, from: string, to: string): P {
  if (from === to) return piece;
  makeRoom(piece, from, [to]);
  return rewriteNames(piece, (name, scope, role) => (name === from && role !== 'declare' && !inScope(scope, from) ? to : null));
}

/** Gives every binding of `from` that the piece declares itself another name, with all its reads. */
export function renameInner<P extends Piece>(piece: P, from: string, to: string): P {
  return rewriteNames(piece, (name, scope) => (name === from && inScope(scope, from) ? to : null));
}

/**
 * Puts a value where the piece reads a name it does not declare. Inner locals that would catch a name of the value step
 * aside first. The name must not be written in the piece (writesTo).
 */
export function substitute<P extends Piece>(piece: P, name: string, value: t.Expression): P {
  makeRoom(piece, name, [...freeNames(value)]);
  return walkPiece(piece, {
    name(node, place) {
      if (node.name !== name || place.role !== 'read' || inScope(place.scope, name)) return;
      if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
      place.replace(copy(value));
    },
  });
}

/** Renames inner locals called one of `names` where the free name `at` is read below them. */
function makeRoom(piece: Piece, at: string, names: string[]): void {
  const caught = new Set<string>();
  walkPiece(piece, {
    name(node, place) {
      if (node.name !== at || place.role === 'declare' || inScope(place.scope, at)) return;
      for (const n of names) if (inScope(place.scope, n)) caught.add(n);
    },
  });
  for (const n of caught) renameInner(piece, n, freshName(n, new Set([...allNames(piece), ...names, at])));
}

/**
 * Gives names new ones, chosen by where they stand; null keeps a name. Every change is collected first and made after, so
 * scopes are worked out on the names as they were. `enter` sees every code node before the names in it, for a caller that has
 * to know which scope is which.
 */
export function rewriteNames<P extends Piece>(piece: P, next: (name: string, scope: Scope, role: NameRole) => string | null, enter?: (node: t.Node, place: Place) => void): P {
  const changes: (() => void)[] = [];
  const shorthands: t.ObjectProperty[] = [];
  walkPiece(piece, {
    enter(node, place) {
      enter?.(node, place);
      if (t.isObjectProperty(node) && node.shorthand) shorthands.push(node);
    },
    name(node, place) {
      const to = next(node.name, place.scope, place.role);
      if (to === null || to === node.name) return;
      changes.push(() => {
        node.name = to;
        if (t.isJSXIdentifier(node)) markJsxValue(node);
      });
    },
    label(name, scope, set) {
      const to = next(name, scope, 'declare');
      if (to !== null) changes.push(() => set(to));
    },
  });
  for (const change of changes) change();
  for (const p of shorthands) p.shorthand = t.isIdentifier(p.key) && namesOf(p.value)[0] === p.key.name;
  return piece;
}
