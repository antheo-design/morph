/**
 * utils/cleanup.ts for the browser build. There is no process to watch and no disk to tidy: a temporary folder is a name in
 * the in-memory file system, and disposing of it forgets the files written there.
 */
import { dropTemporary, TEMP_ROOT } from '../vfs.js';

let made = 0;

export function makeTempDir(): { dir: string; dispose: () => Promise<void> } {
  const dir = `${TEMP_ROOT}/antheo-morph-${++made}`;
  return { dir, dispose: async () => dropTemporary(dir) };
}
