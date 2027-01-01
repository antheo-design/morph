import * as t from '@babel/types';
import { ProjectFiles } from '../../form/live/files.js';
import { parseScript } from './script.js';

/** The files of a conversion as this reader looks at them: scripts with decorators. Angular has no component file of its own kind. */
export class Files extends ProjectFiles {
  protected readonly componentEnd = '\0';

  protected scripts(): { outside: t.Statement[]; setup: t.Statement[] | null } {
    return { outside: [], setup: null };
  }

  protected override parse(code: string, file: string): t.Statement[] {
    return parseScript(code, file);
  }
}
