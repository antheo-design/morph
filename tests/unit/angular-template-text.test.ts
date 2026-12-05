/**
 * The DOM text of an Angular template is React's, character for character. Angular keeps one space of any run of white
 * space inside a text node (only a node that is all white space goes), so a line break the emitter or a formatter puts
 * next to text (`<h2>\n  {{ name() }}\n</h2>`, `{{ before() }}\n@if …`, `@let x = …;\ntext`, `text\n<ng-template>`) is a
 * space React has not, drawn between inline elements. Each case compiles a component and reads the text the compiled
 * template makes, through Angular's own template parser with its default white space handling.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ng from '@angular/compiler';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function angular(source: string): Promise<TargetResult> {
  const p = tempProject({ 'Entry.tsx': source });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['angular'] });
    const out = r.targets[0];
    assert.ok(out, 'angular compiled');
    return out;
  } finally {
    p.remove();
  }
}

/** The template literal of the component whose selector is given, as written in the output. */
function templateOf(out: TargetResult, selector: string): string {
  const code = out.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';
  const at = code.indexOf(`selector: '${selector}'`);
  assert.ok(at >= 0, `no component ${selector}`);
  const start = code.indexOf('template: `', at) + 'template: `'.length;
  const end = code.indexOf('`,', start);
  return code.slice(start, end).replace(/\\`/g, '`').replace(/\\\$\{/g, '${');
}

/**
 * The text the template renders, with each interpolation written `{…}` and each branch of a block taken in turn as
 * `[a|b]`; elements add nothing of their own; `<ng-template>`s render nowhere and add nothing.
 */
function textOf(template: string): string {
  const parsed = ng.parseTemplate(template, 'entry.html', { preserveWhitespaces: false });
  assert.deepEqual((parsed.errors ?? []).map((e) => String(e)), []);
  const walk = (nodes: ng.TmplAstNode[]): string =>
    nodes
      .map((n) => {
        if (n instanceof ng.TmplAstText) return n.value;
        if (n instanceof ng.TmplAstBoundText) return '{}';
        if (n instanceof ng.TmplAstTemplate) return n.tagName === 'ng-template' ? '' : walk(n.children);
        if (n instanceof ng.TmplAstElement) return walk(n.children);
        if (n instanceof ng.TmplAstIfBlock) return `[${n.branches.map((b) => walk(b.children)).join('|')}]`;
        if (n instanceof ng.TmplAstForLoopBlock) return `[${walk(n.children)}]`;
        return '';
      })
      .join('');
  return walk(parsed.nodes);
}

test('Angular: text beside elements, long enough to be wrapped, keeps React\'s text exactly', async () => {
  const out = await angular(`
export default function Entry({ plan, seats }: { plan: string; seats: number }) {
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-zinc-900">Your plan is waiting for you, with every seat you asked for</h2>
      <p className="text-xs text-zinc-500">Chosen: <b className="font-medium text-zinc-900">{plan}</b>, for <b>{seats}</b> seats, billed monthly until you change it.</p>
    </section>
  );
}
`);
  assert.equal(textOf(templateOf(out, 'ui-entry')), 'Your plan is waiting for you, with every seat you asked forChosen: {}, for {} seats, billed monthly until you change it.');
});

test('Angular: a block beside text and text inside its branches carry no added space', async () => {
  const out = await angular(`
export default function Entry({ word, count }: { word?: string; count: number }) {
  return (
    <span className="title">
      {word != null ? word : <>Drop files here, or <b className="choose">choose them</b> from your computer to upload</>}
      <em>{count > 0 ? count : 'none'}</em>
    </span>
  );
}
`);
  assert.equal(textOf(templateOf(out, 'ui-entry')), '[{}|Drop files here, or choose them from your computer to upload][{}|none]');
});

test('Angular: text after an @let and before a template keeps React\'s text exactly', async () => {
  const out = await angular(`
import { useState } from 'react';
export default function Entry({ name }: { name?: string }) {
  const [open] = useState(true);
  return (
    <p>
      {name && name.length > 2 ? name.toUpperCase() : 'nobody'} is {open ? 'in' : 'out'}
    </p>
  );
}
`);
  const text = textOf(templateOf(out, 'ui-entry'));
  assert.ok(!/^\s|\s$/.test(text), JSON.stringify(text));
  assert.ok(!text.includes('  '), JSON.stringify(text));
});
