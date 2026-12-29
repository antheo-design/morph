import ts from 'typescript';
import { isOwn, type NativeProgram } from './program.js';

/** What a name in the emitted code is bound to. */
export type Origin =
  /** imported: `name` is the exported name, `default`, or `*` for a namespace */
  | { kind: 'import'; module: string; name: string }
  /** declared in the emitted code: a variable, parameter, function, class or type */
  | { kind: 'own'; declaration: ts.Declaration }
  /** nothing in the emitted code declares it */
  | { kind: 'global' };

/** Peels parentheses, `as`, `satisfies` and `!` off an expression. */
export function bare(node: ts.Expression): ts.Expression {
  let at = node;
  while (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isNonNullExpression(at) || ts.isTypeAssertionExpression(at)) at = at.expression;
  return at;
}

function moduleOf(node: ts.Node): string | null {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (ts.isImportDeclaration(at)) return ts.isStringLiteral(at.moduleSpecifier) ? at.moduleSpecifier.text : null;
  }
  return null;
}

function originOfDeclaration(program: NativeProgram, declaration: ts.Declaration): Origin {
  if (!isOwn(program, declaration)) return { kind: 'global' };
  const module = moduleOf(declaration);
  if (module !== null) {
    if (ts.isImportSpecifier(declaration)) return { kind: 'import', module, name: (declaration.propertyName ?? declaration.name).text };
    if (ts.isNamespaceImport(declaration)) return { kind: 'import', module, name: '*' };
    if (ts.isImportClause(declaration)) return { kind: 'import', module, name: 'default' };
  }
  return { kind: 'own', declaration };
}

/** What an identifier (or the name of a shorthand property) refers to. */
export function originOf(program: NativeProgram, id: ts.Identifier): Origin {
  const parent = id.parent;
  const symbol = ts.isShorthandPropertyAssignment(parent) && parent.name === id ? program.checker.getShorthandAssignmentValueSymbol(parent) : program.checker.getSymbolAtLocation(id);
  const declaration = symbol?.declarations?.find((d) => isOwn(program, d)) ?? symbol?.declarations?.[0];
  return declaration ? originOfDeclaration(program, declaration) : { kind: 'global' };
}

/** The declaration behind a name, through imports of other emitted files; null for a library's or the phone's names. */
export function declarationOf(program: NativeProgram, id: ts.Identifier): ts.Declaration | null {
  const parent = id.parent;
  let symbol = ts.isShorthandPropertyAssignment(parent) && parent.name === id ? program.checker.getShorthandAssignmentValueSymbol(parent) : program.checker.getSymbolAtLocation(id);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = program.checker.getAliasedSymbol(symbol);
  return symbol?.declarations?.find((d) => isOwn(program, d)) ?? null;
}

/** The value a `const` name (or an import of one) is declared with; null when it can change or has none. */
export function constantOf(program: NativeProgram, id: ts.Identifier): ts.Expression | null {
  const declaration = declarationOf(program, id);
  if (!declaration) return null;
  // `import colours from './colours'`: what the file exports by default, or all of a JSON file
  if (ts.isExportAssignment(declaration)) return declaration.expression;
  if (ts.isSourceFile(declaration)) {
    const [data] = declaration.statements;
    return declaration.fileName.endsWith('.json') && data && ts.isExpressionStatement(data) ? data.expression : null;
  }
  if (!ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name) || !declaration.initializer) return null;
  return ts.isVariableDeclarationList(declaration.parent) && declaration.parent.flags & ts.NodeFlags.Const ? declaration.initializer : null;
}

/** The last part of a called name: `useRef` for `useRef()` and `React.useRef()`. */
export function calleeName(call: ts.CallExpression): string | null {
  const callee = bare(call.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
}

/** The member an access names: `.innerWidth` and `['innerWidth']`; null for a key that is worked out. */
export function memberName(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (!ts.isElementAccessExpression(node)) return null;
  const key = bare(node.argumentExpression);
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : null;
}

/** The function an expression is: itself, or the one a constant name holds (through useCallback). */
export function functionOf(program: NativeProgram, node: ts.Expression, depth = 0): ts.FunctionLikeDeclaration | null {
  if (depth > 6) return null;
  const at = bare(node);
  if (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) return at;
  if (ts.isCallExpression(at) && /^use(Callback|EffectEvent)$/.test(calleeName(at) ?? '') && at.arguments[0]) return functionOf(program, at.arguments[0], depth + 1);
  if (!ts.isIdentifier(at)) return null;
  const declaration = declarationOf(program, at);
  if (declaration && ts.isFunctionDeclaration(declaration)) return declaration;
  const value = constantOf(program, at);
  return value ? functionOf(program, value, depth + 1) : null;
}

/** Every expression a function can return, nested functions left out. */
export function returnsOf(fn: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) out.push(node.expression);
    ts.forEachChild(node, visit);
  };
  visit(fn.body);
  return out;
}

/** Walks a file, every node once. */
export function eachNode(root: ts.Node, visit: (node: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    visit(node);
    ts.forEachChild(node, walk);
  };
  walk(root);
}
