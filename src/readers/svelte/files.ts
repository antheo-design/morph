import type * as t from '@babel/types';
import { parse as parseSvelte, type AST } from 'svelte/compiler';
import { parseSource } from '../../analyzer/parse.js';
import { ProjectFiles } from '../../form/live/files.js';
import { asFunction, withoutClasses } from './classes.js';
import type { Code } from './nodes.js';

/** The files of one conversion, with the scripts of the `.svelte` files among them. */
export class Files extends ProjectFiles {
  protected readonly componentEnd = '.svelte';
  private readonly roots = new Map<string, AST.Root | null>();

  protected scripts(file: string, code: string): { outside: t.Statement[]; setup: t.Statement[] | null } {
    const root = this.root(file);
    const statements = (script: AST.Script | null | undefined): t.Statement[] | null => {
      if (!script) return null;
      const { start, end } = script.content as unknown as Code;
      return parseSource(code.slice(start, end), `${file}.${this.isTyped(file) ? 'ts' : 'js'}`).program.body;
    };
    const setup = statements(root?.instance);
    return { outside: statements(root?.module) ?? [], setup };
  }

  /** Classes that keep state are looked at as the functions they are read as (classes.ts). */
  protected override module(statements: t.Statement[]): t.Statement[] {
    return this.asRead(statements);
  }

  /** The same for the statements a file is read from, told of what the functions have other nodes for. */
  asRead(statements: t.Statement[], took?: (...nodes: (t.Node | null | undefined)[]) => void): t.Statement[] {
    return withoutClasses(statements, () => this.files.values(), took);
  }

  /** Why a class is not read as a function. */
  whyClass(cls: t.ClassDeclaration): string {
    const made = asFunction(cls, () => this.files.values());
    return 'why' in made ? made.why : 'it is declared where no function can stand';
  }

  /** A component file as Svelte parses it; null for one that does not parse, which is reported when it is read itself. */
  root(file: string): AST.Root | null {
    const known = this.roots.get(file);
    if (known !== undefined) return known;
    let root: AST.Root | null = null;
    try {
      root = parseSvelte(this.text(file) ?? '', { modern: true });
    } catch {
      root = null;
    }
    this.roots.set(file, root);
    return root;
  }
}
