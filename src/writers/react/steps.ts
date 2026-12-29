import * as t from '@babel/types';
import { asWrite } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormComponent, FormHook, FormStep } from '../../form/types.js';
import { walkComponent, walkHook } from '../../form/walk.js';
import { id, toReact, valueOrCalled } from './code.js';
import { heldElement } from './ref-types.js';
import type { Writing } from './writing.js';

type Step<K extends FormStep['kind']> = Extract<FormStep, { kind: K }>;

/** One step of the setup as the hook call, constant or function React has for it. */
export function stepCode(s: Exclude<FormStep, { kind: 'provide' }>, w: Writing): t.Statement[] {
  const hook = (name: string, args: t.Expression[], type?: t.TSType | null): t.CallExpression => {
    const call = t.callExpression(id(w.file.react(name)), args);
    if (type) call.typeParameters = t.tsTypeParameterInstantiation([copy(type)]);
    return call;
  };
  switch (s.kind) {
    case 'cell':
      return [constant(t.arrayPattern([id(w.local(s.name)), ...(w.written.has(s.name) ? [id(w.setter(s.name))] : [])]), hook('useState', firstValue(s, w), s.type))];
    case 'reducer':
      return [constant(t.arrayPattern([id(w.local(s.name)), id(w.local(s.dispatch))]), hook('useReducer', [toReact(s.reduce, w), ...firstState(s.init, w)]))];
    case 'derived': {
      const value = toReact(s.value, w);
      if (!s.memo) return [constant(typed(w.local(s.name), s.type), value)];
      return [constant(id(w.local(s.name)), hook('useMemo', [given(value), ...follows(s.deps, w)], s.type))];
    }
    case 'taken':
      return [constant(toReact(s.pattern, w) as t.LVal, toReact(s.value, w))];
    case 'element':
      return [constant(id(w.local(s.name)), hook('useRef', [t.nullLiteral()], s.type ?? heldElement(s.name, w))), ...sharedRef(s.name, w, hook)];
    case 'box':
      return [constant(id(w.local(s.name)), hook('useRef', s.init ? [toReact(s.init, w)] : w.file.unit.source === 'react' ? [] : [id('undefined')], s.type)), ...sharedRef(s.name, w, hook)];
    case 'function':
      return [functionCode(s, w, hook)];
    case 'effect':
      return effect(s, w, hook);
    case 'id':
      return [constant(id(w.local(s.name)), hook('useId', []))];
    case 'context':
      return [constant(id(w.local(s.name)), hook('useContext', [memberOf(s.context)]))];
    case 'hook': {
      const call = toReact(s.call, w);
      return [s.pattern ? constant(toReact(s.pattern, w) as t.LVal, call) : t.expressionStatement(call)];
    }
    case 'expose':
      return [t.expressionStatement(hook('useImperativeHandle', [id(w.local('ref')), t.arrowFunctionExpression([], toReact(s.members, w)), ...follows(s.deps, w)]))];
    case 'run':
      return once(s, w, hook);
  }
}

/** A component that has a ref of its own on the element a parent's ref reaches gives the parent what its own holds. */
function sharedRef(name: string, w: Writing, hook: Hook): t.Statement[] {
  if (!('forwards' in w.of) || w.of.forwards !== name) return [];
  const own = t.tsNonNullExpression(t.memberExpression(id(w.local(name)), id('current')));
  return [t.expressionStatement(hook('useImperativeHandle', [id('ref'), t.arrowFunctionExpression([], own)]))];
}

export function constant(target: t.LVal, value: t.Expression): t.VariableDeclaration {
  return t.variableDeclaration('const', [t.variableDeclarator(target, value)]);
}

function typed(name: string, type: t.TSType | null): t.Identifier {
  const target = id(name);
  if (type) target.typeAnnotation = t.tsTypeAnnotation(copy(type));
  return target;
}

/** `Theme`, `ui.Theme` */
export function memberOf(path: string): t.Expression {
  const [root = '', ...rest] = path.split('.');
  return rest.reduce<t.Expression>((object, name) => t.memberExpression(object, id(name)), id(root));
}

/** A value as the function React calls for it: the function itself where the value is one called with nothing. */
function given(value: t.Expression): t.Expression {
  if (t.isCallExpression(value) && value.arguments.length === 0) {
    const callee = unwrap(value.callee as t.Expression);
    if ((t.isArrowFunctionExpression(callee) || t.isFunctionExpression(callee)) && !callee.async) return callee;
  }
  return t.arrowFunctionExpression([], value);
}

/** React runs a function it is given as the first state, so a state that is a function is given by one. */
function firstValue(s: Step<'cell'>, w: Writing): t.Expression[] {
  if (!s.init) return [];
  const either = s.lazy ? valueOrCalled(s.init, []) : null;
  if (either) return [toReact(either, w)];
  const value = toReact(s.init, w);
  if (s.lazy) return [given(value)];
  const kinds = w.kinds.of(s.init);
  const init = unwrap(s.init);
  return [kinds?.has('function') || (t.isIdentifier(init) && w.names.get(init.name) === 'function') ? t.arrowFunctionExpression([], value) : value];
}

/** `make(size)` is given apart (`useReducer(reduce, size, make)`), so React makes the first state once. */
function firstState(init: t.Expression, w: Writing): t.Expression[] {
  if (t.isCallExpression(init) && init.arguments.length === 1 && t.isExpression(init.arguments[0])) return [toReact(init.arguments[0], w), toReact(init.callee as t.Expression, w)];
  return [toReact(init, w)];
}

function follows(deps: t.Expression[] | 'mount' | 'every' | undefined, w: Writing): t.Expression[] {
  if (deps === undefined || deps === 'every') return [];
  return [t.arrayExpression(deps === 'mount' ? [] : deps.map((d) => toReact(d, w)))];
}

type Hook = (name: string, args: t.Expression[], type?: t.TSType | null) => t.CallExpression;

function functionCode(s: Step<'function'>, w: Writing, hook: Hook): t.Statement {
  const fn = toReact(s.node, w);
  const name = id(w.local(s.name));
  if (s.deps) return constant(name, hook('useCallback', [fn, ...follows(s.deps, w)]));
  if (t.isArrowFunctionExpression(fn) || fn.id) return constant(name, fn);
  const declared = t.functionDeclaration(name, fn.params as t.FunctionDeclaration['params'], fn.body, fn.generator, fn.async);
  declared.returnType = fn.returnType;
  declared.typeParameters = fn.typeParameters;
  return declared;
}

function effect(s: Step<'effect'>, w: Writing, hook: Hook): t.Statement[] {
  const body = toReact(s.body, w);
  if (s.when === 'render') {
    const alone = body.body.length === 1 && !t.isDeclaration(body.body[0]) ? body.body[0]! : body;
    return [alone];
  }
  if (s.when === 'before-update' || s.deps === 'tracked') {
    w.file.refuse('react-effect-moment', 'This effect follows its own reads or runs before the page is written, which no hook of React does.', s.at);
    return [];
  }
  const [only] = body.body;
  const run = t.arrowFunctionExpression([], body.body.length === 1 && t.isReturnStatement(only) && only.argument ? only.argument : body);
  return [t.expressionStatement(hook(s.when === 'after-paint' ? 'useEffect' : 'useLayoutEffect', [run, ...follows(s.deps, w)]))];
}

/** Setup code that runs once: React runs a component's body on every render, so a ref remembers that it has. */
function once(s: Step<'run'>, w: Writing, hook: Hook): t.Statement[] {
  const started = w.fresh('started');
  const flag = (): t.MemberExpression => t.memberExpression(id(started), id('current'));
  return [
    constant(id(started), hook('useRef', [t.booleanLiteral(false)])),
    t.ifStatement(t.unaryExpression('!', flag()), t.blockStatement([t.expressionStatement(t.assignmentExpression('=', flag(), t.booleanLiteral(true))), ...s.statements.map((x) => toReact(x, w))])),
  ];
}

/** The cells that code of a component writes. */
export function writtenCells(of: FormComponent | FormHook): Set<string> {
  const cells = new Set<string>();
  const visitor = {
    enter(n: t.Node): void {
      const write = asWrite(n);
      if (write) cells.add(write.cell);
    },
  };
  if ('view' in of) walkComponent(of, visitor);
  else walkHook(of, visitor);
  return cells;
}
