import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { MORPH_ROOT, key, shareFile } from './host.js';

const require = createRequire(import.meta.url);

let cached: string | null | undefined;

/**
 * @lucide/svelte's types are one .svelte.d.ts per icon (4,600 files): a program that imports the package reads every
 * one, 10 s cold and 2 s warm. Every icon has the same type, `Component<LucideProps, {}, ''>`, so the same module is
 * declared in two shared files that name each export (icons and aliases) with that type and pass the rest (Icon, the
 * props and context types) through from the real files: same names, same types. Returns the path `@lucide/svelte`
 * resolves to, or null when the package is not installed.
 */
export function lucideSvelteShim(): string | null {
  if (cached !== undefined) return cached;
  try {
    // the package exports no package.json; its entry sits in dist/
    const dist = dirname(require.resolve('@lucide/svelte')).replace(/\\/g, '/');
    const names = (file: string): string[] => [...readFileSync(join(dist, file), 'utf8').matchAll(/default as (\w+)\s*\}/g)].map((m) => m[1] ?? '').filter(Boolean);
    const icons = names('icons/index.d.ts');
    const aliases = ['aliases/aliases.d.ts', 'aliases/prefixed.d.ts', 'aliases/suffixed.d.ts'].flatMap(names);
    if (!icons.length) throw new Error('no icons found');
    const head = [`import type { Component } from 'svelte';`, `import type { LucideProps } from '${dist}/types.js';`, `type LucideIcon = Component<LucideProps, {}, ''>;`];
    const declare = (list: string[]): string[] => [...new Set(list)].map((n) => `export declare const ${n}: LucideIcon;`);
    const dir = key(join(MORPH_ROOT, '.typecheck-shared', 'lucide-svelte'));
    shareFile(`${dir}/icons.d.ts`, [...head, ...declare(icons), ''].join('\n'));
    shareFile(
      `${dir}/index.d.ts`,
      [
        ...head,
        ...declare([...icons, ...aliases]),
        `export * as icons from '${dir}/icons';`,
        `export { default as defaultAttributes } from '${dist}/utils/defaultAttributes.js';`,
        `export * from '${dist}/types.js';`,
        `export { default as Icon } from '${dist}/Icon.svelte';`,
        `export * from '${dist}/context.js';`,
        '',
      ].join('\n'),
    );
    cached = `${dir}/index.d.ts`;
  } catch {
    cached = null;
  }
  return cached;
}
