import { posix } from 'node:path';
import type { FormUnit } from '../../../form/types.js';
import type { Imported } from './hooks.js';

const ALIAS = /^(?:@|~|\$lib)\//;

const slashes = (file: string): string => posix.normalize(file.replaceAll('\\', '/'));

/** A file as others import it: `ui/sidebar` for ui/sidebar.ts and for ui/sidebar/index.ts. */
export const withoutEnding = (file: string): string => slashes(file).replace(/(?:\/index)?(?:\.svelte)?\.(?:vue|svelte|[cm]?[jt]sx?)$/, '');

/** Whether an import in `file` means that other file. An alias is known by how it goes on. */
export function means(from: string, file: string, other: string): boolean {
  const target = withoutEnding(other);
  if (ALIAS.test(from)) return `/${target}`.endsWith(`/${withoutEnding(from.replace(ALIAS, ''))}`);
  return posix.join(posix.dirname(slashes(file)), withoutEnding(from)) === target;
}

/** The way from one file to another, as an import. */
export function pathTo(other: string, file: string): string {
  const path = posix.relative(posix.dirname(slashes(file)), withoutEnding(other));
  return path.startsWith('.') ? path : `./${path}`;
}

/**
 * Finds the form an import means among the forms of a project. `./Card.vue` is that file, `./card` rather one of plain code.
 * An alias that could be the way to two files is the way to none.
 */
export function amongFiles(units: Iterable<FormUnit>): Imported {
  const all = [...units];
  return (from, file) => {
    const found = all.filter((u) => u.file !== file && means(from, file, u.file));
    if (new Set(found.map((u) => withoutEnding(u.file))).size > 1) return null;
    const ending = /\.\w+$/.exec(from)?.[0];
    return found.find((u) => ending && u.file.endsWith(ending)) ?? found.find((u) => !/\.(?:vue|svelte)$/.test(u.file)) ?? found[0] ?? null;
  };
}
