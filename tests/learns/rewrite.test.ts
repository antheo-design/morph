import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyRules, compiledRules } from '../../src/learns/rewrite.js';
import type { Rule } from '../../src/learns/rule.js';
import { PICKED, RIGHT_OF_KIND, ROWS, TWICE, WRAPPED } from './rules.js';

const plain = (code: string): string => code.replace(/\s+/g, ' ').trim();
/** What a rule makes of a file; null and the reason when it leaves it alone. */
function using(rule: Rule, code: string): { code: string | null; why: string[]; lines?: number[] } {
  const why: string[] = [];
  const out = applyRules(code, 'T.tsx', compiledRules([rule]), (reason) => why.push(reason));
  return { code: out && plain(out.code), why, ...(out ? { lines: out.lines } : {}) };
}
const row = (body: string, imports = ''): string => `${imports}export function T({ list, on }: P) { return ${body}; }`;

describe('a rule is used where the code is like its pattern', () => {
  it('whatever the layout, the types and the names', () => {
    assert.equal(using(ROWS, row('<ul>{(list as Row[]).map((r) => [<li>{r.a}</li>, <li key="b">{r.b}</li>])}</ul>')).code, plain("import { Fragment } from 'react'; export function T({ list, on }: P) { return <ul>{(list as Row[]).map((r, index) => { return <Fragment key={index}><li>{r.a}</li><li key=\"b\">{r.b}</li></Fragment>; })}</ul>; }"));
    assert.equal(using(ROWS, row('<ul>{list.map(function ({ a }, i) { const b = a + i; return ([<li key="1">{b}</li>]); })}</ul>')).code, plain("import { Fragment } from 'react'; export function T({ list, on }: P) { return <ul>{list.map(({ a }, i) => { const b = a + i; return <Fragment key={i}><li key=\"1\">{b}</li></Fragment>; })}</ul>; }"));
  });

  it("with React's own names as the file has them", () => {
    assert.match(using(ROWS, row('<ul>{list.map((r) => [<li/>])}</ul>', "import * as React from 'react';\n")).code!, /<React\.Fragment key=\{index\}><li\/><\/React\.Fragment>/);
    assert.match(using(ROWS, row('<ul>{list.map((r) => [<li/>])}</ul>', "import { Fragment as F } from 'react';\n")).code!, /^import \{ Fragment as F \} from 'react'; export .*<F key=\{index\}><li\/><\/F>/);
    // a Fragment of the file's own is not React's
    assert.match(using(ROWS, `${row('<ul>{list.map((r) => [<li/>])}</ul>')}\nfunction Fragment() { return null; }`).code!, /^import \{ Fragment as Fragment2 \} from 'react'; .*<Fragment2 key=\{index\}>/);
  });

  it('with new names that nothing else has', () => {
    assert.match(using(ROWS, row('<ul title={index}>{list.map((r) => [<li>{index}</li>])}</ul>')).code!, /map\(\(r, index2\) => \{ return <Fragment key=\{index2\}><li>\{index\}<\/li>/);
    const twice = using(WRAPPED, 'export function T({ a, b }) { const inside = 1; let x = <i/>; if (a) x = <b>{x}</b>; let y = <u/>; if (b) y = <s>{y}</s>; return <p title={inside}>{x}{y}</p>; }').code!;
    assert.match(twice, /const inside2 = <i\/>; const x = a \? \(<b>\{inside2\}<\/b>\) : inside2; const inside3 = <u\/>; const y = b \? \(<s>\{inside3\}<\/s>\) : inside3;/);
  });

  it('and says for each line where it came from', () => {
    const code = "import { useState } from 'react';\n\nexport function T({ list }) {\n  return (\n    <ul>\n      {list.map((r) => {\n        const a = r.a;\n        return [\n          <li>{a}</li>,\n          <li/>,\n        ];\n      })}\n      <li>last</li>\n    </ul>\n  );\n}\n";
    const out = applyRules(code, 'T.tsx', compiledRules([ROWS]))!;
    assert.deepEqual(out.used, [{ rule: 'rows-of-parts', line: 6, lastLine: 12 }]);
    const now = out.code.split('\n');
    assert.equal(out.lines.length, now.length);
    const lineOf = (text: string): number => out.lines[now.findIndex((l) => l.includes(text))]!;
    assert.equal(lineOf('last'), 13);
    assert.equal(lineOf('export function'), 3);
    assert.ok(lineOf('const a = r.a') >= 6 && lineOf('const a = r.a') <= 12);
  });
});

describe('a rule leaves alone what only looks like its pattern', () => {
  const alone = (rule: Rule, code: string, says?: RegExp): void => {
    const { code: out, why } = using(rule, code);
    assert.equal(out, null, code);
    if (says) assert.match(why.join('\n'), says);
  };
  it('code that somebody else looks at before React shows it', () => {
    alone(ROWS, row('<Tabs>{list.map((r) => [<li/>])}</Tabs>'));
    alone(ROWS, row('<Tabs items={list.map((r) => [<li/>])}/>'));
    alone(ROWS, `export function T({ list }) { const rows = list.map((r) => [<li/>]); return <ul>{rows.flat()}</ul>; }`);
    alone(ROWS, `const rows = (list) => list.map((r) => [<li/>]);`);
  });
  it('a function with more to it', () => {
    alone(ROWS, row('<ul>{list.map((r) => { if (!r) return null; return [<li/>]; })}</ul>'), /return/);
    alone(ROWS, row('<ul>{list.map(async (r) => [<li/>])}</ul>'));
    alone(ROWS, row('<ul>{list.map((r, i, all) => [<li>{all.length}</li>])}</ul>'));
    alone(ROWS, row('<ul>{list.map((r) => [...r.parts, <li/>])}</ul>'));
    alone(ROWS, row('<ul>{list.map((r) => [])}</ul>'));
    alone(ROWS, row('<ul>{list?.map((r) => [<li/>])}</ul>'));
  });
  it('a variable that is used for more than showing it', () => {
    const wrapped = (rest: string): string => `export function T({ a, b }) { let x = <i/>; if (a) x = <b>{x}</b>; ${rest} }`;
    alone(WRAPPED, wrapped('if (b) x = <u>{x}</u>; return <p>{x}</p>;'), /does more with x|assigned/);
    alone(WRAPPED, wrapped('return <p>{x.props.id}</p>;'), /does more with x/);
    alone(WRAPPED, wrapped('return <Tabs icon={x}/>;'), /does more with x/);
    alone(WRAPPED, 'export function T({ a, b }) { let x = <i/>; if (a) x = <b>{x}</b>; else b(); return <p>{x}</p>; }');
  });
  it('a function that looks at what it is called on, or that is one step of many', () => {
    const [kept] = RIGHT_OF_KIND;
    const list = (handler: string): string => row(`<ul onClick={${handler}}>{list.map((r) => { return [<li/>]; })}</ul>`);
    assert.ok(using(kept!, list('function (e) { on(e); }')).code);
    assert.ok(using(kept!, list('function (e) { on(function () { return this; }); }')).code);
    alone(kept!, list('function () { on(this); }'));
    alone(kept!, list('function () { on(() => this.id); }'));
    alone(kept!, list('function* () { yield on(); }'));
  });
  it('a value that is set while the component renders', () => {
    alone(PICKED, 'let n = 0; export function T({ a }) { let x; if ((n = 1)) x = <i/>; else x = <b/>; return <p>{x}</p>; }', /sets something while the component renders/);
  });
  it('code outside of components', () => {
    alone(TWICE, "import { useEffect } from 'react'; function helper(a) { useEffect(() => { a(); }, [a, a]); }");
    assert.ok(using(TWICE, "import { useEffect } from 'react'; function useHelper(a) { useEffect(() => { a(); }, [a, a]); }").code);
    // another useEffect
    alone(TWICE, "import { useEffect } from './own'; function useHelper(a) { useEffect(() => { a(); }, [a, a]); }");
  });
});
