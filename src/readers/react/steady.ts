import * as t from '@babel/types';
import { asLatest, asWrite } from '../../form/names.js';
import { ASKS, CHANGES, FUNCTIONS, LIBRARIES, MADE, callsLater } from '../../form/known-calls.js';
import { declaringScope, inScope, NO_SCOPE, unwrap } from '../../form/scope.js';
import { walkCode, type Place } from '../../form/walk.js';
import { hasReturn, isMadeHere } from './gather.js';
import { hookOf } from './hook-names.js';
import type { Reading } from './reading.js';

/**
 * Whether code that runs while rendering may be moved, or worked out more than once.
 *
 * - `yes`: it gives the same answer anywhere in the render, and on a later render as long as what it reads is the same.
 * - `no`: it does not. It reads a ref, asks for a random number or the time, or changes something it did not make.
 * - `unknown`: it calls or reads something of another file, which may do any of that.
 *
 * A view has no place for "work this out once, here", so whoever puts code somewhere else than where it stood asks first.
 * Code in a function that is only handed on (an event handler) runs later and is not looked at.
 */
export type Steady = 'yes' | 'no' | 'unknown';

export function steadiness(node: t.Node, r: Reading): Steady {
  const look = new Look(r);
  look.into(node);
  return look.answer;
}

export const isSteady = (node: t.Node, r: Reading): boolean => steadiness(node, r) === 'yes';

/**
 * Whether anybody can tell that a component rendered once more with the same props and state. Its own variables start anew
 * and a state set while rendering has settled, so neither shows, and nor does keeping the newest value in a ref
 * (`latest.current = onPick`).
 */
export function showsRenders(body: t.BlockStatement | t.Expression, r: Reading): boolean {
  const look = new Look(r, true);
  const keepsNewest = (s: t.Node): boolean => {
    const e = t.isExpressionStatement(s) ? s.expression : null;
    return t.isAssignmentExpression(e, { operator: '=' }) && t.isMemberExpression(e.left) && t.isIdentifier(e.left.property, { name: 'current' }) && isSteady(e.right, r);
  };
  for (const s of t.isBlockStatement(body) ? body.body : [body]) if (!keepsNewest(s)) look.into(s);
  return look.answer === 'no';
}

/** What React itself makes: an element or a list of them, the same for the same arguments. */
const MAKES_MARKUP = new Set(['createElement', 'cloneElement', 'isValidElement', 'createPortal', 'forwardRef', 'memo', 'lazy']);
/** Packages that join class names and do nothing else. */
const JOINS_CLASSES = new Set(['clsx', 'clsx/lite', 'classnames', 'tailwind-merge']);
/** What the page and the browser hold changes without React knowing. */
const OF_THE_PAGE = new Set(['window', 'document', 'globalThis', 'self', 'navigator', 'location', 'history', 'screen', 'localStorage', 'sessionStorage']);
const OTHER_EACH_TIME = new Set(['Math.random', 'Date.now', 'performance.now', 'crypto.randomUUID', 'crypto.getRandomValues']);
/** Functions of `Object` that change the first thing they are given. */
const CHANGES_FIRST = new Set(['assign', 'defineProperty', 'defineProperties', 'setPrototypeOf']);
const STYLE_FILE = /\.(css|scss|sass|less|styl)$/;

type Call = t.CallExpression | t.OptionalCallExpression;

class Look {
  answer: Steady = 'yes';
  private readonly seen = new Set<t.Node>();
  /** names whose value the code makes itself, so that filling it changes nothing outside */
  private readonly own = new Set<string>();
  /** inside a function of the module, where the component's names mean nothing */
  private ofModule = false;

  /** `whole`: what is looked at is all of a component, so its variables and state are its own to set */
  constructor(
    private readonly r: Reading,
    private readonly whole = false,
  ) {}

  into(root: t.Node, ofModule = this.ofModule): void {
    if (this.seen.has(root)) return;
    this.seen.add(root);
    const before = this.ofModule;
    this.ofModule = ofModule;
    walkCode(root, {
      enter: (n, place) => {
        if (this.answer === 'no' || (t.isFunction(n) && n !== root && !this.runsNow(place))) return false;
        this.node(n, place);
        return undefined;
      },
      name: (n, place) => {
        if (t.isIdentifier(n) && place.role !== 'declare' && !inScope(place.scope, n.name)) this.found(place.role === 'write' && !(this.whole && this.kind(n.name)) ? 'no' : this.reading(n.name, place));
      },
    });
    this.ofModule = before;
  }

  /** What a name of the component is, or nothing when it is one of the module, the browser or another file. */
  private kind(name: string): string | undefined {
    const { r } = this;
    if (this.ofModule) return undefined;
    return r.names.get(name) ?? (r.held.has(name) ? 'markup' : r.functions.has(name) || r.helpers.has(name) ? 'function' : undefined);
  }

  private found(what: Steady): void {
    if (what !== 'yes' && this.answer !== 'no') this.answer = what;
  }

  /** A function that is called where it stands, or by the call it is given to. A hook keeps what it is given for React. */
  private runsNow(place: Place): boolean {
    const call = place.parent;
    if (!t.isCallExpression(call) && !t.isOptionalCallExpression(call) && !t.isNewExpression(call)) return false;
    return !hookOf(call, this.r.file.imports) && !callsLater(call);
  }

  private reading(name: string, place: Place): Steady {
    // a render has one value for each of its own names; markup in a constant is read where the constant is
    if (this.kind(name)) return this.r.unsure.has(name) ? 'unknown' : 'yes';
    if (this.r.file.changing.has(name)) return 'no';
    return OF_THE_PAGE.has(name) && !t.isUnaryExpression(place.parent, { operator: 'typeof' }) ? 'unknown' : 'yes';
  }

  private node(n: t.Node, place: Place): void {
    switch (n.type) {
      case 'VariableDeclarator':
        if (t.isIdentifier(n.id) && n.init && isMadeHere(n.init)) this.own.add(n.id.name);
        return;
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return this.found(this.member(n));
      case 'AssignmentExpression':
        return this.found(this.change(n.left));
      case 'UpdateExpression':
        return this.found(this.change(n.argument));
      case 'UnaryExpression':
        return n.operator === 'delete' ? this.found(this.change(n.argument)) : undefined;
      case 'AwaitExpression':
      case 'YieldExpression':
        return this.found('no');
      case 'ClassExpression':
      case 'ClassDeclaration':
      case 'ImportExpression':
      case 'TaggedTemplateExpression':
        return this.found('unknown');
      case 'NewExpression': {
        const made = t.isIdentifier(n.callee) ? n.callee.name : '';
        return this.found(!MADE.has(made) ? 'unknown' : made === 'Date' && n.arguments.length === 0 ? 'no' : 'yes');
      }
      case 'CallExpression':
      case 'OptionalCallExpression':
        return this.found(this.call(n, place));
    }
  }

  private member(n: t.MemberExpression | t.OptionalMemberExpression): Steady {
    const { r } = this;
    const object = unwrap(n.object);
    const name = t.isIdentifier(object) ? object.name : null;
    const kind = name === null ? undefined : this.kind(name);
    if (!n.computed && t.isIdentifier(n.property, { name: 'current' })) return kind === 'box' || kind === 'element' ? 'no' : 'unknown';
    const from = name !== null && !kind ? r.file.imports.get(name) : undefined;
    // what another file exports can be changed there
    return from && !STYLE_FILE.test(from.from) && !/^react(-dom)?$/.test(from.from) ? 'unknown' : 'yes';
  }

  /** Code that puts something else into a target. The names of a pattern are looked at as names. */
  private change(target: t.Node): Steady {
    const e = unwrap(target);
    if (!t.isMemberExpression(e) && !t.isOptionalMemberExpression(e)) return 'yes';
    let root: t.Node = e;
    while (t.isMemberExpression(root) || t.isOptionalMemberExpression(root)) root = unwrap(root.object);
    return this.isOwn(root) ? 'yes' : 'no';
  }

  private isOwn(e: t.Node): boolean {
    return t.isIdentifier(e) ? this.own.has(e.name) : t.isExpression(e) && isMadeHere(e);
  }

  private call(n: Call, place: Place): Steady {
    const { r } = this;
    if (asWrite(n)) return 'no';
    if (asLatest(n)) return 'unknown';
    if (hookOf(n, r.file.imports)) return 'yes';
    const callee = unwrap(n.callee);
    if (t.isIdentifier(callee)) return this.called(callee.name, place);
    if (t.isFunction(callee)) return 'yes';
    const origin = r.file.imports.origin(callee);
    if (origin?.from === 'react' && (origin.path[0] === 'Children' || MAKES_MARKUP.has(origin.path[0] ?? ''))) return 'yes';
    if ((!t.isMemberExpression(callee) && !t.isOptionalMemberExpression(callee)) || callee.computed || !t.isIdentifier(callee.property)) return 'unknown';
    const { name } = callee.property;
    const object = unwrap(callee.object);
    if (t.isIdentifier(object) && !inScope(place.scope, object.name) && !this.kind(object.name)) {
      if (OTHER_EACH_TIME.has(`${object.name}.${name}`)) return 'no';
      if (object.name === 'Object' && CHANGES_FIRST.has(name)) return n.arguments[0] && this.isOwn(unwrap(n.arguments[0])) ? 'yes' : 'no';
      if (LIBRARIES.has(object.name) || object.name === 'Intl' || object.name === 'Date') return 'yes';
    }
    if (CHANGES.has(name)) return this.isOwn(object) ? 'yes' : 'no';
    if (!ASKS.has(name)) return 'unknown';
    // what `reduce` starts from is handed to its function first
    const [fn, start] = n.arguments;
    if (/^reduce/.test(name) && t.isFunction(fn) && t.isIdentifier(fn.params[0]) && t.isExpression(start) && isMadeHere(start)) this.own.add(fn.params[0].name);
    return 'yes';
  }

  /** A call by name: a function of the component or the file is looked into. */
  private called(name: string, place: Place): Steady {
    const { r } = this;
    if (inScope(place.scope, name)) return 'unknown';
    if (!this.ofModule && r.setters.has(name)) return this.whole ? 'yes' : 'no';
    const own = this.kind(name) !== undefined;
    const fn = own ? (r.functions.get(name) ?? r.helpers.get(name)) : r.file.functions.get(name);
    if (fn) {
      this.into(fn, !own);
      return fn.async || fn.generator ? 'unknown' : 'yes';
    }
    if (own) return 'unknown';
    const { imports } = r.file;
    const origin = imports.origin(t.identifier(name));
    if (origin) return MAKES_MARKUP.has(imports.react(t.identifier(name)) ?? '') || JOINS_CLASSES.has(origin.from) ? 'yes' : 'unknown';
    if (r.file.moduleTypes.has(name)) return 'unknown';
    return FUNCTIONS.has(name) ? 'yes' : name === 'Date' ? 'no' : 'unknown';
  }
}

/** Names of a module that hold something else later: a variable, or something the file fills or changes after making it. */
export function changingNames(program: t.Program): Set<string> {
  const changing = new Set<string>();
  const ofModule = (name: string, place: Place): boolean => declaringScope(place.scope, name)?.parent === NO_SCOPE;
  const changed = (target: t.Node, place: Place): void => {
    let root = unwrap(target);
    while (t.isMemberExpression(root) || t.isOptionalMemberExpression(root)) root = unwrap(root.object);
    if (t.isIdentifier(root) && ofModule(root.name, place)) changing.add(root.name);
  };
  walkCode(program, {
    enter(n, place) {
      if (t.isAssignmentExpression(n)) changed(n.left, place);
      if (t.isUpdateExpression(n) || t.isUnaryExpression(n, { operator: 'delete' })) changed(n.argument, place);
      if (!t.isCallExpression(n) && !t.isOptionalCallExpression(n)) return;
      const callee = unwrap(n.callee);
      if ((t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property) && CHANGES.has(callee.property.name)) changed(callee.object, place);
    },
    name(n, place) {
      if (place.role === 'write' && ofModule(n.name, place)) changing.add(n.name);
    },
  });
  return changing;
}

/**
 * Whether these statements or this expression read a name exactly once, whatever happens: not in a branch, not in a function
 * that may run more than once or later. Only there can the code of its value stand in its place and still run once.
 */
export function readOnce(name: string, code: readonly t.Node[]): boolean {
  let reads = 0;
  let apart = 0;
  const isApart = (n: t.Node, place: Place): boolean => {
    const { parent: p, key } = place;
    if (t.isFunction(n)) return !(t.isCallExpression(p) && key === 'callee');
    return (
      (t.isConditionalExpression(p) && key !== 'test') ||
      (t.isLogicalExpression(p) && key === 'right') ||
      (t.isIfStatement(p) && key !== 'test') ||
      (t.isAssignmentPattern(p) && key === 'right') ||
      (t.isLoop(p) && key === 'body') ||
      t.isSwitchCase(n) ||
      t.isTryStatement(n)
    );
  };
  for (const [i, piece] of code.entries()) {
    walkCode(piece, {
      enter: (n, place) => void (isApart(n, place) && apart++),
      leave: (n, place) => void (isApart(n, place) && apart--),
      name(n, place) {
        if (n.name !== name || place.role === 'declare' || inScope(place.scope, name)) return;
        reads += apart || place.role === 'write' ? 2 : 1;
      },
    });
    // what stands below a branch that returns is not always reached
    if (i < code.length - 1 && !t.isVariableDeclaration(piece) && !t.isFunctionDeclaration(piece) && hasReturn(piece)) apart++;
  }
  return reads === 1;
}
