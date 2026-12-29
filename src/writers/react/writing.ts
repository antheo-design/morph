import * as t from '@babel/types';
import { allNames, freshName, type Piece } from '../../form/rename.js';
import { declaredIn, namesOf } from '../../form/scope.js';
import { moduleScope, walkComponent } from '../../form/walk.js';
import type { At, FormComponent, FormHook, FormUnit, NameKind, Unread } from '../../form/types.js';
import { propLocal } from '../../form/names.js';
import { KindReader } from './kinds.js';

const MOTION = /^(framer-motion|motion)(\/|$)/;

/** What the whole file needs while its parts are written: names it imports, and what it could not say in React. */
export class FileWriting {
  /** every name of the module, so a new one stays clear of it */
  readonly taken: Set<string>;
  readonly refused: Unread[] = [];
  /** imports the written code needs beyond the form's own: package, exported name, local name */
  readonly added: { from: string; imported: string; local: string; typeOnly: boolean }[] = [];
  /** `motion.create(Card)` constants, by the code of what they animate */
  readonly animated = new Map<string, { local: string; of: t.Expression }>();
  /** where this file gets `motion` from: the package it already uses for something else */
  readonly motionFrom: string;
  /** the file has types: everything but a React file in plain JavaScript is written with them */
  readonly typed: boolean;

  constructor(
    readonly unit: FormUnit,
    /** functions of the writer's own that go to the end of the file */
    readonly helpers: readonly t.Statement[] = [],
    motionFrom?: string,
  ) {
    this.taken = new Set([...moduleScope(unit).names, ...declaredIn(helpers), ...unit.imports.map((i) => i.local), ...typeNames(unit)]);
    this.motionFrom = motionFrom ?? unit.imports.find((i) => MOTION.test(i.from) && !i.typeOnly)?.from ?? 'framer-motion';
    this.typed = unit.source !== 'react' || !/\.(jsx?|mjs)$/.test(unit.file);
  }

  /** The local name of something from a package, which is imported when nothing in the file imports it yet. */
  use(from: string, imported: string, typeOnly = false): string {
    const own = this.unit.imports.find((i) => i.from === from && i.imported === imported && (typeOnly || !i.typeOnly));
    if (own) return own.local;
    const known = this.added.find((i) => i.from === from && i.imported === imported);
    if (known) {
      known.typeOnly &&= typeOnly;
      return known.local;
    }
    // the same thing imported as a type gives its name up to the value
    const local = this.unit.imports.some((i) => i.from === from && i.imported === imported && i.local === imported) ? imported : freshName(imported, this.taken);
    this.taken.add(local);
    this.added.push({ from, imported, local, typeOnly });
    return local;
  }

  /** A new name for the module, clear of every name in it. */
  fresh(base: string): string {
    const name = freshName(base, this.taken);
    this.taken.add(name);
    return name;
  }

  react(name: string): string {
    return this.use('react', name);
  }

  reactType(name: string): t.TSEntityName {
    return t.identifier(this.use('react', name, true));
  }

  motion(name: 'motion' | 'AnimatePresence'): string {
    const found = this.unit.imports.find((i) => MOTION.test(i.from) && i.imported === name && !i.typeOnly);
    return found?.local ?? this.use(this.motionFrom, name);
  }

  /** Whether the source had `test && <b/>` where the reader noted that it trusts the test to be no 0. */
  wasAnd(test: t.Expression): boolean {
    const at = test.loc?.start;
    return !!at && !!this.unit.trusted?.some((n) => n.code === 'react-markup-number' && n.at.line === at.line && n.at.column === at.column);
  }

  refuse(code: string, message: string, at: At): void {
    if (!this.refused.some((r) => r.code === code && r.at.line === at.line && r.at.column === at.column)) this.refused.push({ code, message, at });
  }

  /** A type of the file by its name, when it is an alias or an interface. */
  type(name: string): t.TSType | null {
    for (const s of this.unit.types) {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isTSTypeAliasDeclaration(d) && d.id.name === name) return d.typeAnnotation;
      if (t.isTSInterfaceDeclaration(d) && d.id.name === name) return t.tsTypeLiteral(d.body.body);
    }
    return null;
  }
}

function typeNames(unit: FormUnit): string[] {
  return unit.types.flatMap((s) => {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    return t.isTSTypeAliasDeclaration(d) || t.isTSInterfaceDeclaration(d) ? [d.id.name] : [];
  });
}

/** What is known while one component or hook is written. Inside it a name means one thing (form/check.ts). */
export class Writing {
  readonly kinds: KindReader;
  /** names the code gets where the form has another one: `checked2` beside a prop `checked` */
  readonly shown = new Map<string, string>();
  readonly taken: Set<string>;
  private readonly setters = new Map<string, string>();

  constructor(
    readonly file: FileWriting,
    readonly of: FormComponent | FormHook,
    /** the cells that code of it writes: one nobody writes has no setter */
    readonly written: ReadonlySet<string>,
    pieces: readonly Piece[],
  ) {
    this.taken = new Set([...file.taken, ...of.names.keys(), ...allNames(...pieces)]);
    const types = typesOf(of);
    this.kinds = new KindReader(
      (name) => types.get(name) ?? null,
      (name) => file.type(name),
    );
  }

  get names(): ReadonlyMap<string, NameKind> {
    return this.of.names;
  }

  fresh(base: string): string {
    const name = freshName(base, this.taken);
    this.taken.add(name);
    return name;
  }

  /** A name for a parameter around some code: clear of what the code names and of everything outside, not of other functions. */
  inner(base: string, ...around: readonly Piece[]): string {
    return freshName(base, new Set([...this.file.taken, ...this.names.keys(), ...this.shown.values(), ...allNames(...around)]));
  }

  /** The name the written code uses for a name of the component. */
  local(name: string): string {
    return this.shown.get(name) ?? name;
  }

  /** `count` is set by `setCount`. */
  setter(cell: string): string {
    let name = this.setters.get(cell);
    if (!name) {
      const shown = this.local(cell);
      name = this.fresh(`set${shown.charAt(0).toUpperCase()}${shown.slice(1)}`);
      this.setters.set(cell, name);
    }
    return name;
  }
}

/** The written type of each name of a component, or the expression its value comes from. */
function typesOf(of: FormComponent | FormHook): Map<string, { type: t.TSType | t.Expression; optional: boolean }> {
  const out = new Map<string, { type: t.TSType | t.Expression; optional: boolean }>();
  if ('props' in of) for (const p of of.props) if (p.type && !p.markup) out.set(propLocal(p.name), { type: p.type, optional: p.optional && !p.fallback });
  if ('params' in of) {
    for (const p of of.params) {
      const target = t.isAssignmentPattern(p) ? p.left : p;
      const type = 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : null;
      if (t.isIdentifier(target) && type) out.set(target.name, { type, optional: target.optional === true });
    }
  }
  for (const s of of.steps) {
    // a state that starts as nothing says nothing about what comes later
    if (s.kind === 'cell' && (s.type || (s.init && !t.isNullLiteral(s.init) && namesOf(s.init)[0] !== 'undefined'))) out.set(s.name, { type: s.type ?? s.init!, optional: s.type !== null && s.init === null });
    if (s.kind === 'derived') out.set(s.name, { type: s.type ?? s.value, optional: false });
    if (s.kind === 'id') out.set(s.name, { type: t.tsStringKeyword(), optional: false });
  }
  if ('view' in of) {
    walkComponent(of, {
      node(n) {
        for (const d of (n.kind === 'each' || n.kind === 'group' ? n.locals : undefined) ?? []) for (const x of d.declarations) if (t.isIdentifier(x.id) && x.init) out.set(x.id.name, { type: x.init, optional: false });
      },
    });
  }
  return out;
}
