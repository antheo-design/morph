/** Import printing shared by every web target: one valid declaration per form, and index files reached by a path. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImportSet, importPath } from '../../src/targets/shared/layout.js';
import { printProgram } from '../../src/targets/shared/markup.js';

test('a namespace import never shares a declaration with named imports', () => {
  const set = new ImportSet();
  set.namespace('../paint', 'paintMaterials');
  set.named('../paint', 'deboss');
  set.named('../paint', 'emboss');
  const text = printProgram(set.declarations());
  assert.match(text, /import \* as paintMaterials from '\.\.\/paint';/);
  assert.match(text, /import \{ deboss, emboss \} from '\.\.\/paint';/);
  assert.doesNotMatch(text, /\* as paintMaterials,/);
});

test('a namespace import goes with a default import in one declaration', () => {
  const set = new ImportSet();
  set.defaultImport('./paint', 'paint');
  set.namespace('./paint', 'all');
  assert.match(printProgram(set.declarations()), /import paint, \* as all from '\.\/paint';/);
});

test('an index file: the folder from outside it, ./index from inside it', () => {
  assert.equal(importPath('src/foil/card.ts', 'src/foil/designs/index.ts'), './designs');
  assert.equal(importPath('src/foil/designs/meadow.ts', 'src/foil/designs/index.ts'), './index');
  assert.equal(importPath('src/foil/designs/sub/x.ts', 'src/foil/designs/index.ts'), '..');
});
