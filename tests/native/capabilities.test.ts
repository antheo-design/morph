import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { capability, CAPABILITY_IDS, type Capability } from '../../src/targets/native/machine/capabilities.js';
import { DEFAULT_MACHINE } from '../../src/targets/native/machine/index.js';
import { PACKAGE_RANGES } from '../../src/targets/native/machine/packages.js';
import { NATIVE_RUNTIME } from '../../src/targets/native/runtime.generated.js';

/** The names a helper exports. */
function exportsOf(code: string): string[] {
  const file = ts.createSourceFile('helper.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return file.statements.flatMap((s) => {
    if (!ts.canHaveModifiers(s) || !ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return [];
    if (ts.isVariableStatement(s)) return s.declarationList.declarations.map((d) => d.name.getText(file));
    return 'name' in s && s.name ? [(s.name as ts.Identifier).text] : [];
  });
}

/** What is wrong with a row: a helper or a name that is not there, a package the output has no version of. */
function faultOf(row: Capability): string | null {
  if ('package' in row.from) return Object.hasOwn(PACKAGE_RANGES, row.from.package) ? null : `${row.from.package} has no version`;
  const piece = NATIVE_RUNTIME[row.from.helper];
  if (!piece) return `no helper ${row.from.helper}`;
  return exportsOf(piece.code).includes(row.name) ? null : `${row.from.helper} exports no ${row.name}`;
}

test('every row of the capability table names something that is there', () => {
  for (const id of CAPABILITY_IDS) assert.equal(faultOf(capability(DEFAULT_MACHINE, id)), null, id);
});

test('the check of the table sees a row that names nothing', () => {
  const row = capability(DEFAULT_MACHINE, 'share');
  assert.equal(faultOf({ ...row, name: 'shareNothing' }), 'browser-share exports no shareNothing');
  assert.equal(faultOf({ ...row, from: { package: 'left-pad' } }), 'left-pad has no version');
});
