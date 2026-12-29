import ts from 'typescript';
import { bare, calleeName, declarationOf, eachNode, functionOf, returnsOf } from './bindings.js';
import type { NativeFinding } from './finding.js';
import { oncePerProgram } from './once.js';
import { lineOf, type NativeProgram } from './program.js';

const HOOK = /^use(?:[A-Z0-9]|$)/;
const COMPONENT = /^[A-Z]/;
/** Calls whose first argument is a component. */
const WRAPPERS = new Set(['forwardRef', 'memo', 'observer', 'createAnimatedComponent', 'createElement']);
/** Methods of a list, which run the function they are given once for each entry. */
const OVER_LISTS = new Set(['map', 'flatMap', 'filter', 'forEach', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'sort', 'toSorted', 'from']);
/** Those, and calls that run a function later: never as a part of the component. */
const RUNNERS = new Set([...OVER_LISTS, 'then', 'catch', 'finally', 'setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask', 'startTransition', 'addListener', 'addEventListener']);

/**
 * What a function is, by where it stands:
 *   component   a component or a hook: named as one, wrapped as one, or the default export
 *   callback    something else runs it: a list method, a hook, a timer, an event prop, a class
 *   named       a function with a name that says neither: who calls it decides
 *   loose       handed on without a name, in an object or to a function of the author's own
 */
interface Standing {
  is: 'component' | 'callback' | 'named' | 'loose';
  /** the name it goes by, for a message */
  name: string | null;
}

function standingOf(fn: ts.SignatureDeclaration): Standing {
  const byName = (name: string | null, otherwise: Standing['is']): Standing => ({ is: name !== null && (COMPONENT.test(name) || HOOK.test(name)) ? 'component' : otherwise, name });
  const own = 'name' in fn && fn.name && ts.isIdentifier(fn.name) ? fn.name.text : null;
  if (ts.isFunctionDeclaration(fn)) return fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ? { is: 'component', name: own } : byName(own, 'named');
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return byName(own, ts.isMethodDeclaration(fn) && ts.isObjectLiteralExpression(fn.parent) ? 'loose' : 'callback');
  let at: ts.Node = fn;
  for (;;) {
    const { parent } = at;
    if (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)) {
      at = parent;
      continue;
    }
    if (ts.isExportAssignment(parent)) return { is: 'component', name: own };
    if (ts.isCallExpression(parent) && parent.expression !== at) {
      const callee = calleeName(parent) ?? '';
      if (WRAPPERS.has(callee) && parent.arguments[0] === at) return { is: 'component', name: own };
      return byName(own, RUNNERS.has(callee) || HOOK.test(callee) ? 'callback' : 'loose');
    }
    if (ts.isVariableDeclaration(parent)) return ts.isIdentifier(parent.name) ? byName(parent.name.text, 'named') : byName(own, 'loose');
    if (ts.isPropertyAssignment(parent)) return byName(ts.isIdentifier(parent.name) ? parent.name.text : own, 'loose');
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = bare(parent.left);
      return byName(ts.isIdentifier(left) ? left.text : ts.isPropertyAccessExpression(left) ? left.name.text : own, 'loose');
    }
    // a list draws ListHeaderComponent as a component of its own, and calls renderItem
    if (/Component$/.test(propOf(at) ?? '')) return { is: 'component', name: own };
    return byName(own, ts.isPropertyDeclaration(parent) || eventProp(at) ? 'callback' : 'loose');
  }
}

/** The prop an expression is given to: `onPress={…}`. */
function propOf(node: ts.Node): string | null {
  const attribute = ts.isJsxExpression(node.parent) ? node.parent.parent : null;
  return attribute && ts.isJsxAttribute(attribute) ? attribute.name.getText() : null;
}

/** The same, when it is an event's. */
function eventProp(node: ts.Node): string | null {
  const prop = propOf(node);
  return prop !== null && /^on[A-Z]/.test(prop) ? prop : null;
}

/** The function a node runs in. One that is called where it stands, `(() => { … })()`, is part of the one around it. */
function runsIn(node: ts.Node): ts.SignatureDeclaration | null {
  for (let at = node.parent; at; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue;
    let outer: ts.Node = at;
    while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
    if (!(ts.isCallExpression(outer.parent) && outer.parent.expression === outer)) return at;
  }
  return null;
}

/** React's `use` is no ordinary hook: it may stand in a condition and in a loop, a `.map` in the component included. */
function pastLists(fn: ts.SignatureDeclaration | null): ts.SignatureDeclaration | null {
  let at = fn;
  while (at && ts.isCallExpression(at.parent) && at.parent.expression !== at && OVER_LISTS.has(calleeName(at.parent) ?? '')) at = runsIn(at);
  return at;
}

/** Whether a condition gives the same answer as long as the app runs: only `__DEV__` and the platform are asked. */
function neverChanges(test: ts.Expression): boolean {
  let constant = true;
  eachNode(test, (node) => {
    if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) && !/^(?:__DEV__|Platform)$/.test(node.text)) constant = false;
  });
  return constant && /__DEV__|Platform/.test(test.getText());
}

const isJsx = (node: ts.Expression): boolean => {
  const at = bare(node);
  if (ts.isConditionalExpression(at)) return isJsx(at.whenTrue) || isJsx(at.whenFalse);
  return ts.isJsxElement(at) || ts.isJsxSelfClosingElement(at) || ts.isJsxFragment(at) || (ts.isBinaryExpression(at) && isJsx(at.right));
};

/** The hook a call runs: React's or a package's by its name, or one behind a function of the output (`hidden`). */
function hookIn(program: NativeProgram, call: ts.CallExpression, hidden: ReadonlyMap<ts.Node, string>): { name: string; said: string } | null {
  const callee = bare(call.expression);
  // a member call counts only on a namespace: `React.useState`, not `store.useValue`
  if (!ts.isIdentifier(callee) && !(ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && COMPONENT.test(callee.expression.text))) return null;
  const name = calleeName(call) ?? '';
  if (HOOK.test(name)) return { name, said: name };
  const hook = hidden.get(functionOf(program, callee) ?? call);
  return hook === undefined ? null : { name: hook, said: `${name}, which calls ${hook},` };
}

/** The functions that call a hook and have the name of neither a component nor a hook, with the hook. */
const hiddenHooks = oncePerProgram((program: NativeProgram) => {
  const calls: { call: ts.CallExpression; fn: ts.SignatureDeclaration }[] = [];
  for (const source of program.sources.values()) {
    eachNode(source, (call) => {
      const fn = ts.isCallExpression(call) ? runsIn(call) : null;
      if (fn && standingOf(fn).is === 'named') calls.push({ call: call as ts.CallExpression, fn });
    });
  }
  const hidden = new Map<ts.Node, string>();
  for (let before = -1; before !== hidden.size; ) {
    before = hidden.size;
    for (const { call, fn } of calls) {
      const hook = hidden.has(fn) ? null : hookIn(program, call, hidden);
      if (hook) hidden.set(fn, hook.name);
    }
  }
  return hidden;
});

/** Why a hook call runs only sometimes, or more than once; null when it runs once on every render. */
function conditionOf(call: ts.CallExpression, fn: ts.SignatureDeclaration): string | null {
  for (let at: ts.Node = call; at !== fn; at = at.parent) {
    const parent = at.parent;
    if (ts.isIfStatement(parent) && at !== parent.expression && !neverChanges(parent.expression)) return 'inside an if';
    if (ts.isConditionalExpression(parent) && at !== parent.condition && !neverChanges(parent.condition)) return 'inside a condition';
    if (ts.isBinaryExpression(parent) && at === parent.right && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(parent.operatorToken.kind) && !neverChanges(parent.left)) return 'inside a condition';
    if (ts.isCaseOrDefaultClause(parent)) return 'inside a switch';
    if ((ts.isForStatement(parent) || ts.isForOfStatement(parent) || ts.isForInStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) && at === parent.statement) return 'inside a loop';
  }
  let after: ts.ReturnStatement | null = null;
  const visit = (node: ts.Node): void => {
    if (after || (ts.isFunctionLike(node) && node !== fn) || (ts.isIfStatement(node) && neverChanges(node.expression))) return;
    if (ts.isReturnStatement(node) && node.end <= call.getStart()) after = node;
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn, visit);
  return after ? 'after an early return' : null;
}

/**
 * React's rules of hooks over one file: a hook runs at the top level of a component or of another hook, on every
 * render, in the same order. A hook in a `.map` callback is the common break in converted motion code.
 *
 * Only what breaks is an error. A function without a component's or a hook's name may still be one (a default export, one
 * given to a wrapper, a plain `format()` that calls useContext), so the places that call it are held to the rules.
 */
export function hookFindings(program: NativeProgram, path: string, source: ts.SourceFile): NativeFinding[] {
  const out: NativeFinding[] = [];
  const hidden = hiddenHooks(program);
  const add = (at: ts.Node, what: string, instead: string): void => {
    out.push({ check: 'scope', code: 'rn-hook', severity: 'error', path, line: lineOf(at), message: `${what}: React requires hooks at the top level of a component, in the same order on every render, so this throws or mixes up state. ${instead}` });
  };
  /** Whether a function runs inside a component: what a component hands on is a callback, what a module hands on may be one. */
  const inComponent = (fn: ts.SignatureDeclaration): boolean => {
    for (let at = runsIn(fn); at; at = runsIn(at)) {
      const { is } = standingOf(at);
      if (is === 'component' || hidden.has(at) || (is !== 'callback' && returnsOf(at as ts.FunctionLikeDeclaration).some(isJsx))) return true;
    }
    return false;
  };

  eachNode(source, (node) => {
    if (ts.isCallExpression(node)) {
      const hook = hookIn(program, node, hidden);
      if (!hook) return;
      const fn = hook.name === 'use' ? pastLists(runsIn(node)) : runsIn(node);
      if (!fn) return add(node, `${hook.said} is called outside a component`, 'Move it into the component that needs it.');
      const { is, name } = standingOf(fn);
      if (is === 'callback' || (is === 'loose' && inComponent(fn))) return add(node, `${hook.said} is called inside ${name ? `the function ${name}` : 'a callback'}`, 'Move it into the component, or give each item a component of its own.');
      const condition = hook.name === 'use' ? null : conditionOf(node, fn);
      if (condition) add(node, `${hook.said} is called ${condition}`, 'Call it before the condition, or move the part into its own component.');
      return;
    }
    // a function that calls hooks, given by its name to something that runs it later: onPress={load}, list.map(row)
    if (!ts.isIdentifier(node) || (ts.isCallExpression(node.parent) && node.parent.expression === node)) return;
    const event = eventProp(node);
    const call = ts.isCallExpression(node.parent) ? (calleeName(node.parent) ?? '') : '';
    if (!event && !RUNNERS.has(call) && !HOOK.test(call)) return;
    const declaration = declarationOf(program, node);
    const hook = declaration && hidden.get(functionOf(program, node) ?? declaration);
    if (hook) add(node, `${node.text} calls ${hook} and is given to ${event ?? `${call}()`}, which runs it as a callback`, 'Move the hook into the component, or give each item a component of its own.');
  });
  return out;
}
