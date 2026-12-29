#!/usr/bin/env node
/**
 * Proof that a change meant for speed or memory leaves the output alone: converts real components to all four targets
 * with two builds of morph and compares a hash of every output file and every diagnostic, with the time and the peak
 * memory of each run.
 *
 *   node scripts/same-output.mjs build <folder> [--ref <commit>]   transpiles src (as it is, or as it was at a commit)
 *   node scripts/same-output.mjs run <folder> --out <file.json> [--part 1/2]
 *   node scripts/same-output.mjs compare <before.json,...> <after.json,...>
 *
 * A build folder must sit in the package (`.test-build-before`): its packages resolve from the package's node_modules.
 * `--part` runs a share of the components in one process, for a machine short of memory. `compare` exits 1 on any
 * difference and names it. Every run is one process that lives through all its components, as batch and mcp do.
 * MORPH_SITE_DIR names another folder of site components, as it does for the site tests: a checkout with only part of
 * the site has little for a tsconfig to list, and shows less of what reading one costs.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const site = process.env.MORPH_SITE_DIR ? resolve(process.env.MORPH_SITE_DIR, '..', '..') : resolve(packageRoot, '..', '..');

/**
 * What is converted: small and middling components of the benchmark, and the larger ones of the site (each pulls in
 * hooks, shared modules, stylesheets, canvas code or packages of its own). `options` turns on the two opt-in modes that
 * ask TypeScript their own questions: the bridge and extract-UI.
 */
const COMPONENTS = [
  { file: 'benchmark/components/accordion.tsx' },
  { file: 'benchmark/components/data-table.tsx' },
  { file: 'benchmark/components/dialog.tsx' },
  { file: 'benchmark/components/dropdown-menu.tsx' },
  { file: 'benchmark/components/particle-field.tsx' },
  { file: 'benchmark/components/select.tsx' },
  { file: 'benchmark/components/tag-input.tsx' },
  { file: 'benchmark/components/toast.tsx' },
  { file: 'tests/fixtures/extract-ui/ProductFilters.tsx', options: { extractUi: true } },
  { file: '../../src/components/buttons/orbit-button/OrbitButton.tsx' },
  { file: '../../src/components/essentials/action-bar/ActionBar.tsx' },
  { file: '../../src/components/essentials/dropzone/Dropzone.tsx' },
  { file: '../../src/components/interactions/reaction-bar/ReactionBar.tsx' },
  { file: '../../src/components/interactions/command-bar/CommandBar.tsx', options: { bridge: true } },
  { file: '../../src/components/loaders/loader-code-panel.tsx' },
  { file: '../../src/components/carousels/cascade/cascade-stage.tsx' },
];

const [command, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const at = rest.indexOf(name);
  return at < 0 ? undefined : rest.splice(at, 2)[1];
};
const die = (message) => {
  console.error(message);
  process.exit(2);
};
const sha = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);
const mb = (bytes) => Math.round(bytes / 1048576);

async function buildFolder(folder, ref) {
  const out = resolve(packageRoot, folder);
  if (relative(packageRoot, out).startsWith('..') || !folder.includes('build')) die('The build folder must be inside the package and have "build" in its name.');
  rmSync(out, { recursive: true, force: true });
  let from = packageRoot;
  if (ref) {
    from = join(out, 'source');
    mkdirSync(from, { recursive: true });
    execFileSync('tar', ['-xf', '-'], { cwd: from, input: execFileSync('git', ['archive', '--format=tar', ref, 'src'], { cwd: packageRoot, maxBuffer: 1 << 28 }) });
  }
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name) && !name.endsWith('.d.ts')) files.push(full);
      else {
        // data a module reads beside itself
        const to = join(out, relative(from, full));
        mkdirSync(dirname(to), { recursive: true });
        cpSync(full, to);
      }
    }
  };
  walk(join(from, 'src'));
  await build({ entryPoints: files, outdir: out, outbase: from, format: 'esm', platform: 'node', target: 'node20', logLevel: 'error', jsx: 'automatic', absWorkingDir: packageRoot, tsconfigRaw: '{}' });
  if (ref) rmSync(from, { recursive: true, force: true });
  console.log(`${files.length} modules transpiled to ${folder}${ref ? ` as they were at ${ref}` : ''}`);
}

async function run(folder, out, part) {
  const [index, of] = (part ?? '1/1').split('/').map(Number);
  if (!index || !of || index > of) die('--part takes a share such as 1/2.');
  const { compileFile } = await import(pathToFileURL(join(packageRoot, folder, 'src', 'pipeline.js')).href);
  const mine = COMPONENTS.filter((_, i) => i % of === index - 1);
  const files = {};
  const started = performance.now();
  const cpuStarted = process.cpuUsage();
  for (const { file, options } of mine) {
    const ofSite = file.startsWith('../../');
    const full = ofSite ? resolve(site, file.slice('../../'.length)) : resolve(packageRoot, file);
    if (!existsSync(full)) die(`${file} is not there: ${full}`);
    const t = performance.now();
    const cpu = process.cpuUsage();
    // a benchmark component is converted as its own project; the site's, as the site's
    const result = await compileFile(full, { ...(ofSite ? { root: site } : {}), ...options, targets: ['vue', 'svelte', 'angular', 'react-native'] });
    const spent = process.cpuUsage(cpu);
    const hashes = {};
    let outputs = 0;
    for (const r of result.targets) {
      for (const f of r.files) hashes[`${r.target} ${f.kind} ${f.path}`] = sha(f.contents);
      outputs += r.files.length;
      hashes[`${r.target} diagnostics`] = sha(JSON.stringify(r.diagnostics));
      hashes[`${r.target} verdict`] = `${r.status}, validated ${r.validated}${r.fidelity ? `, fidelity ${sha(JSON.stringify(r.fidelity))}` : ''}`;
    }
    hashes.analysis = sha(JSON.stringify(result.analysis));
    const key = `${file}${options ? ` ${Object.keys(options).join(' ')}` : ''}`;
    files[key] = { hashes, ms: Math.round(performance.now() - t), cpuMs: Math.round((spent.user + spent.system) / 1000) };
    const memory = process.memoryUsage();
    console.log(`${key.split(sep).join('/').padEnd(72)} ${String(files[key].ms).padStart(6)} ms  cpu ${String(files[key].cpuMs).padStart(6)} ms  rss ${mb(memory.rss)} MB  ${outputs} files  ${result.targets.map((r) => `${r.target} ${r.status}`).join(', ')}`);
  }
  const cpu = process.cpuUsage(cpuStarted);
  // the process's own high-water mark, kept by the operating system
  const peakMb = Math.round(process.resourceUsage().maxRSS / 1024);
  const total = { wallMs: Math.round(performance.now() - started), cpuMs: Math.round((cpu.user + cpu.system) / 1000), peakMb };
  writeFileSync(out, `${JSON.stringify({ total, files }, null, 2)}\n`);
  console.log(`${mine.length} components: ${(total.wallMs / 1000).toFixed(1)} s, cpu ${(total.cpuMs / 1000).toFixed(1)} s, peak memory ${peakMb} MB`);
  process.exit(0);
}

function compare(beforeList, afterList) {
  const read = (list) => {
    const all = { files: {}, wallMs: 0, cpuMs: 0, peakMb: 0 };
    for (const file of list.split(',')) {
      const { total, files } = JSON.parse(readFileSync(file, 'utf8'));
      Object.assign(all.files, files);
      all.wallMs += total.wallMs;
      all.cpuMs += total.cpuMs;
      all.peakMb = Math.max(all.peakMb, total.peakMb);
    }
    return all;
  };
  const [before, after] = [read(beforeList), read(afterList)];
  const differences = [];
  let checked = 0;
  for (const file of new Set([...Object.keys(before.files), ...Object.keys(after.files)])) {
    const [a, b] = [before.files[file]?.hashes, after.files[file]?.hashes];
    if (!a || !b) {
      differences.push(`${file}: only in the ${a ? 'first' : 'second'} run`);
      continue;
    }
    for (const what of new Set([...Object.keys(a), ...Object.keys(b)])) {
      checked++;
      if (a[what] !== b[what]) differences.push(`${file}: ${what}: ${a[what] ?? 'missing'} became ${b[what] ?? 'missing'}`);
    }
  }
  const line = (name, r) => `${name.padEnd(7)} ${(r.wallMs / 1000).toFixed(1).padStart(7)} s  cpu ${(r.cpuMs / 1000).toFixed(1).padStart(7)} s  peak ${String(r.peakMb).padStart(5)} MB`;
  console.log(line('before', before));
  console.log(line('after', after));
  if (!checked) die('Nothing was compared.');
  for (const d of differences) console.log(`DIFFERENT ${d}`);
  console.log(`${Object.keys(before.files).length} components, ${checked} hashes compared, ${differences.length} different`);
  process.exit(differences.length ? 1 : 0);
}

if (command === 'build') {
  const ref = flag('--ref');
  if (!rest[0]) die('build needs a folder.');
  await buildFolder(rest[0], ref);
} else if (command === 'run') {
  const out = flag('--out');
  const part = flag('--part');
  if (!rest[0] || !out) die('run needs a build folder and --out <file.json>.');
  await run(rest[0], out, part);
} else if (command === 'compare') {
  if (rest.length !== 2) die('compare needs two lists of result files.');
  compare(rest[0], rest[1]);
} else die('Usage: node scripts/same-output.mjs build|run|compare ... (see the top of this file)');
