import * as t from '@babel/types';
import { asNeutral, neutral } from '../../../form/calls.js';
import { unwrap } from '../../../form/scope.js';
import type { FormComponent, FormStep } from '../../../form/types.js';
import { walkComponent } from '../../../form/walk.js';
import { reactAttribute, reactEvent } from '../react-names.js';
import { attrsOf, type Root } from './attributes.js';
import { fieldType } from './events.js';
import type { Helpers } from './helpers.js';

type Derived = Extract<FormStep, { kind: 'derived' }>;

/**
 * Objects of attributes (`{...more}`), by the names React has: `onKeydown` there is nothing React listens to. Where every object
 * that can be given is written in the component and serves nothing else, its keys are written anew. What comes from
 * elsewhere is looked at when it is given, by a function of the file.
 */
export function objects(c: FormComponent, helpers: Helpers): void {
  const known = new Known(c);
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'element' && n.kind !== 'component') return;
      for (const a of attrsOf(n)) {
        if (a.name !== '...' || a.value === true) continue;
        const merged = asNeutral(a.value, 'merge')?.[0];
        const value = merged ?? a.value;
        const all = known.objectsOf(value);
        if (all) all.forEach((o) => rename(o, n));
        else a.value = merged ? neutral('merge', helpers.call('reactProps', value)) : helpers.call('reactProps', value);
      }
    },
  });
}

/** What the component itself says of a value that is spread. */
class Known {
  /** how often each name is written, and how often to be spread */
  private readonly uses = new Map<string, number>();
  private readonly spread = new Map<string, number>();
  private readonly steps: Map<string, FormStep>;

  constructor(private readonly c: FormComponent) {
    this.steps = new Map(c.steps.flatMap((s) => ('names' in s ? s.names : 'name' in s ? [s.name] : []).map((n): [string, FormStep] => [n, s])));
    const { spread } = this;
    const count = (to: Map<string, number>, name: string): void => void to.set(name, (to.get(name) ?? 0) + 1);
    walkComponent(c, {
      name: (n) => count(this.uses, n.name),
      node(n) {
        if (n.kind !== 'element' && n.kind !== 'component') return;
        for (const a of attrsOf(n)) if (a.name === '...' && a.value !== true) t.traverseFast(a.value, (x) => void (t.isIdentifier(x) && count(spread, x.name)));
      },
    });
  }

  /** Every object a value can be, when the component writes them all and may write them otherwise. Null when it does not. */
  objectsOf(value: t.Expression): t.ObjectExpression[] | null {
    const all = this.from(value);
    // one that is read for something else too keeps the names that code asks for
    return all && all.every(({ object, own }) => own || !needsNames(object)) ? all.filter((x) => x.own).map((x) => x.object) : null;
  }

  private from(value: t.Expression, own = true): { object: t.ObjectExpression; own: boolean }[] | null {
    const e = unwrap(value);
    const both = (...parts: t.Expression[]): { object: t.ObjectExpression; own: boolean }[] | null => {
      const all = parts.map((p) => this.from(p, own));
      return all.every((x) => x !== null) ? all.flat() : null;
    };
    if (t.isNullLiteral(e) || t.isBooleanLiteral(e)) return [];
    if (t.isIdentifier(e)) return e.name === 'undefined' ? [] : this.named(e.name, own);
    if (t.isConditionalExpression(e)) return both(e.consequent, e.alternate);
    if (t.isLogicalExpression(e)) return e.operator === '&&' ? this.from(e.right, own) : both(e.left, e.right);
    if (t.isObjectExpression(e)) {
      if (e.properties.some((p) => !t.isSpreadElement(p) && p.computed)) return null;
      const inside = both(...e.properties.flatMap((p) => (t.isSpreadElement(p) ? [p.argument] : [])));
      return inside && [{ object: e, own }, ...inside];
    }
    if (!t.isMemberExpression(e)) return null;
    const object: t.Node = unwrap(e.object);
    if (t.isIdentifier(object)) {
      const { name } = object;
      const step = this.steps.get(name);
      const made = step?.kind === 'derived' && !step.given ? partOf(step.value, e) : null;
      const each = made?.map((x) => this.from(x, own && this.onlySpread(name)));
      return each?.every((x) => x !== null) ? each.flat() : null;
    }
    return null;
  }

  private named(name: string, own: boolean): { object: t.ObjectExpression; own: boolean }[] | null {
    // what a caller gives beyond the props comes from a React file
    if (name === this.c.rest) return [];
    const step = this.steps.get(name);
    if (step?.kind === 'taken') return this.isRest(step.value) ? [] : null;
    if (step?.kind !== 'derived') return null;
    return this.leftOfRest(step) ? [] : this.from(step.value, own && this.onlySpread(name));
  }

  private isRest = (e: t.Expression): boolean => t.isIdentifier(unwrap(e), { name: this.c.rest ?? '' });
  private onlySpread = (name: string): boolean => this.uses.get(name) === this.spread.get(name);

  /** `(() => { const { className, ...others } = attrs; return others; })()` */
  private leftOfRest(s: Derived): boolean {
    const call = unwrap(s.value);
    const fn = t.isCallExpression(call) && !call.arguments.length ? unwrap(call.callee) : null;
    if (!t.isArrowFunctionExpression(fn) || !t.isBlockStatement(fn.body) || fn.body.body.length !== 2) return false;
    const [first, last] = fn.body.body;
    if (!t.isVariableDeclaration(first) || !t.isReturnStatement(last) || !t.isIdentifier(last.argument)) return false;
    const [d] = first.declarations;
    const left = t.isObjectPattern(d?.id) ? d.id.properties.at(-1) : null;
    return t.isRestElement(left) && t.isIdentifier(left.argument, { name: last.argument.name }) && t.isExpression(d?.init) && this.isRest(d.init);
  }
}

/** What `list[i]` or `all.name` can be, by the code that makes the list or the object. */
function partOf(value: t.Expression, at: t.MemberExpression): t.Expression[] | null {
  const e = unwrap(value);
  if (!at.computed && t.isIdentifier(at.property) && t.isObjectExpression(e)) {
    const { name } = at.property;
    const p = e.properties.find((x) => t.isObjectProperty(x) && !x.computed && t.isIdentifier(x.key, { name }));
    return t.isObjectProperty(p) && t.isExpression(p.value) ? [p.value] : null;
  }
  if (!at.computed) return null;
  if (t.isArrayExpression(e)) return e.elements.every((x) => t.isExpression(x)) ? (e.elements as t.Expression[]) : null;
  if (!t.isCallExpression(e) || !t.isMemberExpression(e.callee) || !t.isIdentifier(e.callee.property, { name: 'map' })) return null;
  const [fn] = e.arguments;
  if (!t.isArrowFunctionExpression(fn)) return null;
  if (!t.isBlockStatement(fn.body)) return [fn.body];
  const last = fn.body.body.at(-1);
  let returns = 0;
  t.traverseFast(fn.body, (n) => void (t.isReturnStatement(n) && returns++));
  return returns === 1 && t.isReturnStatement(last) && last.argument ? [last.argument] : null;
}

const keyOf = (p: t.ObjectExpression['properties'][number]): string | null => (!t.isObjectProperty(p) || p.computed ? null : t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null);

const needsNames = (object: t.ObjectExpression): boolean => object.properties.some((p) => (keyOf(p) === null ? false : nameOf(keyOf(p)!, null) !== keyOf(p)));

const partsOf = (list: t.Expression): t.Expression[] => (t.isArrayExpression(list) && list.elements.every((x) => t.isExpression(x)) ? (list.elements as t.Expression[]) : [list]);

function rename(object: t.ObjectExpression, on: Root): void {
  for (const p of object.properties) {
    const key = keyOf(p);
    if (key === null || !t.isObjectProperty(p) || !t.isExpression(p.value)) continue;
    const name = nameOf(key, on);
    if (key === 'class') p.value = neutral('class', ...partsOf(p.value));
    if (key === 'style' && !t.isObjectExpression(unwrap(p.value))) p.value = neutral('style', p.value);
    if (name === key) continue;
    p.key = t.isValidIdentifier(name) ? t.identifier(name) : t.stringLiteral(name);
    p.shorthand = false;
  }
}

/** React's name for a key of such an object; `on` is what it is spread on, where that is known. */
function nameOf(key: string, on: Root | null): string {
  if (key === 'class') return 'className';
  const update = /^onUpdate:(.)(.*)$/.exec(key);
  if (update) return `on${update[1]!.toUpperCase()}${update[2]}Change`;
  if (on?.kind === 'component') return key;
  if (/^on[a-zA-Z]/.test(key)) return reactEvent(key.slice(2).toLowerCase(), on?.tag ?? 'div', on ? fieldType(on) : undefined) ?? key;
  return reactAttribute(key, on?.tag ?? 'div');
}
