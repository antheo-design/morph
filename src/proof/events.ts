import * as t from '@babel/types';
import type { FormEvent, FormNode } from '../form/types.js';
import { Unfollowed } from './kit.js';
import type { NodeOf, Where } from './items.js';
import type { Runner } from './run.js';
import type { RuleName } from './rules.js';
import type { Path, State } from './state.js';
import type { Term } from './term.js';

const FIELDS = new Set(['input', 'textarea', 'select']);
const FOCUSABLE = new Set(['a', 'area', 'button', 'input', 'textarea', 'select', 'summary', 'iframe', 'audio', 'video', 'object', 'embed']);

/** The text of an attribute that is written as a constant. */
export function constantAttribute(node: NodeOf<'element'>, name: string): string | null {
  const value = node.attrs.find((a) => a.name === name)?.value;
  return t.isStringLiteral(value as t.Node) ? (value as t.StringLiteral).value : null;
}

export const isTick = (node: NodeOf<'element'>): boolean => node.tag === 'input' && /^(checkbox|radio)$/.test(constantAttribute(node, 'type') ?? '');

/** Whether something inside the nodes can take the focus. What cannot be looked into may. */
function holdsFocusable(nodes: readonly FormNode[]): boolean {
  return nodes.some((n) => {
    switch (n.kind) {
      case 'text':
      case 'value':
        return false;
      case 'element':
        return FOCUSABLE.has(n.tag) || n.attrs.some((a) => a.name === 'tabindex' || a.name === 'contenteditable' || a.name === '...') || holdsFocusable(n.children);
      case 'group':
      case 'keyed':
      case 'each':
        return holdsFocusable(n.children);
      case 'when':
        return n.branches.some((b) => holdsFocusable(b.children));
      default:
        return true;
    }
  });
}

/** One name for the events that always come together, with the rule that says so. */
export function eventKey(e: FormEvent, node: NodeOf<'element'>): { key: string; by: RuleName | null } {
  if (isTick(node) && e.name === 'input') return { key: 'change', by: 'change-with-input' };
  if ((e.name === 'focus' || e.name === 'blur') && !holdsFocusable(node.children)) return { key: e.name === 'focus' ? 'focusin' : 'focusout', by: 'focus-events-bubble' };
  return { key: e.name, by: null };
}

/** Whether an event on the element can only have hit the element itself: it holds no other element. */
export function isLeaf(node: NodeOf<'element'>): boolean {
  return FIELDS.has(node.tag) || node.children.every((n) => n.kind === 'text' || n.kind === 'value');
}

/** Everything the listeners of one event on one element do, one after the other. */
export function fire(runner: Runner, listeners: readonly FormEvent[], where: Where, event: Term, start: State, stopsAtError = false): Path[] {
  let paths: Path[] = [{ state: start, end: { how: 'normal' } }];
  for (const e of listeners) {
    // a listener that throws does not keep the next one from running, and its error is still reported
    paths = paths.flatMap((p) => (stopsAtError && p.end.how === 'throw' ? [p] : one(runner, e, where, event, p.state).map((q) => (p.end.how === 'throw' ? { ...q, end: p.end } : q))));
  }
  return paths;
}

function one(runner: Runner, e: FormEvent, where: Where, event: Term, start: State): Path[] {
  const { kit } = runner;
  const at = e.handler;
  const done = (state: State): Path => ({ state, end: { how: 'normal' } });
  const out: Path[] = [];
  let ahead = [start];
  for (const first of e.first) {
    kit.by('modifier-is-a-call');
    if (first === 'once') throw new Unfollowed('a listener that runs only once');
    ahead = ahead.flatMap((st) => {
      if (first !== 'self') {
        const method = kit.const(first === 'prevent' ? 'preventDefault' : 'stopPropagation');
        return runner.callValue(kit.get(event, method), event, [], st, at, where.scope).map((o) => o.st);
      }
      const own = kit.equal(runner.values.member(event, kit.const('target'), st), runner.values.member(event, kit.const('currentTarget'), st));
      return [...kit.cases(own, st.facts)].flatMap((c) => {
        if (c.truth) return [st.given(c.facts)];
        out.push(done(st.given(c.facts)));
        return [];
      });
    });
  }
  for (const st of ahead) {
    for (const o of runner.evaluate(at, where.env, st)) {
      if (o.threw) {
        out.push({ state: o.st, end: { how: 'throw', value: o.value, at: o.threw } });
        continue;
      }
      for (const c of kit.cases(kit.nil(o.value), o.st.facts)) {
        const to = o.st.given(c.facts);
        // `onClick={undefined}` listens to nothing
        if (c.truth) out.push(done(to));
        else for (const r of runner.callValue(kit.under(o.value, c.facts), null, [event], to, at, where.scope)) out.push(r.threw ? { state: r.st, end: { how: 'throw', value: r.value, at: r.threw } } : done(r.st));
      }
    }
  }
  return out;
}
