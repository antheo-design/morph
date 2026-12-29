import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSSRApp } from 'vue';
import { compileTemplate, parse } from 'vue/compiler-sfc';
import { compileFile } from '../../src/pipeline.js';
import { tempProject } from '../helpers.js';

/** The template of the Vue file made of `<div>…</div>` in React. */
async function template(markup: string): Promise<string> {
  const project = tempProject({ 'T.tsx': `export default function T({ names, more }: { names: string[]; more?: boolean }) {\n  return (\n    ${markup}\n  );\n}\n` });
  try {
    const { targets } = await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue'], typecheck: false });
    assert.equal(targets[0]!.status, 'clean');
    return parse(targets[0]!.files.find((f) => f.path === 'T.vue')!.contents).descriptor.template!.content;
  } finally {
    project.remove();
  }
}

/** The page Vue makes of a template, as HTML without the marks it leaves for itself. */
async function page(source: string, props: Record<string, unknown>): Promise<string> {
  const { code, errors } = compileTemplate({ source, filename: 'T.vue', id: 't', ssr: true, ssrCssVars: [] });
  assert.deepEqual(errors, []);
  const { ssrRender } = await import(`data:text/javascript,${encodeURIComponent(code.replace(/from "(.+?)"/g, (_, name: string) => `from ${JSON.stringify(import.meta.resolve(name))}`))}`);
  const { renderToString } = await import('vue/server-renderer');
  return (await renderToString(createSSRApp({ props: ['names', 'more'], ssrRender }, props))).replace(/<!--.*?-->/g, '');
}

describe('a space React shows', () => {
  it('stays between two tags the formatter puts on lines of their own', async () => {
    const source = await template(`<p>
      {names.map((x) => <button key={x} type="button" className="one of the names" aria-label={x}>{x}</button>)}{' '}
      {more && <span className="two three four five" aria-label="more of them">Thank you!</span>}{' '}
      <a href="https://example.com/a/long/address/that/breaks" className="link">Read</a> <b title="a long title that also breaks the line">bold words</b>
    </p>`);
    const html = await page(source, { names: ['a', 'b'], more: true });
    assert.equal(html.replace(/ (?:class|type|aria-label|href|title)="[^"]*"/g, ''), '<p><button>a</button><button>b</button> <span>Thank you!</span> <a>Read</a> <b>bold words</b></p>');
  });

  it('stays at either end of an element', async () => {
    const html = await page(await template(`<p>{' '}<b>{names[0]}</b>{' '}</p>`), { names: ['a'] });
    assert.equal(html, '<p> <b>a</b> </p>');
  });

  it('is not put between a word and a block', async () => {
    const source = await template(`<ul><li className="inline">{names[0]}</li>{more && <li className="inline">more</li>}{'end'}{more && <b>!</b>}</ul>`);
    assert.equal((await page(source, { names: ['a'], more: true })).replace(/ class="[^"]*"/g, ''), '<ul><li>a</li><li>more</li>end<b>!</b></ul>');
  });

  it('is written as it was next to words', async () => {
    assert.match(await template(`<p>Hello <b>{names[0]}</b> and {names[1]} {names[2]}</p>`), /<p>\s*Hello <b>\{\{ names\[0\] \}\}<\/b> and \{\{ names\[1\] \}\} \{\{ names\[2\] \}\}\s*<\/p>/);
  });
});
