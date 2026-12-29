import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import type { EmittedFile } from '../types.js';
import { errorMessage } from '../utils/errors.js';
import { AMBIENT, baseOptions, createVirtualHost, key, lineCol, lineStarts, messageOf, resolveWithProject } from './host.js';
import { decodeMappings, originalLine, type DecodedLines } from './sourcemap.js';
import { lucideSvelteShim } from './lucide.js';
import type { TypeProblem } from './index.js';

const require = createRequire(import.meta.url);

type Svelte2tsx = typeof import('svelte2tsx');
let engine: { svelte2tsx: Svelte2tsx['svelte2tsx']; parse: typeof import('svelte/compiler').parse; version: string; shims: string[] } | null = null;

async function load(): Promise<NonNullable<typeof engine>> {
  if (engine) return engine;
  const s2t = (await import('svelte2tsx')) as Svelte2tsx & { default?: Svelte2tsx };
  const compiler = await import('svelte/compiler');
  const dir = dirname(require.resolve('svelte2tsx/package.json'));
  engine = {
    svelte2tsx: s2t.svelte2tsx ?? s2t.default?.svelte2tsx,
    parse: compiler.parse,
    version: compiler.VERSION,
    // what svelte-check puts in every program: the template's element and attribute types, and the helpers the
    // generated code calls
    shims: [join(dir, 'svelte-shims-v4.d.ts'), join(dir, 'svelte-jsx-v4.d.ts')],
  };
  return engine;
}

interface Generated {
  path: string;
  map: DecodedLines;
  /** line starts of the generated code */
  starts: number[];
  /** [start, end) offsets svelte2tsx marks as its own code, never the author's */
  ignored: [number, number][];
}

const IGNORE_START = '/*Ωignore_startΩ*/';
const IGNORE_END = '/*Ωignore_endΩ*/';

function ignoredRanges(code: string): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  for (;;) {
    const s = code.indexOf(IGNORE_START, from);
    if (s < 0) break;
    const e = code.indexOf(IGNORE_END, s);
    out.push([s, e < 0 ? code.length : e + IGNORE_END.length]);
    from = e < 0 ? code.length : e;
  }
  return out;
}

/**
 * Svelte 5: each .svelte file goes through svelte2tsx (the engine of svelte-check) into TypeScript that keeps its
 * .svelte name; .ts and .svelte.ts modules go in as they are; one strict program over all of them. Errors map back to
 * the .svelte line through svelte2tsx's source map; errors inside code svelte2tsx writes for itself are dropped, as
 * svelte-check drops them.
 */
export async function typecheckSvelte(files: EmittedFile[], root: string, projectRoot: string | null = null): Promise<TypeProblem[]> {
  const { svelte2tsx, parse, version, shims } = await load();
  const problems: TypeProblem[] = [];
  const virtual = new Map<string, string>();
  const generated = new Map<string, Generated>();
  for (const f of files) {
    const abs = key(resolve(root, f.path));
    if (f.path.endsWith('.svelte')) {
      try {
        const out = svelte2tsx(f.contents, { filename: f.path.split('/').pop() ?? f.path, isTsFile: true, mode: 'ts', version, parse, emitOnTemplateError: false });
        virtual.set(abs, out.code);
        generated.set(abs, { path: f.path, map: decodeMappings(out.map.mappings), starts: lineStarts(out.code), ignored: ignoredRanges(out.code) });
      } catch (error) {
        const start = (error as { start?: { line?: number } }).start;
        problems.push({ path: f.path, line: start?.line ?? null, message: `svelte2tsx: ${errorMessage(error).split('\n')[0] ?? ''}` });
      }
    } else virtual.set(abs, f.contents);
  }
  const ambient = key(join(root, '__ambient.d.ts'));
  virtual.set(ambient, AMBIENT);
  const options: ts.CompilerOptions = { ...baseOptions(projectRoot), allowNonTsExtensions: true } as ts.CompilerOptions;
  const host = createVirtualHost(options, root, virtual, (f) => (f.endsWith('.svelte') ? ts.ScriptKind.TS : undefined), projectRoot);
  const lucide = lucideSvelteShim();
  // `./Foo.svelte` resolves to the generated TypeScript kept under the .svelte name, `@lucide/svelte` to its one-file
  // declaration; other packages from the compiled project, then as TS does
  resolveWithProject(host, options, root, projectRoot, (name, containingFile) => {
    if (lucide && (name === '@lucide/svelte' || name === '@lucide/svelte/icons')) return { resolvedFileName: lucide, extension: ts.Extension.Dts, isExternalLibraryImport: true };
    if (name.endsWith('.svelte') && name.startsWith('.')) {
      const abs = key(resolve(dirname(containingFile), name));
      if (virtual.has(abs)) return { resolvedFileName: abs, extension: ts.Extension.Ts, isExternalLibraryImport: false };
    }
    return undefined;
  });
  const rootNames = [...shims, ambient, ...[...virtual.keys()].filter((f) => f.endsWith('.svelte') || (f.endsWith('.ts') && f !== ambient))];
  const program = ts.createProgram({ rootNames, options, host });
  const diagnostics = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  const rootKey = key(root);
  for (const d of diagnostics) {
    if (d.category !== ts.DiagnosticCategory.Error) continue;
    const file = d.file ? key(d.file.fileName) : '';
    if (file === ambient) continue;
    if (!file || !file.startsWith(rootKey + '/')) {
      problems.push({ path: file ? file : '(project)', line: null, message: messageOf(d) });
      continue;
    }
    const gen = generated.get(file);
    const rel = file.slice(rootKey.length + 1);
    if (!gen || d.start === undefined) {
      problems.push({ path: rel, line: d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : null, message: messageOf(d) });
      continue;
    }
    const start = d.start;
    if (gen.ignored.some(([s, e]) => start >= s && start < e)) continue;
    const { line, col } = lineCol(gen.starts, start);
    const original = originalLine(gen.map, line, col) ?? gen.map[line]?.[0]?.line ?? null;
    // a line with no mapping at all is svelte2tsx's own scaffolding
    if (original === null) continue;
    problems.push({ path: gen.path, line: original + 1, message: messageOf(d) });
  }
  return problems;
}
