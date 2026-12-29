import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileFile } from '../../src/pipeline.js';
import { proveFile } from '../../src/proof/index.js';
import { told } from './told.js';

/** Rest props handed on to another component: the inputs an Angular file has for them are proved to be what React spreads, and a mistake in one of them is seen. */
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const folder = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-handed-'));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
};

const REACT = `import * as React from 'react';
function Button({ className, variant = 'plain', size = 'md', ...props }: React.ComponentProps<'button'> & { variant?: 'plain' | 'ghost' | null; size?: 'sm' | 'md' }) {
  return <button data-variant={String(variant)} data-size={size} className={className} {...props} />;
}
export function Next({ className, ...props }: React.ComponentProps<typeof Button>) {
  return <Button aria-label="Next" size="sm" className={className} {...props} />;
}
`;

test('the inputs that stand for the rest props are proved, and each mistake in them is noticed', async () => {
  const dir = folder({ 'package.json': '{}', 'Next.tsx': REACT });
  const { targets } = await compileFile(join(dir, 'Next.tsx'), { root: dir, targets: ['angular'], typecheck: false });
  const files = Object.fromEntries(targets[0]!.files.map((f) => [f.path.split('/').at(-1)!, f.contents]));
  const main = files['next.ts']!;
  const prove = async (text: string): Promise<{ proved: boolean; text: string }> => {
    const proof = await proveFile(join(dir, 'Next.tsx'), 'angular', { output: folder({ ...files, 'next.ts': text }) });
    const next = proof.reports.filter((r) => r.component === 'Next');
    assert.equal(next.length, 1, proof.problem ?? 'no report on Next');
    return { proved: next[0]!.verdict === 'proved', text: next.map(told).join('\n') };
  };
  const right = await prove(main);
  assert.ok(right.proved, `${right.text}\n${main}`);
  const wrong: Record<string, [string | RegExp, string]> = {
    'another value for when nothing is given': ["?? 'sm'", "?? 'md'"],
    'no value for when nothing is given': [" ?? 'sm'", ''],
    'an input bound to another one': ['[title]="title()"', '[title]="name()"'],
    'an input that is not handed on': ['[title]="title()"', ''],
    'the default of the inner component forgotten': [/\[variant\]="variant\(\)[^"]*"/, '[variant]="variant()"'],
    'the gathered attributes not handed on': [', ...restProps()', ''],
    'an attribute changed': ["'aria-label': 'Next'", "'aria-label': 'Previous'"],
  };
  for (const [what, [from, to]] of Object.entries(wrong)) {
    const text = main.replace(from, to);
    assert.notEqual(text, main, `${what}: nothing was changed\n${main}`);
    assert.ok(!(await prove(text)).proved, `${what} was not noticed\n${text}`);
  }
});
