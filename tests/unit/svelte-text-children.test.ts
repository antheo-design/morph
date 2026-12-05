/**
 * Children React types as text (`children: string`) on Svelte: a string prop named `children` the component reads as
 * React does (`children.split('')`), and a parent in the conversion passes its text to it (`children="…"`); markup
 * passed there has no text form and is an error. Children typed `ReactNode` stay a snippet. A component typed through
 * its annotation (`const Card: FC<CardProps> = …`) has its props typed from it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

const CHARS = `export function Chars({ children }: { children: string }) {
  return <span>{children.split('').map((c, i) => <i key={i}>{c}</i>)}</span>;
}

export function Title({ children }: { children: React.ReactNode }) {
  return <h2>{children}</h2>;
}

export function Banner({ label }: { label: string }) {
  return (
    <div>
      <Chars>hello "you"</Chars>
      <Chars>{label}</Chars>
      <Title><b>{label}</b></Title>
    </div>
  );
}
`;

const svelteOf = async (files: Record<string, string>, entry: string) => {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    return tr;
  } finally {
    p.remove();
  }
};

test('text children are a string prop on Svelte; the parent passes its text as that prop', async () => {
  const tr = await svelteOf({ 'components/Chars.tsx': CHARS }, 'components/Chars.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const chars = tr.files.find((f) => /Chars\.svelte$/.test(f.path))?.contents ?? '';
  assert.match(chars, /children: string;/);
  assert.match(chars, /\{#each children\.split\(''\) as c, i \(i\)\}/);
  assert.doesNotMatch(chars, /Snippet/);
  const banner = tr.files.find((f) => /Banner\.svelte$/.test(f.path))?.contents ?? '';
  assert.match(banner, /<Chars children="hello &quot;you&quot;"\s*\/>/);
  assert.match(banner, /<Chars children=\{label\}\s*\/>/);
  // ReactNode children stay markup: a snippet
  assert.match(banner, /<Title\s*>\s*<b>\{label\}<\/b\s*>\s*<\/Title\s*>/);
  const title = tr.files.find((f) => /Title\.svelte$/.test(f.path))?.contents ?? '';
  assert.match(title, /children\?: Snippet/);
});

test('markup given to a component whose children are text is refused, by name', async () => {
  const tr = await svelteOf(
    {
      'components/Chars.tsx': "export function Chars({ children }: { children: string }) {\n  return <span>{children.length}</span>;\n}\n\nexport function Use() {\n  return <Chars><b>x</b></Chars>;\n}\n",
    },
    'components/Chars.tsx',
  );
  assert.ok(tr.diagnostics.some((d) => d.severity === 'error' && d.code === 'children-value' && /<Chars> takes its children as text/.test(d.message)), JSON.stringify(tr.diagnostics));
});

test('an FC<Props> annotation types the props on every target (text children read as text, Angular compiles)', async () => {
  const p = tempProject({
    'components/Count.tsx': "import type { FC } from 'react';\ninterface Props { children: string }\nexport const Count: FC<Props> = ({ children }) => <b>{children.length}</b>;\nexport function Demo() { return <Count>three</Count>; }\n",
  });
  try {
    const r = await compile(p.file('components/Count.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(!tr.diagnostics.some((d) => d.code === 'props-type-unresolved' || d.severity === 'error'), `${tr.target}: ${tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n')}`);
    }
    const svelte = r.targets.find((x) => x.target === 'svelte');
    assert.equal(svelte?.status, 'clean', svelte?.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
    assert.match(svelte?.files.map((f) => f.contents).join('\n') ?? '', /<Count children="three"\s*\/>/);
    const ng = r.targets.find((x) => x.target === 'angular');
    assert.ok(ng);
    const { problems } = await compileAngular(ng.files);
    assert.deepEqual(problems.map((x) => `${x.path}: ${x.message}`), []);
  } finally {
    p.remove();
  }
});

test('an FC<Props> annotation types the props of a component whose parameter has none', async () => {
  const tr = await svelteOf(
    {
      'components/Card.tsx': "import type { FC } from 'react';\n\ninterface CardProps {\n  title: string;\n  count?: number;\n}\n\nexport const Card: FC<CardProps> = ({ title, count = 1 }) => <h2>{title} {count}</h2>;\n",
    },
    'components/Card.tsx',
  );
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const card = tr.files.find((f) => /Card\.svelte$/.test(f.path))?.contents ?? '';
  assert.match(card, /title: string;/);
  assert.match(card, /count\?: number;/);
});
