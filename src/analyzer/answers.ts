import type { TypeOracle } from '../ir/oracle.js';
import type { Target } from '../types.js';
import type { Project } from './deps.js';

/** The rules Tailwind makes of some classes, and what it could not read, in plain sentences. */
export interface ClassRules {
  css: string;
  notes: string[];
}

/**
 * Everything a conversion asks about the project around the files it converts. Without it (`Project.answers`) the folder on
 * disk is asked. A .morph file has two of these: one that asks the folder and writes down what it said, while the file is
 * saved, and one that gives those answers back when the folder is not there. `ask` is how the folder would be asked.
 */
export interface ProjectAnswers {
  /**
   * The types of the converted files, asked of TypeScript; a target has an oracle of its own (typecheck/library-files.ts).
   * `project`: with the files that were written another way for this target, which it then asks about.
   */
  types(target: Target, files: string[], project?: Project): TypeOracle;
  /** the text of a converted file, when it is not what the disk holds under its name */
  text(file: string): string | null;
  /** the major version of React's types */
  reactTypes(ask: () => number | null): number | null;
  /** whether a file outside the conversion imports this style sheet too */
  sheetIsShared(file: string, ask: () => boolean): boolean;
  usesTailwind(ask: () => 'yes' | 'maybe' | 'no'): 'yes' | 'maybe' | 'no';
  classRules(classes: readonly string[], ask: () => Promise<ClassRules>): Promise<ClassRules>;
  /** a style sheet that uses Tailwind's own words (`@apply`), as plain CSS */
  compiledSheet(file: string, ask: () => Promise<string>): Promise<string>;
}
