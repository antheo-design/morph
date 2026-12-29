import ts from 'typescript';
import { bare, calleeName, constantOf, declarationOf, eachNode, functionOf, memberName, originOf } from './bindings.js';
import { isNativeElement } from './components.js';
import type { NativeFinding } from './finding.js';
import { PHONE_GAPS, type PhoneGap } from './gaps.js';
import { GLOBAL_OBJECT } from './phone.js';
import { lineOf, type NativeProgram } from './program.js';
import { leaves } from './reads.js';
import { inType } from './scope.js';
import { packageComponents, tagExpression, type PackageComponent } from './uses.js';

type Kind = PhoneGap['use']['on'];

/** The gaps by kind and name, so each node of a file is one lookup. */
function index(gaps: readonly PhoneGap[]): { find: (kind: Kind, name: string, of?: string) => PhoneGap | null; module: (name: string) => PhoneGap | null } {
  const byName = new Map<string, PhoneGap>();
  const modules: { test: string | RegExp; gap: PhoneGap }[] = [];
  for (const gap of gaps) {
    const { use } = gap;
    if (use.on === 'module') for (const test of use.names) modules.push({ test, gap });
    else for (const name of use.names) byName.set(`${use.on} ${use.on === 'member' ? use.of : ''} ${name}`, gap);
  }
  return {
    find: (kind, name, of = '') => byName.get(`${kind} ${of} ${name}`) ?? null,
    module: (name) => modules.find(({ test }) => (typeof test === 'string' ? test === name : test.test(name)))?.gap ?? null,
  };
}

const GAPS = index(PHONE_GAPS);

const EQUALITY = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken]);

const isNothing = (node: ts.Expression): boolean => /^(?:undefined|null)$/.test(bare(node).getText());

/** Whether all that is imported goes to `iconOf` of the output, which draws the icons of a web package on a phone. */
function isDrawnByHelper(source: ts.SourceFile, node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
  if (!clause) return false;
  const named = clause.namedBindings;
  const names = new Set([clause.name, ...(named ? (ts.isNamespaceImport(named) ? [named.name] : named.elements.filter((e) => !e.isTypeOnly).map((e) => e.name)) : [])].flatMap((name) => (name ? [name.text] : [])));
  if ([...names].every((name) => /(?:Context|Provider)$/.test(name))) return true;
  const helpers = new Set(source.statements.flatMap((s) => (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text.endsWith('/lib-icons') && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings) ? s.importClause.namedBindings.elements.map((e) => e.name.text) : [])));
  let isOnly = true;
  eachNode(source, (at) => {
    if (!ts.isIdentifier(at) || !names.has(at.text) || ts.isImportSpecifier(at.parent) || ts.isImportClause(at.parent) || ts.isNamespaceImport(at.parent) || /(?:Context|Provider)$/.test(at.text)) return;
    const { parent } = at;
    if ((ts.isPropertyAccessExpression(parent) && parent.name === at) || (ts.isPropertyAssignment(parent) && parent.name === at)) return;
    if (!ts.isCallExpression(parent) || parent.arguments[0] !== at || !ts.isIdentifier(parent.expression) || !helpers.has(parent.expression.text)) isOnly = false;
  });
  return isOnly;
}

/** Whether a condition being `truth` means a name exists: `typeof name !== 'undefined'`, `'name' in window`, or a constant that holds one. */
function provesDefined(program: NativeProgram, condition: ts.Expression, name: string, truth: boolean): boolean {
  const at = bare(condition);
  const proves = (part: ts.Expression, being: boolean): boolean => provesDefined(program, part, name, being);
  if (ts.isPrefixUnaryExpression(at) && at.operator === ts.SyntaxKind.ExclamationToken) return proves(at.operand, !truth);
  if (!ts.isBinaryExpression(at)) {
    const held = ts.isIdentifier(at) ? constantOf(program, at) : null;
    return (truth && readsGlobal(at, name)) || (held !== null && proves(held, truth));
  }
  const op = at.operatorToken.kind;
  if (op === ts.SyntaxKind.AmpersandAmpersandToken) return truth && (proves(at.left, true) || proves(at.right, true));
  if (op === ts.SyntaxKind.BarBarToken) return !truth && (proves(at.left, false) || proves(at.right, false));
  const sides = [bare(at.left), bare(at.right)] as const;
  if (op === ts.SyntaxKind.InKeyword) return truth && ts.isStringLiteralLike(sides[0]) && sides[0].text === name;
  if (!EQUALITY.has(op)) return false;
  const equal = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
  if (sides.some((s) => readsGlobal(s, name))) return sides.some(isNothing) && equal !== truth;
  const kind = sides.find(ts.isStringLiteralLike)?.text;
  const asked = sides.some((s) => ts.isTypeOfExpression(s) && readsGlobal(bare(s.expression), name));
  // typeof name === 'function' says it exists as well as typeof name !== 'undefined'
  return asked && kind !== undefined && (kind === 'undefined' ? equal !== truth : equal === truth);
}

/** Whether an expression reads a global by that name: `document`, or `window.matchMedia` for a member of the window. */
function readsGlobal(node: ts.Expression, name: string): boolean {
  return ts.isIdentifier(node) ? node.text === name : memberName(node) === name;
}

/** Whether a use of a missing name is behind a test that the name exists, so a phone never gets to it. */
function guarded(program: NativeProgram, use: ts.Node, name: string): boolean {
  for (let at: ts.Node = use; at.parent; at = at.parent) {
    const parent = at.parent;
    if (ts.isIfStatement(parent) && at !== parent.expression && provesDefined(program, parent.expression, name, at === parent.thenStatement)) return true;
    if (ts.isConditionalExpression(parent) && at !== parent.condition && provesDefined(program, parent.condition, name, at === parent.whenTrue)) return true;
    if (ts.isBinaryExpression(parent) && at === parent.right) {
      if (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && provesDefined(program, parent.left, name, true)) return true;
      if (parent.operatorToken.kind === ts.SyntaxKind.BarBarToken && provesDefined(program, parent.left, name, false)) return true;
    }
    if (ts.isBlock(parent) || ts.isSourceFile(parent)) {
      for (const earlier of parent.statements) {
        if (earlier === at) break;
        if (ts.isIfStatement(earlier) && !earlier.elseStatement && leaves(earlier.thenStatement) && provesDefined(program, earlier.expression, name, false)) return true;
      }
    }
  }
  return false;
}

/** Whether a member is asked for by name, not by what it holds: `typeof window.x`, `window.x !== undefined`. */
function askedByName(node: ts.Node): boolean {
  const { parent } = node;
  if (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isNonNullExpression(parent)) return askedByName(parent);
  if (ts.isBinaryExpression(parent)) return EQUALITY.has(parent.operatorToken.kind) && isNothing(parent.left === node ? parent.right : parent.left);
  return ts.isTypeOfExpression(parent);
}

/** Whether a member read only asks if the member exists: the condition of an `if`, the left of `&&`, the operand of `!`. */
function asked(node: ts.Node): boolean {
  if (askedByName(node)) return true;
  const { parent } = node;
  if (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isNonNullExpression(parent)) return asked(parent);
  if (ts.isPrefixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isIfStatement(parent)) return parent.expression === node;
  if (ts.isConditionalExpression(parent)) return parent.condition === node;
  if (ts.isBinaryExpression(parent) && (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    // the last operand is only asked for when the whole condition is
    return (parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) || asked(parent);
  }
  return false;
}

/** Whether a member read goes on only when the member exists: `navigator.vibrate?.(8)`. */
function chained(node: ts.Node): boolean {
  const { parent } = node;
  if ((ts.isCallExpression(parent) || ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node) return parent.questionDotToken !== undefined;
  return false;
}

const ASSIGNMENTS = new Set([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken, ts.SyntaxKind.AsteriskEqualsToken, ts.SyntaxKind.SlashEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken]);

function written(node: ts.Node): boolean {
  const { parent } = node;
  if (ts.isBinaryExpression(parent)) return parent.left === node && ASSIGNMENTS.has(parent.operatorToken.kind);
  return ts.isPostfixUnaryExpression(parent) || (ts.isPrefixUnaryExpression(parent) && parent.operator !== ts.SyntaxKind.ExclamationToken);
}

/** The native elements a tag can be, by their packages; none for a component of the author's own. */
function nativeElements(program: NativeProgram, element: ts.JsxOpeningLikeElement): PackageComponent[] {
  const tag = tagExpression(element.tagName);
  return tag ? packageComponents(program, tag).filter(isNativeElement) : [];
}

/** Whether the type of an expression says that it has a member, as the event of a component with a field in it may. */
function declares({ checker }: NativeProgram, node: ts.Expression, member: string): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
  return !(type.flags & ts.TypeFlags.Any) && checker.getPropertyOfType(type, member) !== undefined;
}

/** Browser element types, and the ones React Native gives a mounted element. */
const ELEMENT_TYPE = /^(?:HTML\w*Element|SVG\w*Element|Element|HostInstance|\w+Instance|View|Text|TextInput|ScrollView|Pressable|EventTarget)$/;

/**
 * Knows which expressions of a file hold a mounted native element: the `.current` of a ref given to an element with
 * `ref={…}`, the argument of a callback ref, `event.currentTarget`, and names and parameters that hold one of these.
 */
class NativeNodes {
  /** the functions native elements are given as `on…` props */
  readonly handlers = new Set<ts.Node>();
  private readonly refs = new Set<ts.Declaration>();
  private readonly nodes = new Set<ts.Declaration>();

  constructor(private readonly program: NativeProgram, source: ts.SourceFile) {
    eachNode(source, (node) => {
      if (!ts.isJsxAttribute(node) || !ts.isIdentifier(node.name) || node.name.text !== 'ref' || !node.initializer || !ts.isJsxExpression(node.initializer) || !node.initializer.expression) return;
      // a library's own component may give its ref any method it likes
      if (nativeElements(program, node.parent.parent).length) this.attach(node.initializer.expression);
    });
  }

  /** What `ref={…}` is given: a ref, a callback whose parameter is the element, or a call that joins several. */
  private attach(value: ts.Expression): void {
    const at = bare(value);
    if (ts.isIdentifier(at)) {
      const declaration = declarationOf(this.program, at);
      if (declaration) this.refs.add(declaration);
    }
    const callback = functionOf(this.program, at);
    const parameter = callback?.parameters[0];
    if (parameter) this.nodes.add(parameter);
    if (ts.isCallExpression(at) && !callback) at.arguments.forEach((a) => this.attach(a));
    if (ts.isArrayLiteralExpression(at)) at.elements.forEach((e) => this.attach(e));
  }

  private typedAsElement(type: ts.TypeNode | undefined): boolean {
    if (!type) return false;
    if (ts.isUnionTypeNode(type)) return type.types.some((t) => this.typedAsElement(t));
    return ts.isTypeReferenceNode(type) && ELEMENT_TYPE.test(type.typeName.getText());
  }

  private isRef(node: ts.Expression): boolean {
    const at = bare(node);
    if (!ts.isIdentifier(at)) return false;
    const declaration = declarationOf(this.program, at);
    if (!declaration) return false;
    if (this.refs.has(declaration)) return true;
    // a ref made here for an element another component draws: the type says what it will hold
    const value = ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
    if (value && ts.isCallExpression(value) && /^(useRef|createRef|useAnimatedRef)$/.test(calleeName(value) ?? '')) return this.typedAsElement(value.typeArguments?.[0]);
    const type = ts.isParameter(declaration) || ts.isVariableDeclaration(declaration) ? declaration.type : undefined;
    return !!type && ts.isTypeReferenceNode(type) && /(?:^|\.)(?:RefObject|MutableRefObject|ForwardedRef|Ref)$/.test(type.typeName.getText()) && this.typedAsElement(type.typeArguments?.[0]);
  }

  holds(node: ts.Expression, depth = 0): boolean {
    if (depth > 6) return false;
    const at = bare(node);
    if (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at)) {
      const member = memberName(at);
      if (member === 'current') return this.isRef(at.expression);
      const event = bare(at.expression);
      if (!ts.isIdentifier(event)) return false;
      // the element a handler runs on; `target` only where the function is known to be a native element's handler
      const declaration = member === 'currentTarget' ? declarationOf(this.program, event) : null;
      return (declaration !== null && ts.isParameter(declaration)) || (member === 'target' && this.isEventParameter(event));
    }
    if (!ts.isIdentifier(at)) return false;
    const declaration = declarationOf(this.program, at);
    if (!declaration) return false;
    if (this.nodes.has(declaration)) return true;
    if (ts.isParameter(declaration)) return this.typedAsElement(declaration.type);
    const value = constantOf(this.program, at);
    return value ? this.holds(value, depth + 1) : ts.isVariableDeclaration(declaration) && this.typedAsElement(declaration.type);
  }

  /** Whether a name is the event parameter of a handler given to a native element. */
  isEventParameter(id: ts.Identifier): boolean {
    const declaration = declarationOf(this.program, id);
    return !!declaration && ts.isParameter(declaration) && this.isEvent(declaration);
  }

  /** Whether a parameter receives the event: the first one of a native element's handler. */
  isEvent(parameter: ts.ParameterDeclaration): boolean {
    return this.handlers.has(parameter.parent) && parameter.parent.parameters[0] === parameter;
  }
}

/**
 * Every use of a name a phone does not have (gaps.ts), found from what the name is bound to. `explained` receives the
 * identifiers reported here, so the scope check does not report them again as undeclared.
 */
export function nameFindings(program: NativeProgram, path: string, source: ts.SourceFile, classRuntime: boolean, explained: Set<ts.Node>): NativeFinding[] {
  const out: NativeFinding[] = [];
  const seen = new Set<string>();
  const report = (gap: PhoneGap, what: string, node: ts.Node, skipped = false): void => {
    const line = lineOf(node);
    const id = `${what} ${line}`;
    if (seen.has(id)) return;
    seen.add(id);
    // a use a phone never gets to does not crash; what it did is lost
    if (skipped) out.push({ check: 'names', code: 'rn-phone-name', severity: 'warning', path, line, message: `${what} is behind a test for it, and it does not exist on a phone, so this code never runs there. ${gap.instead}` });
    else out.push({ check: 'names', code: gap.use.on === 'prop' ? 'rn-phone-prop' : gap.use.on === 'module' ? 'rn-phone-module' : 'rn-phone-name', severity: gap.severity, path, line, message: `${what} ${gap.effect}. ${gap.instead}` });
  };

  const nodes = new NativeNodes(program, source);
  let classes = 0;
  let firstClass: ts.Node | null = null;
  // handlers first: the event of each is then known wherever its body is read
  eachNode(source, (node) => {
    if (!ts.isJsxAttribute(node) || !ts.isIdentifier(node.name)) return;
    if (!nativeElements(program, node.parent.parent).length) return;
    const prop = node.name.text;
    const gap = GAPS.find('prop', prop);
    if (gap) report(gap, `${prop} on ${node.parent.parent.tagName.getText()}`, node);
    if (prop === 'className') {
      classes++;
      firstClass ??= node;
    }
    const value = node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : undefined;
    const handler = /^on[A-Z]/.test(prop) && value ? functionOf(program, value) : null;
    if (handler) nodes.handlers.add(handler);
  });
  if (firstClass && !classRuntime) {
    out.push({ check: 'names', code: 'rn-class-name', severity: 'warning', path, line: lineOf(firstClass), message: `className on a native element does nothing without NativeWind or Uniwind, so ${classes === 1 ? 'one element has' : `${classes} elements have`} no style from it. Use style objects.` });
  }

  /** The name of the global an expression is: itself, a member of the window, or a name that holds one; null for the rest. */
  const globalName = (node: ts.Expression, depth = 0): string | null => {
    const at = bare(node);
    if (depth > 8) return null;
    if (ts.isIdentifier(at)) {
      const origin = originOf(program, at);
      if (origin.kind === 'global') return at.text;
      const { declaration } = origin.kind === 'own' ? origin : { declaration: null };
      // const { navigator: nav } = window
      if (declaration && ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent) && ts.isVariableDeclaration(declaration.parent.parent)) {
        const from = declaration.parent.parent.initializer;
        const key = declaration.propertyName ?? declaration.name;
        const holder = from ? globalName(from, depth + 1) : null;
        return holder && GLOBAL_OBJECT.has(holder) && ts.isIdentifier(key) ? key.text : null;
      }
      const held = constantOf(program, at) ?? (declaration && ts.isParameter(declaration) ? declaration.initializer : undefined);
      return held ? globalName(held, depth + 1) : null;
    }
    // typeof window === 'undefined' ? undefined : window
    if (ts.isConditionalExpression(at)) return globalName(at.whenTrue, depth + 1) ?? globalName(at.whenFalse, depth + 1);
    const member = memberName(at);
    if (member === null || !(ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at))) return null;
    const holder = globalName(at.expression, depth + 1);
    return holder && GLOBAL_OBJECT.has(holder) ? member : null;
  };

  /** `const { innerWidth } = window`, `({ clientX }) => …`: each name taken out is a read of that member. */
  const unpacked = (pattern: ts.ObjectBindingPattern): void => {
    const from = pattern.parent;
    const value = ts.isVariableDeclaration(from) ? from.initializer : undefined;
    const holder = value ? globalName(value) : null;
    const target = value ? bare(value) : null;
    const event = ts.isParameter(from) ? nodes.isEvent(from) : target !== null && ts.isIdentifier(target) && nodes.isEventParameter(target);
    for (const element of pattern.elements) {
      const key = element.propertyName ?? element.name;
      if (!ts.isIdentifier(key)) continue;
      const gap = holder ? (GLOBAL_OBJECT.has(holder) ? GAPS.find('global', key.text) : GAPS.find('member', key.text, holder)) : event ? GAPS.find('event', key.text) : value && nodes.holds(value) ? GAPS.find('node', key.text) : null;
      if (gap && !(gap.use.on === 'node' && gap.use.access === 'write')) report(gap, holder ? `${holder}.${key.text}` : `${key.text} of ${event ? 'the event' : (value?.getText(source) ?? '')}`, element);
    }
  };

  /** members of globals that are read, and those that are only tested, which is judged once every read is known */
  const used = new Set<string>();
  const tests: { gap: PhoneGap; what: string; member: string; node: ts.Expression }[] = [];
  eachNode(source, (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const from = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
      const gap = from && !(ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly) ? GAPS.module(from) : null;
      if (gap && from && !isDrawnByHelper(source, node)) report(gap, from, node);
      return;
    }
    if (ts.isIdentifier(node)) {
      const { parent } = node;
      // a member's name, a property's key, a JSX prop: not a read of the name
      if ((ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node) || ts.isJsxAttribute(parent) || ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent) || (ts.isBindingElement(parent) && parent.propertyName === node) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return;
      const gap = GAPS.find('global', node.text);
      if (!gap || inType(node) || originOf(program, node).kind !== 'global') return;
      explained.add(node);
      if (!ts.isTypeOfExpression(parent)) report(gap, node.text, node, guarded(program, node, node.text));
      return;
    }
    if (ts.isObjectBindingPattern(node)) {
      unpacked(node);
      return;
    }
    const member = ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) ? memberName(node) : null;
    if (member === null || !(ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) || inType(node)) return;
    const holder = globalName(node.expression);
    if (holder) {
      const gap = GLOBAL_OBJECT.has(holder) ? GAPS.find('global', member) : GAPS.find('member', member, holder);
      const what = `${bare(node.expression).getText(source).replace(/\s+/g, ' ')}.${member}`;
      if (!gap || written(node)) return;
      if (asked(node)) tests.push({ gap, what, member, node });
      else {
        used.add(member);
        report(gap, what, node, guarded(program, node, member) || chained(node));
      }
      return;
    }
    const target = bare(node.expression);
    if (ts.isIdentifier(target) && nodes.isEventParameter(target)) {
      const gap = GAPS.find('event', member);
      if (gap) report(gap, `${target.text}.${member}`, node);
      return;
    }
    const gap = GAPS.find('node', member);
    if (gap?.use.on === 'node' && (gap.use.access === 'any' ? !declares(program, node.expression, member) : written(node)) && nodes.holds(node.expression)) report(gap, `${member} of ${node.expression.getText(source).replace(/\s+/g, ' ')}`, node, chained(node));
  });
  for (const { gap, what, member, node } of tests) {
    const line = lineOf(node);
    if (seen.has(`${what} ${line}`)) continue;
    // a browser always has a width and a language, so nobody tests those to see whether they exist: the test reads them
    if (gap.value && !askedByName(node)) out.push({ check: 'names', code: 'rn-phone-name', severity: 'error', path, line, message: `${what} is undefined on a phone, so this test always says no. ${gap.instead}` });
    // a use of the name behind the test has said it already
    else if (!used.has(member)) out.push({ check: 'names', code: 'rn-phone-name', severity: 'warning', path, line, message: `${what} is tested for, and it does not exist on a phone, so the test always says no and what depends on it is never there. ${gap.instead}` });
  }
  return out;
}
