/*
  Checks the React writer (src/writers/react) over real files, in parts of about a minute:

    node scripts/writer-check.mjs round  [--part 1/4] [filter ...]   read, write, read again: is the form equal?
    node scripts/writer-check.mjs types  [--part 1/6] [filter ...]   does the written file type check, strict, where the source does?
    node scripts/writer-check.mjs status [--part 1/6] [filter ...]   does the compiler give the written file the source's status?
    node scripts/writer-check.mjs show   <file>                      the written file

  The files are the 41 benchmark components and, where the site stands beside this package, its components; `status` looks at
  the benchmark only. Every difference is printed. The exit code is 1 when a form differs or a type error is new.
*/
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const benchmark = join(root, 'benchmark');
const site = join(root, '../../src/components');
const out = join(root, `.test-build-writer-${process.pid}`);
process.on('exit', () => rmSync(out, { recursive: true, force: true }));

const args = process.argv.slice(2);
const mode = args.shift();
const partAt = args.indexOf('--part');
const [part, parts] = partAt < 0 ? [1, 1] : args.splice(partAt, 2)[1].split('/').map(Number);
const started = Date.now();
const seconds = () => Math.round((Date.now() - started) / 1000);

const read = (file) => readFileSync(file, 'utf8');
const posix = (file) => file.split(sep).join('/');
const name = (file) => posix(relative(file.startsWith(benchmark) ? root : site, file));
const under = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? under(join(dir, n)) : [join(dir, n)]));
const isView = (file) => file.endsWith('.tsx');

/** The package as it stands, file by file, so what it finds beside its own files is there. */
const sources = [...under(join(root, 'src')), join(root, 'tests/writers/round-trip.ts')];
const code = (f) => /\.tsx?$/.test(f) && !f.endsWith('.d.ts');
for (const file of sources.filter((f) => !code(f))) {
  mkdirSync(dirname(join(out, relative(root, file))), { recursive: true });
  cpSync(file, join(out, relative(root, file)));
}
await build({ entryPoints: sources.filter(code), outdir: out, outbase: root, format: 'esm', platform: 'node', target: 'node20', jsx: 'automatic', logLevel: 'error' });
const load = (file) => import(pathToFileURL(join(out, file)).href);

const fromBenchmark = under(join(benchmark, 'components')).filter(isView);
const dirs = JSON.parse(read(join(root, 'scripts/corpus-dirs.json'))).map((d) => join(site, d));
const fromSite = dirs.every((d) => existsSync(d)) ? dirs.flatMap(under).filter(isView) : [];
const chosen = (files) => files.filter((f) => !args.length || args.some((a) => name(f).includes(a))).filter((_, i) => i % parts === part - 1);

/** the other files of the benchmark, which its components take types from */
const beside = new Map(under(benchmark).filter((f) => /\.tsx?$/.test(f)).map((f) => [f, read(f)]));
const alone = new Map();

async function writeAll(files) {
  const { roundTrip } = await load('tests/writers/round-trip.js');
  const written = new Map();
  for (const file of files) {
    const { code } = await roundTrip(read(file), file, file.startsWith(benchmark) ? beside : alone);
    if (code !== null) written.set(file, code);
  }
  return written;
}

const modes = {
  async show() {
    const { roundTrip } = await load('tests/writers/round-trip.js');
    const file = existsSync(args[0]) ? resolve(args[0]) : chosen([...fromBenchmark, ...fromSite])[0];
    const { code, difference } = await roundTrip(read(file), file, beside);
    console.log(code);
    if (difference) console.log(difference);
  },

  async round() {
    const { roundTrip } = await load('tests/writers/round-trip.js');
    const files = chosen([...fromBenchmark, ...fromSite]);
    let equal = 0;
    let unread = 0;
    for (const file of files) {
      const { unit, difference } = await roundTrip(read(file), file, file.startsWith(benchmark) ? beside : alone);
      if (unit.unread.length) {
        unread++;
        console.log(`not read ${name(file)}: ${[...new Set(unit.unread.map((u) => u.code))].join(', ')}`);
      } else if (difference) console.log(`DIFFERS ${name(file)}\n${difference}`);
      else equal++;
    }
    console.log(`${equal} equal, ${unread} not read, of ${files.length} files in ${seconds()} s`);
    if (equal + unread < files.length) process.exitCode = 1;
  },

  async types() {
    const { default: ts } = await import('typescript');
    let same = 0;
    let fresh = 0;
    let before = 0;
    let looked = 0;
    for (const [files, project] of [[chosen(fromBenchmark), benchmark], [chosen(fromSite), join(site, '../..')]]) {
      if (!files.length) continue;
      const written = await writeAll(files);
      const config = ts.readConfigFile(join(project, 'tsconfig.json'), ts.sys.readFile);
      const { options } = ts.parseJsonConfigFileContent({ ...config.config, include: [], files: [] }, ts.sys, project);
      Object.assign(options, { noEmit: true, incremental: false, plugins: [], skipLibCheck: true, types: options.types ?? [] });
      const ambient = [join(project, 'next-env.d.ts')].filter(existsSync);
      // libraries are parsed once for both programs
      const kept = new Map();
      const errorsWith = (replaced) => {
        const host = ts.createCompilerHost(options);
        const parse = host.getSourceFile.bind(host);
        host.getSourceFile = (file, target, ...rest) => {
          const code = replaced?.get(resolve(file));
          if (code !== undefined) return ts.createSourceFile(file, code, target, true);
          if (!kept.has(file)) kept.set(file, parse(file, target, ...rest));
          return kept.get(file);
        };
        const program = ts.createProgram([...written.keys(), ...ambient], options, host);
        return new Map([...written.keys()].map((file) => {
          const source = program.getSourceFile(file);
          const all = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
          return [file, all.map((d) => `TS${d.code} at ${source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 300)}`)];
        }));
      };
      const source = errorsWith(null);
      const again = errorsWith(written);
      for (const file of written.keys()) {
        looked++;
        const [a, b] = [source.get(file), again.get(file)];
        if (a.length) before++;
        if (b.length > a.length) {
          fresh++;
          console.log(`NEW TYPE ERRORS ${name(file)} (the source has ${a.length})\n  ${b.slice(0, 6).join('\n  ')}`);
        } else same++;
      }
    }
    console.log(`${same} written files have no more type errors than their source, ${fresh} have more, of ${looked}; ${before} sources have errors of their own; ${seconds()} s`);
    if (fresh) process.exitCode = 1;
  },

  async status() {
    const files = chosen(fromBenchmark);
    const written = await writeAll(fromBenchmark);
    // inside the package, so its libraries are found from there
    const copy = join(out, 'benchmark');
    mkdirSync(out, { recursive: true });
    cpSync(benchmark, copy, { recursive: true });
    for (const [file, code] of written) writeFileSync(join(copy, relative(benchmark, file)), code);
    const { compileFile } = await load('src/pipeline.js');
    let equal = 0;
    let different = 0;
    const tell = (r) => `${r.status}${r.validated ? '' : ', not validated'} [${[...new Set(r.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code))].sort().join(', ')}]`;
    for (const file of files) {
      const a = await compileFile(file);
      const b = await compileFile(join(copy, relative(benchmark, file)));
      a.targets.forEach((x, i) => {
        const y = b.targets[i];
        if (tell(x) === tell(y)) return equal++;
        different++;
        console.log(`DIFFERENT ${name(file)} to ${x.target}\n  source  ${tell(x)}\n  written ${tell(y)}`);
        for (const d of y.diagnostics) if (d.severity !== 'info' && !x.diagnostics.some((o) => o.code === d.code)) console.log(`    ${d.code} at ${d.line}: ${d.message.slice(0, 240)}`);
      });
    }
    console.log(`${equal} results alike, ${different} different, of ${files.length} components in ${seconds()} s`);
  },
};

if (!modes[mode]) {
  console.error('Usage: node scripts/writer-check.mjs round|types|status|show [--part 1/4] [filter ...]');
  process.exit(2);
}
await modes[mode]();
