import { posix } from 'node:path';
import type { EmittedFile } from '../../types.js';
import { importPath } from '../shared/layout.js';
import { packageName } from './imports.js';
import { packageRange } from './machine/index.js';
import { NATIVE_RUNTIME } from './runtime.generated.js';

/** Folder of the output that holds the helpers its components share. */
export const HELPER_FOLDER = 'morph-native';

/** The helpers that run in a web view (web-part.tsx), where there is a document. */
const ON_THE_PAGE: ReadonlySet<string> = new Set(['web-page', 'web-next', 'web-font']);

/**
 * The helper files a conversion uses. Each is a real source file in native-runtime/, type checked there against React
 * Native and tested in Node, and copied into runtime.generated.ts by scripts/native-runtime.mjs. The output gets only
 * the ones it asks for and the ones those import.
 */
export class HelperFiles {
  private readonly used = new Set<string>();
  /** helpers that hold something of the project: what is written in the place of the file as it is */
  private readonly own = new Map<string, string>();

  /** The module path of a helper, from an output file; the helper is then part of the output. */
  path(piece: string, from: string): string {
    this.add(piece);
    return importPath(from, posix.join(HELPER_FOLDER, `${piece}.ts`));
  }

  has(piece: string): boolean {
    return this.used.has(piece);
  }

  replace(piece: string, code: string): void {
    this.own.set(piece, code);
  }

  private add(piece: string): void {
    if (this.used.has(piece)) return;
    const helper = NATIVE_RUNTIME[piece];
    if (!helper) throw new Error(`there is no helper "${piece}" in native-runtime/`);
    this.used.add(piece);
    for (const other of helper.needs) this.add(other);
  }

  files(packages: Map<string, string>): EmittedFile[] {
    return [...this.used].sort().flatMap((piece) => {
      const helper = NATIVE_RUNTIME[piece];
      if (!helper) return [];
      for (const from of helper.packages) {
        const name = packageName(from);
        if (name) packages.set(name, packageRange(name));
      }
      return [{ path: posix.join(HELPER_FOLDER, `${piece}.${helper.ext}`), contents: this.own.get(piece) ?? helper.code, kind: ON_THE_PAGE.has(piece) ? ('web' as const) : ('core' as const) }];
    });
  }
}
