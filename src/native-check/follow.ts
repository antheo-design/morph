import ts from 'typescript';
import { bare, calleeName, constantOf, declarationOf, functionOf, memberName, originOf, returnsOf } from './bindings.js';
import { once, oncePerProgram } from './once.js';
import type { NativeProgram } from './program.js';
import { reaches, rootOf } from './reads.js';
import { table } from './table.js';
import { callsOf, elementsDrawnBy, givenTo } from './uses.js';

/**
 * Follows a value through the emitted files, from where it is used to where it is written out: through names, imports of
 * other files, tables, branches, defaults, first states, lists that are mapped, and the props and arguments one part of
 * the output gives another. A value that is worked out some other way gives nothing: nothing is guessed.
 */

/** One value a name or a member can hold, and what decides that it is this one. */
export interface Held {
  value: ts.Expression;
  /**
   *   fixed   a constant: it is this value and no other
   *   first   a default, a first state, a variable's value: it is this one until something else is given
   *   given   one element, call or list entry among several gives it
   */
  by: 'fixed' | 'first' | 'given';
}

const first = (value: ts.Expression | undefined): Held[] => (value ? [{ value, by: 'first' }] : []);
const given = (values: readonly ts.Expression[]): Held[] => values.map((value) => ({ value, by: 'given' }));

/** The key of an object member, when it is written out. */
export function keyOf(member: ts.ObjectLiteralElementLike): string | null {
  const { name } = member;
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text;
  return ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression) ? name.expression.text : null;
}

/** The value of an object member, a shorthand's name included. */
export function memberValue(member: ts.ObjectLiteralElementLike): ts.Expression | null {
  if (ts.isPropertyAssignment(member)) return member.initializer;
  return ts.isShorthandPropertyAssignment(member) ? member.name : null;
}

/** What an expression can turn out to be, one step on. Nothing for one that is written out, and for one that is worked out. */
export const nextOf = once<ts.Expression, ts.Expression>((program, expression): ts.Expression[] => {
  const node = bare(expression);
  if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.CommaToken) return [node.right];
    return op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken ? [node.left, node.right] : [];
  }
  if (ts.isCallExpression(node)) return resultsOf(program, node);
  if (ts.isIdentifier(node)) {
    const constant = constantOf(program, node);
    return constant ? [constant] : arriving(program, node, heldBy(program, node));
  }
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return [];
  const declared = ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name) ? declaredMember(program, node.name) : null;
  return declared ? [declared] : arriving(program, node, membersOf(program, node.expression, memberName(node)));
});

/** The values that get as far as this read of the name. */
const arriving = (program: NativeProgram, read: ts.Expression, held: readonly Held[]): ts.Expression[] => held.filter(({ by }) => by === 'fixed' || reaches(program, read, by)).map(({ value }) => value);

/** A member with a declaration of its own: an export read through `import * as`, an enum's, or `Card.Header = Header`. */
function declaredMember(program: NativeProgram, name: ts.Identifier): ts.Expression | null {
  const declaration = declarationOf(program, name);
  if (declaration && ts.isEnumMember(declaration)) return declaration.initializer ?? null;
  const assigned = declaration && ts.isPropertyAccessExpression(declaration) ? (declaration as ts.Node).parent : undefined;
  if (assigned && ts.isBinaryExpression(assigned)) return assigned.right;
  return constantOf(program, name);
}

/** Calls that hand on some of what they are given: which arguments. */
const HANDS_ON = table<(args: readonly ts.Expression[]) => readonly (ts.Expression | undefined)[]>({
  withTiming: ([to]) => [to],
  withSpring: ([to]) => [to],
  withRepeat: ([animation]) => [animation],
  withDelay: ([, animation]) => [animation],
  withSequence: (args) => args,
  // the last list is what comes out, one of its entries or a mix of two
  interpolateColor: ([, , colours]) => [colours],
});

/** What a call gives back: what it was given, or what the function of the output it names returns. */
function resultsOf(program: NativeProgram, call: ts.CallExpression): ts.Expression[] {
  const name = calleeName(call) ?? '';
  const hands = HANDS_ON[name];
  if (hands) return hands(call.arguments).filter((a) => a !== undefined);
  const callee = bare(call.expression);
  if (/^use(?:AnimatedStyle|Memo|DerivedValue|AnimatedProps)$/.test(name) && call.arguments[0]) {
    const fn = functionOf(program, call.arguments[0]);
    return fn ? returnsOf(fn) : [];
  }
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(bare(callee.expression))) {
    const holder = bare(callee.expression) as ts.Identifier;
    const origin = originOf(program, holder);
    if (origin.kind === 'import' && origin.name === 'StyleSheet' && /^(?:create|flatten|compose)$/.test(name)) return [...call.arguments];
    if (origin.kind === 'global' && holder.text === 'Object' && /^(?:freeze|assign)$/.test(name)) return [...call.arguments];
  }
  const fn = ts.isIdentifier(callee) ? functionOf(program, callee) : null;
  return fn ? returnsOf(fn) : [];
}

/** The objects an expression can be: branches, constants, tables, spreads, lists of styles. */
export const objectsOf = once<ts.Expression, ts.ObjectLiteralExpression>((program, expression): ts.ObjectLiteralExpression[] => {
  const node = bare(expression);
  const all = (e: ts.Expression): readonly ts.ObjectLiteralExpression[] => objectsOf(program, e);
  if (ts.isObjectLiteralExpression(node)) return [node, ...node.properties.flatMap((p) => (ts.isSpreadAssignment(p) ? all(p.expression) : []))];
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((e) => (ts.isSpreadElement(e) ? all(e.expression) : ts.isOmittedExpression(e) ? [] : all(e)));
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return returnsOf(node).flatMap(all);
  return nextOf(program, node).flatMap(all);
});

/** Methods that give back a list with entries of the one they are called on. */
const SAME_ENTRIES = new Set(['filter', 'slice', 'sort', 'toSorted', 'reverse', 'toReversed', 'concat']);

const isObject = (node: ts.Expression): boolean => ts.isIdentifier(bare(node)) && (bare(node) as ts.Identifier).text === 'Object';

/** The entries of the lists an expression can be. */
export const elementsOf = once<ts.Expression, ts.Expression>((program, expression): ts.Expression[] => {
  const node = bare(expression);
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((e) => (ts.isSpreadElement(e) ? elementsOf(program, e.expression) : ts.isOmittedExpression(e) ? [] : [e]));
  if (ts.isCallExpression(node)) {
    const callee = bare(node.expression);
    const [argument] = node.arguments;
    if (ts.isPropertyAccessExpression(callee)) {
      const name = callee.name.text;
      if (SAME_ENTRIES.has(name)) return [...elementsOf(program, callee.expression), ...(name === 'concat' ? node.arguments.flatMap((a) => elementsOf(program, a)) : [])];
      if (name === 'values' && isObject(callee.expression) && argument) return membersOf(program, argument, null).map(({ value }) => value);
      const each = name === 'map' && argument ? functionOf(program, argument) : null;
      if (each) return returnsOf(each);
    }
  }
  return nextOf(program, node).flatMap((e) => elementsOf(program, e));
});

/** What the member `key` of an expression can hold; any member when the key is worked out (null). */
export function membersOf(program: NativeProgram, holder: ts.Expression, key: string | null): Held[] {
  const node = bare(holder);
  const root = rootOf(node);
  const by = root && !constantOf(program, root) && originOf(program, root).kind === 'own' ? 'given' : 'fixed';
  const out: Held[] = [];
  for (const object of objectsOf(program, node)) {
    for (const member of object.properties) {
      const value = key === null || keyOf(member) === key ? memberValue(member) : null;
      if (value) out.push({ value, by });
    }
  }
  if (key === null || /^\d+$/.test(key)) {
    const entries = elementsOf(program, node);
    out.push(...(key === null ? entries : entries.slice(Number(key), Number(key) + 1)).map((value): Held => ({ value, by })));
  }
  if (key === null) return out;
  if (key === 'value' || key === 'current') {
    for (const made of [node, ...nextOf(program, node)].map(bare)) if (ts.isCallExpression(made) && /^(?:useSharedValue|makeMutable|useRef)$/.test(calleeName(made) ?? '')) out.push(...first(made.arguments[0]));
  }
  const component = propsHolder(program, node);
  if (component) for (const element of elementsDrawnBy(program, component)) out.push(...given(givenTo(program, element, key)));
  return out;
}

/** The component whose props an expression is: the first parameter of its function, or `this.props`. */
function propsHolder(program: NativeProgram, node: ts.Expression): ts.Node | null {
  if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword && node.name.text === 'props') {
    const owner = ts.findAncestor(node, ts.isClassLike);
    return owner?.members.find((m) => ts.isMethodDeclaration(m) && ts.isIdentifier(m.name) && m.name.text === 'render') ?? null;
  }
  const declaration = ts.isIdentifier(node) ? declarationOf(program, node) : null;
  return declaration && ts.isParameter(declaration) && declaration.parent.parameters[0] === declaration ? declaration.parent : null;
}

/** The prop of a component of the output an expression reads: `{ label }` or `props.label`, `children` included. */
export function propRead(program: NativeProgram, expression: ts.Expression): { component: ts.Node; prop: string } | null {
  const node = bare(expression);
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const component = propsHolder(program, bare(node.expression));
    const prop = memberName(node);
    return component && prop !== null ? { component, prop } : null;
  }
  const element = ts.isIdentifier(node) ? declarationOf(program, node) : null;
  if (!element || !ts.isBindingElement(element) || element.dotDotDotToken || !ts.isObjectBindingPattern(element.parent)) return null;
  const owner = element.parent.parent;
  const name = element.propertyName ?? element.name;
  const component = ts.isParameter(owner) ? (owner.parent.parameters[0] === owner ? owner.parent : null) : ts.isVariableDeclaration(owner) && owner.initializer ? propsHolder(program, bare(owner.initializer)) : null;
  return component && ts.isIdentifier(name) ? { component, prop: name.text } : null;
}

/** The component whose props an object spread on an element is, whole or without those it took out: `prop` is among them still. */
export function propsSpread(program: NativeProgram, expression: ts.Expression, prop: string): ts.Node | null {
  const node = bare(expression);
  const element = ts.isIdentifier(node) ? declarationOf(program, node) : null;
  if (!element || !ts.isBindingElement(element) || !element.dotDotDotToken || !ts.isObjectBindingPattern(element.parent)) return propsHolder(program, node);
  const taken = element.parent.elements.some((one) => one !== element && (one.propertyName ?? one.name).getText() === prop);
  const owner = element.parent.parent;
  return !taken && ts.isParameter(owner) && owner.parent.parameters[0] === owner ? owner.parent : null;
}

/** What a name that is no constant can hold: a parameter, a name taken out of an object or a list, a variable. */
function heldBy(program: NativeProgram, id: ts.Identifier): Held[] {
  const declaration = declarationOf(program, id);
  if (!declaration) return [];
  const later = assignments(program).get(declaration) ?? [];
  if (ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name)) return ts.isForOfStatement(declaration.parent.parent) ? given(elementsOf(program, declaration.parent.parent.expression)) : variable(declaration, later, id);
  // a parameter that is written over holds something worked out from then on
  if (later.length) return [];
  if (ts.isParameter(declaration)) return [...first(declaration.initializer), ...fromCallers(program, declaration)];
  return ts.isBindingElement(declaration) ? taken(program, declaration) : [];
}

/** Every `name = value` of the output, by the name's declaration. */
const assignments = oncePerProgram((program) => {
  const found = new Map<ts.Node, ts.BinaryExpression[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      const declaration = declarationOf(program, node.left);
      if (declaration) found.set(declaration, [...(found.get(declaration) ?? []), node]);
    }
    ts.forEachChild(node, visit);
  };
  for (const source of program.sources.values()) visit(source);
  return found;
});

/** The values a `let` can have at a use: the last one it gets for certain, and those a branch gives it after that. */
function variable(declaration: ts.VariableDeclaration, later: readonly ts.BinaryExpression[], use: ts.Identifier): Held[] {
  const list = declaration.parent;
  if (!ts.isVariableDeclarationList(list) || !ts.isVariableStatement(list.parent)) return [];
  const block = list.parent.parent;
  const inside = ts.findAncestor(use, ts.isFunctionLike) === ts.findAncestor(declaration, ts.isFunctionLike);
  const all = [{ at: declaration.pos, value: declaration.initializer, certain: true }, ...later.map((a) => ({ at: a.pos, value: a.right, certain: a.parent.parent === block }))].filter((v) => !inside || v.at < use.pos);
  return all.slice(Math.max(0, all.findLastIndex((v) => v.certain))).flatMap((v) => first(v.value));
}

/** Methods of a list that hand its entries to a function, and which parameter gets the entry. */
const OVER_ENTRIES = table<number>({ map: 0, flatMap: 0, forEach: 0, filter: 0, find: 0, some: 0, every: 0, reduce: 1 });

/** The list whose entries a function is called with, in `list.map((entry) => …)`. */
function listOver(fn: ts.SignatureDeclaration): { list: ts.Expression; entry: number } | null {
  let at: ts.Node = fn;
  while (ts.isParenthesizedExpression(at.parent)) at = at.parent;
  const call = at.parent;
  if (!ts.isCallExpression(call) || call.arguments[0] !== at) return null;
  const callee = bare(call.expression);
  const entry = ts.isPropertyAccessExpression(callee) ? OVER_ENTRIES[callee.name.text] : undefined;
  return entry !== undefined && ts.isPropertyAccessExpression(callee) ? { list: callee.expression, entry } : null;
}

/** What a parameter is called with, by the list a callback goes over or by the calls of the function. */
function fromCallers(program: NativeProgram, parameter: ts.ParameterDeclaration): Held[] {
  const fn = parameter.parent;
  const index = fn.parameters.indexOf(parameter);
  const over = listOver(fn);
  if (over) return over.entry === index ? given(elementsOf(program, over.list)) : [];
  return callsOf(program, fn).flatMap((call) => given(call.arguments.slice(index, index + 1).filter((a) => !ts.isSpreadElement(a))));
}

/** What a name taken out of an object or a list holds: `{ tone = 'red' }` of the props, `[tone]` of useState. */
function taken(program: NativeProgram, element: ts.BindingElement): Held[] {
  const out = first(element.initializer);
  if (element.dotDotDotToken) return out;
  const pattern = element.parent;
  const owner = pattern.parent;
  const holders: Held[] = ts.isBindingElement(owner)
    ? taken(program, owner)
    : ts.isParameter(owner)
      ? [...first(owner.initializer), ...fromCallers(program, owner)]
      : ts.isForOfStatement(owner.parent.parent)
        ? given(elementsOf(program, owner.parent.parent.expression))
        : first(owner.initializer);
  if (ts.isArrayBindingPattern(pattern)) {
    const index = pattern.elements.indexOf(element);
    const list = ts.isParameter(owner) ? listOver(owner.parent)?.list : undefined;
    const entries = list && bare(list);
    // Object.entries(table).map(([name, entry]) => …)
    if (entries && ts.isCallExpression(entries) && ts.isPropertyAccessExpression(entries.expression) && isObject(entries.expression.expression) && entries.expression.name.text === 'entries' && entries.arguments[0]) {
      return index === 1 ? [...out, ...given(membersOf(program, entries.arguments[0], null).map((m) => m.value))] : out;
    }
    return [...out, ...holders.flatMap(({ value, by }) => entryAt(program, value, index).map((v): Held => ({ value: v, by })))];
  }
  const name = element.propertyName ?? element.name;
  const key = ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : null;
  if (key === null) return out;
  for (const holder of holders) out.push(...membersOf(program, holder.value, key).map((m): Held => ({ value: m.value, by: holder.by === 'given' ? 'given' : m.by })));
  if (ts.isParameter(owner) && owner.parent.parameters[0] === owner) for (const drawn of elementsDrawnBy(program, owner.parent)) out.push(...given(givenTo(program, drawn, key)));
  return out;
}

/** Entry number `index` of what an expression gives: a list written out, or the first state of a hook. */
function entryAt(program: NativeProgram, expression: ts.Expression, index: number): readonly ts.Expression[] {
  const node = bare(expression);
  const hook = ts.isCallExpression(node) ? /^use(State|Reducer)$/.exec(calleeName(node) ?? '')?.[1] : undefined;
  if (!hook || !ts.isCallExpression(node)) return elementsOf(program, node).slice(index, index + 1);
  const start = node.arguments[hook === 'State' ? 0 : 1];
  if (index !== 0 || !start) return [];
  const fn = hook === 'State' ? functionOf(program, start) : null;
  return fn ? returnsOf(fn) : [start];
}
