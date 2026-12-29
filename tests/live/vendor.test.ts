import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { thinned } from '../../src/live/barrels.js';
import { buildVendor, covers, onShelf, together } from '../../src/live/vendor.js';

const many = (n: number): string => Array.from({ length: n }, (_, i) => `export { default as Icon${i}, default as Old${i} } from './icons/${i}.js';`).join('\n');

/** A folder with a package of icons in it, one file each, and a file that says which were read. */
function icons(main: string, more: Record<string, string> = {}): { root: string; file: (name: string) => string; remove: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'morph-vendor-'));
  const pkg = join(root, 'node_modules/icons');
  mkdirSync(join(pkg, 'icons'), { recursive: true });
  const files: Record<string, string> = { 'package.json': '{ "name": "icons", "type": "module", "exports": "./main.js" }', 'main.js': main, ...more };
  for (let i = 0; i < 80; i++) files[`icons/${i}.js`] = `export default 'icon ${i}';`;
  for (const [name, code] of Object.entries(files)) writeFileSync(join(pkg, name), code);
  return { root, file: (name) => join(pkg, name), remove: () => rmSync(root, { recursive: true, force: true }) };
}

describe('files that only hand on others', () => {
  it('keeps what is asked for, under every name it has', () => {
    const pack = icons(`import * as all from './icons/index.js';\nexport { all as icons };\n${many(80)}`);
    assert.equal(thinned(pack.file('main.js'), new Set(['Icon3', 'Old7']))?.code, `export { default as Icon3 } from "./icons/3.js";\nexport { default as Old7 } from "./icons/7.js";`);
    // the list of all is only read when somebody wants it
    assert.equal(thinned(pack.file('main.js'), new Set(['icons']))?.code, `import * as all from './icons/index.js';\nexport { all as icons };`);
    assert.equal(thinned(pack.file('main.js'), null), null);
    pack.remove();
  });

  it('follows a file that hands on everything of another', () => {
    const pack = icons(`export * from './icons/index.js';\nexport { default as own } from './icons/1.js';`, { 'icons/index.js': many(80) });
    const main = thinned(pack.file('main.js'), new Set(['Icon3', 'own']));
    assert.deepStrictEqual([...(main?.behind ?? [])], [[resolve(pack.file('icons/index.js')), new Set(['Icon3'])]]);
    pack.remove();
  });

  it('leaves alone a file that does something, or is small', () => {
    const pack = icons(`${many(80)}\nglobalThis.touched = true;`, { 'small.js': many(3), 'effect.js': `import './icons/1.js';\n${many(80)}` });
    for (const name of ['main.js', 'small.js', 'effect.js']) assert.equal(thinned(pack.file(name), new Set(['Icon1'])), null, name);
    pack.remove();
  });
});

describe('packages in a script of their own', () => {
  const run = (js: string, shelf: string): Record<string, unknown> => {
    const page: Record<string, unknown> = {};
    page.globalThis = page;
    vm.runInNewContext(`${shelf}\n${js}`, page);
    return page;
  };

  it('takes imports out of a module and says what it needs', async () => {
    const pack = icons(many(80), { 'read.js': '' });
    const { js, needs } = onShelf(`import { Icon1, Icon2 as two } from "icons";\nimport { default as d } from "icons/deep";\nimport "icons/effect";\nglobalThis.out = [Icon1, two];\nglobalThis.later = import("icons/late");\n`);
    assert.deepStrictEqual([...needs].map(([path, names]) => [path, names && [...names]]), [['icons', ['Icon1', 'Icon2']], ['icons/deep', ['default']], ['icons/effect', []], ['icons/late', null]]);
    assert.doesNotMatch(js, /^import/m);
    const wants = new Map([['icons', needs.get('icons') ?? null]]);
    const vendor = await buildVendor(wants, pack.root, []);
    assert.deepStrictEqual([/icon 1"/.test(vendor.js), /icon 2"/.test(vendor.js), /icon 3"/.test(vendor.js)], [true, true, false]);
    const page = run(onShelf(`import { Icon1, Icon2 as two } from "icons";\nglobalThis.out = [Icon1, two].join();\n`).js, vendor.js);
    assert.equal(page.out, 'icon 1,icon 2');
    pack.remove();
  });

  it('gives a package whole when another package reads it too', async () => {
    const pack = icons(many(80));
    mkdirSync(join(pack.root, 'node_modules/kit'), { recursive: true });
    writeFileSync(join(pack.root, 'node_modules/kit/package.json'), '{ "name": "kit", "type": "module", "exports": "./main.js" }');
    writeFileSync(join(pack.root, 'node_modules/kit/main.js'), `import * as all from 'icons';\nexport const fifth = () => all.Icon5;`);
    const needs = new Map([['icons', new Set(['Icon1'])], ['kit', new Set(['fifth'])]]);
    const { js } = await buildVendor(needs, pack.root, []);
    assert.equal(run(onShelf(`import { fifth } from "kit";\nglobalThis.out = fifth();`).js, js).out, 'icon 5');
    pack.remove();
  });

  it('says which package is missing', async () => {
    const pack = icons('');
    await assert.rejects(buildVendor(new Map([['not-there', new Set(['x'])]]), pack.root, []), /The project has no not-there: install it to see this version\./);
    pack.remove();
  });

  it('knows when what was built is enough', () => {
    const built = new Map([['a', new Set(['x', 'y'])], ['b', null]]);
    assert.ok(covers(built, new Map([['a', new Set(['x'])], ['b', new Set(['any'])]])));
    assert.ok(!covers(built, new Map([['a', new Set(['z'])]])));
    assert.ok(!covers(built, new Map([['a', null]])));
    assert.ok(!covers(built, new Map([['c', new Set()]])));
    const both = together(built, new Map([['a', new Set(['z'])], ['b', new Set(['q'])], ['c', new Set(['w'])]]));
    assert.deepStrictEqual([...both].map(([p, n]) => [p, n && [...n]]), [['a', ['x', 'y', 'z']], ['b', null], ['c', ['w']]]);
  });
});
