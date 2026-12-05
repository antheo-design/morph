/**
 * targets/angular/ngc.ts for the browser build. The Angular compiler (ngtsc) type-checks against @angular/* typings
 * read from node_modules, which a browser does not have, so Angular output is emitted but not compiled here.
 */
import type { EmittedFile } from '../../types.js';

export interface AngularCompileResult {
  problems: { path: string; message: string }[];
  outputs: Map<string, string>;
}

export async function compileAngular(_files: EmittedFile[], _emit = false, _projectRoot?: string): Promise<AngularCompileResult> {
  throw new Error('The Angular compiler does not run in the browser build of morph');
}
