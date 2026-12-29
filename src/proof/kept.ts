import * as t from '@babel/types';
import type { FormNode } from '../form/types.js';
import { type Bench, says } from './bench.js';
import { bare, isUse, walk } from './forms.js';
import type { Scope } from './scope.js';
import { shapeOf } from './shape.js';
import { differs, type Found, OK, open } from './sheet.js';
import type { Met } from './view.js';

/** Which nodes of a view are one and the same element on the page, at different moments. */
class Classes {
  private readonly parent = new Map<FormNode, FormNode>();

  of(n: FormNode): FormNode {
    const up = this.parent.get(n);
    if (!up || up === n) return n;
    const root = this.of(up);
    this.parent.set(n, root);
    return root;
  }
  join(a: FormNode, b: FormNode): void {
    this.parent.set(this.of(a), this.of(b));
  }
}

/**
 * React keeps an element when the same kind of element without another key takes its place: `on ? <button>Stop</button> :
 * <button>Start</button>` is one button whose text changes. This finds those, branch against branch and then child
 * against child.
 */
function keptByReact(view: FormNode): Classes {
  const classes = new Classes();
  const meet = (p: FormNode, q: FormNode): void => {
    if (p.kind === 'when') return p.branches.forEach((b) => b.children.length === 1 && meet(b.children[0]!, q));
    if (q.kind === 'when') return q.branches.forEach((b) => b.children.length === 1 && meet(p, b.children[0]!));
    if (p.kind === 'keyed' && q.kind === 'keyed') {
      if (shapeOf(p.key) === shapeOf(q.key)) lists(p.children, q.children);
      return;
    }
    const same = (p.kind === 'element' && q.kind === 'element' && p.tag === q.tag) || (p.kind === 'component' && q.kind === 'component' && p.name === q.name && shapeOf(p.picks ?? t.nullLiteral()) === shapeOf(q.picks ?? t.nullLiteral()));
    if (!same) return;
    classes.join(p, q);
    if (p.kind === 'element' && q.kind === 'element') lists(p.children, q.children);
  };
  const lists = (ps: readonly FormNode[], qs: readonly FormNode[]): void => {
    for (let i = 0; i < Math.min(ps.length, qs.length); i++) meet(ps[i]!, qs[i]!);
  };
  const visit = (n: FormNode): void => {
    if (n.kind === 'when') {
      n.branches.forEach((a, i) => {
        // one part and several parts are an element and a fragment to React
        for (const b of n.branches.slice(i + 1)) if ((a.children.length === 1) === (b.children.length === 1)) lists(a.children, b.children);
        a.children.forEach(visit);
      });
    } else if (n.kind === 'component') n.slots.forEach((s) => s.children.forEach(visit));
    else if (n.kind === 'slot') n.fallback.forEach(visit);
    else if ('children' in n) n.children.forEach(visit);
  };
  visit(view);
  return classes;
}

const FOCUSED = new Set(['a', 'button', 'summary', 'input', 'textarea', 'select']);
const PLAYING = new Set(['video', 'audio', 'iframe', 'canvas', 'object', 'embed', 'details', 'dialog']);
const MOVES = /transition|animat|duration|delay-|ease/i;

/** What is lost when an element is made anew where it could have stayed, or null when nothing is. */
function loses(n: FormNode, scope: Scope): { what: string; sure: boolean } | null {
  if (n.kind === 'component') return { what: `the state inside <${n.name}>`, sure: false };
  if (n.kind !== 'element') return null;
  if (FOCUSED.has(n.tag)) return { what: `the keyboard focus${/input|textarea|select/.test(n.tag) ? ' and what was typed' : ''}`, sure: true };
  if (PLAYING.has(n.tag)) return { what: `what <${n.tag}> was doing`, sure: false };
  if (n.attrs.some((a) => a.name === 'tabindex' || a.name === 'contenteditable')) return { what: 'the keyboard focus', sure: true };
  if (n.motion) return { what: 'its running animation', sure: false };
  if (n.ref) return { what: 'the element that code holds in a ref', sure: false };
  if (n.events.length) return { what: 'the pointer that is over or pressing it', sure: false };
  for (const a of n.attrs) {
    if (a.name === '...') return { what: 'whatever the spread props gave it', sure: false };
    if ((a.name === 'class' || a.name === 'style') && a.value !== true && mayMove(a.value, scope)) return { what: 'its running transition', sure: false };
  }
  return null;
}

/** Whether a class or style can hold a transition or animation; one that comes from outside can. */
function mayMove(code: t.Node, scope: Scope, depth = 0): boolean {
  let found = false;
  walk(code, (n, parent) => {
    if (t.isStringLiteral(n) && MOVES.test(n.value)) found = true;
    if (t.isTemplateElement(n) && MOVES.test(n.value.raw)) found = true;
    if (t.isIdentifier(n) && t.isObjectProperty(parent) && parent.key === n && MOVES.test(n.name)) found = true;
    if (t.isIdentifier(n) && isUse(n, parent) && !((t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && parent.callee === n) && !isTest(n, parent)) {
      const named = scope.lookup(n.name);
      if (named.kind === 'module' && named.node && depth < 4) found ||= mayMove(named.node, scope, depth + 1);
      else if (named.kind === 'derived' && depth < 4) found ||= mayMove(named.step.value, scope, depth + 1);
      else if (named.kind !== 'cell' && named.kind !== 'global') found = true;
    }
    return !found;
  });
  return found;
}

const isTest = (n: t.Node, parent: t.Node | null): boolean =>
  (t.isConditionalExpression(parent) && bare(parent.test) === n) || (t.isLogicalExpression(parent, { operator: '&&' }) && parent.left === n) || t.isUnaryExpression(parent) || t.isBinaryExpression(parent);

/**
 * Two views can show the same at every moment and still not be the same: an element that stays keeps the focus, what was
 * typed in it and its running transition, and one that is made anew does not. React and the templates keep elements by
 * different rules, so for each element that shows in more than one case both sides must keep it, or it must have nothing
 * to lose.
 */
export function checkKept(b: Bench, view: FormNode, output: FormNode, met: readonly Met[], path: (n: FormNode) => string): void {
  const source = b.link.b.scope.file.unit.source;
  const [ours, theirs] = [keptByReact(view), source === 'react-native' ? keptByReact(output) : new Classes()];
  const { react: r, output: o } = says(b);
  const group = (from: (m: Met) => FormNode, to: (m: Met) => FormNode): Map<FormNode, { own: FormNode; others: Map<FormNode, Met> }> => {
    const out = new Map<FormNode, { own: FormNode; others: Map<FormNode, Met> }>();
    for (const m of met) {
      const entry = out.get(from(m)) ?? { own: from(m), others: new Map() };
      if (!entry.others.has(to(m))) entry.others.set(to(m), m);
      out.set(from(m), entry);
    }
    return out;
  };
  const report = (others: Map<FormNode, Met>, keeps: string, makes: string, scope: Scope): void => {
    if (others.size < 2) return;
    const [one, two] = [...others.values()] as [Met, Met];
    b.sheet.check({ id: `${path(one.react)}/kept`, about: 'view', what: 'the element stays or is made anew at the same moments', react: two.react.at, output: two.output.at }, (): Found => {
      const lost = loses(keeps === r ? one.react : one.output, scope) ?? loses(keeps === r ? two.react : two.output, scope);
      if (!lost) return b.kit.by('new-node-looks-the-same'), OK;
      const tag = one.react.kind === 'element' ? `<${one.react.tag}>` : one.react.kind === 'component' ? `<${one.react.name}>` : 'the part';
      const reason = `${keeps} keeps ${tag} when the condition around it changes, and with it ${lost.what}; ${makes} puts a new one in its place.`;
      return lost.sure ? differs(reason) : open(reason);
    });
  };
  for (const { others } of group((m) => ours.of(m.react), (m) => theirs.of(m.output)).values()) report(others, r, o, b.link.a.scope);
  for (const { others } of group((m) => theirs.of(m.output), (m) => ours.of(m.react)).values()) report(others, o, r, b.link.b.scope);
}
