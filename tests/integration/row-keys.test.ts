import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';
import { NO_PAGE, openPage } from '../readers/page.js';
import { load, play } from '../readers/side-by-side.js';
import { plainly as comparable, playVue } from '../readers/vue/beside.js';

const converted = async (code: string): Promise<Record<string, string>> => {
  const project = tempProject({ 'T.tsx': code });
  try {
    const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false });
    assert.deepEqual(targets.map((x) => [x.target, x.status]), [['vue', 'clean'], ['svelte', 'clean'], ['angular', 'clean']]);
    return Object.fromEntries(targets.flatMap((x) => x.files.map((f) => [f.path, f.contents])));
  } finally {
    project.remove();
  }
};

/** Pressing a page moves the gaps, so the pages change place among the rows. */
const PAGES = `import { useState } from 'react';
type Item = number | 'gap';
const around = (page: number): Item[] => (page < 3 ? [1, 2, 3, 'gap', 9] : [1, 'gap', page - 1, page, page + 1, 'gap', 9]);
export default function T() {
  const [page, setPage] = useState(1);
  return (
    <nav>
      {around(page).map((item, i) =>
        item === 'gap' ? <span key={\`gap-\${i}\`}>...</span> : <button key={item} aria-current={item === page} onClick={() => setPage(item)}>{item}</button>,
      )}
    </nav>
  );
}
`;
const SKIPPED = `import { useState } from 'react';
const ROWS = [{ id: 'a', on: true }, { id: 'b', on: false }, { id: 'c', on: true }];
export default function T() {
  const [all, setAll] = useState(false);
  return <ul onClick={() => setAll(!all)}>{ROWS.map((row) => (row.on || all) && <li key={row.id}>{row.id}</li>)}</ul>;
}
`;

/** A row of two elements, each with a key: one that is always the same, one that says whose input it is. */
const PARTS = `import { Fragment, useState } from 'react';
export default function T() {
  const [first, setFirst] = useState('ann');
  return (
    <dl>
      <dt><button onClick={() => setFirst(first === 'ann' ? 'bob' : 'ann')}>swap</button></dt>
      {[first, 'cat'].map((who, i) => <Fragment key={i}><dt key={who}><input aria-label={who} /></dt><dd key="about">{who}</dd></Fragment>)}
      {[1, 2].map((n) => <Fragment key={n}><dt key="name">{n}</dt><dd key="about">{n * 2}</dd></Fragment>)}
    </dl>
  );
}
`;

describe('rows that differ', () => {
  it('may be parts with keys of their own', async () => {
    const files = await converted(PARTS);
    assert.match(files['T.vue']!, /<template v-for="\(who, i\) in \[first, 'cat'\]" :key="i">\s*<template v-if="true"\s*><dt :key="who">/);
    assert.match(files['T.vue']!, /<template v-for="n in \[1, 2\]" :key="n">\s*<dt>\{\{ n \}\}<\/dt>/);
    assert.doesNotMatch(files['T.vue']!, /key="(?:name|about)"/);
  });

  it('are known by the key each says for itself, on the loop', async () => {
    const files = await converted(PAGES);
    assert.match(files['T.vue']!, /<template v-for="\(item, i\) in around\(page\)" :key="item === 'gap' \? `gap-\$\{i\}` : item">/);
    assert.doesNotMatch(files['T.vue']!, /v-else[^>]*:key/);
    assert.match(files['T.svelte']!, /\{#each around\(page\) as item, i \(item === 'gap' \? `gap-\$\{i\}` : item\)\}/);
    assert.doesNotMatch(files['T.svelte']!, /\{#key/);
    assert.match(files['t.ts']!, /track item === 'gap' \? \\`gap-\\\$\{i\}\\` : item;/);
  });

  it('go by their place where they show nothing', async () => {
    const files = await converted(SKIPPED);
    assert.match(files['T.vue']!, /v-for="\(row, index\) in ROWS" :key="row\.on \|\| all \? row\.id : `row \$\{index\}`"/);
    assert.match(files['T.svelte']!, /as row, index \(row\.on \|\| all \? row\.id : `row \$\{index\}`\)/);
  });

  for (const [name, code] of Object.entries({ PAGES, SKIPPED, PARTS })) {
    it(`the same is shown as in React: ${name}`, { skip: NO_PAGE }, async () => {
      const { 'T.vue': vue } = await converted(code);
      const react = comparable(await play((await load(code, 'T.tsx', null)).default, {}, 20));
      assert.deepEqual(comparable(await playVue({ files: { 'T.vue': vue! }, main: 'T.vue', actions: 20 })), react);
    });
  }

  it('a pressed page is the same button after its place changed', { skip: NO_PAGE }, async () => {
    const { 'T.vue': vue } = await converted(PAGES);
    await openPage();
    /** How often a page that was pressed is still there when the next one is. */
    const kept = async (code: string): Promise<number> => {
      let count = 0;
      let last: Element | null = null;
      const watch = (e: Event): void => {
        if (last?.isConnected) count++;
        last = (e.target as Element).closest('button');
      };
      document.addEventListener('click', watch, true);
      await playVue({ files: { 'T.vue': code }, main: 'T.vue', actions: 20 });
      document.removeEventListener('click', watch, true);
      return count;
    };
    const byPlace = vue!.replace(/ :key="item === 'gap'[^"]*"/, '').replace('v-else', 'v-else :key="item"');
    assert.notEqual(byPlace, vue);
    const [now, before] = [await kept(vue!), await kept(byPlace)];
    assert.ok(now > before, `${now} with the key on the row, ${before} with it on the button`);
  });
});

describe('an attribute alone', () => {
  it('is the word true where React writes the word', async () => {
    const files = await converted(`export default function T() {
  return <div><i aria-hidden data-mark contentEditable>x</i><input disabled readOnly /></div>;
}
`);
    for (const file of ['T.vue', 'T.svelte', 't.ts']) {
      assert.match(files[file]!, /<i aria-hidden="true" data-mark="true" contenteditable="true"/, file);
      assert.match(files[file]!, /<input disabled readonly/, file);
    }
  });
});
