/**
 * `typescript` for --extract-ui in the browser build, the one place it is real (src/ir/extract-ui-types.ts asks for
 * it; every other import of `typescript` gets the stub in typescript.ts, so the rest of the compiler is unchanged).
 *
 * TypeScript itself is not in the worker: it is a second script, loaded only when extract-UI is asked for
 * (browser/types-pack, built by scripts/build-browser.mjs), which leaves `{ ts, files }` on `globalThis.__morphTypes`:
 * the compiler and the declaration files it reads (the standard library and `next/navigation`, see slice-types.ts).
 * This module lends the checker a compiler host over the in-memory file system and those declarations, and leaves
 * every other property of `ts` as it is.
 */
import type TS from 'typescript';
import { VFS_ROOT, isVfsDir, isVfsFile, readVfs } from '../vfs.js';
import { LIB_PATH, NEXT_NAVIGATION_PATH } from './slice-types.js';

interface TypesPack {
  ts: typeof TS;
  files: Record<string, string>;
}

function isPack(value: unknown): value is TypesPack {
  return typeof value === 'object' && value !== null && 'ts' in value && typeof value.ts === 'object' && value.ts !== null && 'files' in value && typeof value.files === 'object' && value.files !== null;
}

/** The loaded pack, or an error that says the type checker was not loaded (the caller reports it as a skipped slice). */
function pack(): TypesPack {
  const found: unknown = Reflect.get(globalThis, '__morphTypes');
  if (!isPack(found)) throw new Error('the type checker --extract-ui needs was not loaded');
  return found;
}

function hostFor({ ts, files }: TypesPack, options: TS.CompilerOptions): TS.CompilerHost {
  const sources = new Map<string, TS.SourceFile>();
  const read = (name: string): string | undefined => {
    const text = files[name] ?? readVfs(name);
    return typeof text === 'string' ? text : undefined;
  };
  const host: TS.CompilerHost = {
    getSourceFile(name, languageVersion) {
      const hit = sources.get(name);
      if (hit) return hit;
      const text = read(name);
      if (text === undefined) return undefined;
      const made = ts.createSourceFile(name, text, languageVersion);
      sources.set(name, made);
      return made;
    },
    getDefaultLibFileName: () => LIB_PATH,
    writeFile: () => undefined,
    getCurrentDirectory: () => VFS_ROOT,
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => name in files || isVfsFile(name),
    readFile: read,
    directoryExists: (dir) => isVfsDir(dir) || Object.keys(files).some((f) => f.startsWith(`${dir}/`)),
    getDirectories: () => [],
    // `next/navigation` is the copy in slice-types.ts; every other module is looked up in the sources
    resolveModuleNames: (names, containingFile) =>
      names.map((name) => (name === 'next/navigation' ? { resolvedFileName: NEXT_NAVIGATION_PATH, extension: ts.Extension.Dts, isExternalLibraryImport: true } : ts.resolveModuleName(name, containingFile, options, host).resolvedModule)),
  };
  return host;
}

const slice: object = new Proxy(
  {},
  {
    get(_target, key) {
      const loaded = pack();
      if (key === 'createProgram') return (rootNames: readonly string[], options: TS.CompilerOptions) => loaded.ts.createProgram(rootNames, options, hostFor(loaded, options));
      return Reflect.get(loaded.ts, key);
    },
  },
);

export default slice;
