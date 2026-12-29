import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import type { FileView, SourceElement } from '../../elements/file.js';
import { ownerOf } from '../write/asking.js';

/**
 * Where markup is shown that is not written in its place: held by a name (`const rows = items.map(…)`), made by a
 * function of the file (`{row('One')}`), pushed onto a list, or given to a component in an attribute.
 */
export interface Places {
  /** the elements it stands in, or is handed to */
  at: ReadonlySet<SourceElement>;
  /** a component returns it, so that it stands wherever the component is used */
  root: boolean;
  /** the attributes it is handed over in; null among them for children */
  through: ReadonlySet<string | null>;
  /** it goes somewhere that cannot be followed */
  unseen: boolean;
}

/** Calls on a list that give a list with the same things in it. */
const SAME = /^(?:filter|slice|concat|reverse|toReversed|sort|toSorted|flat|splice|toSpliced|at|pop|shift|find|findLast)$/;
/** Calls that fill a list, or ask something of it. */
const ASKED = /^(?:push|unshift|some|every|includes|indexOf|findIndex)$/;
/** Calls that give what the function handed to them makes. */
const MADE = /^(?:map|flatMap|from|useMemo|useCallback)$/;

class Climb {
  readonly at = new Set<SourceElement>();
  readonly through = new Set<string | null>();
  root = false;
  unseen = false;
  private readonly followed = new Set<Binding>();

  constructor(private readonly view: FileView) {}

  from(start: NodePath): void {
    let at = start;
    for (;;) {
      const { parentPath: up } = at;
      if (!up) return this.lose();
      if (up.isJSXElement()) return this.add(up);
      if (up.isJSXAttribute()) {
        const owner = up.parentPath.parentPath;
        // what an event makes is shown by whoever the event tells
        if (t.isJSXIdentifier(up.node.name) && /^on[A-Z]/.test(up.node.name.name)) return this.lose();
        return owner?.isJSXElement() ? this.add(owner, t.isJSXIdentifier(up.node.name) ? up.node.name.name : null) : this.lose();
      }
      if (up.isVariableDeclarator()) return at.key === 'init' && t.isLVal(up.node.id) ? this.taken(up.node.id, up.scope) : this.lose();
      if (up.isAssignmentExpression()) {
        const { left } = up.node;
        const held = t.isMemberExpression(left) ? left.object : left;
        return at.key === 'right' && t.isIdentifier(held) ? this.follow(held.name, up.scope) : this.lose();
      }
      if (up.isReturnStatement() || (up.isFunction() && at.key === 'body')) {
        const fn = up.isReturnStatement() ? up.getFunctionParent() : (up as NodePath<t.Function>);
        if (!fn) return this.lose();
        if (ownerOf(at) === fn.node) return void (this.root = true);
        const member = memberOf(fn);
        if (member) return this.followMember(member.name, member.of);
        if (fn.isFunctionDeclaration()) return fn.node.id ? this.follow(fn.node.id.name, fn.parentPath.scope) : this.lose();
        if (!fn.isFunctionExpression() && !fn.isArrowFunctionExpression()) return this.lose();
        at = fn;
        continue;
      }
      if (up.isCallExpression() || up.isOptionalCallExpression()) {
        const { callee } = up.node;
        const method = t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property) ? callee.property.name : t.isIdentifier(callee) ? callee.name : null;
        if (at.key === 'callee') {
          if ((at.isMemberExpression() || at.isOptionalMemberExpression()) && !isOfThis(at.node)) {
            if (method && SAME.test(method)) {
              at = up;
              continue;
            }
            if (method && ASKED.test(method)) return;
            return this.each(up as NodePath<t.CallExpression>, method);
          }
          at = up;
          continue;
        }
        // what an effect or a memo depends on: it is compared there, and shown nowhere
        if (at.isArrayExpression() && at.key !== 0 && method && /^use[A-Z]/.test(method)) return;
        const isList = method === 'push' || method === 'unshift';
        if (isList && t.isMemberExpression(callee) && t.isIdentifier(callee.object)) return this.follow(callee.object.name, up.scope);
        if (!method || !(at.isFunction() || at.isIdentifier() || isOfThis(at.node) ? MADE.test(method) : /^(?:concat|cloneElement)$/.test(method))) return this.lose();
        at = up;
        continue;
      }
      if (up.isMemberExpression() || up.isOptionalMemberExpression()) {
        // `rows[i] = <p/>`: the list is what is shown
        if (up.key === 'left' && up.parentPath.isAssignmentExpression()) return;
        // the key of another list, or how long the list is, shows nothing of it
        if (at.key !== 'object' || t.isIdentifier(up.node.property, { name: 'length' })) return;
        at = up;
        continue;
      }
      if (up.isObjectProperty()) {
        if (at.key !== 'value') return;
      } else if (up.isConditionalExpression()) {
        if (at.key === 'test') return;
      } else if (up.isLogicalExpression()) {
        if (at.key === 'left' && up.node.operator === '&&') return;
      } else if (up.isUnaryExpression() || up.isBinaryExpression() || up.isIfStatement() || up.isExpressionStatement()) return;
      else if (!isPassedOn(up)) return this.lose();
      at = up;
    }
  }

  /** `cells.map((cell) => <td>{cell}</td>)`: each thing in the list is where the function shows what it is given. */
  private each(call: NodePath<t.CallExpression>, method: string | null): void {
    const fn = call.get('arguments')[0];
    const [item] = fn?.isArrowFunctionExpression() || fn?.isFunctionExpression() ? fn.node.params : [];
    if (fn && item && method && /^(?:map|flatMap|forEach)$/.test(method)) this.taken(item, fn.scope);
    else this.lose();
  }

  /** A name that takes it, or a pattern that takes it apart: any of its names can hold it then. */
  private taken(pattern: t.Node, scope: Scope): void {
    for (const name of Object.keys(t.getBindingIdentifiers(pattern))) this.follow(name, scope);
  }

  private follow(name: string, scope: Scope): void {
    const binding = scope.getBinding(name);
    if (!binding) return this.lose();
    if (this.followed.has(binding)) return;
    this.followed.add(binding);
    // another file can show it anywhere
    if (binding.scope === this.view.program.scope && binding.path.findParent((p) => p.isExportDeclaration())) this.lose();
    for (const reference of binding.referencePaths) this.from(reference);
  }

  /** What a method of a class makes is shown wherever the class asks for it: `{this.renderRow(one)}`. */
  private followMember(name: string, of: NodePath<t.Class>): void {
    if (this.members.has(name)) return;
    this.members.add(name);
    of.traverse({
      'MemberExpression|OptionalMemberExpression': (path: NodePath) => {
        if (isOfThis(path.node) && t.isIdentifier((path.node as t.MemberExpression).property, { name })) this.from(path);
      },
    });
  }

  private readonly members = new Set<string>();

  private add(path: NodePath<t.JSXElement>, through: string | null = null): void {
    this.through.add(through);
    const element = this.view.element(path.node);
    if (element) this.at.add(element);
    else this.unseen = true;
  }

  private lose(): void {
    this.unseen = true;
  }
}

/** `this.renderRow`. */
const isOfThis = (node: t.Node): boolean => (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && t.isThisExpression(node.object) && !node.computed && t.isIdentifier(node.property);

/** The class a function is a member of, as a method or as an arrow function it holds. */
function memberOf(fn: NodePath<t.Function>): { name: string; of: NodePath<t.Class> } | null {
  const member = fn.isClassMethod() ? fn : fn.parentPath?.isClassProperty() && fn.key === 'value' ? fn.parentPath : null;
  const of = member?.parentPath?.parentPath;
  return member && !member.node.computed && t.isIdentifier(member.node.key) && of?.isClass() ? { name: member.node.key.name, of } : null;
}

/** Whether what holds a value gives it on as it is. */
const isPassedOn = (path: NodePath): boolean =>
  path.isJSXExpressionContainer() || path.isJSXFragment() || path.isJSXSpreadChild() || path.isArrayExpression() || path.isSpreadElement() || path.isObjectExpression() || path.isParenthesizedExpression() ||
  path.isTSAsExpression() || path.isTSNonNullExpression() || path.isTSSatisfiesExpression();

export function placesOf(view: FileView, path: NodePath): Places {
  const climb = new Climb(view);
  climb.from(path);
  return climb;
}

/** The names an expression reads that are not its own. */
export function namesRead(code: t.Node): Set<string> {
  const names = new Set<string>();
  const visit = (node: t.Node, parent: t.Node | null): void => {
    if (t.isFunction(node) && node !== code) {
      const own = new Set(node.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p))));
      for (const name of namesRead(node.body)) if (!own.has(name)) names.add(name);
      return;
    }
    if (t.isIdentifier(node) && (!parent || t.isReferenced(node, parent))) names.add(node.name);
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const one of Array.isArray(child) ? child : [child]) if (t.isNode(one)) visit(one, node);
    }
  };
  visit(code, null);
  return names;
}

/** Whether code of one place means the same in another: every name is the same thing there, and has its value by then. */
export function meansTheSame(code: t.Node, scope: Scope, there: NodePath): boolean {
  return [...namesRead(code)].every((name) => {
    const binding = scope.getBinding(name);
    if (there.scope.getBinding(name) !== binding) return false;
    if (!binding || !/^(?:const|let)$/.test(binding.kind)) return true;
    return (binding.path.node.start ?? 0) < (there.node.start ?? 0) || runsLater(there, binding.scope);
  });
}

/** Whether a place is in a function with a name of its own, which is called once everything in the scope around it is there. */
function runsLater(there: NodePath, scope: Scope): boolean {
  for (let fn = there.getFunctionParent(); fn && fn !== scope.getFunctionParent()?.path; fn = fn.getFunctionParent()) if (fn.isFunctionDeclaration() || fn.parentPath.isVariableDeclarator() || fn.parentPath.isObjectProperty()) return true;
  return false;
}
