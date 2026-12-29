import type * as t from '@babel/types';
import type { LiveSite } from '../../form/live/site.js';
import type { FormProp, FormStep } from '../../form/types.js';
import type { SvelteCode } from './code.js';
import type { Files } from './files.js';
import type { SvelteNames } from './names.js';
import type { Project } from './project.js';
import type { Report } from './report.js';
import type { Uses } from './uses.js';

/** What the parts that read one component or one function with runes share. */
export interface Site extends LiveSite {
  files: Files;
  report: Report;
  code: SvelteCode;
  names: SvelteNames;
  uses: Uses;
  project: Project;
  steps: FormStep[];
  typescript: boolean;
  /** Svelte 4's rules: `let` is state, `export let` a prop, `$:` runs again */
  legacy: boolean;
  /** props the code asks for by itself: an event it sends, a slot it looks for */
  asks(prop: FormProp): void;
  /** a name nothing uses yet */
  fresh(base: string): string;
  at(node: t.Node): FormStep['at'];
}

export const SCRIPT = { world: 'script' } as const;
