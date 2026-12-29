import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import type { Project } from '../analyzer/deps.js';
import type { GraphNode } from '../pipeline.js';
import { reactSourceHost } from '../typecheck/react-host.js';
import { reactSourceOptions } from '../utils/tsconfig.js';
import { changed, type Change } from './changes.js';

/**
 * A file written in JavaScript as TypeScript: Vue, Svelte and Angular components are written in it here, and Angular's build
 * takes nothing else. A component gets the type of its props from what it takes of them, and TypeScript's own checker says
 * where else it needs a type that nobody wrote: there `any` is written, which is what the value is.
 */

const JAVASCRIPT = /\.[mc]?jsx?$/;

/** Rounds of asking and writing: one type may be what the next question hangs on. */
const ROUNDS = 5;

export interface Typed {
  nodes: GraphNode[];
  project: Project;
  /** the files under their new names, by the names they have in the project */
  names: ReadonlyMap<string, string>;
}

/** The files of a conversion with those in JavaScript as TypeScript; null when there are none. */
export function javascriptTyped(nodes: readonly GraphNode[], project: Project): Typed | null {
  const plain = nodes.filter((node) => !node.css && !node.data && JAVASCRIPT.test(node.rel));
  if (!plain.length) return null;
  const known = new Set(nodes.map((node) => node.file));
  const renamed = new Map<string, string>();
  const nameOf = (path: string, code: string): string => path.replace(JAVASCRIPT, hasMarkup(code) ? '.tsx' : '.ts');
  for (const node of plain) {
    const file = nameOf(node.file, node.code);
    if (!known.has(file)) renamed.set(node.file, file);
  }
  const code = new Map(nodes.filter((node) => !node.css && !node.data).map((node) => [renamed.get(node.file) ?? node.file, renamed.size ? withoutEndings(node.code, dirname(node.file), renamed) : node.code]));
  const written = new Set(renamed.values());
  for (const file of written) code.set(file, changed(code.get(file)!, startingTypes(parsed(file, code.get(file)!))));
  for (let round = 0; round < ROUNDS; round++) {
    const options: ts.CompilerOptions = { ...reactSourceOptions(ts, project.root), strict: true, noEmit: true, skipLibCheck: true, incremental: false, checkJs: false };
    const program = ts.createProgram([...code.keys()], options, reactSourceHost(options, project.root, new Map([...(project.rewritten ?? []), ...code])));
    let any = false;
    for (const file of written) {
      const source = program.getSourceFile(file.replace(/\\/g, '/')) ?? program.getSourceFile(file);
      const changes = source ? wanted(source, program.getSemanticDiagnostics(source)) : [];
      if (!changes.length) continue;
      any = true;
      code.set(file, changed(code.get(file)!, changes));
    }
    if (!any) break;
  }
  const rewritten = new Map(project.rewritten);
  for (const [file, text] of code) rewritten.set(file, text);
  const names = new Map<string, string>();
  const out = nodes.map((node): GraphNode => {
    const file = renamed.get(node.file) ?? node.file;
    const text = code.get(file);
    if (text === undefined) return node;
    const rel = file === node.file ? node.rel : nameOf(node.rel, node.code);
    if (rel !== node.rel) names.set(node.rel, rel);
    return { ...node, file, rel, code: text, deps: node.deps.map((dep) => renamed.get(dep) ?? dep) };
  });
  return { nodes: out, project: { ...project, rewritten }, names };
}

const hasMarkup = (code: string): boolean => {
  let found = false;
  const look = (node: ts.Node): void => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) found = true;
    if (!found) ts.forEachChild(node, look);
  };
  look(parsed('file.jsx', code));
  return found;
};

const parsed = (file: string, code: string): ts.SourceFile => ts.createSourceFile(file, code, ts.ScriptTarget.ESNext, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** An import that names the ending (`./list.jsx`) finds the file by its new name when it names none. */
function withoutEndings(code: string, folder: string, renamed: ReadonlyMap<string, string>): string {
  return code.replace(/((?:\bfrom|\bimport)\s*\(?\s*)(["'])(\.[^"'\n]*?)\.[mc]?jsx?\2/g, (whole, before: string, quote: string, path: string) => {
    const ending = /\.([mc]?jsx?)["']$/.exec(whole)![1]!;
    return renamed.has(resolve(folder, `${path}.${ending}`)) ? `${before}${quote}${path}${quote}` : whole;
  });
}

const nameOfCall = (node: ts.CallExpression | ts.NewExpression): string => (ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '');

/** The props of components, and state that starts with nothing in it: TypeScript would take it that nothing ever comes in. */
function startingTypes(source: ts.SourceFile): Change[] {
  const changes: Change[] = [];
  const asked = new Set<string>();
  const look = (node: ts.Node): void => {
    ts.forEachChild(node, look);
    if (ts.isFunctionLike(node) && isComponent(node)) {
      const [param] = node.parameters;
      const type = param && !param.type ? typeOfProps(node as ts.SignatureDeclaration & { body?: ts.Node }, param, asked) : null;
      if (param && type !== null) {
        const isBare = ts.isArrowFunction(node) && !source.text.slice(node.getStart(), param.getStart()).includes('(');
        const at = param.name.getEnd();
        if (isBare) changes.push({ start: param.getStart(), end: at, text: `(${param.name.getText()}: ${type})` });
        else changes.push({ start: at, end: at, text: `: ${type}` });
      }
      return;
    }
    if ((!ts.isCallExpression(node) && !ts.isNewExpression(node)) || node.typeArguments) return;
    const name = nameOfCall(node);
    const [first] = node.arguments ?? [];
    const isList = !!first && ts.isArrayLiteralExpression(first) && !first.elements.length;
    const isEmpty = !first || first.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(first) && first.text === 'undefined') || (ts.isObjectLiteralExpression(first) && !first.properties.length);
    if (!isList && !isEmpty) return;
    const at = node.expression.getEnd();
    if (ts.isNewExpression(node) ? /^(?:Set|WeakSet)$/.test(name) : /^(?:useState|useRef|createContext)$/.test(name)) changes.push({ start: at, end: at, text: isList && !ts.isNewExpression(node) ? '<any[]>' : '<any>' });
    // React's types ask for a first value, and JavaScript leaves it out
    if (name === 'createContext' && !first) changes.push({ start: node.getEnd() - 1, end: node.getEnd() - 1, text: 'undefined' });
  };
  look(source);
  if (asked.size) {
    const from = source.statements.find((one) => !(ts.isExpressionStatement(one) && ts.isStringLiteral(one.expression)))?.getStart() ?? 0;
    changes.push({ start: from, end: from, text: `import type { ${[...asked].sort().join(', ')} } from 'react'; ` });
  }
  return changes;
}

const HANDLER = '(...args: any[]) => any';

/** What a prop is by its name, as React uses it. */
function typeOfProp(name: string, first: ts.Expression | undefined, asked: Set<string>): string {
  if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) return 'string';
  if (first && ts.isNumericLiteral(first)) return 'number';
  if (first && (first.kind === ts.SyntaxKind.TrueKeyword || first.kind === ts.SyntaxKind.FalseKeyword)) return 'boolean';
  if (name === 'className') return 'string';
  const react = name === 'children' ? 'ReactNode' : name === 'style' ? 'CSSProperties' : null;
  if (react) asked.add(react);
  return react ?? (/^on[A-Z]/.test(name) ? HANDLER : 'any');
}

/** The type of a component's props by what the component takes of them; null when it does not say. */
function typeOfProps(fn: ts.SignatureDeclaration & { body?: ts.Node }, param: ts.ParameterDeclaration, asked: Set<string>): string | null {
  const props = new Map<string, string>();
  const take = (pattern: ts.ObjectBindingPattern): string | null => {
    let rest: string | null = null;
    for (const one of pattern.elements) {
      if (one.dotDotDotToken) rest = ts.isIdentifier(one.name) ? one.name.text : null;
      else {
        const key = one.propertyName ?? one.name;
        const name = ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : null;
        if (name) props.set(name, typeOfProp(name, one.initializer, asked));
      }
    }
    return rest;
  };
  let whole = ts.isIdentifier(param.name) ? param.name.text : ts.isObjectBindingPattern(param.name) ? take(param.name) : null;
  const tags = new Set<string>();
  /** those that are called without a look whether they were given */
  const called = new Set<string>();
  let isHandedOn = false;
  const look = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && !node.questionDotToken) {
      const { expression: callee } = node;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === whole ? callee.name.text : null;
      const test = ts.isBinaryExpression(node.parent) || ts.isIfStatement(node.parent.parent) || ts.isConditionalExpression(node.parent);
      if (name !== null && !test) called.add(name);
    }
    if (whole !== null && ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === whole) {
      if (!props.has(node.name.text)) props.set(node.name.text, typeOfProp(node.name.text, undefined, asked));
      return;
    }
    if (whole !== null && ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.initializer) && node.initializer.text === whole && ts.isObjectBindingPattern(node.name)) {
      const rest = take(node.name);
      whole = rest ?? whole;
      return;
    }
    if (whole !== null && ts.isIdentifier(node) && node.text === whole && node.parent !== param) {
      isHandedOn = true;
      const element = ts.isJsxSpreadAttribute(node.parent) ? node.parent.parent.parent : null;
      if (element && ts.isIdentifier(element.tagName) && /^[a-z]/.test(element.tagName.text)) tags.add(element.tagName.text);
    }
    ts.forEachChild(node, look);
  };
  if (fn.body) look(fn.body);
  if (!props.size && !isHandedOn) return null;
  const own = `{ ${[...props].map(([name, type]) => `${/^[\w$]+$/.test(name) ? name : JSON.stringify(name)}${type === HANDLER && called.has(name) ? '' : '?'}: ${type}`).join('; ')} }`;
  if (!isHandedOn) return own;
  const [tag] = tags;
  // all that is left goes on to an element, or to who knows where
  if (tag === undefined || tags.size > 1) return own.replace(/ ?\}$/, `${props.size ? ';' : ''} [name: string]: any }`);
  asked.add('ComponentPropsWithoutRef');
  const given = `ComponentPropsWithoutRef<'${tag}'>`;
  return props.size ? `${own} & Omit<${given}, ${[...props.keys()].map((name) => `'${name}'`).join(' | ')}>` : given;
}

const isComponentName = (name: string | undefined): boolean => !!name && /^[A-Z]/.test(name);

/** The function a component is, whose props say themselves what they are by how they are used. */
function isComponent(fn: ts.Node): boolean {
  if (ts.isFunctionDeclaration(fn) && (isComponentName(fn.name?.text) || !fn.name)) return true;
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return false;
  let at: ts.Node = fn.parent;
  while (ts.isParenthesizedExpression(at) || (ts.isCallExpression(at) && /^(?:memo|forwardRef|observer)$/.test(nameOfCall(at)))) at = at.parent;
  return (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && isComponentName(at.name.text)) || ts.isExportAssignment(at);
}

/** Errors for a value of another type than what takes it: a sum with something that may be a text, an argument, an attribute. */
const NOT_FITTING = new Set([2322, 2345, 2362, 2363, 2365, 2538, 2722, 2769]);

/** What has to be written for the errors that are there for want of a type. */
function wanted(source: ts.SourceFile, found: readonly ts.Diagnostic[]): Change[] {
  const changes = new Map<number, Change>();
  const put = (start: number, end: number, text: string): void => void changes.set(start, { start, end, text });
  for (const { code, start, length } of found) {
    if (start === undefined) continue;
    let node = innermost(source, start);
    if ([7005, 7006, 7019, 7031, 7034].includes(code)) {
      while (!ts.isParameter(node) && !ts.isVariableDeclaration(node) && node.parent) node = node.parent;
      if ((!ts.isParameter(node) && !ts.isVariableDeclaration(node)) || node.type) continue;
      if (ts.isParameter(node) && node.parent.parameters[0] === node && isComponent(node.parent)) continue;
      const at = ts.isParameter(node) && node.questionToken ? node.questionToken.getEnd() : node.name.getEnd();
      const type = ts.isParameter(node) && node.dotDotDotToken ? ': any[]' : ': any';
      // `v => …` has no brackets to write a type in
      const isBare = ts.isParameter(node) && ts.isArrowFunction(node.parent) && !source.text.slice(node.parent.getStart(), node.getStart()).includes('(');
      if (isBare) put(node.getStart(), node.getEnd(), `(${node.getText()}${type})`);
      else put(at, at, type);
      continue;
    }
    if (NOT_FITTING.has(code)) {
      const end = start + (length ?? 0);
      let whole: ts.Node | undefined = ts.findAncestor(node, (one) => one.getStart() === start && one.getEnd() === end);
      const attribute = whole?.parent;
      if (attribute && ts.isJsxAttribute(attribute) && attribute.name === whole) whole = attribute.initializer && ts.isJsxExpression(attribute.initializer) ? attribute.initializer.expression : undefined;
      else if (whole && ts.isBinaryExpression(whole.parent) && whole.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && whole.parent.left === whole) whole = whole.parent.right;
      else if (whole && ts.isVariableDeclaration(whole.parent) && whole.parent.name === whole) whole = whole.parent.initializer;
      else if (whole && ts.isPropertyAssignment(whole.parent) && whole.parent.name === whole) whole = whole.parent.initializer;
      if (whole && ts.isExpression(whole) && !ts.isAsExpression(whole) && !ts.isFunctionLike(whole) && !ts.isJsxElement(whole) && !ts.isJsxSelfClosingElement(whole)) put(whole.getStart(), whole.getEnd(), `(${whole.getText()} as any)`);
      continue;
    }
    if (![2339, 2551, 7053, 18046, 18047, 18048].includes(code)) continue;
    // `const { a } = settings`: the value it is taken from has no such member as far as TypeScript knows
    const declared = ts.isBindingElement(node.parent) ? ts.findAncestor(node, ts.isVariableDeclaration) : undefined;
    if (declared) {
      if (!declared.type) put(declared.name.getEnd(), declared.name.getEnd(), ': any');
      continue;
    }
    const access = ts.findAncestor(node, (one): one is ts.PropertyAccessExpression | ts.ElementAccessExpression => ts.isPropertyAccessExpression(one) || ts.isElementAccessExpression(one));
    if (!access || ts.isAsExpression(access.expression)) continue;
    const { expression } = access;
    if (expression.kind !== ts.SyntaxKind.ThisKeyword) put(expression.getStart(), expression.getEnd(), `(${expression.getText()} as any)`);
  }
  // one inside another waits for the next round
  const all = [...changes.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  return all.filter((one, i) => !all.slice(0, i).some((before) => before.end > one.start));
}

function innermost(source: ts.SourceFile, at: number): ts.Node {
  const look = (node: ts.Node): ts.Node => ts.forEachChild(node, (child) => (child.getStart() <= at && at < child.getEnd() ? look(child) : undefined)) ?? node;
  return look(source);
}
