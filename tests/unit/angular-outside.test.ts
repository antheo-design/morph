/**
 * Shapes found by converting a component library morph was never tuned on (shadcn/ui), each the smallest source that
 * showed it; the output compiles with the real compiler (ngtsc, strict templates).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

/** Converts in a temp project and compiles the output against that project's packages. */
async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<{ ng: TargetResult; src: (path: string) => string; problems: string[] }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    const { problems } = await compileAngular(ng.files, false, p.dir);
    return { ng, src: (path) => ng.files.find((f) => f.path === path)?.contents ?? '', problems: problems.map((x) => `${x.path}: ${x.message}`) };
  } finally {
    p.remove();
  }
}

test('Angular outside: props typed by a package type (VariantProps<typeof variants>) take its members as React types them', async () => {
  const { ng, src, problems } = await angular({
    'node_modules/tiny-variants/package.json': '{ "name": "tiny-variants", "version": "1.0.0", "types": "./index.d.ts" }\n',
    'node_modules/tiny-variants/index.d.ts': [
      'type Config = { variants: Record<string, Record<string, string>> };',
      'export type VariantProps<F> = F extends (props?: infer P) => string ? Omit<P & {}, "className"> : never;',
      'export declare function tv<C extends Config>(base: string, config: C): (props?: { [K in keyof C["variants"]]?: keyof C["variants"][K] | null } & { className?: string }) => string;',
      '',
    ].join('\n'),
    'Entry.tsx': `
import * as React from 'react';
import { tv, type VariantProps } from 'tiny-variants';
const alertVariants = tv('alert', { variants: { tone: { plain: 'bg', loud: 'red' } } });
export function Alert({ className, tone, ...props }: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return <div role="alert" className={alertVariants({ tone, className })} {...props} />;
}
`,
  });
  assert.deepEqual(problems, []);
  assert.ok(!ng.diagnostics.some((d) => d.code === 'props-type-unresolved'), loud(ng).join(' | '));
  assert.match(src('entry.ts'), /tone = input<'plain' \| 'loud' \| null>\(\)/);
});

test('Angular outside: rest props spread on a Lucide icon reach its <svg>, color as the stroke', async () => {
  const { ng, src, problems } = await angular({
    'Entry.tsx': `
import * as React from 'react';
import { Loader2Icon } from 'lucide-react';
export function Spinner({ className, ...props }: React.ComponentProps<'svg'>) {
  return <Loader2Icon role="status" className={'spin ' + (className ?? '')} {...props} />;
}
export default function Busy() {
  return <Spinner aria-hidden="true" data-size="sm" />;
}
`,
  });
  assert.deepEqual(problems, []);
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-rest'), loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /restProps = input<Record<string, unknown>>\(\{\}\)/);
  assert.match(code, /\[spreadProps\]="iconAttributes\(\)"/);
  assert.match(code, /const \{ color, \.\.\.attributes \} = this\.props\(\);/);
  assert.match(code, /stroke: color/);
  // the parent's attributes travel in the rest input
  assert.match(code, /<ui-spinner \[restProps\]="\{ 'aria-hidden': 'true', 'data-size': 'sm' \}"/);
});

// (exported twice, the Angular compiler followed the second export back to the first forever: carousel.tsx timed out)
test('Angular outside: a type the file exports in place leaves its export list', { timeout: 120_000 }, async () => {
  const { src, problems } = await angular({
    'Entry.tsx': `
type Api = { next: () => void } | undefined;
function Pager({ onApi }: { onApi?: (api: Api) => void }) {
  return <button onClick={() => onApi?.(undefined)}>next</button>;
}
export { Pager, type Api };
`,
  });
  assert.deepEqual(problems, []);
  const code = src('entry.ts');
  assert.match(code, /export type Api =/);
  assert.doesNotMatch(code, /export \{[^}]*\bApi\b/);
});

test('Angular outside: every component of a conversion takes one selector rule', async () => {
  const { src, problems } = await angular({
    'Entry.tsx': `
import type * as React from 'react';
export function Card({ children }: { children?: React.ReactNode }) {
  return <div className="card">{children}</div>;
}
export function CardHeader({ title }: { title: string }) {
  return <header>{title}</header>;
}
export default function Panel() {
  return <Card><CardHeader title="Hi" /></Card>;
}
`,
  });
  assert.deepEqual(problems, []);
  const selectors = [...src('entry.ts').matchAll(/selector: '([^']+)'/g)].map((m) => m[1]);
  // (M5: Card and CardHeader are their root elements (hostless), selected by the same name as an attribute; Panel, which
  // no component renders, keeps its element selector)
  assert.deepEqual(selectors.sort(), ['div[uiCard]', 'header[uiCardHeader]', 'ui-panel']);
});
