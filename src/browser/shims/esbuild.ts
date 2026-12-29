/**
 * `esbuild` for the browser build. morph calls esbuild once on the compile path: transformSync, to turn a `.svelte.ts`
 * rune module into JavaScript for svelte/compiler's compileModule (targets/svelte/strip.ts). esbuild's native binary
 * cannot run in a browser, so the types are stripped here with Babel instead, which the bundle carries anyway: type
 * annotations, type-only declarations and imports, `as`, `satisfies` and `!` go, everything else prints as it was.
 */
import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { generate, traverse } from '../../analyzer/parse.js';

const TYPE_ONLY = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSDeclareFunction', 'TSDeclareMethod', 'TSIndexSignature']);

/**
 * `enum E { A, B = 'b' }` as esbuild writes it: `var E = /* @__PURE__ *\/ ((E) => { E[E.A = 0] = 'A'; ... })(E || {})`,
 * here as a plain object fill. Only literal members (numbers counting on from the last, strings); anything else (a
 * member computed from another) returns null and is left for the Svelte compiler to report.
 */
function enumToJs(node: t.TSEnumDeclaration): [t.VariableDeclaration, t.ExpressionStatement] | null {
  const name = node.id.name;
  const members = node.members ?? node.body?.members ?? [];
  const fills: t.Statement[] = [];
  let next = 0;
  for (const m of members) {
    const key = t.isIdentifier(m.id) ? m.id.name : m.id.value;
    const init = m.initializer;
    const target = t.memberExpression(t.identifier(name), t.stringLiteral(key), true);
    if (!init || t.isNumericLiteral(init) || (t.isUnaryExpression(init) && init.operator === '-' && t.isNumericLiteral(init.argument))) {
      const value = !init ? next : t.isNumericLiteral(init) ? init.value : -(init as t.UnaryExpression & { argument: t.NumericLiteral }).argument.value;
      next = value + 1;
      // E[E["A"] = 0] = "A": numbers map both ways
      fills.push(t.expressionStatement(t.assignmentExpression('=', t.memberExpression(t.identifier(name), t.assignmentExpression('=', target, t.numericLiteral(value)), true), t.stringLiteral(key))));
    } else if (t.isStringLiteral(init)) {
      fills.push(t.expressionStatement(t.assignmentExpression('=', target, t.stringLiteral(init.value))));
    } else {
      return null;
    }
  }
  const declare = t.variableDeclaration('var', [t.variableDeclarator(t.identifier(name), t.objectExpression([]))]);
  const fill = t.expressionStatement(t.callExpression(t.arrowFunctionExpression([], t.blockStatement(fills)), []));
  return [declare, fill];
}

export function stripTypes(code: string, file = 'module.ts'): string {
  const ast = parse(code, { sourceType: 'module', sourceFilename: file, plugins: file.endsWith('x') ? ['typescript', 'jsx'] : ['typescript'] });
  traverse(ast, {
    enter(path) {
      const node = path.node;
      if (TYPE_ONLY.has(node.type) || (t.isTSModuleDeclaration(node) && node.declare) || ((t.isVariableDeclaration(node) || t.isClassDeclaration(node)) && node.declare)) {
        // `export interface X {}` goes whole, not as an empty export
        if (path.parentPath?.isExportNamedDeclaration() || path.parentPath?.isExportDefaultDeclaration()) path.parentPath.remove();
        else path.remove();
        return;
      }
      if (t.isTSEnumDeclaration(node) && !node.declare) {
        const js = enumToJs(node);
        if (js) {
          if (path.parentPath?.isExportNamedDeclaration()) path.parentPath.replaceWithMultiple([t.exportNamedDeclaration(js[0], []), js[1]]);
          else path.replaceWithMultiple(js);
        }
        return;
      }
      if (t.isTSTypeAnnotation(node) || t.isTSTypeParameterDeclaration(node) || t.isTSTypeParameterInstantiation(node)) {
        path.remove();
        return;
      }
      if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isTSNonNullExpression(node) || t.isTSTypeAssertion(node) || t.isTSInstantiationExpression(node)) {
        path.replaceWith(node.expression);
        return;
      }
      if (t.isTSParameterProperty(node)) {
        path.replaceWith(node.parameter);
        return;
      }
      if (t.isExportNamedDeclaration(node) && node.exportKind === 'type') {
        path.remove();
        return;
      }
      if (t.isImportDeclaration(node)) {
        if (node.importKind === 'type') {
          path.remove();
          return;
        }
        const had = node.specifiers.length;
        node.specifiers = node.specifiers.filter((s) => !(t.isImportSpecifier(s) && s.importKind === 'type'));
        if (had && !node.specifiers.length) path.remove();
        return;
      }
      if (t.isExportNamedDeclaration(node) && !node.declaration) {
        const had = node.specifiers.length;
        node.specifiers = node.specifiers.filter((s) => !(t.isExportSpecifier(s) && s.exportKind === 'type'));
        if (had && !node.specifiers.length) path.remove();
        return;
      }
      if (t.isFunction(node)) {
        // `function f(this: Window)`: the `this` parameter is a type only
        const first = node.params[0];
        if (t.isIdentifier(first) && first.name === 'this') node.params.shift();
        if ('returnType' in node) node.returnType = null;
        if ('typeParameters' in node) node.typeParameters = null;
      }
      if (t.isIdentifier(node) || t.isObjectPattern(node) || t.isArrayPattern(node) || t.isRestElement(node)) {
        if ('optional' in node) node.optional = false;
      }
      if (t.isClass(node)) {
        node.implements = null;
        node.superTypeParameters = null;
        if (t.isClassDeclaration(node)) node.abstract = false;
      }
      if (t.isClassProperty(node) || t.isClassMethod(node) || t.isClassPrivateProperty(node)) {
        if (t.isClassProperty(node) && (node.declare || node.abstract)) {
          path.remove();
          return;
        }
        if ('accessibility' in node) node.accessibility = null;
        if ('override' in node) node.override = false;
        if ('readonly' in node) node.readonly = false;
        if ('definite' in node) node.definite = false;
        if ('optional' in node) node.optional = false;
      }
    },
  });
  return generate(ast, { retainLines: true }).code;
}

export function transformSync(code: string, options: { sourcefile?: string } = {}): { code: string; warnings: never[] } {
  return { code: stripTypes(code, options.sourcefile), warnings: [] };
}

/**
 * In Node the React Native writer bundles a Tailwind configuration or plugin with this and runs it. Both are code of the
 * project, which the browser build never runs: the writer says that the file could not be loaded, and why.
 */
export function build(): Promise<never> {
  return Promise.reject(new Error('it is code, and the browser build runs no code of a project. The CLI does.'));
}

/** In Node the React Native writer reads an installed package with this. A browser has none: the writer goes on as with one it cannot read. */
export function buildSync(): never {
  throw new Error('the browser build has no installed packages to read. The CLI does.');
}

export default { transformSync, build, buildSync };
