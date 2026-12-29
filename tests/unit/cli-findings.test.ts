/** What a person is shown of a long list of findings (src/cli/format diagnosticLines): each cause once, nothing silently. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticLines } from '../../src/cli/format.js';
import type { Diagnostic } from '../../src/types.js';

const at = (severity: Diagnostic['severity'], code: string, message: string, line = 1): Diagnostic => ({ severity, code, message, file: 'menu.tsx', line });
const part = (name: string, line: number): Diagnostic => at('error', 'react-library', `<Menu.${name}> (Radix menubar ${name}): the Radix package menubar has no Vue counterpart in morph's map of reka-ui; not converted.`, line);

test('a library that is not converted is one finding, and what follows from it is folded and counted', () => {
  const lines = diagnosticLines([
    part('Root', 3),
    part('Item', 9),
    part('Label', 12),
    at('error', 'react-library', 'radix-ui is a React-only library with no automatic Vue counterpart.'),
    at('error', 'angular-dynamic-tag', '<Menu.Root> is a component held in a variable or of unknown origin; it is not converted.'),
    at('error', 'angular-dynamic-tag', '<Other.Root> is a component held in a variable or of unknown origin; it is not converted.'),
    at('warning', 'type-error', 'menu.vue: line 4: TS2351: This expression is not constructable.'),
  ]);
  assert.equal(lines.length, 3, lines.join('\n'));
  assert.match(lines[0] ?? '', /menu\.tsx:3: <Menu\.Root> .* \(2 more parts of it in this file\)$/);
  assert.match(lines[1] ?? '', /<Other\.Root>/, 'a tag that is not of that library keeps its line');
  assert.match(lines[2] ?? '', /^1 type error in the unfinished output.*--json lists them/);
});

test('type errors keep their lines when nothing else is wrong, and a long list says how much more there is', () => {
  const errors = Array.from({ length: 11 }, (_, i) => at('warning', 'type-error', `TS2322: number ${i}`, i));
  const lines = diagnosticLines(errors);
  assert.equal(lines.length, 9);
  assert.match(lines[7] ?? '', /number 7$/);
  assert.equal(lines[8], '[warning] type-error: 3 more like these (--json lists them all)');
});
