import { CALLS } from '../calls.js';
import { checkForm, undeclared } from '../check.js';
import type { FormUnit, ReaderInput } from '../types.js';
import type { ProjectFiles } from './files.js';

/** What a reader itself writes for something its framework does: the form's own calls, and those of the language and the page. */
const ITS_OWN = new Set([...Object.values(CALLS), 'Object', 'Array', 'Set', 'Map', 'String', 'Number', 'Error', 'CustomEvent', 'ResizeObserver', 'structuredClone', 'document', 'window', 'navigator']);

/**
 * What is wrong with a form nobody was warned about: it breaks a rule of forms, or it reads a name that the file declares
 * and the form does not, or one that is nowhere in the file. Each is a mistake of the reader, and it is said as one, so
 * that such a form is not taken for the component. Names of the page and the language (`document`) stand in the source.
 */
export function mistakesIn(unit: FormUnit, { file, code }: ReaderInput, files: ProjectFiles): string[] {
  const written = new Set(code.match(/[\w$]+/g));
  const lost = [...undeclared(unit)].filter((name) => (!written.has(name) && !ITS_OWN.has(name)) || files.find(file, name) !== null);
  return [...checkForm(unit), ...lost.map((name) => `The form reads ${name}, which nothing in it declares.`)];
}
