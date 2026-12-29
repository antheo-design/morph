import type { LiveCode } from './code.js';
import type { ProjectFiles } from './files.js';
import type { CodeReport } from './report.js';
import type { Shapes } from './shapes.js';
import type { Table } from './table.js';

/** What the shared parts have to know of the component or hook that is being read, whichever framework it is written for. */
export interface LiveSite {
  file: string;
  files: ProjectFiles;
  report: CodeReport;
  table: Table;
  shapes: Shapes;
  code: Pick<LiveCode, 'inPlace'>;
  /** functions of the component whose result nobody reads, by their names in the form */
  idle: Set<string>;
  /** boxes that keep a last value only to compare it with the next one */
  lastSeen: Set<string>;
}
