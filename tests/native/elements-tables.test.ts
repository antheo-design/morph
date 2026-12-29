import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { ARIA, ROLES, nativeRole } from '../../src/targets/native/elements/access.js';
import { ARIA_TAKEN, TAKES } from '../../src/targets/native/elements/takes.js';
import { PACKAGE_ROOT } from '../helpers.js';

const RUNTIME = join(PACKAGE_ROOT, 'native-runtime');

/** The props of every component of the helpers, by its name. React Native's own types are not in this checkout: what the helpers declare themselves is. */
function propsOfHelpers(): Map<string, Set<string>> {
  const files = readdirSync(RUNTIME).filter((f) => /^(?:element|form|canvas)-.*\.tsx$/.test(f)).map((f) => join(RUNTIME, f));
  const program = ts.createProgram(files, { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, strict: true, noEmit: true, types: [] });
  const checker = program.getTypeChecker();
  const found = new Map<string, Set<string>>();
  for (const file of files) {
    const source = program.getSourceFile(file);
    for (const statement of source?.statements ?? []) {
      const props = ts.isFunctionDeclaration(statement) && statement.name && /^[A-Z]/.test(statement.name.text) ? statement.parameters[0] : undefined;
      if (props && ts.isFunctionDeclaration(statement)) found.set(statement.name?.text ?? '', new Set(checker.getPropertiesOfType(checker.getTypeAtLocation(props)).map((p) => p.name)));
    }
  }
  return found;
}

test('the props the writer hands to a helper are props it has', () => {
  const helpers = propsOfHelpers();
  const missing: string[] = [];
  for (const [name, taken] of Object.entries(TAKES)) {
    const props = helpers.get(name);
    assert.ok(props, `no helper component ${name}`);
    assert.ok(props.size > 3, `${name} has only ${[...props].join(', ')}: its types were not read`);
    // `data-*` goes to any of them
    missing.push(...taken.filter((prop) => !props.has(prop) && !prop.startsWith('data-')).map((prop) => `${name} ${prop}`));
  }
  assert.deepEqual(missing, []);
});

/** The strings of a list or the keys and values of a record in a helper, by the name it is declared with. */
function declared(file: string, name: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(join(RUNTIME, file), 'utf8'), ts.ScriptTarget.Latest, true);
  const words: string[] = [];
  const collect = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.initializer)) words.push(`${node.name.getText(source)} ${node.initializer.text}`);
    else if (ts.isStringLiteral(node)) words.push(node.text);
    else ts.forEachChild(node, collect);
  };
  ts.forEachChild(source, function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name && node.initializer) collect(node.initializer);
    else ts.forEachChild(node, visit);
  });
  assert.ok(words.length, `no ${name} in ${file}`);
  return words;
}

test('a role is the same whether it is known when converting or when it runs', () => {
  // the helper's list is checked against React Native's own Role type when the helpers are
  assert.deepEqual([...ROLES].sort(), declared('element-props.ts', 'ROLES').sort());
  for (const pair of declared('element-props.ts', 'NEAREST')) {
    const [role = '', nearest] = pair.split(' ');
    assert.equal(nativeRole(role), nearest, role);
  }
  assert.equal(nativeRole('mark'), null);
});

test('ARIA that has a rule for a plain element is also read from a spread', () => {
  // a role description is a hint, which only the writer gives
  assert.deepEqual([...ARIA.keys()].filter((name) => !ARIA_TAKEN.includes(name)), ['aria-roledescription']);
});
