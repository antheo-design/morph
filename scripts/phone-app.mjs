// Puts the phone app (phone-app/) with the capsule's own files (src/capsule) into src/phone/app.generated.ts, so the
// command can write the app without reading the package's folders.
//
//   node scripts/phone-app.mjs           type check the app when MORPH_NATIVE_KIT is set, then write the file
//   node scripts/phone-app.mjs --check   write nothing; fail when the file is out of date
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'phone-app');
const TO = join(ROOT, 'src', 'phone', 'app.generated.ts');
/** what runs beside the component on the phone; `page.ts` and the other frameworks' runtimes stay here */
const CAPSULE = ['types', 'values', 'check', 'place', 'compare', 'runtime/store', 'runtime/react'];

const under = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? under(join(dir, n)) : [join(dir, n)]));
const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
/** Metro looks for the file an import names, and there is no `./types.js` in the app. */
const withoutEndings = (code) => code.replace(/(from '\.[^']*)\.js'/g, "$1'");

/** Every file of the app by its path in it. */
export function appFiles() {
  const files = new Map(under(APP).filter((f) => /\.tsx?$/.test(f)).map((f) => [relative(APP, f).split(sep).join('/'), read(f)]));
  for (const name of CAPSULE) files.set(`src/capsule/${name}.ts`, withoutEndings(read(join(ROOT, 'src', 'capsule', `${name}.ts`))));
  files.set('src/messages.ts', withoutEndings(read(join(ROOT, 'src', 'phone', 'messages.ts'))).replace("'../capsule/", "'./capsule/"));
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
}

export const printed = (files) => `// Written by scripts/phone-app.mjs from phone-app/ and src/capsule. Do not edit: change those and run the script.
export const PHONE_APP: Readonly<Record<string, string>> = {
${[...files].map(([path, code]) => `  ${JSON.stringify(path)}: ${JSON.stringify(code)},\n`).join('')}};
`;

/** Strict types, as if the app stood in the kit: what it imports is what an app would find there. */
export function typeProblems(files, kit) {
  if (!existsSync(join(kit, 'node_modules', 'expo'))) throw new Error(`MORPH_NATIVE_KIT (${kit}) has no Expo installed`);
  const at = resolve(kit, '.phone-app');
  const own = new Map([...files].map(([path, code]) => [resolve(at, path), code]));
  const options = { target: ts.ScriptTarget.ESNext, lib: ['lib.dom.d.ts', 'lib.esnext.d.ts'], module: ts.ModuleKind.Preserve, moduleResolution: ts.ModuleResolutionKind.Bundler, customConditions: ['react-native'], jsx: ts.JsxEmit.ReactJSX, strict: true, noUncheckedIndexedAccess: true, noImplicitOverride: true, noUnusedLocals: true, noUnusedParameters: true, skipLibCheck: true, noEmit: true, types: [] };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile, directoryExists } = host;
  host.fileExists = (f) => own.has(resolve(f)) || fileExists(f);
  host.readFile = (f) => own.get(resolve(f)) ?? readFile(f);
  host.directoryExists = (d) => [...own.keys()].some((f) => f.startsWith(resolve(d) + sep)) || directoryExists(d);
  host.getSourceFile = (f, version, ...rest) => (own.has(resolve(f)) ? ts.createSourceFile(f, own.get(resolve(f)), version, true) : getSourceFile(f, version, ...rest));
  const program = ts.createProgram([...own.keys()], options, host);
  return ts.getPreEmitDiagnostics(program).filter((d) => d.file && own.has(resolve(d.file.fileName))).map((d) => {
    const { line } = d.file.getLineAndCharacterOfPosition(d.start ?? 0);
    return `${relative(at, resolve(d.file.fileName)).split(sep).join('/')}:${line + 1} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = appFiles();
  if (process.argv.includes('--check')) {
    if (!existsSync(TO) || read(TO) !== printed(files)) {
      console.error('src/phone/app.generated.ts is out of date: run node scripts/phone-app.mjs');
      process.exit(1);
    }
  } else {
    const kit = process.env.MORPH_NATIVE_KIT;
    const problems = kit ? typeProblems(files, kit) : [];
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
    writeFileSync(TO, printed(files));
    console.log(`${files.size} files${kit ? ', types are good' : ', types not checked (MORPH_NATIVE_KIT is not set)'}`);
  }
}
