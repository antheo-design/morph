import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { looked } from './looked.js';
import { needsKit, shown } from './shown.js';

const styled = (diagnostics: readonly { code: string; severity: string; message: string }[]): string[] => diagnostics.filter((d) => /^native-(?:style|state|still|grid)$/.test(d.code) && d.severity !== 'info').map((d) => d.message);

test('columns that are put together when the app runs are read there, in the head and in every row', needsKit, async () => {
  const app = await shown(
    {
      'src.tsx': `import type { CSSProperties } from 'react';
import './rows.css';
export function App({ sizes }: { sizes: number[] }) {
  return <div className="rows" style={{ '--cols': sizes.map((n) => n + 'px').join(' ') } as CSSProperties}>
    {['Ada', 'Bo'].map((name) => <div key={name} className="row" data-testid={name}><span>{name}</span>{sizes.map((n) => <span key={n}>{name + n}</span>)}</div>)}
  </div>;
}`,
      'rows.css': '.row { display: grid; grid-template-columns: minmax(0, 1fr) var(--cols); column-gap: 8px; }',
    },
    { props: { sizes: [40, 72] } },
  );
  assert.deepEqual(app.said, []);
  const widths = (name: string): unknown[] => ['', '40', '72'].map((n) => app.screen.get(name + n)).map((one) => one.text);
  assert.deepEqual(widths('Bo'), ['Bo', 'Bo40', 'Bo72']);
  const boxes = JSON.stringify(app.screen.tree());
  assert.match(boxes, /"width":40/);
  assert.match(boxes, /"width":72/);
  await app.screen.update({ sizes: [55] });
  const after = JSON.stringify(app.screen.tree());
  assert.match(after, /"width":55/);
  assert.doesNotMatch(after, /"width":72/);
});

test('a least width in letters that is counted when the app runs is worked out by the size of the text', async () => {
  const { code, diagnostics } = await looked(
    `import type { CSSProperties } from 'react';
    import './ref.css';
    export function Ref({ all }: { all: string[] }) {
      return <div style={{ '--ref': \`\${Math.max(0, ...all.map((one) => one.length))}ch\` } as CSSProperties}><span className="ref">{all[0]}</span></div>;
    }`,
    { 'ref.css': '.ref { display: inline-block; font-size: 10px; min-width: var(--ref, 7ch); }' },
  );
  assert.deepEqual(styled(diagnostics), []);
  assert.match(code, /minWidth: [^\n]*\* 5\.5/);
});

test('@supports is answered by what it says: not, and, or, and what no phone does', async () => {
  const { style, diagnostics } = await looked(
    `import './old.css';
    export function Box() { return <div className="box" />; }`,
    {
      'old.css': `.box { width: 1px; height: 1px; margin-top: 1px; padding: 1px; opacity: 0.1; }
      @supports not (color: oklch(from red l c h)) { .box { width: 2px; } }
      @supports (color: oklch(from red l c h)) and (not (animation-timeline: scroll())) { .box { height: 2px; } }
      @supports (animation-timeline: scroll()) { .box { margin-top: 2px; scroll-timeline: --y block; } }
      @supports (((-webkit-hyphens: none)) and (not (margin-trim: inline))) or ((-moz-orient: inline) and (not (color: rgb(from red r g b)))) { .box { padding: 2px; } }
      @supports (anchor-name: --a) or (display: grid) { .box { opacity: 0.2; } }`,
    },
  );
  const { width, height, marginTop, opacity } = style('box');
  assert.deepEqual([width, height, marginTop, opacity], [1, 2, 1, 0.2]);
  assert.equal(JSON.stringify(style('box')).includes('"padding'), true);
  assert.doesNotMatch(JSON.stringify(style('box')), /"padding\w*":2/);
  assert.deepEqual(styled(diagnostics), []);
});

test('a rule about an attribute is no question for an element that does not stand where the rule wants it', async () => {
  const source = (parent: string): string => `import './cells.css';
    export function Head({ level }: { level: 2 | 3 }) {
      const H = \`h\${level}\` as 'h3';
      return <section className="${parent}"><H className="title">Points</H></section>;
    }`;
  const css = { 'cells.css': '.head > [data-end] { text-align: right; } .title { margin: 0; }' };
  assert.deepEqual(styled((await looked(source('group'), css)).diagnostics), []);
});

test('a row that opens and closes moves also when a part of a component is drawn as the list in it', async () => {
  const { code, diagnostics } = await looked(
    `import { cloneElement, type ReactElement, type ReactNode } from 'react';
    import './fold.css';
    function Rows({ render, children }: { render: ReactElement; children: ReactNode }) { return cloneElement(render, undefined, children); }
    export function Fold({ open }: { open: boolean }) {
      return <div className="body" data-closed={open ? undefined : ''}><Rows render={<ul className="list" />}><li>One</li></Rows></div>;
    }`,
    { 'fold.css': '.body { display: grid; grid-template-rows: 1fr; transition: grid-template-rows 200ms ease; } .body[data-closed] { grid-template-rows: 0fr; } .list { min-height: 0; overflow: hidden; margin: 0; padding: 0; }' },
  );
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-still').map((d) => d.message), []);
  assert.match(code, /Unfold|unfold|share/i);
});

test('a field that a part is drawn as is one of the box around it: for its focus, and for the order of what is in the box', needsKit, async () => {
  const app = await shown(
    {
      'src.tsx': `import { cloneElement, type ReactElement } from 'react';
import './find.css';
function Part({ render }: { render: ReactElement }) { return cloneElement(render); }
export function App({ end = false }: { end?: boolean }) {
  return <div className="find" data-testid="find" data-end={end || undefined}>
    <Part render={<button className="lens" aria-label="Open">O</button>} />
    <Part render={<input className="field" aria-label="Find" />} />
  </div>;
}`,
      'find.css': '.find { display: flex; opacity: 0.5; } .find:focus-within { opacity: 1; } .find[data-end] .lens { order: 3; } .find[data-end] .field { order: 1; }',
    },
    { props: { end: true } },
  );
  assert.deepEqual(app.said, []);
  const shows = (): unknown => (app.screen.get({ testID: 'find' }).style as { opacity?: number }).opacity ?? 1;
  assert.equal(shows(), 0.5);
  await app.screen.fire('Find', 'onFocus');
  assert.equal(shows(), 1);
  await app.screen.fire('Find', 'onBlur');
  assert.equal(shows(), 0.5);
  const kinds = (): string[] => {
    const found: string[] = [];
    const visit = (all: readonly (NativeElement | string)[]): void => {
      for (const one of all) {
        if (typeof one === 'string') continue;
        if (/^(?:TextInput|Pressable)$/.test(one.type)) found.push(one.type);
        visit(one.children);
      }
    };
    visit(app.screen.tree());
    return found;
  };
  assert.deepEqual(kinds(), ['TextInput', 'Pressable']);
  await app.screen.update({ end: false });
  assert.deepEqual(kinds(), ['Pressable', 'TextInput']);
});

test('a width of a fixed box that takes points off the screen is worked out, and a move by a share and points is two moves', needsKit, async () => {
  const app = await shown(
    {
      'src.tsx': `import type { CSSProperties } from 'react';
import './list.css';
export function App({ width, by }: { width: number; by: number }) {
  return <main><ol className="list" data-testid="list" style={{ '--width': \`\${width}px\`, '--by': \`\${by}px\` } as CSSProperties}><li className="item" data-testid="item">One</li></ol></main>;
}`,
      'list.css': '.list { position: fixed; top: 0; left: 0; margin: 0; padding: 0; width: min(var(--width), calc(100% - 2 * var(--by))); } .item { transform: translateY(calc(var(--by) + 100% * -1)) scale(0.5); }',
    },
    { props: { width: 900, by: 16 }, phone: { window: { width: 400, height: 800 } } },
  );
  const style = (id: string): Record<string, unknown> => app.screen.get({ testID: id }).style as Record<string, unknown>;
  assert.equal(style('list')['width'], 368);
  assert.deepEqual(style('item')['transform'], [{ translateY: 16 }, { translateY: '-100%' }, { scale: 0.5 }]);
  await app.screen.update({ width: 300, by: 16 });
  assert.equal(style('list')['width'], 300);
  assert.deepEqual(app.said.filter((one) => !one.startsWith('native-overlay')), []);
});
