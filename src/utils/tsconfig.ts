import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type TS from 'typescript';
import { currentCompile, fileStamp } from './freshness.js';
import { toPosix } from './fs-safe.js';

interface Read {
  options: TS.CompilerOptions | null;
  /** every file the options came from (the tsconfig, what it extends) and every path looked for and not found */
  stamps: [file: string, stamp: string][];
  /** the conversion that last found them unchanged */
  checked: number;
}

const known = new Map<string, Read>();

/**
 * The compiler options of a project's own tsconfig.json, `extends` followed, or null when it has none (or one that does
 * not parse). Only the options are read: TypeScript's reader also lists every source file the tsconfig includes, which
 * on a large project takes far longer than everything else a type question needs, so it is given no folder to list. The
 * options are kept until the tsconfig or a file it extends changes. `ts` is the caller's TypeScript: the browser build
 * gives extract-UI one of its own, which has no file system to read a tsconfig with, so there it is as if there were none.
 */
export function projectCompilerOptions(ts: typeof TS, root: string): Readonly<TS.CompilerOptions> | null {
  const file = join(root, 'tsconfig.json');
  const hit = known.get(file);
  if (hit) {
    if (hit.checked === currentCompile()) return hit.options;
    if (hit.stamps.every(([path, stamp]) => fileStamp(path) === stamp)) {
      hit.checked = currentCompile();
      return hit.options;
    }
  }
  const seen = new Map<string, string | null>();
  const note = (path: string): void => {
    if (!seen.has(path)) seen.set(path, fileStamp(path));
  };
  note(file);
  let options: TS.CompilerOptions | null = null;
  if (existsSync(file) && ts.sys) {
    // (forward slashes: given a Windows path, TypeScript throws on a file it has a syntax error to report in)
    const config = ts.readConfigFile(toPosix(file), ts.sys.readFile);
    if (!config.error) {
      const host: TS.ParseConfigHost & Pick<TS.System, 'directoryExists'> = {
        ...ts.sys,
        readDirectory: () => [],
        readFile: (path) => {
          note(path);
          return ts.sys.readFile(path);
        },
        fileExists: (path) => {
          note(path);
          return ts.sys.fileExists(path);
        },
        // (a package named by `extends` is looked for in folders: one that is not there may be installed later)
        directoryExists: (path) => {
          const there = ts.sys.directoryExists(path);
          if (!there) note(path);
          return there;
        },
      };
      options = Object.freeze(ts.parseJsonConfigFileContent(config.config, host, root).options);
    }
  }
  const stamps = [...seen].flatMap(([path, stamp]): [string, string][] => (stamp === null ? [] : [[path, stamp]]));
  // a file system without times cannot say that a file changed: read again every time
  if (stamps.length === seen.size) known.set(file, { options, stamps, checked: currentCompile() });
  else known.delete(file);
  return options;
}

/**
 * The options TypeScript reads a project's React source with: its own tsconfig's, or without one a strict project with
 * React's JSX and a bundler's module resolution.
 */
export function reactSourceOptions(ts: typeof TS, root: string): Readonly<TS.CompilerOptions> {
  return projectCompilerOptions(ts, root) ?? { jsx: ts.JsxEmit.ReactJSX, strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler };
}
