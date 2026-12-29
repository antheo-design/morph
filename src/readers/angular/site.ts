import type * as t from '@babel/types';
import type { Meaning } from '../../form/live/meaning.js';
import type { LiveSite } from '../../form/live/site.js';
import type { FormImport, FormProp, FormStep } from '../../form/types.js';
import type { AngularCode } from './code.js';
import type { Files } from './files.js';
import type { AngularNames } from './names.js';
import type { OwnFunctions } from './own-uses.js';
import type { Project } from './project.js';
import type { Report } from './report.js';
import type { Uses } from './uses.js';

/** What the parts that read one class or one function with signals share. */
export interface Site extends LiveSite {
  files: Files;
  report: Report;
  code: AngularCode;
  names: AngularNames;
  uses: Uses;
  project: Project;
  own: OwnFunctions;
  steps: FormStep[];
  /** what the members of the class mean, by their names in it */
  members: Map<string, Meaning>;
  /** the numbers of the file that only count components (`let nextId = 0`) */
  counters: ReadonlySet<string>;
  /** the imports of the file's form, for what a step needs beside them */
  imports: FormImport[];
  /** props the code asks for by itself: the listener of an event of the page on the component */
  asks(prop: FormProp): void;
  /** a name nothing uses yet */
  fresh(base: string): string;
  at(node: t.Node): FormStep['at'];
}

export const SCRIPT = { world: 'script' } as const;
