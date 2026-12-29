/*
  Proves the files Morph writes for the 41 components of benchmark/components against their React sources, with no browser,
  and plants faults in those files to measure the checker itself. `--target` says for which framework: `vue` (when none is
  named), `svelte`, `angular` or `react-native`. In parts of about a minute:

    node scripts/proof-benchmark.mjs convert [--part 1/3] [filter ...]   writes the files to .benchmark/proof/<target>/files/<id>/
    node scripts/proof-benchmark.mjs prove   [--part 1/2] [filter ...]   reads both sides and proves one against the other
    node scripts/proof-benchmark.mjs play    [--part 1/2] [filter ...]   a second opinion: the player of the tests runs both sides
    node scripts/proof-benchmark.mjs faults  [--part 1/6] [filter ...]   plants faults in the text of the files and proves again
    node scripts/proof-benchmark.mjs summary                             adds up what the parts found
    node scripts/proof-benchmark.mjs show    <id> [words ...]            every row of one component that is not proved
    node scripts/proof-benchmark.mjs form    <id>                        what the two readers saw
    node scripts/proof-benchmark.mjs measure [--part 1/2] [filter ...]   time and memory of `proveFile`, one component after the other

  `prove`, `play` and `faults` read what `convert` wrote, so run that again after a change of the compiler. A component counts
  as proved only when every one of its obligations is; one that is open is never counted with them. A planted fault counts as
  caught when nothing of the component that has it is called proved. The exit code of `faults` is 1 when a component that was
  proved is still proved with a fault that is not on the list of changes nobody can notice (scripts/proof-faults-<framework>.mjs),
  and the exit code of `prove` is 1 when a report has a row of the checker's own failure. In a component that was not proved
  to begin with, a fault inside a part that is open or different already adds no new row. It is listed, and neither counted as
  caught nor as a mistake of the checker.

  Nothing plants faults in the text of React Native files yet. There `faults` changes the forms the reader made of them, and
  lists what stays proved; its exit code says nothing.
*/
import { build } from 'esbuild';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import * as angularFaults from './proof-faults-angular.mjs';
import * as svelteFaults from './proof-faults-svelte.mjs';
import * as vueFaults from './proof-faults-vue.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const benchmark = join(root, 'benchmark');
const out = join(root, `.test-build-proof-${process.pid}`);
process.on('exit', () => rmSync(out, { recursive: true, force: true }));

const args = process.argv.slice(2);
const mode = args.shift();
const partAt = args.indexOf('--part');
const [part, parts] = partAt < 0 ? [1, 1] : args.splice(partAt, 2)[1].split('/').map(Number);
const targetAt = args.indexOf('--target');
const target = targetAt < 0 ? 'vue' : args.splice(targetAt, 2)[1];

const hasOwnFile = (ending) => (file, _, name) => file.endsWith(`${name}${ending}`);
const declares = (file, code, name) => new RegExp(`^export (?:default )?(?:class|function|const) ${name}\\b`, 'm').test(code);
/**
 * What the script has to know of each framework: its name, its files, its reader, which file `holds` a component, which one has
 * markup, and how faults are planted in them.
 */
const FRAMEWORKS = {
  vue: { name: 'Vue', ending: '.vue', reader: 'src/readers/vue/index.ts', read: 'readVue', holds: hasOwnFile('.vue'), hasMarkup: (f) => f.endsWith('.vue'), ...vueFaults },
  svelte: { name: 'Svelte', ending: '.svelte', reader: 'src/readers/svelte/index.ts', read: 'readSvelte', holds: hasOwnFile('.svelte'), hasMarkup: (f) => f.endsWith('.svelte'), ...svelteFaults },
  angular: { name: 'Angular', ending: '.ts', reader: 'src/readers/angular/index.ts', read: 'readAngular', holds: declares, hasMarkup: (_, code) => code.includes('@Component('), ...angularFaults },
  'react-native': { name: 'React Native', ending: '.tsx', reader: 'src/readers/react-native/index.ts', read: 'readReactNative', holds: declares, hasMarkup: (f) => f.endsWith('.tsx') },
};
if (target === 'react-native') delete process.env.MORPH_NATIVE;
const framework = FRAMEWORKS[target];
if (!framework) {
  console.error(`There is nothing here for the target "${target}". Known: ${Object.keys(FRAMEWORKS).join(', ')}.`);
  process.exit(2);
}
const kept = join(root, '.benchmark/proof', target);
const started = Date.now();
const seconds = () => Math.round((Date.now() - started) / 1000);

const read = (file) => readFileSync(file, 'utf8');
/** What a mode wrote for every component. */
const results = (name) => (existsSync(join(kept, name)) ? readdirSync(join(kept, name)).map((f) => JSON.parse(read(join(kept, name, f)))) : []);
const save = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const entries = JSON.parse(read(join(benchmark, 'manifest.json'))).components;
const chosen = () => entries.filter((e) => !args.length || args.some((a) => e.id.includes(a))).filter((_, i) => i % parts === part - 1);

/** The parts of the package that are needed, each with what it imports in one file, so a run starts at once. */
async function load(...files) {
  const both = ['src/proof/files.ts', 'src/readers/react/index.ts', framework.reader];
  await build({
    entryPoints: [...both, ...files].map((f) => join(root, f)),
    outdir: out,
    outbase: root,
    bundle: true,
    splitting: true,
    packages: 'external',
    format: 'esm',
    platform: 'node',
    target: 'node20',
    jsx: 'automatic',
    logLevel: 'error',
  });
  const made = (f) => import(pathToFileURL(join(out, f.replace(/\.ts$/, '.js'))).href);
  const [gather, { readReact }, { [framework.read]: readOutput }] = await Promise.all(both.map(made));
  filesIn = gather.filesIn;
  reactUnits = (entry) => {
    const { files: all, resolveAliases } = gather.reactFiles(join(benchmark, entry.file));
    return gather.readAll(readReact, all).map(resolveAliases);
  };
  outputUnits = (all) => gather.readAll(readOutput, all, framework.ending);
  return Promise.all(files.map(made));
}
/** Set by `load`: a folder's files, and what the readers see in the React files of a component and in converted ones. */
let filesIn, reactUnits, outputUnits;

const isConverted = (entry) => existsSync(join(kept, 'files', entry.id));
function outputFiles(entry) {
  const dir = join(kept, 'files', entry.id);
  if (!isConverted(entry)) throw new Error(`${entry.id} has not been converted yet: node scripts/proof-benchmark.mjs convert --target ${target} ${entry.id}`);
  return filesIn(dir);
}

/** Whether a fault is one of those nobody can notice: what the entry says of it has to fit. */
const isUnnoticed = (u, entry, fault) => (!u.ids || u.ids.includes(entry.id)) && (!u.kind || u.kind === fault.kind) && ['on', 'now', 'before', 'after'].every((k) => !u[k] || u[k].test(fault[k]));

/** How often the player runs each component. */
const RUNS = 40;
const isSource = (file) => (file.endsWith(framework.ending) || /\.tsx?$/.test(file));
const count = (reports, verdict) => reports.reduce((n, r) => n + r.obligations.filter((o) => o.verdict === verdict).length, 0);
/** The output files that carry the components a source file declares. */
const basenames = (entry) => {
  const names = [...read(join(benchmark, entry.file)).matchAll(/(?:function|const) ([A-Z]\w*)/g)].map((m) => m[1]);
  return new Set([...outputFiles(entry)].filter(([f, code]) => names.some((n) => framework.holds(f, code, n))).map(([f]) => f));
};
const place = (at) => (at ? `${at.file}:${at.line}` : '-');

const modes = {
  async convert() {
    const [{ compile }] = await load('src/index.ts');
    const all = chosen();
    for (const entry of all) {
      const made = await compile(join(benchmark, entry.file), { targets: [target], validate: false });
      const written = made.targets.find((x) => x.target === target);
      const dir = join(kept, 'files', entry.id);
      rmSync(dir, { recursive: true, force: true });
      for (const f of written?.files ?? []) if (f.kind !== 'report') save(join(dir, f.path), f.contents);
      console.log(`${entry.id}: ${written?.status ?? 'no result'}`);
    }
    console.log(`${all.length} components converted in ${seconds()} s`);
  },

  async prove() {
    const [{ prove }] = await load('src/proof/index.ts');
    for (const entry of chosen()) {
      const react = reactUnits(entry);
      const output = outputUnits(outputFiles(entry));
      const own = react.find((u) => u.file === entry.file);
      const names = new Set([...own.components, ...own.hooks].map((c) => c.name));
      const from = Date.now();
      const reports = prove(react, output);
      const ms = Date.now() - from;
      const mine = reports.filter((r) => names.has(r.component));
      const others = reports.filter((r) => !names.has(r.component));
      const worst = (rs) => ['differs', 'open', 'proved'].find((v) => rs.some((r) => r.verdict === v)) ?? 'open';
      const unread = [...react, ...output].flatMap((u) => u.unread.map((x) => `${u.file}:${x.at.line} ${x.code}`));
      save(join(kept, 'prove', `${entry.id}.json`), JSON.stringify({ id: entry.id, verdict: worst(mine), ms, unread, reports: mine, others }, null, 1));
      console.log(`${entry.id}: ${worst(mine)}, ${count(mine, 'proved')} proved, ${count(mine, 'open')} open, ${count(mine, 'differs')} different, ${ms} ms${unread.length ? `, not read: ${unread.join(', ')}` : ''}`);
      if (mine.some((r) => r.obligations.some((o) => o.id.startsWith('checker/') && /itself failed/.test(o.reason ?? '')))) process.exitCode = 1;
    }
    console.log(`${seconds()} s`);
  },

  /**
   * A second opinion on every component: the player of the tests runs both sides with the same events and values. It
   * shares no code with the engine. One that is proved must never show a difference; one that differs may.
   */
  async play() {
    const [{ prove }, { play }, { CannotPlay }] = await load('src/proof/index.ts', 'tests/proof/player/play.ts', 'tests/proof/player/code.ts');
    const totals = {};
    for (const entry of chosen()) {
      const [reactRead, outputRead] = [reactUnits(entry), outputUnits(outputFiles(entry))];
      // the player has a join of its own for `cn`, and none for the package behind it
      const isCn = (s) => (s.declaration ?? s).id?.name === 'cn';
      // an icon has two names in some of the packages of lucide, `Folder` and `LucideFolder`
      const oneName = (i) => (/lucide/.test(i.from) ? { ...i, imported: i.imported.replace(/^Lucide(?=[A-Z])/, '') } : i);
      const [react, output] = [reactRead, outputRead].map((units) => units.map((u) => ({ ...u, imports: u.imports.map(oneName), module: u.module.filter((s) => !isCn(s)) })));
      for (const r of prove(reactRead, outputRead)) {
        if (!react.some((u) => u.components.some((c) => c.name === r.component)) || !output.some((u) => u.components.some((c) => c.name === r.component))) continue;
        let said = 'the same';
        let seen = null;
        try {
          for (let seed = 1; seed <= RUNS && !seen; seed++) seen = await play(react, output, r.component, seed);
          if (seen) said = 'different';
        } catch (e) {
          if (!(e instanceof CannotPlay)) throw e;
          said = `not played: ${e.message}`;
        }
        const key = `${r.verdict}, ${said.replace(/:.*/s, '')}`;
        totals[key] = (totals[key] ?? 0) + 1;
        console.log(`${entry.id} ${r.component}: ${r.verdict}; ${said}${seen ? ` in run ${seen.seed} after ${seen.after.join(', ')}` : ''}`);
        if (r.verdict === 'proved' && seen) {
          console.log(`-- React\n${seen.react}\n-- ${framework.name}\n${seen.output}`);
          process.exitCode = 1;
        }
      }
    }
    console.log(`${Object.entries(totals).map(([k, n]) => `${k}: ${n}`).join('; ')} (${RUNS} runs each, ${seconds()} s)`);
  },

  /**
   * Faults are planted in what is proved, or in the corrected file of what is not (CORRECTIONS). In a component that is
   * still not proved then, a fault only counts as seen when a row says so that was proved, or not there, without it.
   */
  async faults() {
    if (!framework.faultsIn) return faultsInForms();
    const [{ prove }] = await load('src/proof/index.ts');
    const report = [];
    for (const entry of chosen()) {
      const react = reactUnits(entry);
      const own = react.find((u) => u.file === entry.file);
      const names = new Set([...own.components, ...own.hooks].map((c) => c.name));
      const files = outputFiles(entry);
      const stale = [];
      for (const [file, from, to] of framework.CORRECTIONS[entry.id] ?? []) {
        if (files.get(file).includes(from)) files.set(file, files.get(file).replace(from, () => to));
        else stale.push(from);
      }
      const verdicts = (all) => prove(react, outputUnits(all)).filter((r) => names.has(r.component));
      const before = verdicts(files);
      const unreadIn = (units) => units.reduce((n, u) => n + u.unread.length, 0);
      const unread = unreadIn(outputUnits(files));
      const row = { id: entry.id, start: before.every((r) => r.verdict === 'proved') ? 'proved' : 'not proved', stale, planted: 0, differs: 0, open: 0, unread: 0, broken: 0, missed: [], unnoticed: 0, kinds: {} };
      report.push(row);
      const doubted = new Map(before.flatMap((r) => r.obligations.filter((o) => o.verdict !== 'proved').map((o) => [o.id, o.verdict])));
      // a row that was not decided and now has an example of a difference says something new as well
      const isNew = (o) => o.verdict !== 'proved' && (!doubted.has(o.id) || (o.verdict === 'differs' && doubted.get(o.id) === 'open'));
      // a file that belongs to another component of the benchmark is looked at there
      const others = new Set(entries.filter((e) => e !== entry && isConverted(e)).flatMap((e) => [...outputFiles(e).keys()].filter((f) => f.startsWith('components/') && basenames(e).has(f))));
      const views = [...files].filter(([f, code]) => framework.hasMarkup(f, code)).map(([, code]) => code).join('\n');
      for (const [file, code] of files) {
        if (!isSource(file) || others.has(file)) continue;
        for (const fault of framework.faultsIn(file, code, (name) => new RegExp(`\\b${name}\\b`).test(views))) {
          let reports;
          try {
            const changed = new Map(files).set(file, fault.code);
            const units = outputUnits(changed);
            if (unreadIn(units) > unread) {
              row.unread++;
              continue;
            }
            reports = prove(react, units).filter((r) => names.has(r.component));
          } catch {
            // the change made a file that is no file of the framework any more
            row.broken++;
            continue;
          }
          const kind = (row.kinds[fault.kind] ??= { planted: 0, missed: 0 });
          kind.planted++;
          row.planted++;
          const seen = reports.flatMap((r) => r.obligations.filter(isNew));
          const verdict = ['differs', 'open'].find((v) => seen.some((o) => o.verdict === v)) ?? 'proved';
          if (verdict !== 'proved') row[verdict]++;
          else if (framework.UNNOTICED.some((u) => isUnnoticed(u, entry, fault))) row.unnoticed++;
          else {
            kind.missed++;
            row.missed.push({ kind: fault.kind, at: `${fault.file}:${fault.line}`, before: fault.before, after: fault.after });
          }
        }
      }
      save(join(kept, 'faults', `${entry.id}.json`), JSON.stringify(row, null, 1));
      console.log(`${entry.id}: ${row.planted} planted, ${row.differs} differ, ${row.open} open, ${row.unnoticed} nobody can notice, ${row.missed.length} missed${row.start === 'proved' ? '' : '; not proved to begin with, so only new rows count'}${stale.length ? `; no longer needed: ${stale.length} corrections` : ''} (${row.unread} not read, ${row.broken} no ${framework.name} any more) ${seconds()} s`);
      for (const m of row.missed) console.log(`  MISSED ${m.kind} ${m.at}: ${m.before} -> ${m.after}`);
    }
    if (report.some((r) => r.start === 'proved' && r.missed.length)) process.exitCode = 1;
  },

  summary() {
    const all = results('prove');
    const by = (v) => all.filter((x) => x.verdict === v);
    const reports = all.flatMap((x) => x.reports);
    console.log(`${all.length} files: ${by('proved').length} proved, ${by('differs').length} differ, ${by('open').length} open`);
    console.log(`${reports.length} components and hooks in them: ${['proved', 'differs', 'open'].map((v) => `${reports.filter((r) => r.verdict === v).length} ${v}`).join(', ')}`);
    console.log(`${count(reports, 'proved') + count(reports, 'open') + count(reports, 'differs')} obligations: ${count(reports, 'proved')} proved, ${count(reports, 'open')} open, ${count(reports, 'differs')} different`);
    const planted = results('faults');
    if (planted.length) {
      const sum = (rows) => ['planted', 'differs', 'open', 'unnoticed'].map((k) => rows.reduce((n, r) => n + r[k], 0));
      for (const [start, rows] of Object.entries({ proved: planted.filter((r) => r.start === 'proved'), 'not proved': planted.filter((r) => r.start !== 'proved') })) {
        const [all, differ, open, unnoticed] = sum(rows);
        console.log(`faults in ${rows.length} files ${start} to begin with: ${all} planted, ${differ} differ, ${open} open, ${unnoticed} nobody can notice, ${rows.reduce((n, r) => n + r.missed.length, 0)} missed`);
      }
      const kinds = {};
      for (const r of planted) for (const [kind, { planted: n, missed }] of Object.entries(r.kinds)) kinds[kind] = [(kinds[kind]?.[0] ?? 0) + n, (kinds[kind]?.[1] ?? 0) + missed];
      console.log(`${Object.keys(kinds).length} kinds: ${Object.entries(kinds).sort(([, a], [, b]) => b[0] - a[0]).map(([k, [n, missed]]) => `${k} ${n}${missed ? ` (${missed} missed)` : ''}`).join(', ')}`);
    }
    for (const verdict of ['differs', 'open']) {
      console.log(`\n${verdict}`);
      for (const x of by(verdict)) {
        console.log(`  ${x.id}`);
        for (const r of x.reports) for (const o of r.obligations) if (o.verdict !== 'proved') console.log(`    ${o.verdict === verdict ? '' : `(${o.verdict}) `}${r.component}/${o.id.replace(`${r.component}/`, '')} ${place(o.react)} ${place(o.output)}: ${o.reason}`);
      }
    }
  },

  /** What the two readers saw, for looking into a row that is not proved. */
  async form() {
    const [{ unitText }] = await load('src/form/text.ts');
    for (const entry of chosen()) for (const unit of [...reactUnits(entry), ...outputUnits(outputFiles(entry))]) if (unit.components.length || unit.hooks.length) console.log(`${unitText(unit)}\n`);
  },

  /** What `antheo-morph prove <file>` costs: every file converted, read and proved in one process, garbage taken away in between. */
  async measure() {
    const [{ proveFile }] = await load('src/proof/index.ts');
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc');
    const rows = [];
    const mb = () => Math.round(process.memoryUsage().heapUsed / 2 ** 20);
    collect();
    const first = mb();
    for (const entry of chosen()) {
      const { ms, verdict } = await proveFile(join(benchmark, entry.file), target);
      const peak = mb();
      collect();
      rows.push({ id: entry.id, ...ms, all: ms.convert + ms.read + ms.prove });
      console.log(`${entry.id}: ${verdict}, converted in ${Math.round(ms.convert)} ms, read in ${Math.round(ms.read)} ms, compared in ${Math.round(ms.prove)} ms, heap ${peak} MB, ${mb()} MB kept`);
    }
    const of = (key) => {
      // the first one pays for loading and warming up
      const all = rows.slice(1).map((r) => r[key]).sort((a, b) => a - b);
      return `${key} ${Math.round(all[all.length >> 1])} ms in the middle, ${Math.round(all.at(-1))} ms at most`;
    };
    console.log(`${rows.length} files with ${framework.name}, without the first one: ${['convert', 'read', 'prove', 'all'].map(of).join('; ')}`);
    console.log(`the first one ${Math.round(rows[0].all)} ms; heap ${first} MB before, ${mb()} MB kept after; ${Math.round(process.memoryUsage().rss / 2 ** 20)} MB of the machine`);
  },

  show() {
    const [id, ...words] = args;
    const { reports, others } = JSON.parse(read(join(kept, 'prove', `${id}.json`)));
    for (const r of [...reports, ...others]) {
      console.log(`${r.component}: ${r.verdict}`);
      for (const o of r.obligations) {
        if (words.length ? !words.some((w) => o.id.includes(w)) : o.verdict === 'proved') continue;
        console.log(`  ${o.verdict} ${o.id} ${place(o.react)} ${place(o.output)}\n    ${o.what}\n    ${o.reason ?? `by ${o.by.join(', ') || 'the same as written'}`}`);
      }
      for (const s of r.outside) console.log(`  outside: ${s}`);
    }
  },
};

/** The faults of the tests, planted in what the reader made of each file. */
async function faultsInForms() {
  const [{ prove }, { faultsOf }] = await load('src/proof/index.ts', 'src/proof/faults.ts');
  const kinds = {};
  for (const entry of chosen()) {
    const [react, output] = [reactUnits(entry), outputUnits(outputFiles(entry))];
    if (prove(react, output).some((r) => r.verdict !== 'proved')) {
      console.log(`${entry.id}: not proved to begin with, so no fault is planted`);
      continue;
    }
    let planted = 0;
    const still = [];
    for (const [k, unit] of output.entries()) {
      // the tables of a file are looks more often than not, and a function of a library that nothing uses is not compared
      for (const fault of faultsOf({ ...unit, module: [] })) {
        const kind = (kinds[fault.kind] ??= [0, 0]);
        planted++;
        kind[0]++;
        const changed = output.map((u, j) => (j === k ? { ...fault.unit, module: unit.module } : u));
        if (prove(react, changed).some((r) => r.verdict !== 'proved')) continue;
        kind[1]++;
        still.push(`  still proved: ${fault.kind} ${fault.what} at ${place(fault.at)}`);
      }
    }
    console.log([`${entry.id}: ${planted} planted, ${still.length} still proved`, ...still].join('\n'));
  }
  const all = Object.values(kinds);
  console.log(`${all.reduce((n, [x]) => n + x, 0)} planted, ${all.reduce((n, [, x]) => n + x, 0)} still proved, ${Object.keys(kinds).length} kinds, ${seconds()} s`);
}

if (!modes[mode]) {
  console.error('Usage: node scripts/proof-benchmark.mjs convert|prove|play|faults|summary|show|form|measure [--target vue|svelte|angular|react-native] [--part 1/4] [filter ...]');
  process.exit(2);
}
await modes[mode]();
