#!/usr/bin/env node
/**
 * Builds morph for the browser: src/browser/worker.ts bundled with esbuild into one classic Web Worker script, written
 * to the site's public/morph/ under a content hash, plus a small manifest the Playground imports (its URL and size,
 * for the load progress).
 *
 * The TypeScript source is bundled directly (no dist). What is swapped or left out:
 * - node:fs, node:path, node:url, node:os: shims over an in-memory file system (src/browser/shims, src/browser/vfs.ts)
 * - node:crypto (sha256 only), node:https, node:zlib: the font modules import them; only sha256 is real (shims/crypto.ts, shims/net.ts)
 * - process, Buffer: the few pieces the dependencies read (src/browser/shims/globals.ts)
 * - prettier: its standalone build with the TypeScript, estree, HTML and PostCSS plugins
 * - typescript: a stub; the type oracle degrades to written types (src/browser/shims/typescript.ts). The one exception is
 *   --extract-ui, whose type checker is a second script, morph-types.<hash>.js (TypeScript itself with the standard library
 *   and a copy of next/navigation's declarations), loaded into the worker only when extract-UI is asked for (shims/ts-slice.ts)
 * - esbuild (transformSync, for .svelte.ts modules): a Babel type stripper (src/browser/shims/esbuild.ts)
 * - targets/angular/ngc.ts: a stub, with the file's own pure `libraryNeeds` carried over from the source at build time;
 *   Angular output is emitted but not compiled in the browser
 * - verify/, ai/, playwright, the CLI and batch: never imported by the browser entry
 *
 *   node packages/morph/scripts/build-browser.mjs            # minified worker into public/morph/
 *   node packages/morph/scripts/build-browser.mjs --esm out.mjs   # also an ESM build of convertSource, for Node tests
 */
import { build } from 'esbuild';
import { readdirSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const morph = resolve(here, '..');
const site = resolve(morph, '..', '..');
const shims = join(morph, 'src', 'browser', 'shims');
const outDir = join(site, 'public', 'morph');
const manifestFile = join(site, 'src', 'features', 'playground', 'worker-manifest.generated.ts');

const SHIMS = {
  fs: join(shims, 'fs.ts'),
  crypto: join(shims, 'crypto.ts'),
  https: join(shims, 'net.ts'),
  zlib: join(shims, 'net.ts'),
  path: join(shims, 'path.ts'),
  url: join(shims, 'misc.ts'),
  os: join(shims, 'misc.ts'),
  typescript: join(shims, 'typescript.ts'),
  prettier: join(shims, 'prettier.ts'),
  esbuild: join(shims, 'esbuild.ts'),
};

/** Swaps Node built-ins, TypeScript, Prettier and the Angular compiler for the browser shims; refuses what must not ship. */
const browserShims = {
  name: 'morph-browser-shims',
  setup(b) {
    b.onResolve({ filter: /^(node:)?(fs|path|url|os|crypto|https|zlib)$/ }, (args) => ({ path: SHIMS[args.path.replace(/^node:/, '')] }));
    // extract-UI's type checker gets the real TypeScript (a second script, see below); everything else the stub
    b.onResolve({ filter: /^(typescript|prettier|esbuild)$/ }, (args) => ({ path: args.path === 'typescript' && /extract-ui-types/.test(args.importer) ? join(shims, 'ts-slice.ts') : SHIMS[args.path] }));
    // any import of the Angular compiler step (`./angular/ngc.js` from the pipeline, `./ngc.js` from the Angular emitter)
    b.onResolve({ filter: /(^|[\\/])ngc(\.js)?$/ }, (args) => (/angular/.test(args.resolveDir) || /angular[\\/]ngc/.test(args.path) ? { path: join(shims, 'ngc.ts') } : undefined));
    // the stub plus the one pure function of the real file the emitter calls, cut out of the source so it cannot drift
    b.onLoad({ filter: /shims[\\/]ngc\.ts$/ }, () => {
      const real = readFileSync(join(morph, 'src', 'targets', 'angular', 'ngc.ts'), 'utf8');
      const at = real.indexOf('const NEWER_LIBRARY');
      if (at < 0 || !real.includes('export function libraryNeeds')) throw new Error('targets/angular/ngc.ts no longer has NEWER_LIBRARY and libraryNeeds: update build-browser.mjs');
      return { contents: readFileSync(join(shims, 'ngc.ts'), 'utf8') + '\n' + real.slice(at), loader: 'ts', resolveDir: shims };
    });
    b.onResolve({ filter: /typecheck[\\/]index(\.js)?$/ }, () => ({ path: join(shims, 'typecheck.ts') }));
    b.onResolve({ filter: /^(playwright|playwright-core|@angular\/compiler-cli|pixelmatch|pngjs)($|\/)|[\\/](verify|ai)[\\/]/ }, (args) => ({
      errors: [{ text: `${args.path} must not be in the browser build (imported by ${args.importer})` }],
    }));
  },
};

const common = {
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  plugins: [browserShims],
  inject: [join(shims, 'globals.ts')],
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.BABEL_TYPES_8_BREAKING': 'false', __VUE_PROD_DEVTOOLS__: 'false' },
  metafile: true,
  absWorkingDir: morph,
};

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

// a classic worker has no import.meta: the one module that reads it (typecheck/host.ts, for its package folder) gets a fixed URL
const result = await build({ ...common, define: { ...common.define, 'import.meta.url': '"file:///morph/"' }, entryPoints: [join(morph, 'src', 'browser', 'worker.ts')], format: 'iife', write: false, outfile: 'morph-worker.js' });
const code = result.outputFiles[0].contents;
const hash = createHash('sha256').update(code).digest('hex').slice(0, 10);
const name = `morph-worker.${hash}.js`;
mkdirSync(outDir, { recursive: true });
for (const old of readdirSync(outDir)) if (/^morph-worker\.[0-9a-f]+\.js$/.test(old) && old !== name) rmSync(join(outDir, old));
writeFileSync(join(outDir, name), code);
const gzip = gzipSync(code, { level: 9 }).length;

// ---- the type checker script (extract-UI only): TypeScript, lib.es5 and the copy of next/navigation, one classic script
const nodeBuiltins = ['fs', 'path', 'os', 'crypto', 'inspector', 'perf_hooks', 'module', 'worker_threads', 'child_process', 'util', 'url', 'source-map-support', '@microsoft/typescript-etw'];
const tsDir = dirname(createRequire(join(morph, 'package.json')).resolve('typescript'));
const libText = {
  'morph-lib:es5': readFileSync(join(tsDir, 'lib.es5.d.ts'), 'utf8'),
  'morph-lib:decorators': readFileSync(join(tsDir, 'lib.decorators.d.ts'), 'utf8'),
  'morph-lib:decorators.legacy': readFileSync(join(tsDir, 'lib.decorators.legacy.d.ts'), 'utf8'),
};
const typesPlugin = {
  name: 'morph-types-pack',
  setup(b) {
    b.onResolve({ filter: /^morph-lib:/ }, (args) => ({ path: args.path, namespace: 'morph-lib' }));
    b.onLoad({ filter: /.*/, namespace: 'morph-lib' }, (args) => ({ contents: `export default ${JSON.stringify(libText[args.path])};`, loader: 'js' }));
  },
};
const packEntry = [
  `import ts from 'typescript';`,
  `import { LIB_PATH, LIB_EXTRAS, NEXT_NAVIGATION_PATH, NEXT_NAVIGATION_DTS } from './src/browser/shims/slice-types.ts';`,
  `import es5 from 'morph-lib:es5';`,
  `import decorators from 'morph-lib:decorators';`,
  `import decoratorsLegacy from 'morph-lib:decorators.legacy';`,
  `const files = { [LIB_PATH]: es5 + '\\n' + LIB_EXTRAS, '/lib/lib.decorators.d.ts': decorators, '/lib/lib.decorators.legacy.d.ts': decoratorsLegacy, [NEXT_NAVIGATION_PATH]: NEXT_NAVIGATION_DTS };`,
  `Reflect.set(globalThis, '__morphTypes', { ts, files });`,
].join('\n');
const typesBuild = await build({
  stdin: { contents: packEntry, resolveDir: morph, sourcefile: 'types-pack.ts', loader: 'ts' },
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  format: 'iife',
  write: false,
  outfile: 'morph-types.js',
  external: nodeBuiltins,
  plugins: [typesPlugin],
  define: { 'process.env.NODE_ENV': '"production"' },
  absWorkingDir: morph,
});
const typesCode = typesBuild.outputFiles[0].contents;
const typesName = `morph-types.${createHash('sha256').update(typesCode).digest('hex').slice(0, 10)}.js`;
for (const old of readdirSync(outDir)) if (/^morph-types\.[0-9a-f]+\.js$/.test(old) && old !== typesName) rmSync(join(outDir, old));
writeFileSync(join(outDir, typesName), typesCode);
const typesGzip = gzipSync(typesCode, { level: 9 }).length;

// the copy of next/navigation's declarations reproduces these lines of the installed Next: a change there is a warning
const NEXT_CHECKS = [
  ['shared/lib/app-router-context.shared-runtime.d.ts', 'push(href: string, options?: NavigateOptions): void;'],
  ['shared/lib/app-router-context.shared-runtime.d.ts', 'replace(href: string, options?: NavigateOptions): void;'],
  ['shared/lib/app-router-context.shared-runtime.d.ts', 'prefetch(href: string, options?: PrefetchOptions): void;'],
  ['client/components/navigation.d.ts', 'export declare function usePathname(): string;'],
  ['client/components/navigation.d.ts', 'export declare function useSearchParams(): ReadonlyURLSearchParams;'],
  ['client/components/navigation.d.ts', 'export declare function useRouter(): AppRouterInstance;'],
  ['client/components/navigation.d.ts', 'export declare function useParams<T extends Params = Params>(): T;'],
  ['server/request/params.d.ts', 'export type Params = Record<string, ParamValue>;'],
];
for (const [file, line] of NEXT_CHECKS) {
  let text;
  try {
    text = readFileSync(join(site, 'node_modules', 'next', 'dist', file), 'utf8');
  } catch (error) {
    console.warn(`next/navigation copy: ${file} not read (${error.code}); the copy in src/browser/shims/slice-types.ts was not checked`);
    continue;
  }
  if (!text.includes(line)) console.warn(`next/navigation copy is out of date: ${file} no longer has "${line}" (update src/browser/shims/slice-types.ts)`);
}

mkdirSync(dirname(manifestFile), { recursive: true });
writeFileSync(
  manifestFile,
  `// Written by packages/morph/scripts/build-browser.mjs: do not edit. Rebuild with \`node packages/morph/scripts/build-browser.mjs\`.\n` +
    `export const MORPH_WORKER = { url: '/morph/${name}', bytes: ${code.length}, gzip: ${gzip} } as const;\n` +
    `/** The type checker script extract-UI loads into the worker, on demand. */\n` +
    `export const MORPH_TYPES = { url: '/morph/${typesName}', bytes: ${typesCode.length}, gzip: ${typesGzip} } as const;\n` +
    `/** The version of @antheo/morph the worker was built from (package.json), shown on the page. */\n` +
    `export const MORPH_VERSION = '${JSON.parse(readFileSync(join(morph, 'package.json'), 'utf8')).version}';\n`,
);

// what is biggest, so the cost stays visible
const inputs = Object.entries(result.metafile.outputs)[0][1].inputs;
const byPackage = new Map();
for (const [file, { bytesInOutput }] of Object.entries(inputs)) {
  const m = file.match(/node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/);
  const key = m ? m[1].replace(/\\/g, '/') : 'morph (src)';
  byPackage.set(key, (byPackage.get(key) ?? 0) + bytesInOutput);
}
console.log(`public/morph/${name}: ${kb(code.length)} raw, ${kb(gzip)} gzip`);
console.log(`public/morph/${typesName}: ${kb(typesCode.length)} raw, ${kb(typesGzip)} gzip (loaded only for extract-UI)`);
for (const [pkg, bytes] of [...byPackage].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${pkg.padEnd(28)} ${kb(bytes)}`);

const esmAt = process.argv.indexOf('--esm');
if (esmAt > 0 && process.argv[esmAt + 1]) {
  const outfile = resolve(process.argv[esmAt + 1]);
  await build({ ...common, minify: false, entryPoints: [join(morph, 'src', 'browser.ts')], format: 'esm', outfile, metafile: false });
  console.log(`ESM build for tests: ${outfile} (${kb(readFileSync(outfile).length)})`);
}
