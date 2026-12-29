import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as t from '@babel/types';
import { packageName, isAliased, type Project } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';

/** A version range of a registry. `file:../ui`, `workspace:*` or a git address say something about one machine or project only. */
export const RANGE = /^[\w.^~<>=|*+ -]{1,200}$/;

/**
 * The npm packages the code imports, by name, with the version the project asks for: from the nearest package.json that
 * lists the package, else the one that is installed, else any.
 */
export function packagesOf(nodes: readonly GraphNode[], project: Project): Map<string, string> {
  const names = new Set(nodes.flatMap(importsOf).filter((from) => !/^[./#]|^node:/.test(from) && !isAliased(from, project)).map(packageName));
  return new Map([...names].sort().map((name) => [name, versionOf(name, project.root)]));
}

/** What a file imports, also where it only names a type or loads something later. */
export function importsOf(node: GraphNode): string[] {
  const out: string[] = [];
  if (node.css || node.data) return out;
  t.traverseFast(parseSource(node.code, node.file).program, (piece) => {
    const from = sourceOf(piece);
    if (from) out.push(from);
  });
  return out;
}

function sourceOf(n: t.Node): string | undefined {
  if (t.isImportDeclaration(n) || t.isExportAllDeclaration(n) || t.isExportNamedDeclaration(n)) return n.source?.value;
  if (t.isCallExpression(n) && t.isImport(n.callee) && t.isStringLiteral(n.arguments[0])) return n.arguments[0].value;
  return t.isTSImportType(n) && t.isStringLiteral(n.argument) ? n.argument.value : undefined;
}

function versionOf(name: string, root: string): string {
  let installed: string | undefined;
  for (let dir = root; ; dir = dirname(dir)) {
    const manifest = jsonAt(join(dir, 'package.json'));
    for (const list of ['dependencies', 'peerDependencies', 'devDependencies']) {
      const range = textIn(manifest?.[list], name);
      if (range !== undefined && RANGE.test(range)) return range;
    }
    installed ??= textIn(jsonAt(join(dir, 'node_modules', name, 'package.json')), 'version');
    if (dirname(dir) === dir) return installed ?? '*';
  }
}

function jsonAt(file: string): Record<string, unknown> | null {
  if (!existsSync(file)) return null;
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const textIn = (value: unknown, name: string): string | undefined => {
  const found = isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined;
  return typeof found === 'string' ? found : undefined;
};
