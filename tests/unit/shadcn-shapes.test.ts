/**
 * Shapes from shadcn/ui (code the compiler was not tuned on), each the smallest source that showed it:
 * an element's props by tag (`ComponentProps<'input'>`), a package's props type (`VariantProps`), a memo that is the
 * children, nothing, one message or a list, a value imported from a file whose component uses a React-only library,
 * and that file itself (refused, with no undeclared name left in its output).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { Diagnostic, Target, TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

/** A tiny class-variance-authority, typed, in the project's own node_modules. */
const CVA = {
  'node_modules/class-variance-authority/package.json': '{ "name": "class-variance-authority", "version": "0.7.1", "type": "module", "main": "index.js", "types": "index.d.ts" }\n',
  'node_modules/class-variance-authority/index.js': 'export const cva = (base) => () => base;\n',
  'node_modules/class-variance-authority/index.d.ts':
    'type Config = { variants?: Record<string, Record<string, string>>; defaultVariants?: Record<string, string> };\n' +
    'type Props<C extends Config> = { [K in keyof C["variants"]]?: keyof NonNullable<C["variants"]>[K] | null };\n' +
    'export declare function cva<C extends Config>(base: string, config?: C): (props?: Props<C> & { className?: string }) => string;\n' +
    'export type VariantProps<F extends (...args: never[]) => unknown> = Omit<NonNullable<Parameters<F>[0]>, "className">;\n',
};

async function convert(files: Record<string, string>, target: Target, entry = 'Entry.tsx'): Promise<{ tr: TargetResult; all: string; loud: string[] }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: [target] });
    const tr = r.targets[0];
    assert.ok(tr, `${target} result`);
    assert.ok(tr.validated, `${target} validated: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
    const loud = tr.diagnostics.filter((d: Diagnostic) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}: ${d.message}`);
    return { tr, all: tr.files.map((f) => f.contents).join('\n'), loud };
  } finally {
    p.remove();
  }
}

test('ComponentProps<"input"> is the input\'s own attributes on each target', async () => {
  const src = 'import * as React from "react";\nexport function Input({ className, type, ...props }: React.ComponentProps<"input">) {\n  return <input type={type} className={"h-9 " + (className ?? "")} {...props} />;\n}\n';
  const vue = await convert({ 'Entry.tsx': src }, 'vue');
  assert.deepEqual(vue.loud, []);
  assert.match(vue.all, /type\?: string/);
  const svelte = await convert({ 'Entry.tsx': src }, 'svelte');
  assert.deepEqual(svelte.loud, []);
  assert.match(svelte.all, /type Props = SvelteHTMLElements\['input'\]/);
});

test('Svelte types the rest by the element it is spread onto (div props on a <kbd>)', async () => {
  const src = 'import * as React from "react";\nexport function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {\n  return <kbd className={className} {...props} />;\n}\n';
  const svelte = await convert({ 'Entry.tsx': src }, 'svelte');
  assert.deepEqual(svelte.loud, []);
  assert.match(svelte.all, /type Props = SvelteHTMLElements\['kbd'\]/);
});

test('a props type from a package (VariantProps) resolves for Vue through React\'s checker', async () => {
  const src = 'import * as React from "react";\nimport { cva, type VariantProps } from "class-variance-authority";\nconst alertVariants = cva("grid", { variants: { variant: { default: "a", destructive: "b" } }, defaultVariants: { variant: "default" } });\nexport function Alert({ className, variant, ...props }: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {\n  return <div role="alert" className={alertVariants({ variant, className })} {...props} />;\n}\n';
  const vue = await convert({ ...CVA, 'Entry.tsx': src }, 'vue');
  assert.deepEqual(vue.loud, []);
  assert.match(vue.all, /variant\?: 'default' \| 'destructive' \| null/);
});

test('a memo that is the children, nothing, one message or a list renders as a choice in the template', async () => {
  const src = `import * as React from "react";
import { useMemo } from "react";
export function FieldError({ children, errors }: { children?: React.ReactNode; errors?: Array<{ message?: string } | undefined> }) {
  const content = useMemo(() => {
    if (children) return children;
    if (!errors?.length) return null;
    const unique = [...new Map(errors.map((e) => [e?.message, e])).values()];
    if (unique.length == 1) return unique[0]?.message;
    return <ul>{unique.map((e, i) => e?.message && <li key={i}>{e.message}</li>)}</ul>;
  }, [children, errors]);
  if (!content) return null;
  return <div role="alert">{content}</div>;
}
`;
  const vue = await convert({ 'Entry.tsx': src }, 'vue');
  assert.deepEqual(vue.loud, []);
  // computed only where React's block got to it, so `errors.map` never runs on undefined
  assert.match(vue.all, /const unique = computed\(\(\) =>\s*!errors\?\.length\s*\? undefined/);
  // (whether there are children is asked in the template: a computed value would not hear of it when they come or go)
  assert.match(vue.all, /v-else-if="\(\$slots\.default \? undefined : unique\)!\.length == 1"/);
  const svelte = await convert({ 'Entry.tsx': src }, 'svelte');
  assert.deepEqual(svelte.loud, []);
  assert.match(svelte.all, /const unique = \$derived\(\s*children \|\| !errors\?\.length\s*\? undefined/);
  assert.match(svelte.all, /\{#if children\}\{@render children\?\.\(\)\}\{:else if !errors\?\.length\}/);
});

// (a Radix primitive outside the map: a mapped one converts, see the radix tests; a Slot picked by `asChild` converts, see as-child.test.ts)
const BUTTON = `import * as React from "react";
import { cva } from "class-variance-authority";
import { Toolbar as ToolbarPrimitive } from "radix-ui";
const buttonVariants = cva("inline-flex", { variants: { size: { default: "h-9", sm: "h-8" } } });
function Button({ className, ...props }: React.ComponentProps<"button">) {
  return <ToolbarPrimitive.Root className={buttonVariants({ className })} {...props} />;
}
export { Button, buttonVariants };
`;

test('a file whose component uses a React-only library is refused, and its output names nothing undeclared', async () => {
  for (const target of ['vue', 'svelte'] as const) {
    const { tr, all } = await convert({ ...CVA, 'Entry.tsx': BUTTON }, target);
    assert.ok(tr.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error'), target);
    // nothing undeclared (TS2304) and no missing module (TS2307): the refused part is a placeholder that compiles
    assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error' && /TS230[47]/.test(d.message)).map((d) => d.message), [], target);
    assert.match(all, /const ToolbarPrimitive: Record<string, undefined> = \{\};/, target);
  }
});

test('a plain value imported from that file converts: the library error is not carried', async () => {
  const link = 'import * as React from "react";\nimport { buttonVariants } from "./button";\nexport function PaginationLink({ className, ...props }: React.ComponentProps<"a">) {\n  return <a className={buttonVariants({ className })} {...props} />;\n}\n';
  for (const target of ['vue', 'svelte'] as const) {
    const { tr } = await convert({ ...CVA, 'button.tsx': BUTTON, 'Entry.tsx': link }, target);
    assert.notEqual(tr.status, 'unsupported', `${target}: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
    const lib = tr.diagnostics.find((d) => d.code === 'react-library');
    assert.equal(lib?.severity, 'warning', target);
    assert.match(lib?.message ?? '', /Button is not converted/);
  }
});
