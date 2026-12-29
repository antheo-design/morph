import * as t from '@babel/types';
import { asWrite } from '../../../form/names.js';
import { namesOf } from '../../../form/scope.js';
import type { FormComponent, FormHook, FormSource, FormStep, NameKind } from '../../../form/types.js';
import { walkCode, walkComponent } from '../../../form/walk.js';
import { writtenCells } from '../steps.js';

export type Derived = Extract<FormStep, { kind: 'derived' }>;
export type FunctionStep = Extract<FormStep, { kind: 'function' }>;

/** What the names of a component stand for, asked while its live code is followed. Inside it a name means one thing (form/check.ts). */
export class Facts {
  readonly derived = new Map<string, Derived>();
  readonly functions = new Map<string, FunctionStep>();
  /** the cells some code writes: any other one keeps its first value */
  readonly written: ReadonlySet<string>;
  /** each name a hook gave back, with all the names of that call */
  readonly together = new Map<string, readonly string[]>();
  private readonly found = new Map<string, readonly string[]>();
  /** what a hook is given once and never again another one of */
  private readonly given = new Set<string>();

  /** cells that hold an element, set by its `ref` */
  private readonly pageObjects = new Set<string>();

  constructor(
    readonly of: FormComponent | FormHook,
    private readonly source: FormSource,
  ) {
    this.written = writtenCells(of);
    for (const s of of.steps) {
      if (s.kind === 'derived') this.derived.set(s.name, s);
      if (s.kind === 'function') this.functions.set(s.name, s);
      if (s.kind === 'hook') s.names.forEach((n) => this.together.set(n, s.names));
    }
    if ('view' in of) {
      walkComponent(of, {
        node: (n) => {
          if ((n.kind === 'element' || n.kind === 'component') && t.isArrowFunctionExpression(n.ref)) t.traverseFast(n.ref, (x) => void (asWrite(x) && this.pageObjects.add(asWrite(x)!.cell)));
        },
      });
    }
    if ('params' in of) {
      for (const p of of.params) {
        const target = t.isAssignmentPattern(p) ? p.left : p;
        const type = 'typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation) ? target.typeAnnotation.typeAnnotation : null;
        if (t.isTSFunctionType(type)) namesOf(target).forEach((n) => this.given.add(n));
      }
    }
  }

  kind(name: string): NameKind | undefined {
    return this.of.names.get(name);
  }

  /** Whether another render can have another value under this name, so code of an old render reads an old one. */
  changes(name: string): boolean {
    switch (this.kind(name)) {
      case 'cell':
        return this.written.has(name);
      case 'prop':
        return !this.given.has(name);
      case 'rest':
      case 'hook':
      case 'context':
        return true;
      case 'derived':
        return this.sources(name).length > 0;
      default:
        return false;
    }
  }

  /** The changing values a derived one is worked out from, through other derived ones and the functions it calls. */
  sources(name: string): readonly string[] {
    const known = this.found.get(name);
    if (known) return known;
    this.found.set(name, []);
    const step = this.derived.get(name);
    // a name out of a value taken apart is one of its own: what it comes from cannot be asked again for it alone
    const from = step ? (step.deps === 'mount' ? [] : this.readBy(step.value)) : [];
    const out = [...new Set(from.flatMap((n) => (this.kind(n) === 'derived' && this.derived.has(n) ? this.sources(n) : this.changes(n) ? [n] : [])))];
    this.found.set(name, step ? out : [name]);
    return this.found.get(name)!;
  }

  /**
   * How far into a value it is followed. Angular follows a signal as a whole. What an element or another object of the page has
   * inside is followed by nobody.
   */
  follows(name: string, path: readonly string[]): readonly string[] {
    return this.source === 'angular' || this.pageObjects.has(name) ? [] : path;
  }

  /** Whether a value is an element of the page, or has one in it. */
  holdsElement(value: t.Node): boolean {
    let found = false;
    walkCode(value, {
      enter: (n) => (t.isFunction(n) ? false : undefined),
      name: (n) => void ((this.kind(n.name) === 'element' || this.pageObjects.has(n.name)) && (found = true)),
    });
    return found;
  }

  /** The names of the component that some code reads, also through the functions it names. */
  readBy(code: t.Node, seen = new Set<string>()): string[] {
    const names: string[] = [];
    walkCode(code, {
      name: (n, place) => {
        const named = asWrite(place.parent)?.cell === n.name && (place.parent as t.CallExpression).arguments[0] === n;
        if (place.role !== 'read' || !this.kind(n.name) || named) return;
        const fn = this.functions.get(n.name);
        if (!fn) names.push(n.name);
        else if (!seen.has(n.name)) {
          seen.add(n.name);
          names.push(...this.readBy(fn.node, seen));
        }
      },
    });
    return [...new Set(names)];
  }
}
