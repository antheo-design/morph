/*
  node scripts/native-scorecard.mjs [folder] [--only=id,id] [--json[=file]] [--keep[=folder]] [--no-render] [--platform=android] [--morph=dist]

  How good the React Native output is, with no phone, no simulator and no browser. Converts the 41 components of
  benchmark/ (or every .tsx and .jsx file of the folder given that exports a component), all in this process, and says
  for each one:

    status   what morph itself says: clean, partial, unsupported (the output of an unsupported one is checked all the same)
    scope    names that lead nowhere, hooks in the wrong place, code that does not parse
    names    what a phone does not have (document, classList, className) and style values it cannot read (oklch, 2rem)
    text     text outside <Text>, web tags left behind
    types    errors of strict TypeScript against the real packages
    render   the output run in Node with stand-ins for the native side (src/native-check/render): it stands on the screen
             with its props, then everything on it is pressed, typed into and dragged once, and it is taken away.
             ok, or the kind of fault that stopped it

  A number is how many faults of that kind were found, . is none, - means it was not looked at. The faults are listed
  under the table with their place in the output. A note (severity info) is no fault: it is not counted and not listed.

  The line that matters is the last one. A component called clean that has a fault, or that does not render, is a lie of
  the compiler: there must be none, and the script fails when there is one. How many are clean may be few. A clean one
  that puts nothing on the screen (blank) is named as well: with the props it got, that may be right. So is a clean one
  nobody rendered: it may be broken, and the last line says how many there are.

  Props come from benchmark/manifest.json. For another folder, a manifest.json of the same shape in it is used when there
  is one ({ components: [{ id, file, export, props, children }] }); without one, only components that need no props are
  rendered.

  Morph must be built (npm run build), and MORPH_NATIVE_KIT must name a folder with React Native in node_modules.
*/
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MORPH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flag = (name) => process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const value = (name, fallback) => (flag(name)?.includes('=') ? flag(name).slice(name.length + 3) : fallback);

const folder = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(MORPH, 'benchmark'));
const only = value('only', null)?.split(',');
const platform = value('platform', 'ios');
const keep = flag('keep') ? resolve(value('keep', join(MORPH, '.benchmark', 'native'))) : null;

const load = (file) => import(pathToFileURL(resolve(MORPH, value('morph', 'dist'), file)).href);
const { compile } = await load('index.js');
const { nativeTypesRoot } = await load('native-check/index.js');
const { render, RenderError } = await load('native-check/render/index.js');
const canRender = !flag('no-render') && nativeTypesRoot(null) !== null;

/** Which column a finding counts in, by its code. Codes of the conversion itself are part of the status. */
const COLUMN = {
  'rn-scope': 'scope', 'rn-missing-file': 'scope', 'rn-hook': 'scope', 'rn-syntax': 'scope',
  'rn-phone-name': 'names', 'rn-phone-prop': 'names', 'rn-phone-module': 'names', 'rn-class-name': 'names', 'rn-colour': 'names', 'rn-style-value': 'names', 'rn-style-name': 'names',
  'rn-text': 'text', 'rn-text-maybe': 'text', 'rn-web-tag': 'text',
  'type-error': 'types', 'rn-not-type-checked': 'types',
};
const STATIC = ['scope', 'names', 'text', 'types'];

/** The components to score: a manifest's, or every file that is not a test, a story or a build. */
function components() {
  const manifest = join(folder, 'manifest.json');
  if (existsSync(manifest)) return JSON.parse(readFileSync(manifest, 'utf8')).components;
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) name === 'node_modules' || name.startsWith('.') || walk(path);
      else if (/\.[jt]sx$/.test(name) && !/\.(?:test|spec|stories)\.[jt]sx$/.test(name)) files.push(path);
    }
  };
  walk(folder);
  return files.map((path) => ({ id: relative(folder, path).split(sep).join('/').slice(0, -extname(path).length), file: relative(folder, path) }));
}

const firstLine = (text) => String(text).trim().split('\n')[0].slice(0, 240);

/** Stands the output on the screen and uses it. */
async function use(entry, target, info) {
  // a component that runs in a web view has two files by its name: the one with its code is for the browser in there
  const screens = target.files.filter((f) => f.path.endsWith('.tsx') && !/^morph-(?:web|native)\//.test(f.path));
  const own = `${entry.file.replaceAll(sep, '/').slice(0, -extname(entry.file).length)}.tsx`;
  const main = screens.find((f) => `/${f.path}`.endsWith(`/${own}`)) ?? screens.find((f) => basename(f.path) === basename(own)) ?? screens.at(-1);
  if (!main) return { result: '-' };
  // a file with no component of its own: what it hands on is used where that is written, with the props known there
  if (!info && !entry.export && entry.props === undefined) return { result: '-' };
  if (entry.props === undefined && entry.children === undefined && info?.props.some((p) => !p.optional && !p.hasDefault)) return { result: '-' };
  // a promise the component left unwatched breaks nothing while it stands, so it is asked for at the end
  let unwatched = null;
  const hear = (reason) => (unwatched ??= reason);
  process.on('unhandledRejection', hear);
  try {
    const screen = await render(target.files, { entry: main.path, component: entry.export ?? (info?.isDefault ? 'default' : info?.name), props: { ...entry.props, ...(entry.children === undefined ? {} : { children: entry.children }) }, phone: { platform } });
    const blank = screen.tree().length === 0;
    const did = await screen.touchAll();
    if (unwatched) return { result: 'thrown', message: `a promise nobody watches: ${firstLine(unwatched?.message ?? unwatched)}` };
    return { result: blank ? 'blank' : 'ok', did: did.length };
  } catch (error) {
    if (!(error instanceof RenderError)) throw error;
    return { result: error.fault, at: error.at, during: error.during, message: firstLine(error.message) };
  } finally {
    process.off('unhandledRejection', hear);
  }
}

async function score(entry) {
  const started = performance.now();
  const row = { id: entry.id, status: 'crashed', scope: 0, names: 0, text: 0, types: 0, render: '-', faults: [] };
  const file = join(folder, entry.file);
  let result;
  try {
    result = await compile(file, { targets: ['react-native'] });
  } catch (error) {
    return { ...row, scope: '-', names: '-', text: '-', types: '-', faults: [{ code: 'compile', message: firstLine(error?.message ?? error) }] };
  }
  const [target] = result.targets;
  row.status = target.status;
  if (keep) {
    for (const f of target.files) {
      const to = join(keep, entry.id, f.path);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, f.contents);
    }
  }
  for (const d of target.diagnostics) {
    if (d.severity === 'info') continue;
    const column = COLUMN[d.code];
    if (column) row[column]++;
    if (!column && d.severity !== 'error') continue;
    // the message of a finding in the output starts with its place there
    const place = /^(\S+\.[jt]sx?): (?:line (\d+): )?/.exec(d.message);
    row.faults.push({ code: d.code, severity: d.severity, at: place ? `${place[1]}${place[2] ? `:${place[2]}` : ''}` : d.file ? `${d.file}${d.line ? `:${d.line}` : ''}` : null, message: firstLine(d.message.slice(place?.[0].length ?? 0)) });
  }
  if (!target.files.length) for (const column of STATIC) row[column] = '-';
  row.reasons = [...new Set(target.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code))];
  // what kept it from being clean, in full: only the file of --json has it
  row.why = target.diagnostics.filter((d) => d.severity !== 'info' && !COLUMN[d.code]).map((d) => ({ code: d.code, severity: d.severity, at: d.file ? `${d.file}${d.line ? `:${d.line}` : ''}` : null, message: firstLine(d.message) }));
  if (canRender && target.files.length) {
    const info = result.analysis.components.find((c) => (entry.export ? c.name === entry.export : c.exported)) ?? null;
    const used = await use(entry, target, info);
    row.render = used.result;
    row.did = used.did;
    if (used.message) row.faults.push({ code: `render ${used.result}`, at: used.at ?? null, during: used.during ?? null, message: used.message });
  }
  row.ms = Math.round(performance.now() - started);
  return row;
}

const started = performance.now();
const rows = [];
const wanted = components().filter((c) => !only || only.includes(c.id));
const wide = Math.max(9, ...wanted.map((c) => c.id.length)) + 2;
const cells = (row) => [row.id.padEnd(wide), row.status.padEnd(12), ...STATIC.map((c) => String(row[c] || '.').padStart(6)), `  ${row.render}`].join('');
const quiet = process.argv.includes('--json');
const say = (text) => (quiet ? undefined : console.log(text));
say(['component'.padEnd(wide), 'status'.padEnd(12), ...STATIC.map((c) => c.padStart(6)), '  render'].join(''));
for (const entry of wanted) {
  const row = await score(entry);
  rows.push(row);
  say(cells(row));
}

const count = (test) => rows.filter(test).length;
const faulty = (row) => STATIC.some((c) => row[c] > 0) || !['ok', 'blank', '-'].includes(row.render);
const totals = {
  components: rows.length,
  ...Object.fromEntries([...new Set(rows.map((r) => r.status))].sort().map((s) => [s, count((r) => r.status === s)])),
  withFaults: Object.fromEntries(STATIC.map((c) => [c, count((r) => r[c] > 0)])),
  render: Object.fromEntries([...new Set(rows.map((r) => r.render))].sort().map((s) => [s, count((r) => r.render === s)])),
  cleanNotRendered: rows.filter((r) => r.status === 'clean' && r.render === '-').map((r) => r.id),
  calledCleanWithAFault: rows.filter((r) => r.status === 'clean' && faulty(r)).map((r) => r.id),
  seconds: Math.round((performance.now() - started) / 100) / 10,
  memoryMB: Math.round(process.memoryUsage().rss / 1e6),
};
const report = { folder: basename(folder), platform, totals, components: rows };
if (value('json', null)) writeFileSync(resolve(value('json')), `${JSON.stringify(report, null, 2)}\n`);
if (quiet) console.log(JSON.stringify(report, null, 2));

say('');
for (const row of rows) {
  if (!row.faults.length) continue;
  say(row.id);
  const same = new Map();
  for (const f of row.faults) {
    const key = `${f.code}  ${f.message}${f.during ? ` (${f.during})` : ''}`;
    same.set(key, [...(same.get(key) ?? []), f.at].filter(Boolean));
  }
  for (const [what, places] of same) say(`  ${places.length ? `${places.slice(0, 3).join(', ')}${places.length > 3 ? ` and ${places.length - 3} more` : ''}  ` : ''}${what}`);
}
say('');
say(`${totals.components} components in ${totals.seconds} s, ${totals.memoryMB} MB`);
say(`status   ${Object.entries(totals).filter(([k]) => ['clean', 'partial', 'bridged', 'unsupported', 'crashed'].includes(k)).map(([k, n]) => `${n} ${k}`).join(', ')}`);
say(`faults   ${STATIC.map((c) => `${c} in ${totals.withFaults[c]}`).join(', ')}`);
say(`render   ${canRender ? Object.entries(totals.render).map(([k, n]) => `${n} ${k}`).join(', ') : 'not looked at: MORPH_NATIVE_KIT names no folder with React Native, or --no-render'}`);
const blank = rows.filter((r) => r.status === 'clean' && r.render === 'blank').map((r) => r.id);
if (blank.length) say(`clean, and nothing on the screen: ${blank.join(', ')}`);
const unseen = totals.cleanNotRendered;
if (unseen.length) say(`clean, and not rendered${canRender ? ', for its props are not known' : ''}: ${unseen.join(', ')}`);
say(`${totals.calledCleanWithAFault.length ? `CALLED CLEAN WITH A FAULT: ${totals.calledCleanWithAFault.join(', ')}` : 'called clean with a fault: none'}${unseen.length ? `, and ${unseen.length} clean ${unseen.length === 1 ? 'one was' : 'ones were'} not rendered` : ''}`);
if (totals.calledCleanWithAFault.length) process.exitCode = 1;
