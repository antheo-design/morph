import type { NameKind } from '../types.js';
import { freshName } from '../rename.js';
import type { Names, World } from './code.js';
import { codeKey } from '../same.js';
import { boxOf, type Cell, type Meaning } from './meaning.js';
import type { Shape } from './shapes.js';

/** The name a form can use for a name this reader made, which has dots so that no code can write it. */
export function bareName(name: string): string {
  return name.replace(/^this\.(?:\$refs\.)?/, '').replace(/\.(\w)/g, (_, c: string) => c.toUpperCase());
}

/**
 * What the names of one component or composable mean, and the names the form uses for them. A public name (a prop) is
 * never changed; anything else that would share it steps aside.
 */
export class Table implements Names {
  private readonly meanings = new Map<string, Meaning>();
  private readonly inTemplate = new Map<string, Meaning>();
  readonly taken = new Set<string>();
  readonly kinds = new Map<string, NameKind>();
  readonly shapes = new Map<string, Shape>();
  /** the places that hold state, by their names in the form */
  readonly cells = new Map<string, Cell>();
  /** the boxes elements are kept in, as code: `panel`, and `menu.trigger` for one in an object someone else gave */
  readonly boxes = new Set<string>();
  /** where state holds an element of the page: the cell and the members that lead to it; and boxes given from outside */
  private readonly elements = new Set<string>();
  /** the functions made to set a cell for others, by the cell */
  readonly setters = new Map<string, string>();
  /** the props, by the names they have in the Vue file */
  readonly members = new Map<string, Meaning>();

  constructor(
    /** names of the file: imports, functions and constants outside the component */
    outer: Iterable<string>,
    private readonly beyond: (name: string, world: World) => Meaning | null,
  ) {
    for (const name of outer) this.taken.add(name);
  }

  /** Takes a name for the form: the one written, or one beside it when that is used already. */
  claim(base: string, kind: NameKind, shape?: Shape): string {
    // `form.name` stands for the ref `name` in an object `form` (setup.ts), `this.name` for a member of an option (options.ts)
    const name = freshName(bareName(base), this.taken);
    this.fix(name, kind, shape);
    return name;
  }

  /** Takes exactly this name; for the public names, which come first. */
  fix(name: string, kind: NameKind, shape?: Shape): void {
    this.taken.add(name);
    this.kinds.set(name, kind);
    if (shape) this.shapes.set(name, shape);
  }

  /** What a name declared in the script means. In the template it comes before a prop of the same name, as in Vue. */
  mean(name: string, meaning: Meaning): void {
    this.meanings.set(name, meaning);
    this.inTemplate.delete(name);
    this.keep(meaning);
  }

  /** What a name means only in the template (a prop that no variable holds, `$attrs`). */
  meanInTemplate(name: string, meaning: Meaning): void {
    this.inTemplate.set(name, meaning);
  }

  private keep(m: Meaning): void {
    if (m.is === 'ref' && m.cell.element !== undefined) this.elements.add([m.cell.name, ...(m.path ?? [])].join('.'));
    if (m.is === 'object') m.members.forEach((x) => this.keep(x));
    else if (m.is === 'ref' && m.cell.kind === 'element') this.boxes.add(codeKey(boxOf(m.cell)));
    // a read only view of a cell does not make the cell read only
    if ((m.is === 'ref' || m.is === 'place') && !m.cell.within && !this.cells.has(m.cell.name)) this.cells.set(m.cell.name, m.cell);
  }

  /** A box somebody else gave (`{ current }`): like an element, what is changed in it is told to nobody. */
  takeBox(name: string): void {
    this.elements.add(name);
  }

  /** Whether a place in a cell is an element of the page or a box given from outside, or inside one. */
  isInElement(cell: string, path: readonly unknown[]): boolean {
    return [...path, null].some((_, i) => this.elements.has([cell, ...path.slice(0, i)].join('.')));
  }

  has(name: string): boolean {
    return this.meanings.has(name);
  }

  meaning(name: string, world: World): Meaning | null {
    const own = (world === 'template' ? this.inTemplate.get(name) : undefined) ?? this.meanings.get(name);
    if (!own) return this.beyond(name, world);
    // a template reads a ref held at the top level by its bare name
    return world === 'template' && own.is === 'ref' ? { is: 'place', cell: own.cell, path: own.path ?? [] } : own;
  }

  cellOf(name: string): Cell | null {
    const m = this.meanings.get(name);
    return m?.is === 'ref' || m?.is === 'place' ? m.cell : null;
  }
}
