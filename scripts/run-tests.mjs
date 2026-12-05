// Runs the compiled *.test.js files under the build folder with node:test, one file at a time (the visual and security
// suites each start a browser, so they never run side by side).
//
//   node scripts/run-tests.mjs [--site-only] [filter ...]
//
// A filter keeps the files whose path (below tests/) contains it; with several, a file matching any of them runs.
// The files under tests/site read the maintainers' own components (../../src/components from the package), which only the
// monorepo has. They run when that folder exists and are left out of the run, not skipped, when it does not. One line at
// the start says which. MORPH_SITE_DIR names another components folder; MORPH_TEST_BUILD names another build folder
// (default .test-build).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(packageRoot, process.env.MORPH_TEST_BUILD ?? '.test-build', 'tests');
const siteDir = process.env.MORPH_SITE_DIR ? resolve(process.env.MORPH_SITE_DIR) : resolve(packageRoot, '..', '..', 'src', 'components');
const siteOnly = process.argv.includes('--site-only');
const filters = process.argv.slice(2).filter((a) => a !== '--site-only');

const all = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (name.endsWith('.test.js')) all.push(full);
  }
};
walk(root);
all.sort();

const below = (file) => relative(root, file).split(sep).join('/');
const isSite = (file) => below(file).startsWith('site/');
const siteFiles = all.filter(isSite);
const siteFound = existsSync(siteDir) && statSync(siteDir).isDirectory();

if (siteFound) console.log(`site tests: included (${siteFiles.length} files; maintainers' monorepo found)`);
else console.log(`site tests: not run (${siteFiles.length} files need ../../src/components, which this checkout does not have)`);

if (siteOnly && !siteFound) {
  console.error('npm run test:site needs the maintainers\' monorepo: ../../src/components was not found.');
  process.exit(1);
}

const files = all.filter((f) => (siteFound || !isSite(f)) && (!siteOnly || isSite(f)) && (!filters.length || filters.some((x) => below(f).includes(x))));
if (!files.length) {
  console.error('no test files to run');
  process.exit(1);
}
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files], { stdio: 'inherit' });
process.exit(result.status ?? 1);
