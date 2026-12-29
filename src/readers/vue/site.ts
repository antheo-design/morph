import type * as t from '@babel/types';
import type { FormStep } from '../../form/types.js';
import type { Code } from './code.js';
import type { Composables } from './composables.js';
import type { Files } from './files.js';
import type { Report } from './report.js';
import type { Shapes } from '../../form/live/shapes.js';
import type { Table } from '../../form/live/table.js';
import type { Uses } from './uses.js';

/** What the parts that read one setup (a component's or a composable's) share. */
export interface Site {
  file: string;
  files: Files;
  /** whether the file has types, so that code made for it can have them too */
  typescript: boolean;
  report: Report;
  table: Table;
  shapes: Shapes;
  code: Code;
  uses: Uses;
  composables: Composables;
  /** what the setup does, in order */
  steps: FormStep[];
  /** the function of Vue a call names (`ref`, also under another local name), or null */
  vue(callee: t.Node): string | null;
  /** the name of the composable this is the setup of; null for a component */
  called: string | null;
  /** whether a component of the template calls this function prop and looks at nothing it gives back */
  ignoresResult(tag: string, prop: string): boolean;
  /** functions of the component whose result nobody reads, by their names in the form */
  idle: Set<string>;
  /** boxes a watcher keeps its last value in, only to compare it with the next one */
  lastSeen: Set<string>;
}
