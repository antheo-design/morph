import ts from 'typescript';
import { bare, calleeName, declarationOf, eachNode, functionOf } from './bindings.js';
import { membersOf, nextOf } from './follow.js';
import { once, oncePerProgram } from './once.js';
import { isOwn, type NativeProgram } from './program.js';

/** A component of an installed package, by the package and the name it exports (`react-native-reanimated`, `View`). */
export interface PackageComponent {
  module: string;
  name: string;
}

/** The package an imported name comes from, also when a file of the output passes it on (`export { Check } from …`). */
function packageOf(program: NativeProgram, id: ts.Identifier): PackageComponent | null {
  let symbol = program.checker.getSymbolAtLocation(id);
  for (let step = 0; symbol && symbol.flags & ts.SymbolFlags.Alias && step < 8; step++) {
    const at = symbol.declarations?.find((d) => isOwn(program, d));
    const statement = at && ts.findAncestor(at, (n): n is ts.ImportDeclaration | ts.ExportDeclaration => ts.isImportDeclaration(n) || ts.isExportDeclaration(n));
    const module = statement?.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
    if (at && module !== null && !module.startsWith('.')) {
      if (ts.isImportSpecifier(at) || ts.isExportSpecifier(at)) return { module, name: (at.propertyName ?? at.name).text };
      return { module, name: ts.isImportClause(at) ? 'default' : '*' };
    }
    symbol = program.checker.getImmediateAliasedSymbol(symbol);
  }
  return null;
}

/**
 * The package components a JSX tag (or an expression in its place) can be, however it is reached: an import, a member
 * of a default or namespace import (`Animated.View`), a constant or a table that holds one, either side of a condition,
 * the default of an `as` prop, or `createAnimatedComponent(View)`. None for a component of the author's own.
 */
export const packageComponents = once<ts.Expression, PackageComponent>((program, tag): PackageComponent[] => {
  const node = bare(tag);
  if (ts.isIdentifier(node)) {
    const found = packageOf(program, node);
    if (found) return [found];
  }
  if (ts.isPropertyAccessExpression(node)) {
    const holders = packageComponents(program, node.expression);
    if (holders.length) return holders.map(({ module }) => ({ module, name: node.name.text }));
  }
  if (ts.isCallExpression(node) && calleeName(node) === 'createAnimatedComponent' && node.arguments[0]) return [...packageComponents(program, node.arguments[0])];
  const found = nextOf(program, node).flatMap((e) => packageComponents(program, e));
  return found.filter((c, i) => found.findIndex((o) => o.module === c.module && o.name === c.name) === i);
});

/** Wrappers whose first argument is the component itself. */
const WRAPPERS = new Set(['forwardRef', 'memo', 'observer', 'assign']);

const renderOf = (declaration: ts.ClassLikeDeclaration): ts.FunctionLikeDeclaration[] => declaration.members.filter((m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && ts.isIdentifier(m.name) && m.name.text === 'render');

/** The functions that draw what a declaration names: a function or a class, or a constant that holds one. */
export function drawnByDeclaration(program: NativeProgram, declaration: ts.Declaration): readonly ts.FunctionLikeDeclaration[] {
  if (ts.isFunctionDeclaration(declaration)) return declaration.body ? [declaration] : [];
  if (ts.isClassDeclaration(declaration)) return renderOf(declaration);
  const held = ts.isVariableDeclaration(declaration) ? declaration.initializer : ts.isExportAssignment(declaration) ? declaration.expression : undefined;
  return held ? componentFunctions(program, held) : [];
}

/** The functions that draw what a tag names, when it is a component of the output itself; `render` for a class. */
export const componentFunctions = once<ts.Expression, ts.FunctionLikeDeclaration>((program, tag): ts.FunctionLikeDeclaration[] => {
  const node = bare(tag);
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return [node];
  if (ts.isClassExpression(node)) return renderOf(node);
  if (ts.isCallExpression(node) && WRAPPERS.has(calleeName(node) ?? '') && node.arguments[0]) return [...componentFunctions(program, node.arguments[0])];
  const name = ts.isIdentifier(node) ? node : ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) ? node.name : null;
  const declaration = name && declarationOf(program, name);
  if (declaration && (ts.isFunctionDeclaration(declaration) || ts.isClassDeclaration(declaration))) return [...drawnByDeclaration(program, declaration)];
  return nextOf(program, node).flatMap((e) => componentFunctions(program, e));
});

export type JsxOpening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

/** A tag as an expression; null for an HTML tag and for a name with a colon in it. */
export function tagExpression(tag: ts.JsxTagNameExpression): ts.Expression | null {
  if (ts.isJsxNamespacedName(tag) || (ts.isIdentifier(tag) && /^[a-z]/.test(tag.text))) return null;
  return tag;
}

function add<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const held = map.get(key);
  if (held) held.push(value);
  else map.set(key, [value]);
}

/** Every element of the output that names a component, and every call of a function of the output, or with one, by its name. */
const index = oncePerProgram((program: NativeProgram) => {
  const elements: { at: JsxOpening; tag: ts.Expression; late: boolean }[] = [];
  const calls = new Map<ts.Node, ts.CallExpression[]>();
  const handed = new Map<ts.Node, ts.CallExpression[]>();
  for (const source of program.sources.values()) {
    eachNode(source, (node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = tagExpression(node.tagName);
        const declaration = tag && ts.isIdentifier(tag) ? declarationOf(program, tag) : null;
        if (tag) elements.push({ at: node, tag, late: !!declaration && (ts.isParameter(declaration) || ts.isBindingElement(declaration)) });
      } else if (ts.isCallExpression(node)) {
        const fn = ts.isIdentifier(bare(node.expression)) ? functionOf(program, node.expression) : null;
        if (fn) add(calls, fn, node);
        for (const argument of node.arguments) {
          const given = ts.isIdentifier(bare(argument)) ? functionOf(program, argument) : null;
          if (given) add(handed, given, node);
        }
      }
    });
  }
  return { elements, calls, handed };
});

const drawn = new WeakMap<NativeProgram, Map<ts.Node, JsxOpening[]>>();

/** The elements of the output that draw the component a function is. */
export function elementsDrawnBy(program: NativeProgram, fn: ts.Node): readonly JsxOpening[] {
  let known = drawn.get(program);
  if (!known) {
    drawn.set(program, (known = new Map()));
    // a tag that is itself a prop (`as: Tag`) is known only when the elements that give the prop are, so those come last
    const { elements } = index(program);
    for (const { at, tag } of [...elements.filter((e) => !e.late), ...elements.filter((e) => e.late)]) for (const component of componentFunctions(program, tag)) add(known, component, at);
  }
  return known.get(fn) ?? [];
}

/** The calls of a function of the output, by its name. */
export const callsOf = (program: NativeProgram, fn: ts.Node): readonly ts.CallExpression[] => index(program).calls.get(fn) ?? [];

/** The calls a function of the output is given to by its name: `list.map(row)`. */
export const givenIn = (program: NativeProgram, fn: ts.Node): readonly ts.CallExpression[] => index(program).handed.get(fn) ?? [];

/** What an element gives a prop, as far as it is written out; the last one written wins, as in React. */
export function givenTo(program: NativeProgram, element: JsxOpening, prop: string): ts.Expression[] {
  const out: ts.Expression[] = [];
  for (const attribute of [...element.attributes.properties].reverse()) {
    if (ts.isJsxSpreadAttribute(attribute)) {
      out.push(...membersOf(program, attribute.expression, prop).map((m) => m.value));
      continue;
    }
    if (!ts.isIdentifier(attribute.name) && !ts.isJsxNamespacedName(attribute.name)) continue;
    if (attribute.name.getText() !== prop) continue;
    const value = attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : attribute.initializer;
    if (value) out.push(value as ts.Expression);
    return out;
  }
  return out;
}
