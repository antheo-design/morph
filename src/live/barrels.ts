import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as t from '@babel/types';
import { parse } from '@babel/parser';

/** Names a module is asked for; null when it may be asked for any. */
export type Wanted = ReadonlySet<string> | null;

/** Only files that hand on many others are worth it. */
const MANY = 60;

/**
 * An icon package's main file hands on every icon it has, each from a file of its own, so a bundler reads thousands of
 * files for the three that are used. This gives such a file back with only what is asked for, as a text, and says which
 * files behind it hand on names of the same kind (`export * from './icons/index.js'`).
 *
 * Null when the file is not of that kind or does anything besides handing on: then it is bundled as it stands.
 */
export function thinned(file: string, wanted: Wanted): { code: string; behind: Map<string, Wanted> } | null {
  if (wanted === null || !/\.[cm]?js$/.test(file)) return null;
  const code = readFileSync(file, 'utf8');
  if ((code.match(/^export\b.*\bfrom\b/gm)?.length ?? 0) < MANY && !/^export \* from/m.test(code)) return null;
  let body: t.Statement[];
  try {
    ({ body } = parse(code, { sourceType: 'module' }).program);
  } catch {
    return null;
  }
  const imports = body.filter((s): s is t.ImportDeclaration => t.isImportDeclaration(s));
  const named = body.filter((s): s is t.ExportNamedDeclaration => t.isExportNamedDeclaration(s) && !s.declaration);
  const all = body.filter((s): s is t.ExportAllDeclaration => t.isExportAllDeclaration(s));
  if (imports.length + named.length + all.length !== body.length) return null;
  // an import for what the file does, not for what it gives
  if (imports.some((s) => s.specifiers.length === 0)) return null;

  const out: string[] = [];
  const found = new Set<string>();
  const locals = new Set<string>();
  for (const { specifiers, source } of named) {
    for (const s of specifiers) {
      const name = nameOf(s.exported);
      if (!wanted.has(name)) continue;
      found.add(name);
      if (t.isExportNamespaceSpecifier(s)) out.push(`export * as ${name} from ${JSON.stringify(source?.value)};`);
      else if (t.isExportSpecifier(s)) {
        out.push(`export { ${s.local.name} as ${name} }${source ? ` from ${JSON.stringify(source.value)}` : ''};`);
        if (!source) locals.add(s.local.name);
      }
    }
  }
  for (const s of imports) if (s.specifiers.some((one) => locals.has(one.local.name))) out.unshift(code.slice(s.start ?? 0, s.end ?? 0));
  const rest = new Set([...wanted].filter((name) => !found.has(name) && name !== 'default'));
  const behind = new Map<string, Wanted>();
  if (rest.size) {
    for (const { source } of all) {
      out.push(`export * from ${JSON.stringify(source.value)};`);
      if (source.value.startsWith('.')) behind.set(resolve(dirname(file), source.value), rest);
    }
  }
  return { code: out.join('\n'), behind };
}

const nameOf = (node: t.Identifier | t.StringLiteral): string => (t.isIdentifier(node) ? node.name : node.value);
