import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_PAGE } from '../page.js';
import { plainly, playForm, playSvelte, unitsOf } from './beside.js';
import { unreadIn } from './samples.js';

/**
 * Space in a template, against Svelte itself: every way to put these pieces next to each other, each in a box of its own,
 * drawn once by Svelte and once from the form. What a box says is compared to the letter.
 */
const PIECES = ['<b>e</b>', '{word}', '{#if yes}<i>i</i>{/if}', '<!-- c -->', 'text', '{#each list as n}{n} {/each}', '{@const x = word}'];
const SPACES = ['', ' ', '\n    '];

/** Three pieces with every space between them, and with and without space at the two ends. */
function rows(): string[] {
  const out: string[] = [];
  for (const a of PIECES) for (const b of PIECES) for (const c of ['<b>e</b>', '{word}', 'text']) for (const one of SPACES) for (const two of SPACES) out.push(`${a}${one}${b}${two}${c}`);
  return out.flatMap((row, i) => [row, i % 2 ? ` ${row}\n` : `\n  ${row} `]).filter((row) => row.split('{@const').length < 3);
}

const SCRIPT = `<script>\nlet yes = $state(true);\nlet word = $state('w');\nlet list = [1, 2];\n</script>\n`;

async function same(code: string): Promise<void> {
  const sample = { files: { 'Main.svelte': code }, main: 'Main.svelte', actions: 0 };
  const units = unitsOf(sample.files);
  assert.deepEqual(unreadIn(units), []);
  const [written, read] = [plainly(await playSvelte(sample)), plainly(await playForm(sample, units))].map((run) => run.log[0]!.page.split(/(?=<section)/));
  assert.ok(written!.length > 1 && !written![0]!.includes('\nerror '), written![0]);
  assert.deepEqual(read, written);
}

for (const part of [0, 1, 2]) {
  test(`every row of pieces shows the space Svelte shows (${part + 1} of 3)`, { skip: NO_PAGE }, async () => {
    // a constant has its place under a block
    const boxes = rows().filter((_, i) => i % 3 === part).map((row) => `{#if yes}<section>${row.includes('@const') ? `{#if yes}${row}{/if}` : row}</section>{/if}`);
    assert.ok(boxes.length > 500);
    await same(SCRIPT + boxes.join(''));
  });
}

const PLACES: Record<string, string> = {
  'text that keeps its space': '<pre>\n  a  {word}\n    b <b> c </b>\n</pre><pre>a\n\n b</pre>',
  'a table, a list and a select': '<table>\n <tbody>\n <tr>\n <td> a </td> <td>b</td>\n </tr>\n </tbody>\n</table> <ul> <li>1</li>  <li> 2 </li> </ul> <select> <option> a </option> <option>b</option> </select>',
  'shapes and text of svg': '<svg> <g> <circle r="1" /> <circle r="2" /> </g> <text> a <tspan>b</tspan> c </text> </svg>',
  'blocks with space inside': '<p>{#if yes} a {:else} b {/if}</p><p> {#each list as n} <b>{n}</b> {/each} </p><p>a{#key word} <b>k</b> {/key}b</p>',
  'entities and space that never breaks': '<p>a&nbsp;&nbsp;b &amp; c&lt;d&gt; &copy;</p><p>&nbsp;{word}&nbsp;</p><p> &#32; x</p>',
  'lines and tabs inside text': '<p>one\n\t two\n\n   three  four</p>',
};
for (const [what, view] of Object.entries(PLACES)) {
  test(`${what}: as Svelte shows it`, { skip: NO_PAGE }, () => same(`${SCRIPT}<section>${view}</section>`));
}

// a file from Windows ends its lines with \r\n; this one is written so that any checkout has them
const WINDOWS = {
  'text and attributes of elements': '<pre>\n  a\n    b {word}\n  c\n</pre><p title="one\n two">x\n y</p><p title="one\n {word}">z</p>',
  'the first line of a pre': '<pre>\n<b>a</b>\n</pre>',
};
for (const [what, view] of Object.entries(WINDOWS)) {
  // `word` is a prop here: nothing about it is known while Svelte compiles
  test(`${what} in a file with Windows line ends: as Svelte shows it`, { skip: NO_PAGE }, () => same(`<script>\nlet { word = 'w' } = $props();\n</script>\n<section>${view}</section>`.replace(/\n/g, '\r\n')));
}

test('the option preserveWhitespace', { skip: NO_PAGE }, () => same(`<svelte:options preserveWhitespace />\n${SCRIPT}<section>  a  <b>b</b>\n\n  {word}  </section>`));
