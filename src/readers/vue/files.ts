import { parse as parseSfc, type SFCScriptBlock } from '@vue/compiler-sfc';
import type * as t from '@babel/types';
import { parseSource } from '../../analyzer/parse.js';
import { ProjectFiles } from '../../form/live/files.js';
import { typeOfPackage } from './libraries.js';
import { withoutMakers } from './makers.js';
import type { Report } from './report.js';

export type { Declared, Found } from '../../form/live/files.js';

/** The files of one conversion, with the scripts of the `.vue` files among them. */
export class Files extends ProjectFiles {
  protected readonly componentEnd = '.vue';

  protected scripts(file: string, code: string): { outside: t.Statement[]; setup: t.Statement[] | null } {
    const { descriptor } = parseSfc(code, { filename: file, sourceMap: false });
    const statements = (block: SFCScriptBlock | null): t.Statement[] | null => (block && !block.src ? parseSource(block.content, `${file}.${block.lang ?? 'js'}`).program.body : null);
    return { outside: statements(descriptor.script) ?? [], setup: statements(descriptor.scriptSetup) };
  }

  override packageType(from: string, imported: string): t.TSTypeLiteral | null {
    return typeOfPackage(from, imported);
  }

  protected override module(statements: t.Statement[]): t.Statement[] {
    return withoutMakers(statements, this.files);
  }

  /** The same code with the pairs of a context that a package makes written out (makers.ts). */
  writtenOut(statements: t.Statement[], report: Report): t.Statement[] {
    return withoutMakers(statements, this.files, report);
  }
}
