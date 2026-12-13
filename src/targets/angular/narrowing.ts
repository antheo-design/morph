import { transform } from '../../ir/rewrite.js';
import * as t from '@babel/types';
import { childNodes, replaceChildren } from './walk.js';


/**
 * In a hook's code, a value read through a call (a signal, or a parameter passed live as a getter: `imageUrls()`) is
 * read once per function into a local (`const imageUrlsValue = imageUrls();`) when the function reads it more than
 * once: React read the value once, and TypeScript narrows a local but not a repeated call (`imageUrls() &&
 * imageUrls().length`).
 */
export function snapshotCalls(node: t.Node, callables: ReadonlySet<string>): void {
  if (!callables.size) return;
  const visit = (n: t.Node): void => {
    if (t.isFunction(n)) {
      snapshotFunction(n, callables);
      return;
    }
    for (const c of childNodes(n)) visit(c.node);
  };
  visit(node);
}

/**
 * An effect's body (the function its `untracked(…)` runs). A value its own code tests (`if (!el) return`) is one
 * snapshot there, the functions it makes included (`const measure = () => el.offsetWidth`): React's effect closes over
 * the value of the render it ran after, which the test narrowed, and the effect runs again (its cleanup first) when it
 * changes. Any other read in those functions stays a read at their own time (a latest-value ref read through
 * `live.current` reads the argument as it is then).
 */
function effectBody(n: t.Node): t.Function | null {
  return t.isCallExpression(n) && t.isIdentifier(n.callee, { name: 'untracked' }) && t.isFunction(n.arguments[0]) ? n.arguments[0] : null;
}

const callOf = (n: t.Node, callables: ReadonlySet<string>): string | null => (t.isCallExpression(n) && !n.arguments.length && t.isIdentifier(n.callee) && callables.has(n.callee.name) ? n.callee.name : null);

/** The values an effect body's own `if` tests read through a call, by name: `!x()`, `x() == null`, in `||` / `&&` chains. */
function testedReads(fn: t.Function, callables: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const visit = (e: t.Node): void => {
    const x = t.isParenthesizedExpression(e) ? e.expression : e;
    if (t.isLogicalExpression(x)) {
      visit(x.left);
      visit(x.right);
      return;
    }
    if (t.isUnaryExpression(x, { operator: '!' })) {
      const name = callOf(x.argument, callables);
      if (name) out.add(name);
      return;
    }
    if (t.isBinaryExpression(x) && /^[!=]==?$/.test(x.operator)) {
      const empty = (s: t.Node): boolean => t.isNullLiteral(s) || t.isIdentifier(s, { name: 'undefined' });
      const name = empty(x.right) ? callOf(x.left, callables) : empty(x.left) ? callOf(x.right, callables) : null;
      if (name) out.add(name);
    }
  };
  if (t.isBlockStatement(fn.body)) for (const s of fn.body.body) if (t.isIfStatement(s)) visit(s.test);
  return out;
}

function snapshotFunction(fn: t.Function, callables: ReadonlySet<string>, effect = false): void {
  // only the function's own reads: a nested function reads at its own time, but for the values an effect body tests
  // (see effectBody), which the functions it makes read from its snapshot too
  const tested = effect ? testedReads(fn, callables) : new Set<string>();
  const counts = new Map<string, number>();
  const nestedFns: t.Function[] = [];
  const own = (n: t.Node, f: (x: t.Node, nested: boolean) => void, nested: boolean): void => {
    f(n, nested);
    for (const { node: c } of childNodes(n)) {
      const body = nested ? null : effectBody(c);
      if (body) {
        snapshotFunction(body, callables, true);
        own((c as t.CallExpression).callee, f, nested);
      } else if (t.isFunction(c)) {
        if (!tested.size) snapshotFunction(c, callables);
        else {
          if (!nested) nestedFns.push(c);
          own(c, f, true);
        }
      } else own(c, f, nested);
    }
  };
  own(
    fn.body,
    (n, nested) => {
      const name = callOf(n, callables);
      if (name && (!nested || tested.has(name))) counts.set(name, (counts.get(name) ?? 0) + 1);
    },
    false,
  );
  const taken = new Set<string>();
  t.traverseFast(fn, (n) => {
    if (t.isIdentifier(n)) taken.add(n.name);
  });
  const locals = new Map<string, string>();
  for (const [name, count] of counts) {
    if (count < 2) continue;
    let local = `${name}Value`;
    for (let i = 2; taken.has(local); i++) local = `${name}Value${i}`;
    taken.add(local);
    locals.set(name, local);
  }
  // nested functions keep their calls (they read at their own time), but of a value an effect body tests
  const replace = (nested: boolean) => (n: t.Node): t.Node => {
    const name = callOf(n, callables);
    if (name && locals.has(name) && (!nested || tested.has(name))) return t.identifier(locals.get(name) as string);
    if (t.isFunction(n)) {
      if (tested.size) replaceChildren(n, replace(true));
      return n;
    }
    replaceChildren(n, replace(nested));
    return n;
  };
  if (locals.size) {
    const reads = [...locals].map(([name, local]) => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(local), t.callExpression(t.identifier(name), []))]));
    if (t.isBlockStatement(fn.body)) {
      fn.body.body = fn.body.body.map((s) => replace(false)(s) as t.Statement);
      fn.body.body.unshift(...reads);
    } else fn.body = t.blockStatement([...reads, t.returnStatement(replace(false)(fn.body) as t.Expression)]);
  }
  // the functions it makes snapshot their own other reads, as any function does
  for (const nested of nestedFns) snapshotFunction(nested, callables);
}

/**
 * A `function` written inside class code (`function onKeyDown(event) { … this.shortcut() … }`) has its own `this`:
 * once the component's bindings read through `this`, it becomes an arrow function, declared where the function was
 * hoisted to (the top of its block), so every call still finds it.
 */
export function arrowFunctionsReadingThis(node: t.Node): ThisConflict[] {
  const readsThis = (fn: t.Function): boolean => {
    let found = false;
    const visit = (n: t.Node): void => {
      if (found) return;
      if (t.isThisExpression(n)) found = true;
      // a nested function has its own `this` (an arrow does not)
      if (t.isFunction(n) && !t.isArrowFunctionExpression(n)) return;
      for (const c of childNodes(n)) visit(c.node);
    };
    visit(fn.body);
    let usesArguments = false;
    t.traverseFast(fn.body, (n) => {
      if (t.isIdentifier(n, { name: 'arguments' })) usesArguments = true;
    });
    return found && !usesArguments && !fn.generator;
  };
  t.traverseFast(node, (n) => {
    if (!t.isBlockStatement(n)) return;
    const hoisted: t.Statement[] = [];
    n.body = n.body.filter((st) => {
      if (!t.isFunctionDeclaration(st) || !st.id || !readsThis(st)) return true;
      const arrow = t.arrowFunctionExpression(st.params, st.body, st.async);
      arrow.returnType = st.returnType ?? null;
      hoisted.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(st.id.name), arrow)]));
      return false;
    });
    n.body.unshift(...hoisted);
  });
  // a method of an object literal (`animate(v, to, { onComplete() { … this.hasPlayed = true … } })`): its `this` is
  // the object. A `this` the emitter wrote for a component member (built with no source location) means the component: when every `this` of the method is such a one, the method becomes an arrow property. A `this` that was
  // in the React source means the object, and the method stays. One that has both cannot be written: it is reported.
  const both: ThisConflict[] = [];
  transform(node, (n) => {
    if (!t.isObjectExpression(n)) return null;
    n.properties = n.properties.map((p) => {
      if (t.isSpreadElement(p) || p.computed) return p;
      const fn = t.isObjectMethod(p) ? (p.kind === 'method' ? p : null) : t.isFunctionExpression(p.value) ? p.value : null;
      if (!fn || !readsThis(fn)) return p;
      let emitted = 0;
      let source = 0;
      const visit = (x: t.Node): void => {
        if (t.isThisExpression(x)) {
          // the emitter builds its `this` (`this.played`) with no location; one parsed from the source keeps its own
          if (x.loc) source++;
          else emitted++;
          return;
        }
        // a nested function has its own `this` (an arrow does not)
        if (t.isFunction(x) && !t.isArrowFunctionExpression(x)) return;
        for (const c of childNodes(x)) visit(c.node);
      };
      visit(fn.body);
      if (!emitted) return p;
      if (source) {
        both.push({ method: t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : 'method', line: fn.loc?.start.line ?? null });
        return p;
      }
      const arrow = t.arrowFunctionExpression(fn.params, fn.body, fn.async);
      arrow.returnType = fn.returnType ?? null;
      return t.objectProperty(p.key, arrow);
    });
    return null;
  });
  return both;
}

/** An object-literal method whose `this` means both its own object (in the React source) and the component. */
export interface ThisConflict {
  method: string;
  line: number | null;
}

/** Event members React's types promise and the DOM's leave nullable: a browser always fills them for these events. */
const PROMISED: Record<string, string> = { DragEvent: 'dataTransfer', ClipboardEvent: 'clipboardData' };

/**
 * React's `DragEvent` has a `dataTransfer` (and `ClipboardEvent` a `clipboardData`) that is never null; the DOM types
 * say it may be. A handler parameter of that event reads it as React's type promised (`event.dataTransfer!.files`).
 */
export function promisedEventMembers(node: t.Node): void {
  t.traverseFast(node, (fn) => {
    if (!t.isFunction(fn)) return;
    for (const p of fn.params) {
      const type = t.isIdentifier(p) && p.typeAnnotation && t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null;
      const eventName = type && t.isTSTypeReference(type) && t.isIdentifier(type.typeName) && /Event$/.test(type.typeName.name) ? type.typeName.name : null;
      if (!eventName || !t.isIdentifier(p)) continue;
      // React's event has a target and a current target, an element: the DOM's may say null. Read through, or passed
      // on, they are what React's type promised (code that compiled against React's types read them so)
      const param = p.name;
      const targetOf = (n: t.Node, name: string): boolean => t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object, { name: param }) && t.isIdentifier(n.property, { name });
      transform(fn.body, (n, parent) => {
        if (!targetOf(n, 'currentTarget') && !targetOf(n, 'target')) return null;
        if (parent && t.isTSAsExpression(parent)) return null;
        const passed = !!parent && (t.isCallExpression(parent) || t.isNewExpression(parent)) && parent.arguments.includes(n as t.Expression);
        const through = !!parent && t.isMemberExpression(parent) && parent.object === n;
        if (!passed && !through) return null;
        const current = targetOf(n, 'currentTarget');
        return current ? t.tsAsExpression(n as t.Expression, t.tsTypeReference(t.identifier('Element'))) : t.tsNonNullExpression(n as t.Expression);
      });
      const named = PROMISED[eventName];
      if (!named) continue;
      t.traverseFast(fn.body, (n) => {
        if (!t.isMemberExpression(n) || n.computed) return;
        const obj = n.object;
        if (t.isMemberExpression(obj) && !obj.computed && t.isIdentifier(obj.object, { name: param }) && t.isIdentifier(obj.property, { name: named })) n.object = t.tsNonNullExpression(obj);
      });
    }
  });
}
