import * as t from '@babel/types';
import { ASKS, FUNCTIONS, isHarmless } from '../../../form/known-calls.js';
import { asWrite } from '../../../form/names.js';
import { unwrap } from '../../../form/scope.js';
import type { FormComponent, FormHook } from '../../../form/types.js';
import { walkComponent, walkHook, type CodeVisitor } from '../../../form/walk.js';
import { methodOf } from './held.js';

/** What stands in one place of a value written as data: every literal it can be. */
type Shapes = readonly t.Expression[];

/** Methods of a list that give the list's own parts, and those that give a plain answer. */
const GIVES_PARTS = new Set('filter slice toSorted toReversed flat concat'.split(' '));
const GIVES_ONE = new Set('find findLast at'.split(' '));
const ANSWERS = new Set('some every includes indexOf lastIndexOf findIndex findLastIndex join forEach map toString'.split(' '));

/**
 * Whether a list or object made in setup is only ever read. Such a one can be shared by every instance of the component. Any
 * other belongs to one instance: code changes it, or gets hold of it, or of an object inside it, where nobody can see what it
 * does with it. It is followed under the names it is given on the way: a constant, the item of a loop, a callback's parameter.
 */
export class OnlyRead {
  private readonly parents = new Map<t.Node, t.Node>();
  private readonly reads = new Map<string, t.Node[]>();
  /** code that stands on its own in the form: what happens to its value */
  private readonly ends = new Map<t.Node, 'shown' | t.LVal>();
  private readonly lists = new Map<t.Node, t.LVal | null>();

  constructor(of: FormComponent | FormHook) {
    const shown = (e: t.Node | true | null | undefined): void => void (e && e !== true && this.ends.set(e, 'shown'));
    for (const s of of.steps) {
      if (s.kind === 'derived') this.ends.set(s.value, t.identifier(s.name));
      if (s.kind === 'taken') this.ends.set(s.value, s.pattern);
      if ('deps' in s && Array.isArray(s.deps)) s.deps.forEach(shown);
    }
    const visitor: CodeVisitor = {
      enter: (n, place) => void (place.parent && this.parents.set(n, place.parent)),
      name: (n, place) => void (place.role !== 'declare' && this.reads.set(n.name, [...(this.reads.get(n.name) ?? []), n])),
      node: (n) => {
        if (n.kind === 'element') {
          n.attrs.forEach((a) => shown(a.value));
          n.motion?.props.forEach((p) => shown(p.value));
        } else if (n.kind === 'value') shown(n.expr);
        else if (n.kind === 'when') n.branches.forEach((b) => shown(b.test));
        else if (n.kind === 'keyed') shown(n.key);
        else if (n.kind === 'html') shown(n.value);
        else if (n.kind === 'each') {
          shown(n.key);
          this.lists.set(n.list, n.item);
        }
      },
    };
    if ('view' in of) walkComponent(of, visitor);
    else walkHook(of, visitor);
  }

  isOnlyRead(name: string, value: t.Expression): boolean {
    const seen = new Map<string, Shapes>();
    /** every use of a name that stands for one of these */
    const named = (target: t.Node, shapes: Shapes): boolean => {
      if (shapes.every(isPlain)) return true;
      if (t.isAssignmentPattern(target)) return named(target.left, shapes);
      if (t.isObjectPattern(target)) return target.properties.every((p) => t.isObjectProperty(p) && named(p.value, inside(shapes, keyOf(p))));
      if (t.isArrayPattern(target)) return target.elements.every((x) => !x || (!t.isRestElement(x) && named(x, inside(shapes, null))));
      if (!t.isIdentifier(target)) return false;
      const before = seen.get(target.name);
      if (before) return shapes.every((s) => before.includes(s));
      seen.set(target.name, shapes);
      return (this.reads.get(target.name) ?? []).every((n) => used(n, shapes));
    };
    /** what is done with a value where it stands */
    const used = (node: t.Node, shapes: Shapes): boolean => {
      if (shapes.every(isPlain)) return true;
      const up = this.parents.get(node);
      if (!up) {
        const list = this.lists.get(node);
        if (list !== undefined) return list === null || named(list, inside(shapes, null));
        const end = this.ends.get(node);
        return end === 'shown' || (end !== undefined && named(end, shapes));
      }
      if (unwrap(up) !== up) return used(up, shapes);
      const parts = inside(shapes, null);
      switch (up.type) {
        case 'MemberExpression':
        case 'OptionalMemberExpression': {
          if (up.object !== node) return true;
          const over = this.parents.get(up);
          if ((t.isCallExpression(over) || t.isOptionalCallExpression(over)) && over.callee === up) return called(over, methodOf(up), shapes);
          if ((t.isAssignmentExpression(over) && over.left === up) || t.isUpdateExpression(over) || t.isUnaryExpression(over, { operator: 'delete' })) return false;
          return used(up, inside(shapes, up.computed ? null : (up.property as t.Identifier).name));
        }
        case 'CallExpression':
        case 'OptionalCallExpression':
        case 'NewExpression': {
          if (up.callee === node || asWrite(up)) return false;
          const callee = unwrap(up.callee);
          if (t.isIdentifier(callee)) return FUNCTIONS.has(callee.name) || callee.name.startsWith('$') || (/^(Set|Map)$/.test(callee.name) && parts.every(isPlain));
          if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.object)) return false;
          const asked = `${callee.object.name}.${methodOf(callee)}`;
          return /^(JSON\.stringify|Object\.keys|Array\.isArray|Math\.\w+|console\.\w+)$/.test(asked) || (/^(Object\.(values|entries)|Array\.from)$/.test(asked) && parts.every(isPlain));
        }
        case 'VariableDeclarator':
          return named(up.id, shapes);
        case 'ForOfStatement':
          return up.right === node && t.isVariableDeclaration(up.left) && named(up.left.declarations[0]!.id, parts);
        case 'SpreadElement':
        case 'ForInStatement':
          return parts.every(isPlain);
        case 'LogicalExpression':
          return used(up, shapes);
        case 'ConditionalExpression':
          return up.test === node || used(up, shapes);
        case 'UnaryExpression':
        case 'BinaryExpression':
        case 'TemplateLiteral':
        case 'IfStatement':
        case 'WhileStatement':
        case 'SwitchStatement':
        case 'ExpressionStatement':
          return true;
        default:
          return false;
      }
    };
    /** a method asked of a list or object */
    const called = (call: t.CallExpression | t.OptionalCallExpression, method: string | null, shapes: Shapes): boolean => {
      const parts = inside(shapes, null);
      if (!method || (!GIVES_PARTS.has(method) && !GIVES_ONE.has(method) && !ANSWERS.has(method) && !(ASKS.has(method) && parts.every(isPlain) && isHarmless(call.callee)))) return false;
      for (const a of call.arguments) {
        if (!t.isArrowFunctionExpression(a) && !t.isFunctionExpression(a)) {
          if (t.isIdentifier(a) && /^(filter|some|every|find\w*|forEach|map|toSorted)$/.test(method)) return false;
          continue;
        }
        const [item, second, whole] = a.params;
        if (item && !named(item, parts)) return false;
        if (second && method === 'toSorted' && !named(second, parts)) return false;
        if (whole && !named(whole, shapes)) return false;
      }
      if (GIVES_ONE.has(method)) return used(call, parts);
      return !GIVES_PARTS.has(method) || used(call, [t.arrayExpression([...parts])]);
    };
    return named(t.identifier(name), [value]);
  }
}

/** Text, a number, true or false, nothing: there is only one of each, so nobody can change it. */
function isPlain(value: t.Expression): boolean {
  const v = unwrap(value);
  return (t.isLiteral(v) && !t.isRegExpLiteral(v)) || t.isUnaryExpression(v) || t.isBinaryExpression(v) || t.isIdentifier(v, { name: 'undefined' });
}

/** What a member of these can be; null for an item, or a name only known when the code runs. */
function inside(shapes: Shapes, key: string | null): Shapes {
  return shapes.flatMap((s): t.Expression[] => {
    const v = unwrap(s);
    if (t.isArrayExpression(v)) return key === null ? v.elements.map((x) => (t.isExpression(x) ? x : UNKNOWN)) : key === 'length' ? [] : [UNKNOWN];
    if (!t.isObjectExpression(v)) return isPlain(v) ? [] : [UNKNOWN];
    return v.properties.flatMap((p) => {
      if (!t.isObjectProperty(p) || !t.isExpression(p.value)) return [UNKNOWN];
      const name = keyOf(p);
      return key === null || name === null || name === key ? [p.value] : [];
    });
  });
}

/** Stands for a value that is written nowhere: it may be an object. */
const UNKNOWN = t.objectExpression([]);

function keyOf(p: t.ObjectProperty): string | null {
  if (p.computed) return null;
  return t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
}
