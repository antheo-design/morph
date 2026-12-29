// Copies native-runtime/ into src/targets/native/runtime.generated.ts, so the compiler can write a helper into its output
// without reading files at run time (it also runs in a browser worker).
//
//   node scripts/native-runtime.mjs           type check the helpers when MORPH_NATIVE_KIT is set, then write the file
//   node scripts/native-runtime.mjs --check   write nothing; fail when the file is out of date
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FROM = join(ROOT, 'native-runtime');
const TO = join(ROOT, 'src', 'targets', 'native', 'runtime.generated.ts');

const isRequire = (node) => ts.isIdentifier(node) && node.text === 'require';

/** Whether a call stands in a `try`: a package that is asked for there is one the helper does without. */
function isTried(node) {
  for (let at = node; at.parent; at = at.parent) if (ts.isTryStatement(at.parent) && at.parent.tryBlock === at) return true;
  return false;
}

/** The modules a helper imports, from its syntax (a comment that shows an import is not one). */
function importsOf(name, code) {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = { values: new Set(), types: new Set() };
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
      (typeOnly ? found.types : found.values).add(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (isRequire(node.expression) && !isTried(node))) && ts.isStringLiteral(node.arguments[0])) {
      found.values.add(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

export function readHelpers() {
  const names = readdirSync(FROM).filter((n) => /\.tsx?$/.test(n) && !n.endsWith('.d.ts')).sort();
  const pieces = new Map(names.map((n) => [n.replace(/\.tsx?$/, ''), n]));
  return names.map((name) => {
    const code = readFileSync(join(FROM, name), 'utf8').replace(/\r\n/g, '\n');
    const { values, types } = importsOf(name, code);
    const needs = [];
    for (const from of [...values, ...types].filter((m) => m.startsWith('.'))) {
      const piece = from.replace(/^\.\//, '');
      if (!pieces.has(piece)) throw new Error(`native-runtime/${name} imports ${from}, which is not a helper (write './name', no extension)`);
      if (!needs.includes(piece)) needs.push(piece);
    }
    return { piece: name.replace(/\.tsx?$/, ''), ext: name.endsWith('x') ? 'tsx' : 'ts', needs: needs.sort(), packages: [...values].filter((m) => !m.startsWith('.')).sort(), code };
  });
}

export function printHelpers(helpers) {
  const rows = helpers.map((h) => `  ${JSON.stringify(h.piece)}: {\n    ext: '${h.ext}',\n    needs: ${JSON.stringify(h.needs)},\n    packages: ${JSON.stringify(h.packages)},\n    code: ${JSON.stringify(h.code)},\n  },\n`);
  return `// Written by scripts/native-runtime.mjs from native-runtime/. Do not edit: change the helper and run the script.
export interface NativeHelper {
  ext: 'ts' | 'tsx';
  /** other helpers it imports */
  needs: readonly string[];
  /** packages it imports */
  packages: readonly string[];
  code: string;
}

export const NATIVE_RUNTIME: Readonly<Record<string, NativeHelper>> = {
${rows.join('')}};
`;
}

/**
 * Strict types against the real React Native, Reanimated and Expo packages. The helpers stand outside the kit, so what
 * they import is looked up as if they stood in it: that reads each package's own types the way an app would.
 */
export function typeProblems(kit) {
  if (!existsSync(join(kit, 'node_modules', 'react-native'))) throw new Error(`MORPH_NATIVE_KIT (${kit}) has no react-native installed`);
  const options = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2023.d.ts'],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    customConditions: ['react-native'],
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noUncheckedIndexedAccess: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  };
  const files = readdirSync(FROM).filter((n) => /\.tsx?$/.test(n)).map((n) => join(FROM, n));
  if (!files.length) return [];
  const host = ts.createCompilerHost(options);
  const own = new Set(files.map((f) => resolve(f)));
  const cache = ts.createModuleResolutionCache(ROOT, (f) => f, options);
  host.resolveModuleNameLiterals = (literals, from, redirected, _, source) =>
    literals.map((literal) => {
      const inKit = own.has(resolve(from)) && !literal.text.startsWith('.');
      return ts.resolveModuleName(literal.text, inKit ? join(kit, 'helper.tsx') : from, options, host, cache, redirected, ts.getModeForUsageLocation(source, literal, options));
    });
  const program = ts.createProgram(files, options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const at = d.file && d.start !== undefined ? `${relative(ROOT, d.file.fileName).replace(/\\/g, '/')}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}: ` : '';
    return `${at}${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const next = printHelpers(readHelpers());
  if (process.argv.includes('--check')) {
    if (!existsSync(TO) || readFileSync(TO, 'utf8').replace(/\r\n/g, '\n') !== next) {
      console.error('src/targets/native/runtime.generated.ts is out of date: run node scripts/native-runtime.mjs');
      process.exit(1);
    }
    console.log('runtime.generated.ts is up to date');
  } else {
    if (process.env.MORPH_NATIVE_KIT) {
      const problems = typeProblems(process.env.MORPH_NATIVE_KIT);
      if (problems.length) {
        console.error(problems.join('\n'));
        process.exit(1);
      }
      console.log('helpers type check against the real packages');
    } else console.log('MORPH_NATIVE_KIT is not set: helpers were not type checked');
    writeFileSync(TO, next);
    console.log(`wrote ${TO}`);
  }
}
