import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { FormUnit } from '../../../src/form/types.js';
import { readReact } from '../../../src/readers/react/index.js';
import { openPage } from '../../readers/page.js';
import { PACKAGE, play, type Run } from '../../readers/side-by-side.js';
import { asVue } from './as-vue.js';

/**
 * Live code run by Vue and, as it was written, by React. The samples are typed as React components, since that is short, and
 * read as forms; what makes them live is one word: every read in them means the value of that moment.
 */
export function live(code: string, change?: (unit: FormUnit) => void): FormUnit {
  const unit = readReact({ file: 'Sample.tsx', code, files: new Map() });
  if (unit.unread.length) throw new Error(unit.unread.map((u) => u.message).join('\n'));
  unit.reads = 'live';
  unit.source = 'vue';
  // an effect without a list follows what it reads
  for (const s of unit.components.flatMap((c) => c.steps)) if (s.kind === 'effect' && s.deps === 'every') s.deps = 'tracked';
  change?.(unit);
  return unit;
}

const OUT = join(PACKAGE, `.test-build-live-${process.pid}`);
process.on('exit', () => rmSync(OUT, { recursive: true, force: true }));
const ACTIONS = 24;
let count = 0;

async function load(contents: string): Promise<Record<string, unknown>> {
  await openPage();
  mkdirSync(OUT, { recursive: true });
  const outfile = join(OUT, `m${count++}.mjs`);
  await build({ stdin: { contents, loader: 'tsx', resolveDir: PACKAGE }, outfile, bundle: true, packages: 'external', format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent' });
  return (await import(pathToFileURL(outfile).href)) as Record<string, unknown>;
}

const exported = (module: Record<string, unknown>): unknown => Object.values(module).find((v) => typeof v === 'function');

/** What a sample is given, first and later, and how often it stands on the page. */
export interface Given {
  props: Record<string, unknown>;
  later?: Record<string, unknown>[];
  copies?: number;
}

export async function seenInReact(code: string, { props, later = [], copies = 1 }: Given): Promise<Run> {
  const { createElement, Fragment } = await import('react');
  const one = exported(await load(code)) as never;
  const All = (given: object): unknown => createElement(Fragment, null, ...Array.from({ length: copies }, () => createElement(one, given)));
  return plain(await play(copies > 1 ? All : one, props, actionsIn(later), undefined, later));
}

/** The same number of actions in all, however often the props change. */
const actionsIn = (later: readonly unknown[]): number => Math.ceil(ACTIONS / (later.length + 1));

/** Vue's app in the place of React's root, so both pages have the same shape. */
export async function seenInVue(unit: FormUnit, { props, later = [], copies = 1 }: Given): Promise<Run> {
  const { Vue } = await load(asVue(unit));
  const { createApp, h, shallowRef } = await import('vue');
  const { useLayoutEffect, useRef } = await import('react');
  const failed: unknown[] = [];
  const Host = (given: Record<string, unknown>): null => {
    const shown = useRef(shallowRef(given));
    useLayoutEffect(() => {
      shown.current.value = given;
    });
    useLayoutEffect(() => {
      const app = createApp({ render: () => Array.from({ length: copies }, () => h(Vue as never, shown.current.value)) });
      app.config.warnHandler = () => {};
      app.config.errorHandler = (e) => void failed.push(e);
      app.mount(document.querySelector('main')!);
      return () => app.unmount();
    }, []);
    return null;
  };
  const run = await play(Host, props, actionsIn(later), undefined, later);
  if (failed.length) throw failed[0] as Error;
  return plain(run);
}

/** Vue marks places with comments; React writes a field's first value into the page as text too. */
const plain = (run: Run): Run => ({ log: run.log.map((l) => ({ ...l, page: l.page.replace(/<!--.*?-->| data-v-app=""/gs, '').replace(/ (value|checked)="[^"]*"/g, '') })) });
