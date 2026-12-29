import * as t from '@babel/types';
import { parseSource } from '../../src/analyzer/parse.js';
import { unitText } from '../../src/form/text.js';
import { rewriteNames, type Piece } from '../../src/form/rename.js';
import { declaredBy, declaringScope, namesOf, type Scope } from '../../src/form/scope.js';
import type { FormUnit, Unread } from '../../src/form/types.js';
import { readReactFile } from '../../src/readers/react/index.js';
import { writeReact } from '../../src/writers/react/index.js';

export interface RoundTrip {
  unit: FormUnit;
  code: string | null;
  refused: Unread[];
  /** the first lines where the form of the written file is another one; null when the two are equal */
  difference: string | null;
}

/** Reads a React file, writes its form and reads that again: whatever the writer lost or changed shows as a difference. */
export async function roundTrip(code: string, file = 'card.tsx', files: ReadonlyMap<string, string> = new Map()): Promise<RoundTrip> {
  const { unit } = readReactFile({ file, code, files });
  const before = readReactFile({ file, code, files }).unit;
  const { code: written, refused } = await writeReact(unit);
  if (written === null) return { unit, code: null, refused, difference: refused.map((r) => `${r.code} ${r.at.line}:${r.at.column} ${r.message}`).join('\n') };
  const again = readReactFile({ file, code: written, files }).unit;
  return { unit, code: written, refused, difference: formDifference(before, again) ?? exportDifference(code, written, file) };
}

/** What a file exports, by name. The form has no field for all of it, so this looks at the files themselves. */
function exportDifference(a: string, b: string, file: string): string | null {
  const [x, y] = [exportsOf(a, file), exportsOf(b, file)];
  return x === y ? null : `exports\n- ${x}\n+ ${y}`;
}

function exportsOf(code: string, file: string): string {
  const names: string[] = [];
  for (const s of parseSource(code, file).program.body) {
    if (t.isExportDefaultDeclaration(s)) names.push('default');
    if (t.isExportAllDeclaration(s)) names.push(`* from ${s.source.value}`);
    if (!t.isExportNamedDeclaration(s)) continue;
    for (const x of s.specifiers) names.push(t.isExportSpecifier(x) && t.isStringLiteral(x.exported) ? x.exported.value : (x as t.ExportSpecifier).exported.type === 'Identifier' ? ((x as t.ExportSpecifier).exported as t.Identifier).name : '');
    if (t.isVariableDeclaration(s.declaration)) names.push(...s.declaration.declarations.flatMap((d) => namesOf(d.id)));
    else if (t.isTSInterfaceDeclaration(s.declaration) || t.isTSTypeAliasDeclaration(s.declaration)) names.push(s.declaration.id.name);
    else if (s.declaration) names.push(...declaredBy(s.declaration));
  }
  return names.sort().join(', ');
}

/** Where two forms differ. The names of locals may, as long as each is used alike. */
export function formDifference(a: FormUnit, b: FormUnit): string | null {
  return firstDifference(formLines(a), formLines(b)) && firstDifference(formLines(numberLocals(a)), formLines(numberLocals(b)));
}

/** Gives every name declared inside a step or a view the number of its first use. */
function numberLocals(unit: FormUnit): FormUnit {
  let n = 0;
  const numbers = new Map<Scope, Map<string, string>>();
  const number = (piece: Piece): Piece =>
    rewriteNames(piece, (name, scope) => {
      const at = declaringScope(scope, name);
      if (!at) return null;
      const of = numbers.get(at) ?? new Map<string, string>();
      numbers.set(at, of);
      if (!of.has(name)) of.set(name, `local${++n}`);
      return of.get(name)!;
    });
  for (const c of unit.components) {
    for (const s of c.steps) for (const v of Object.values(s).flat()) if (v && typeof v === 'object' && 'type' in v) number(v as Piece);
    number(c.view);
  }
  return unit;
}

/**
 * A form as lines. What the reader took on trust is about the source's wording, and neither the order of imports nor how a
 * literal or a key is spelled (`"a"`, `1.0`, `{ size: size }`) says anything.
 */
export function formLines(unit: FormUnit): string[] {
  plainLiterals(unit);
  const { trusted: _, ...rest } = unit;
  const imports = [...unit.imports].sort((a, b) => (key(a) < key(b) ? -1 : 1));
  return unitText({ ...rest, imports }).split('\n');
}

function plainLiterals(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const node = value as t.Node;
  if (t.isStringLiteral(node) || t.isNumericLiteral(node)) delete node.extra;
  if (t.isObjectProperty(node) && !node.computed) {
    if (t.isStringLiteral(node.key) && t.isValidIdentifier(node.key.value, false)) node.key = t.identifier(node.key.value);
    const target = t.isAssignmentPattern(node.value) ? node.value.left : node.value;
    node.shorthand = t.isIdentifier(node.key) && t.isIdentifier(target, { name: node.key.name });
  }
  for (const [name, inner] of Object.entries(value)) {
    if (name === 'loc' || name === 'at') continue;
    // parentheses in a type are the printer's matter
    let bare: unknown = inner;
    while (t.isTSParenthesizedType(bare as t.Node)) bare = (value as Record<string, unknown>)[name] = (bare as t.TSParenthesizedType).typeAnnotation;
    plainLiterals(bare);
  }
}

const key = (i: FormUnit['imports'][number]): string => `${i.from} ${i.imported} ${i.local}`;

export function firstDifference(a: readonly string[], b: readonly string[]): string | null {
  const i = a.findIndex((l, n) => l !== b[n]);
  if (i < 0 && a.length === b.length) return null;
  const at = i < 0 ? a.length : i;
  const around = (lines: readonly string[], mark: string): string => lines.slice(Math.max(0, at - 1), at + 4).map((l) => `${mark} ${l}`).join('\n');
  return `line ${at + 1}\n${around(a, '-')}\n${around(b, '+')}`;
}
