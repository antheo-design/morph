/**
 * `typescript` for the browser build. TypeScript's own checker (the type oracle, ir/oracle.ts) would need the whole
 * compiler plus lib.dom.d.ts and React's types, several megabytes, so it is left out: every use of `ts` throws, the
 * oracle catches that and answers "unknown", and morph falls back to the types the source writes down.
 *
 * The one call that needs no checker is here for real: which modules a file imports.
 */
import { parse } from '@babel/parser';
import * as t from '@babel/types';

/** Import lines as they are written, for code that does not parse: its reader says what is wrong with the rest. */
const LINES = /^\s*(?:import|export)\b[^'"`;]*?(?:\bfrom\s*)?(['"])([^'"\n]+)\1/gm;

/** The modules a file names, in order. */
export function preProcessFile(code: string): { importedFiles: { fileName: string }[] } {
  const importedFiles: { fileName: string }[] = [];
  const add = (from: t.Node | null | undefined): void => void (t.isStringLiteral(from) && importedFiles.push({ fileName: from.value }));
  const read = (plugins: ('typescript' | 'jsx' | 'decorators')[]): t.File => parse(code, { sourceType: 'module', plugins, errorRecovery: true });
  let ast: t.File;
  try {
    ast = read(['typescript', 'jsx', 'decorators']);
  } catch {
    // `<T>value` is a type assertion in a .ts file and a tag in a .tsx one
    try {
      ast = read(['typescript', 'decorators']);
    } catch {
      return { importedFiles: [...code.matchAll(LINES)].map((m) => ({ fileName: m[2]! })) };
    }
  }
  t.traverseFast(ast, (node) => {
    if (t.isImportDeclaration(node) || t.isExportNamedDeclaration(node) || t.isExportAllDeclaration(node)) add(node.source);
    else if (t.isImportExpression(node)) add(node.source);
    else if (t.isCallExpression(node) && t.isImport(node.callee)) add(node.arguments[0]);
    else if (t.isTSImportEqualsDeclaration(node) && t.isTSExternalModuleReference(node.moduleReference)) add(node.moduleReference.expression);
  });
  return { importedFiles };
}
const missing = (): never => {
  throw new Error('TypeScript is not bundled in the browser build of morph');
};

const ts: unknown = new Proxy(missing, {
  get: (_target, key) => (key === 'preProcessFile' ? preProcessFile : key === Symbol.toPrimitive || key === 'then' ? undefined : missing()),
  apply: missing,
  construct: missing,
});

export default ts;
