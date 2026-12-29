/*
  Checks .morph files (src/morph-file) on the 41 benchmark components, in parts of about a minute:

    node scripts/morph-file-check.mjs [--part 1/4] [--gates] [--keep folder] [--site] [filter ...]

  For each component, in a copy of the benchmark: save it twice (the same bytes?), open it and compare the forms, and convert
  the source to every target as compileFile does. Then the copy is deleted, and another process, started in an empty folder
  and given nothing but the .morph files, opens and converts them. Its output is held against that of the source:

    same      byte for byte
    layout    other line breaks, spaces or comments
    names     the same code with other names for locals
    order     the same lines, some in another order
    written   React Native only: the same component by the React reader, written in another way (names of styles aside)
    differs   none of these; the first difference is printed

  --gates also runs the compilers and type checks of the targets on both. --keep leaves the .morph files and both outputs in a
  folder. --site takes the components of the site beside this package instead, where they stand: a part of 1/20 is about a
  minute. MORPH_NATIVE picks the React Native writer, as everywhere. The exit code is 1 when a component is refused, comes back
  different, or converts to something that differs.
*/
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = ['vue', 'svelte', 'angular', 'react-native'];
const args = process.argv.slice(2);
const take = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const has = (name) => {
  const at = args.indexOf(name);
  return at >= 0 && args.splice(at, 1).length === 1;
};
const under = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? under(join(dir, n)) : [join(dir, n)]));
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const load = (out, file) => import(pathToFileURL(join(out, file)).href);
const kept = ({ files, diagnostics, status }) => ({ files: files.map(({ path, contents }) => ({ path, contents })), diagnostics: diagnostics.map(({ code, severity, message, file, line }) => ({ code, severity, message, file, line })), status });

/** The second process: opens what the first one saved, where nothing else is. */
if (has('--away')) {
  const [out, saved, gates] = args;
  const { openMorph, compileMorph } = await load(out, 'src/morph-file/index.js');
  for (const name of readdirSync(saved).filter((n) => n.endsWith('.morph'))) {
    const { targets } = await compileMorph(openMorph(readFileSync(join(saved, name), 'utf8')), { validate: gates === 'gates', typecheck: gates === 'gates' });
    write(join(saved, name.replace(/\.morph$/, '.opened.json')), JSON.stringify(targets.map(kept)));
  }
  process.exit(0);
}

const [part, parts] = (take('--part') ?? '1/1').split('/').map(Number);
const keep = take('--keep');
const gates = has('--gates');
const fromSite = has('--site');
const started = Date.now();
const out = join(root, `.test-build-morph-${process.pid}`);
const saved = keep ? resolve(keep) : join(out, 'saved');
process.on('exit', () => rmSync(out, { recursive: true, force: true }));

const sources = [...under(join(root, 'src')), join(root, 'tests/writers/round-trip.ts')];
const code = (f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts');
for (const file of sources.filter((f) => !code(f))) {
  mkdirSync(dirname(join(out, relative(root, file))), { recursive: true });
  cpSync(file, join(out, relative(root, file)));
}
await build({ entryPoints: sources.filter(code), outdir: out, outbase: root, format: 'esm', platform: 'node', target: 'node20', jsx: 'automatic', logLevel: 'error' });
const { compileFile } = await load(out, 'src/pipeline.js');
const { saveMorph, openMorph } = await load(out, 'src/morph-file/index.js');
const { readReactFile } = await load(out, 'src/readers/react/index.js');
const { formDifference } = await load(out, 'tests/writers/round-trip.js');

const site = join(root, '../../src/components');
const copy = join(out, 'project');
// inside the package, so that the copy finds the packages the benchmark is checked with
if (!fromSite) cpSync(join(root, 'benchmark'), copy, { recursive: true });
const project = fromSite ? join(root, '../..') : copy;
const components = (fromSite ? json(join(root, 'scripts/corpus-dirs.json')).flatMap((d) => under(join(site, d))) : under(join(copy, 'components')))
  .filter((f) => f.endsWith('.tsx'))
  .filter((f) => !args.length || args.some((a) => basename(f).includes(a)))
  .filter((_, i) => i % parts === part - 1);

let bad = 0;
let whole = 0;
const sizes = [];
mkdirSync(saved, { recursive: true });
for (const file of components) {
  const name = (fromSite ? relative(site, file) : basename(file)).replace(/\.tsx$/, '').replaceAll(/[\\/]/g, '.');
  const { text, refused, notes } = await saveMorph(file);
  for (const n of notes) console.log(`${name}: note ${n.code} ${n.message}`);
  if (text === null) {
    bad++;
    console.log(`${name}: refused\n${refused.map((r) => `  ${r.file ?? ''}:${r.line ?? ''} ${r.code} ${r.message}`).join('\n')}`);
    continue;
  }
  const problems = [];
  if ((await saveMorph(file)).text !== text) problems.push('saved twice, it is not the same text');
  const opened = openMorph(text);
  const files = new Map(opened.units.map((u) => [u.file, readFileSync(join(project, u.file), 'utf8')]));
  for (const unit of opened.units) {
    const difference = formDifference(readReactFile({ file: unit.file, code: files.get(unit.file), files }).unit, unit);
    if (difference) problems.push(`${unit.file} comes back different: ${difference}`);
  }
  if (problems.length) bad++;
  else whole++;
  for (const p of problems) console.log(`${name}: ${p}`);
  sizes.push([Buffer.byteLength(text), opened.units.reduce((sum, u) => sum + Buffer.byteLength(files.get(u.file)), 0) + opened.others.reduce((sum, o) => sum + Buffer.byteLength(o.text), 0)]);
  write(join(saved, `${name}.morph`), text);
  const { targets } = await compileFile(file, { validate: gates, typecheck: gates });
  write(join(saved, `${name}.source.json`), JSON.stringify(targets.map(kept)));
}
rmSync(copy, { recursive: true, force: true });
if (existsSync(copy)) throw new Error('the copy of the project is still there');

const empty = mkdtempSync(join(tmpdir(), 'morph-check-'));
const away = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--away', out, saved, gates ? 'gates' : 'none'], { cwd: empty, encoding: 'utf8' });
rmSync(empty, { recursive: true, force: true });
if (away.status !== 0) throw new Error(`opening and converting stopped:\n${away.stdout}${away.stderr}`);

const bare = (text) => text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(^|[^:'"])\/\/.*$/gm, '$1').replace(/\s+/g, '');
/**
 * The names that differ, when names are all that does: on every line each name stands for one other, and none of them was
 * on that line before, so nothing means something else now. Another import is not another name.
 */
function renamed(a, b) {
  const [x, y] = [a, b].map((text) => text.split('\n').map((line) => line.match(/[A-Za-z_$][\w$]*|[^\sA-Za-z_$]/g) ?? []));
  if (x.length !== y.length) return null;
  const all = new Set();
  for (const [i, line] of x.entries()) {
    if (line.length !== y[i].length || (line[0] === 'import' && line.join() !== y[i].join())) return null;
    const pairs = new Map();
    for (const [j, one] of line.entries()) if (one !== y[i][j] || pairs.has(one)) {
      if (!/^[A-Za-z_$]/.test(one) || !/^[A-Za-z_$]/.test(y[i][j]) || line.includes(y[i][j]) || (pairs.get(one) ?? y[i][j]) !== y[i][j]) return null;
      pairs.set(one, y[i][j]);
    }
    if (new Set(pairs.values()).size !== pairs.size) return null;
    for (const p of pairs) all.add(p.join(' is '));
  }
  return [...all];
}
const firstLine = (a, b) => {
  const [x, y] = [a, b].map((t) => t.split('\n'));
  const at = x.findIndex((l, i) => l !== y[i]);
  return at < 0 ? '  (one is longer)' : `  ${at + 1} - ${x[at]?.trim()}\n  ${at + 1} + ${y[at]?.trim()}`;
};

/** The styles of a file named by their place in their sheet: the writer calls them after a component or a tag, and that is free. */
function numbered(text) {
  let out = text;
  for (const [sheet, held] of text.matchAll(/^const (\w+) = StyleSheet\.create\(\{\n[\s\S]*?^\}\);?$/gm)) {
    const names = [...sheet.matchAll(/^ {2}(\w+): \{/gm)].map((m) => m[1]);
    const place = (name) => (names.includes(name) ? `style${names.indexOf(name)}` : name);
    out = out
      .replace(sheet, sheet.replace(/^ {2}(\w+)(?=: \{)/gm, (_, name) => `  ${place(name)}`))
      .replace(new RegExp(`\\b${held}\\.(\\w+)`, 'g'), (_, name) => `${held}.${place(name)}`);
  }
  return out;
}

function compare(target, a, b) {
  if (a.files.length !== b.files.length || a.files.some((f, i) => f.path !== b.files[i].path)) return ['differs', `other files: ${a.files.map((f) => f.path)} and ${b.files.map((f) => f.path)}`];
  const changed = a.files.map((f, i) => [f, b.files[i]]).filter(([f, g]) => f.contents !== g.contents);
  if (!changed.length) return ['same'];
  if (changed.every(([f, g]) => bare(f.contents) === bare(g.contents))) return ['layout'];
  const names = changed.map(([f, g]) => renamed(f.contents, g.contents));
  if (names.every(Boolean)) return ['names', names.flat().join(', ')];
  const sorted = (f) => f.contents.split('\n').sort().join('\n');
  if (changed.every(([f, g], i) => names[i] || sorted(f) === sorted(g))) return ['order', firstLine(...changed.find((_, i) => !names[i]).map((f) => f.contents)).trim()];
  if (target === 'react-native') {
    const form = (files, f) => readReactFile({ file: f.path, code: numbered(f.contents), files: new Map(files.map((x) => [x.path, x.contents])) }).unit;
    const other = changed.map(([f, g]) => formDifference(form(a.files, f), form(b.files, g))).find(Boolean);
    return other ? ['differs', other] : ['written'];
  }
  const [f, g] = changed.find((_, i) => !names[i]);
  return ['differs', `${f.path}\n${firstLine(f.contents, g.contents)}`];
}

const tally = Object.fromEntries(TARGETS.map((t) => [t, {}]));
const said = (r) => [...r.diagnostics.map((d) => `${d.code} ${d.severity}`)].sort().join(', ');
let lines = [0, 0];
for (const name of readdirSync(saved).filter((n) => n.endsWith('.morph')).map((n) => basename(n, '.morph'))) {
  const [source, opened] = ['source', 'opened'].map((side) => json(join(saved, `${name}.${side}.json`)));
  for (const [i, target] of TARGETS.entries()) {
    const [kind, why] = compare(target, source[i], opened[i]);
    (tally[target][kind] ??= []).push(name);
    if (why) console.log(`${name} to ${target}: ${kind}: ${why}`);
    if (kind === 'differs') bad++;
    if (source[i].status !== opened[i].status || said(source[i]) !== said(opened[i])) {
      console.log(`${name} to ${target}: said otherwise: ${source[i].status} (${said(source[i])}) is ${opened[i].status} (${said(opened[i])})`);
      (tally[target].said ??= []).push(name);
    } else {
      const at = (r) => r.diagnostics.map((d) => `${d.code} ${d.file ?? ''}:${d.line ?? ''}`).sort();
      const [x, y] = [at(source[i]), at(opened[i])];
      lines = [lines[0] + x.filter((v, j) => v === y[j]).length, lines[1] + x.length];
    }
    if (keep) for (const [side, r] of [['source', source[i]], ['opened', opened[i]]]) for (const f of r.files) write(join(saved, side, target, name, f.path), f.contents);
  }
}
const total = (i) => sizes.reduce((sum, s) => sum + s[i], 0);
console.log(`\npart ${part} of ${parts}, ${components.length} components, React Native writer: ${process.env.MORPH_NATIVE || 'default'}, gates: ${gates ? 'on' : 'off'}`);
console.log(`saved, opened equal and saved twice alike: ${whole}; .morph files ${Math.round(total(0) / 1024)} KB for ${Math.round(total(1) / 1024)} KB of source`);
for (const target of TARGETS) console.log(`${target}: ${Object.entries(tally[target]).map(([k, v]) => `${k} ${v.length}${k === 'same' ? '' : ` (${v.join(' ')})`}`).join(', ')}`);
console.log(`diagnostics at the same file and line: ${lines[0]} of ${lines[1]}; ${Math.round((Date.now() - started) / 1000)} s`);
process.exitCode = bad ? 1 : 0;
