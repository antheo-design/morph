import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_PAGE } from '../page.js';
import { plainly, playAngular, playForm } from './beside.js';
import { component, unitsOf, unreadIn } from './samples.js';

/**
 * Space in a template, against Angular itself: every way to put these pieces next to each other, each in a box of its own,
 * drawn once by Angular and once from the form. What a box says is compared to the letter.
 */
const PIECES = ['<b>e</b>', '{{ word }}', '@if (yes) {<i>i</i>}', '<!-- c -->', 'text', '@for (n of list; track n) {{{ n }} }', '&ngsp;', '<ng-container>g</ng-container>'];
const SPACES = ['', ' ', '\n    '];

/** Three pieces with every space between them, and with and without space at the two ends. */
function rows(): string[] {
  const out: string[] = [];
  for (const a of PIECES) for (const b of PIECES) for (const c of ['<b>e</b>', '{{ word }}', 'text']) for (const one of SPACES) for (const two of SPACES) out.push(`${a}${one}${b}${two}${c}`);
  return out.flatMap((row, i) => [row, i % 2 ? ` ${row}\n` : `\n  ${row} `]);
}

const MEMBERS = "  protected readonly yes = true;\n  protected readonly word = 'w';\n  protected readonly list = [1, 2];";

async function same(template: string, meta = ''): Promise<void> {
  const sample = { files: { 'main.ts': component(template, MEMBERS, { meta }) }, main: 'main.ts', actions: 0 };
  const units = unitsOf(sample.files);
  assert.deepEqual(unreadIn(units), []);
  const [written, read] = [plainly(await playAngular(sample, units)), plainly(await playForm(sample, units))].map((run) => run.log[0]!.page.split(/(?=<section)/));
  assert.ok(written!.length > 1 && !written![0]!.includes('\nerror '), written![0]);
  assert.deepEqual(read, written);
}

for (const part of [0, 1, 2]) {
  test(`every row of pieces shows the space Angular shows (${part + 1} of 3)`, { skip: NO_PAGE }, async () => {
    const boxes = rows().filter((_, i) => i % 3 === part).map((row) => `<section>${row}</section>`);
    assert.ok(boxes.length > 1000);
    await same(boxes.join(''));
  });
}

const PLACES: Record<string, string> = {
  'text that keeps its space': '<pre>\n  a  {{ word }}\n    b <b> c </b>\n</pre><pre>a\n\n b</pre><p ngPreserveWhitespaces>  a  <b>b</b>  </p>',
  'a table, a list and a select': '<table>\n <tbody>\n <tr>\n <td> a </td> <td>b</td>\n </tr>\n </tbody>\n</table> <ul> <li>1</li>  <li> 2 </li> </ul> <select> <option> a </option> <option>b</option> </select>',
  'shapes and text of svg': '<svg> <g> <circle r="1" /> <circle r="2" /> </g> <text> a <tspan>b</tspan> c </text> </svg>',
  'blocks with space inside': '<p>@if (yes) { a } @else { b }</p><p> @for (n of list; track n) { <b>{{ n }}</b> } </p><p>a@switch (word) { @case ("w") { <b>k</b> } }b</p>',
  'a name in the middle of a line': '<p>a @let x = word; b {{ x }}</p><p>@let y = word;{{ y }} {{ y }}</p>',
  'entities and space that never breaks': '<p>a&nbsp;&nbsp;b &amp; c&lt;d&gt; &copy;</p><p>&nbsp;{{ word }}&nbsp;</p><p> &#32; x</p><p><b>a</b>&ngsp;<b>b</b>&ngsp;</p>',
  'lines and tabs inside text': '<p>one\\n\\t two\\n\\n   three  four</p>',
  'space around and inside shown values': '<p> {{ word }}  {{ word }}\\n{{ word }} </p><p>a  {{ word }}  b</p>',
};
for (const [what, view] of Object.entries(PLACES)) {
  test(`${what}: as Angular shows it`, { skip: NO_PAGE }, () => same(`<section>${view}</section>`));
}

test('the option preserveWhitespaces', { skip: NO_PAGE }, () => same('<section>  a  <b>b</b>\n\n  {{ word }}  </section>', 'preserveWhitespaces: true,'));
