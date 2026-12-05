#!/usr/bin/env node
/**
 * Lists what `npm pack` would put in the tarball (a dry run: nothing is written) and fails, naming each file, when
 * anything sits outside dist/, README.md, SKILL.md, LICENSE and package.json. Run it after `npm run build`.
 *
 *   node scripts/check-pack.mjs
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = new Set(['README.md', 'CHANGELOG.md', 'SKILL.md', 'LICENSE', 'LICENSE-OUTPUT.md', 'package.json']);
const ALLOWED_PREFIXES = ['dist/', 'docs/'];

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = spawnSync(npm, ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
if (run.error || run.status !== 0) {
  console.error(`check-pack: npm pack failed${run.error ? `: ${run.error.message}` : ` (exit ${run.status})`}\n${run.stderr ?? ''}`);
  process.exit(2);
}

let listing;
try {
  listing = JSON.parse(run.stdout);
} catch {
  console.error('check-pack: npm pack --json printed something that is not JSON');
  process.exit(2);
}
const files = (listing[0]?.files ?? []).map((f) => String(f.path).replace(/\\/g, '/'));
if (!files.length) {
  console.error('check-pack: the tarball would be empty (run npm run build first)');
  process.exit(2);
}

const stray = files.filter((f) => !ALLOWED_PREFIXES.some((p) => f.startsWith(p)) && !ALLOWED.has(f));
const missing = [...ALLOWED].filter((f) => !files.includes(f));
for (const f of stray) console.error(`check-pack: ${f} would ship, and it is not dist/, docs/, README.md, CHANGELOG.md, SKILL.md, LICENSE, LICENSE-OUTPUT.md or package.json`);
for (const f of missing) console.error(`check-pack: ${f} is missing from the tarball`);
if (stray.length || missing.length) process.exit(1);
console.log(`check-pack: ${files.length} files, all under dist/, docs/ or one of ${[...ALLOWED].join(', ')}`);
