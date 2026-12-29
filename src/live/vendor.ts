import { createHash } from 'node:crypto';
import { build, type Plugin } from 'esbuild';
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { errorMessage, MorphError } from '../utils/errors.js';
import { COMPONENT_DEFINES, COMPONENT_LOADERS } from '../verify/bundle.js';
import { thinned, type Wanted } from './barrels.js';

/** What the component's own code asks of each package: names (`default` among them), or everything. */
export type Needs = ReadonlyMap<string, Wanted>;

export interface Vendor {
  /** changes when its script does */
  id: string;
  /** leaves the packages on the page as `morphVendor` */
  js: string;
  css: string;
}

/** Where the page script finds its packages. */
const SHELF = 'globalThis.morphVendor';

/**
 * Takes the imports out of a module that esbuild wrote with its packages left outside, so it runs as a plain script after
 * the packages' own. The packages change rarely and are most of the size; what is edited is small and is all that is built
 * again.
 */
export function onShelf(code: string): { js: string; needs: Needs } {
  const needs = new Map<string, Set<string> | null>();
  const need = (path: string, name: string | null): void => {
    const names = needs.get(path);
    if (name === null) needs.set(path, null);
    else if (names !== null) needs.set(path, (names ?? new Set()).add(name));
  };
  const { program } = parse(code, { sourceType: 'module' });
  const heads: string[] = [];
  const cuts: { start: number; end: number; text: string }[] = [];
  const from = (path: string): string => `${SHELF}[${JSON.stringify(path)}]`;
  for (const statement of program.body) {
    if (!t.isImportDeclaration(statement)) continue;
    const path = statement.source.value;
    if (!needs.has(path)) needs.set(path, new Set());
    cuts.push({ start: statement.start as number, end: statement.end as number, text: '' });
    for (const s of statement.specifiers) {
      if (t.isImportNamespaceSpecifier(s)) {
        need(path, null);
        heads.push(`const ${s.local.name} = ${from(path)};`);
        continue;
      }
      const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      need(path, name);
      heads.push(`const ${s.local.name} = ${from(path)}[${JSON.stringify(name)}];`);
    }
  }
  if (/\bimport\s*\(/.test(code)) {
    t.traverseFast(program, (node) => {
      if (!t.isCallExpression(node) || !t.isImport(node.callee) || !t.isStringLiteral(node.arguments[0])) return;
      need(node.arguments[0].value, null);
      cuts.push({ start: node.start as number, end: node.end as number, text: `Promise.resolve(${from(node.arguments[0].value)})` });
    });
  }
  let js = '';
  let at = 0;
  for (const cut of cuts.sort((a, b) => a.start - b.start)) {
    js += code.slice(at, cut.start) + cut.text;
    at = cut.end;
  }
  return { js: `(() => {\n"use strict";\n${heads.join('\n')}\n${js}${code.slice(at)}\n})();\n`, needs };
}

/** What both need, so that packages once built are not built again for less. */
export function together(a: Needs, b: Needs): Needs {
  const all = new Map<string, Wanted>(a);
  for (const [path, names] of b) {
    const own = all.get(path);
    all.set(path, own === null || names === null ? null : new Set([...(own ?? []), ...names]));
  }
  return all;
}

export function covers(has: Needs, wants: Needs): boolean {
  return [...wants].every(([path, names]) => {
    const own = has.get(path);
    return own === null || (own !== undefined && names !== null && [...names].every((name) => own.has(name)));
  });
}

/** Builds the packages into one script. `plugins` find and compile them (componentPlugins). */
export async function buildVendor(needs: Needs, root: string, plugins: Plugin[]): Promise<Vendor> {
  const slim = new Thin(needs);
  try {
    const made = await bundle(needs, root, [slim.plugin(), ...plugins]);
    if (!slim.asked) return made;
  } catch {
    // whatever it is, it is said by the build that takes the packages as they are
  }
  return bundle(needs, root, plugins);
}

const ENTRY = 'morph:vendor';

async function bundle(needs: Needs, root: string, plugins: Plugin[]): Promise<Vendor> {
  const entry: Plugin = {
    name: 'morph-vendor',
    setup: (b) => {
      b.onResolve({ filter: /^morph:vendor$/ }, () => ({ path: ENTRY, namespace: 'morph-vendor' }));
      b.onLoad({ filter: /.*/, namespace: 'morph-vendor' }, () => ({ contents: vendorEntry(needs), loader: 'js', resolveDir: root }));
    },
  };
  let outputFiles;
  try {
    ({ outputFiles } = await build({
      entryPoints: [ENTRY],
      outfile: 'vendor.js',
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      jsx: 'automatic',
      jsxImportSource: 'react',
      logLevel: 'silent',
      define: COMPONENT_DEFINES,
      loader: COMPONENT_LOADERS,
      plugins: [entry, ...plugins],
    }));
  } catch (e) {
    const missing = (e as { errors?: { text: string }[] }).errors?.map((one) => /^Could not resolve "([^"]+)"/.exec(one.text)?.[1]).filter((name) => name !== undefined) ?? [];
    throw missing.length ? new MorphError('not-installed', `The project has no ${missing.join(', ')}: install ${missing.length > 1 ? 'them' : 'it'} to see this version.`) : new MorphError('bundle', errorMessage(e));
  }
  const text = (end: string): string => outputFiles.find((f) => f.path.endsWith(end))?.text ?? '';
  const [js, css] = [text('.js'), text('.css')];
  return { id: createHash('sha256').update(js).digest('hex').slice(0, 16), js, css };
}

function vendorEntry(needs: Needs): string {
  const lines: string[] = [];
  const shelf: string[] = [];
  let i = 0;
  for (const [path, names] of needs) {
    const own = `m${i++}`;
    const at = JSON.stringify(path);
    if (names === null) {
      lines.push(`import * as ${own} from ${at};`);
      shelf.push(`${at}: ${own}`);
    } else if (names.size === 0) {
      lines.push(`import ${at};`);
      shelf.push(`${at}: {}`);
    } else {
      const all = [...names];
      lines.push(`import { ${all.map((name, n) => `${JSON.stringify(name)} as ${own}_${n}`).join(', ')} } from ${at};`);
      shelf.push(`${at}: { ${all.map((name, n) => `${JSON.stringify(name)}: ${own}_${n}`).join(', ')} }`);
    }
  }
  return `${lines.join('\n')}\n${SHELF} = { ${shelf.join(', ')} };\n`;
}

/** Gives the bundler thinned main files (barrels.ts) for the packages the component itself imports. */
class Thin {
  /** another package asked for a thinned file, and may want what is not in it */
  asked = false;
  private readonly files = new Map<string, Wanted>();

  constructor(private readonly needs: Needs) {}

  plugin(): Plugin {
    return {
      name: 'morph-thin',
      setup: (b) => {
        b.onResolve({ filter: /^[^./\0][^:]*$/ }, async (args) => {
          // asked by this plugin itself, or by the one that finds packages: each asks the others while it answers
          if (args.pluginData === 'morph-thin' || args.pluginData === 'morph-packages') return undefined;
          const names = this.needs.get(args.path);
          if (names === undefined || names === null) return undefined;
          const found = await b.resolve(args.path, { resolveDir: args.resolveDir, importer: args.importer, namespace: args.namespace, kind: args.kind, pluginData: 'morph-thin' });
          if (found.errors.length) return undefined;
          if (args.namespace === 'morph-vendor') this.files.set(found.path, names);
          else if (this.files.has(found.path) && thinned(found.path, names)) this.asked = true;
          return { path: found.path, namespace: found.namespace, external: found.external, sideEffects: found.sideEffects };
        });
        b.onLoad({ filter: /[\\/]node_modules[\\/].*\.[cm]?js$/ }, ({ path }) => {
          const names = this.files.get(path);
          if (!names) return undefined;
          const thin = thinned(path, names);
          if (!thin) return undefined;
          for (const [file, wanted] of thin.behind) this.files.set(file, wanted);
          return { contents: thin.code, loader: 'js' };
        });
      },
    };
  }
}
