// Run by security.test.ts: opens a browser and a temp folder, then delivers SIGINT to itself. The cleanup registry's
// handler must close both and exit with 130; a wrapper process reports what was left.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { launchBrowser } from '../../src/verify/sandbox.js';
import { makeTempDir } from '../../src/utils/cleanup.js';

if (process.argv[2] === 'inner') {
  const temp = makeTempDir();
  const browser = await launchBrowser();
  process.stdout.write(`${JSON.stringify({ dir: temp.dir, pid: browser.pid })}\n`);
  // the same path a Ctrl+C takes; process.kill(pid, 'SIGINT') on Windows would terminate without running handlers
  process.emit('SIGINT', 'SIGINT');
  await new Promise((resolve) => setTimeout(resolve, 30_000));
} else {
  const self = fileURLToPath(import.meta.url);
  const child = spawnSync(process.execPath, [self, 'inner'], { encoding: 'utf8', timeout: 40_000 });
  const info = JSON.parse((child.stdout ?? '').trim().split('\n')[0] ?? '{}') as { dir?: string; pid?: number };
  process.stdout.write(`${JSON.stringify({ ...info, exitCode: child.status, dirLeft: info.dir ? existsSync(info.dir) : null })}\n`);
}
