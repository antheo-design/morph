import * as t from '@babel/types';
import { atOf } from '../../form/at.js';
import { copy, freeNames, freshName, substitute, walkPiece, type Piece } from '../../form/rename.js';
import { inScope } from '../../form/scope.js';
import type { At, FormNode, FormStep, NameKind, Unread } from '../../form/types.js';
import type { Account } from './account.js';
import type { Imports } from './imports.js';
import { TypeReader, type TypeNames } from './types.js';

export type AnyFunction = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;

/** What is known about the whole file while its components are read. */
export interface FileReading {
  file: string;
  imports: Imports;
  account: Account;
  /** contexts made in this file or, by their use, in another one */
  contexts: Set<string>;
  /** module functions that return markup, by name: read where a view calls them */
  helpers: Map<string, AnyFunction>;
  /** animated versions of a tag or component made in this file (`const MotionCard = motion.create(Card)`) */
  animated: Map<string, t.Expression>;
  /** React's own hooks that stay calls in the form (`useTransition`), which its imports have to name */
  reactHooks: Set<string>;
  /** every function of the module, by name */
  functions: ReadonlyMap<string, AnyFunction>;
  /** module names that hold something else later (steady.ts) */
  changing: ReadonlySet<string>;
  /** components of this file, by name */
  components: Set<string>;
  typeNames: TypeNames;
  /** the written or worked out type of a module constant */
  moduleTypes: Map<string, t.TSType | t.Expression>;
  unread: Unread[];
  trusted: Unread[];
}

/** Markup or a helper that is shown in place, and the step it would be. */
export interface Later {
  name: string;
  /** how many steps came before it */
  place: number;
  at: At;
  given: t.Expression | null;
  helper?: AnyFunction;
  deps?: t.Expression[] | 'mount';
}

/**
 * What is known while one component or hook is read. All its own names are distinct by now, and no name inside a nested
 * function hides one (props.ts), so a name means one thing everywhere below.
 */
export class Reading {
  readonly names = new Map<string, NameKind>();
  readonly steps: FormStep[] = [];
  /** setter name to the cell it writes */
  readonly setters = new Map<string, string>();
  /** constants that hold markup: shown where the view names them */
  readonly held = new Map<string, FormNode[]>();
  /** local functions that return markup: read where the view calls them */
  readonly helpers = new Map<string, AnyFunction>();
  /** functions the body declares, by name */
  readonly functions = new Map<string, AnyFunction>();
  /** held markup whose code calls something nothing is known of, so it may stand in one place only */
  readonly unsure = new Set<string>();
  /** held markup and helpers that were also needed as a value, so they stay as a step */
  readonly needed = new Set<string>();
  /** every name the component reads somewhere, as it is written */
  readonly namesRead = new Set<string>();
  /** where such a step goes, if it turns out to be needed */
  readonly later: Later[] = [];
  /** props given as markup, and those called with values for it */
  readonly markupProps = new Set<string>();
  /** every name written anywhere in the component, to keep new names clear of */
  readonly taken = new Set<string>();
  /** the written type of a name, or the expression it is worked out from */
  readonly types = new Map<string, t.TSType | t.Expression>();
  readonly kinds: TypeReader;
  /** what a parent's ref reaches, once something says so (FormComponent.forwards) */
  forwards: string | null = null;
  /** helpers being read right now */
  readonly inside = new Set<string>();
  /** whether a helper calls itself, straight or through another one */
  private readonly circles = new Map<AnyFunction, boolean>();

  constructor(readonly file: FileReading) {
    const asking = new Set<string>();
    this.kinds = new TypeReader(file.typeNames, (name) => {
      const known = this.types.get(name) ?? file.moduleTypes.get(name);
      if (!known || asking.has(name)) return null;
      if (t.isTSType(known)) return known;
      asking.add(name);
      try {
        return this.kinds.typeOf(known);
      } finally {
        asking.delete(name);
      }
    });
  }

  declare(name: string, kind: NameKind): void {
    this.names.set(name, kind);
    this.taken.add(name);
  }

  /** A new name for something the source left without one. */
  fresh(base: string): string {
    const name = freshName(base, this.taken);
    this.taken.add(name);
    return name;
  }

  at(node: t.Node) {
    return atOf(node, this.file.file);
  }

  took(...nodes: (t.Node | null | undefined)[]): void {
    this.file.account.took(...nodes);
  }

  /** The value of a name goes where the name was read, so the places that read it are accounted for by that. */
  putIn<P extends Piece>(piece: P, name: string, value: t.Expression): P {
    walkPiece(piece, { name: (n, place) => void (n.name === name && place.role === 'read' && !inScope(place.scope, name) && this.took(n)) });
    return substitute(piece, name, value);
  }

  unread(code: string, message: string, node: t.Node): void {
    this.file.unread.push({ code, message, at: this.at(node) });
  }

  trust(code: string, message: string, node: t.Node): void {
    const at = this.at(node);
    if (this.file.trusted.some((x) => x.code === code && x.at.line === at.line && x.at.column === at.column)) return;
    this.file.trusted.push({ code, message, at });
  }

  /** Markup or a helper that nothing reads is shown nowhere, so its step is the only place that can hold it. */
  keepUnread(name: string): void {
    if (!this.namesRead.has(name)) this.needed.add(name);
  }

  /** The helper a name stands for, here or in the module. One that calls itself has no end to read in place: it stays a function. */
  helper(name: string): AnyFunction | undefined {
    const fn = this.inside.has(name) ? undefined : this.anyHelper(name);
    return fn && !this.callsItself(name, fn) ? fn : undefined;
  }

  private anyHelper(name: string): AnyFunction | undefined {
    return this.helpers.get(name) ?? (this.taken.has(name) && this.names.has(name) ? undefined : this.file.helpers.get(name));
  }

  private callsItself(name: string, fn: AnyFunction): boolean {
    const known = this.circles.get(fn);
    if (known !== undefined) return known;
    const seen = new Set<string>();
    const reached = (from: AnyFunction): boolean =>
      [...freeNames(from as t.Node)].some((n) => {
        if (n === name) return true;
        if (seen.has(n)) return false;
        seen.add(n);
        const next = this.anyHelper(n);
        return next !== undefined && reached(next);
      });
    const circle = reached(fn);
    this.circles.set(fn, circle);
    return circle;
  }

  heldNodes(name: string): FormNode[] | undefined {
    const nodes = this.held.get(name);
    return nodes && copy(nodes);
  }
}
