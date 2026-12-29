import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { mistakesIn } from '../../../src/form/live/sound.js';
import { parseStatements } from '../../../src/form/live/script.js';
import { childrenOf, isTypeOnly } from '../../../src/form/scope.js';
import { unitText } from '../../../src/form/text.js';
import type { FormUnit } from '../../../src/form/types.js';
import { Files } from '../../../src/readers/svelte/files.js';
import { readSvelte } from '../../../src/readers/svelte/index.js';
import { innerParts, isTag, type Fragment } from '../../../src/readers/svelte/nodes.js';
import { parseSvelteFile } from '../../../src/readers/svelte/parse.js';
import { readSvelteWith } from '../../../src/readers/svelte/read.js';
import { Report } from '../../../src/readers/svelte/report.js';
import { samples } from './samples.js';

const NOWHERE = { file: 'a.ts', line: 1, column: 0, endLine: 1, endColumn: 0 };

test('an element that was read and then forgotten is noticed', () => {
  const code = '<div><p>one</p><p>two</p></div>';
  const { unit } = readSvelteWith({ file: 'A.svelte', code, files: new Map() });
  const { view } = unit.components[0]!;
  assert.deepEqual(unit.unread, []);
  assert.ok(view.kind === 'element');
  const second = view.children.pop()!;
  const report = new Report('A.svelte', code);
  parseSvelteFile(code, report);
  report.close(unit);
  assert.deepEqual(report.unread.map((u) => [u.code, u.message.includes('<p>'), u.at.column]), [['svelte-not-read', true, second.at.column]]);
});

test('a form that lost a declaration, or reads a name of its own making, is said to be a mistake', () => {
  const code = '<script>\nlet size = $state(document.title.length)\n</script>\n<p>{size}</p>';
  const input = { file: 'Main.svelte', code, files: new Map([['Main.svelte', code]]) };
  const files = new Files(input.files);
  const unit = (): FormUnit => structuredClone(readSvelte(input));
  assert.deepEqual(mistakesIn(unit(), input, files), []);

  const withoutCell = unit();
  withoutCell.components[0]!.steps = [];
  withoutCell.components[0]!.names.delete('size');
  assert.deepEqual(mistakesIn(withoutCell, input, files), ['The form reads size, which nothing in it declares.']);

  const madeUp = unit();
  const [cell] = madeUp.components[0]!.steps;
  assert.ok(cell?.kind === 'cell');
  cell.init = t.identifier('size1');
  assert.deepEqual(mistakesIn(madeUp, input, files), ['The form reads size1, which nothing in it declares.']);
});

/* ---- nothing is dropped in silence: a mark put anywhere in a sample comes back in the form, or is reported ---- */

const MARK = 'markPlacedHere';

interface Place {
  what: string;
  at: number;
  text: string;
}

/** Every place of a file where a statement, an argument, a member, an attribute, a listener or a child can be added. */
function placesIn(file: string, code: string): Place[] {
  const report = new Report(file, code);
  const parsed = file.endsWith('.svelte') ? parseSvelteFile(code, report)! : null;
  const out: Place[] = [];
  const add = (what: string, at: number | null | undefined, text: string): void => void (typeof at === 'number' && out.push({ what, at, text }));
  const line = (n: t.Node): string => `in line ${n.loc?.start.line}`;
  const statements = (list: t.Statement[], inside: boolean): void => {
    for (const [i, s] of list.entries()) {
      // what stands below a return never runs, and imports may come in any order
      if (list.slice(0, i).some((x) => t.isReturnStatement(x) || t.isThrowStatement(x))) return;
      if (inside || !t.isImportDeclaration(s)) add(`a statement before the ${s.type} ${line(s)}`, s.loc?.start.index, `${MARK}();\n`);
    }
  };
  const visit = (n: t.Node): void => {
    if (isTypeOnly(n)) return;
    if (t.isBlockStatement(n)) statements(n.body, true);
    if (t.isObjectExpression(n)) add(`a member of the object ${line(n)}`, n.loc && n.loc.start.index + 1, `${MARK}: ${MARK}()${n.properties.length ? ',' : ''} `);
    if (t.isArrayExpression(n)) add(`an item of the list ${line(n)}`, n.loc && n.loc.start.index + 1, `${MARK}()${n.elements.length ? ',' : ''} `);
    if (t.isCallExpression(n)) add(`an argument of the call ${line(n)}`, n.loc && n.loc.end.index - 1, `${n.arguments.length ? ', ' : ''}${MARK}()`);
    childrenOf(n).forEach(visit);
  };
  const scripts = parsed ? [parsed.module, parsed.instance] : [parseStatements(code, 'ts', { offset: 0, line: 1, column: 1 }, report, NOWHERE)];
  for (const part of scripts) {
    statements(part, false);
    part.forEach(visit);
  }
  if (!parsed) return out;
  for (const { node } of parsed.code.all()) visit(node);
  const markup = (fragment: Fragment): void => {
    for (const n of fragment.nodes) {
      if (isTag(n) && !/^(?:Title|Svelte(?:Window|Document|Body|Head|Fragment))/.test(n.type)) {
        const where = `<${n.name}> at ${n.start}`;
        const after = n.start + 1 + n.name.length;
        add(`an attribute of ${where}`, after, ` data-more="${MARK}"`);
        add(`an attribute with code of ${where}`, after, ` data-more={${MARK}}`);
        if (n.type !== 'SlotElement') add(`a listener of ${where}`, after, ` onpointerenter={() => ${MARK}()}`);
        const [first] = 'fragment' in n ? n.fragment.nodes : [];
        if (first && !/^(?:textarea|title|option|select|table|tbody|tr)$/.test(n.name)) add(`a child of ${where}`, first.start, `<u>${MARK}</u>`);
      }
      for (const inner of innerParts(n)) markup(inner);
    }
  };
  markup(parsed.fragment);
  return out;
}

const SOURCES = samples().flatMap((s) => Object.keys(s.files).map((file) => ({ id: `${s.id}/${file}`, file, files: s.files })));

/** Places where nothing is lost with a mark: `$inspect` and what it is given are gone from a built page in Svelte too. */
const NEVER_RUNS = new Set([4, 5].map((line) => `five-inspect/Main.svelte: an argument of the call in line ${line}`));

test('a mark put anywhere in a sample comes back in its form, or is reported', () => {
  let placed = 0;
  const lost: string[] = [];
  for (const { id, file, files } of SOURCES) {
    const code = files[file]!;
    assert.deepEqual(readSvelte({ file, code, files: new Map(Object.entries(files)) }).unread, [], id);
    // every third place, begun elsewhere in each file: all kinds of places in all files, in a few seconds
    for (const [i, p] of placesIn(file, code).entries()) {
      if (i % 3 !== id.length % 3) continue;
      placed++;
      const marked = code.slice(0, p.at) + p.text + code.slice(p.at);
      const all = new Map(Object.entries({ ...files, [file]: marked }));
      const holds = (f: string): boolean => {
        const unit = readSvelte({ file: f, code: all.get(f)!, files: all });
        return unit.unread.length > 0 || unitText(unit).toLowerCase().includes(MARK.toLowerCase());
      };
      if (!holds(file) && ![...all.keys()].some((f) => f !== file && holds(f))) lost.push(`${id}: ${p.what}`);
    }
  }
  assert.deepEqual(lost.filter((x) => !NEVER_RUNS.has(x)), []);
  assert.ok(placed > 500, `only ${placed} marks were placed`);
});
