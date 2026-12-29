import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile } from 'svelte/compiler';
import { scopedCss } from '../../../src/writers/react/live/scoped-css.js';

/** What Svelte itself makes of the sheet, with the class it gives its elements written as the attribute ours have. */
function bySvelte(css: string, markup: string): string {
  const made = compile(`${markup}<style>${css}</style>`, { generate: 'client', css: 'external', filename: 'card.svelte', cssHash: () => 'data-s' }).css!.code;
  return made.replaceAll('.data-s', '[data-s]').trim();
}

const MARKUP = `<section class="card"><p class="on"><b>x</b><i>y</i></p><a href="#x">z</a></section>`;

for (const [name, css] of Object.entries({
  'a class, a tag and what is inside': '.card { color: red } .card p > b { top: 0 }',
  'states and parts of an element': '.card:hover p::before, a:focus-visible::after { color: red }',
  'every element, and an attribute': '.card * { margin: 0 } a[href] { color: red }',
  'what is asked of any element': ':global(body.dark) .card { color: red } .card :global(.icon) { top: 0 }',
  'a class somebody else puts on': '.card:global(.wide) p { color: red }',
  'selectors inside a selector': '.card:not(.off) p:has(b) { color: red } :is(.card, .on) b { top: 0 }',
  'a rule in a rule, and under a condition': '.card { color: red; p { top: 0; &:hover { top: 1px } } @media (width > 10px) { b { top: 0 } } } @media print { .on { top: 0 } }',
  'animations by name': '@keyframes turn { to { rotate: 1turn } } @keyframes -global-all { to { top: 0 } } .on { animation: turn 1s linear, all 2s } b { animation-name: turn }',
})) {
  test(`scoped like Svelte does it: ${name}`, () => {
    const mine = scopedCss(css, 'data-s', 'svelte');
    assert.deepEqual(mine.problems, []);
    assert.equal(mine.css, bySvelte(css, MARKUP));
    assert.notEqual(mine.css, css);
  });
}

test('Angular counts every part, and has selectors for elements React does not have', () => {
  assert.equal(scopedCss('.card p > b { top: 0 }', 'data-s', 'angular').css, '.card[data-s] p[data-s] > b[data-s] { top: 0 }');
  assert.equal(scopedCss(':host { display: block }', 'data-s', 'angular').problems.length, 1);
  assert.equal(scopedCss('::ng-deep .x { top: 0 }', 'data-s', 'angular').problems.length, 1);
});
