import * as t from '@babel/types';
import { propLocal } from '../form/names.js';
import { copy } from '../form/rename.js';
import { inScope } from '../form/scope.js';
import type { FormAttr, FormComponent, FormProp, FormUnit } from '../form/types.js';
import { walkNode, walkStep, type CodeVisitor } from '../form/walk.js';
import { bare } from './forms.js';

/**
 * `({ className, ...rest }) => <Input className={className} {...rest} />` does what `(rest) => <Input {...rest} />` does:
 * a name that is taken out only to stand beside the rest it was taken from. Angular has to name what a parent may give,
 * and its reader cannot tell which of the two was written, so it reads the second. Where the other file does not name
 * such a prop but gathers it, React's first is read as the second too.
 */
export function withGathered(react: readonly FormUnit[], output: readonly FormUnit[]): readonly FormUnit[] {
  if (output[0]?.source !== 'angular') return react;
  const written = new Map(output.flatMap((u) => u.components.map((c) => [c.name, c] as const)));
  return react.map((u) => ({ ...u, components: u.components.map((c) => gathered(c, written.get(c.name))) }));
}

function gathered(c: FormComponent, other: FormComponent | undefined): FormComponent {
  if (!c.rest || !other?.rest) return c;
  const { rest } = c;
  const extra = c.props.filter((p) => !p.fallback && !p.markup && p.name !== 'ref' && !other.props.some((q) => q.name === p.name) && besideTheRest(c, p, rest));
  if (!extra.length) return c;
  const names = new Set(extra.map((p) => p.name));
  const locals = new Set(extra.map((p) => propLocal(p.name)));
  const kept = (given: FormAttr[]): FormAttr[] => given.filter((a) => !(names.has(a.name) && reads(a, propLocal(a.name))));
  const view = copy(c.view);
  walkNode(view, {
    node(n) {
      if (n.kind === 'component') n.props = kept(n.props);
      else if (n.kind === 'element') n.attrs = kept(n.attrs);
    },
  });
  return { ...c, props: c.props.filter((p) => !names.has(p.name)), names: new Map([...c.names].filter(([name]) => !locals.has(name))), view };
}

const reads = (a: FormAttr, local: string): boolean => a.value !== true && t.isIdentifier(bare(a.value), { name: local });

/** Whether the only thing done with a prop is to give it on under its own name, to something the rest is spread on after it. */
function besideTheRest(c: FormComponent, p: FormProp, rest: string): boolean {
  const local = propLocal(p.name);
  let [uses, beside] = [0, 0];
  const visitor: CodeVisitor = {
    name(node, place) {
      if (node.name === local && !inScope(place.scope, local)) uses++;
    },
    node(n) {
      const given = n.kind === 'component' ? n.props : n.kind === 'element' ? n.attrs : [];
      const at = given.findIndex((a) => a.name === p.name && reads(a, local));
      const spread = given.findIndex((a) => a.name === '...' && a.value !== true && t.isIdentifier(bare(a.value), { name: rest }));
      if (at >= 0 && spread > at && given.filter((a) => a.name === p.name).length === 1) beside++;
    },
  };
  c.steps.forEach((s) => walkStep(s, visitor));
  walkNode(c.view, visitor);
  return uses === 1 && beside === 1;
}
