import * as t from '@babel/types';
import type { Obligation, ProofReport } from '../form/proof-types.js';
import type { FormNode } from '../form/types.js';
import { bare } from './forms.js';
import { isComponent, type Owner, type Placed, type Project, type Side } from './project.js';
import { OK, open, type Sheet } from './sheet.js';

/** The components a view shows, by the name they are written by. */
export function componentsIn(of: Owner): string[] {
  const out: string[] = [];
  const visit = (nodes: readonly FormNode[]): void => {
    for (const n of nodes) {
      if (n.kind === 'component') {
        out.push(n.name);
        n.slots.forEach((s) => visit(s.children));
      } else if (n.kind === 'when') n.branches.forEach((b) => visit(b.children));
      else if (n.kind === 'slot') visit(n.fallback);
      else if ('children' in n) visit(n.children);
    }
  };
  if (isComponent(of)) visit([of.view]);
  return out;
}

/** The components and hooks of the project that a component or hook uses. */
export function usesOf({ of, file }: Placed<Owner>, side: Side): Set<Owner> {
  const found: (Placed<Owner> | null)[] = componentsIn(of).map((name) => side.component(name, file));
  for (const s of of.steps) {
    const callee = s.kind === 'hook' ? bare(s.call.callee) : null;
    if (t.isIdentifier(callee)) found.push(side.hook(callee.name, file));
  }
  return new Set(found.flatMap((p) => (p ? [p.of] : [])));
}

/** What came of one component or hook, before the ones it uses are known. */
export interface Draft {
  sheet: Sheet;
  uses: ReadonlySet<Owner>;
}

/**
 * A component is only the same when the ones it uses are. They have reports of their own, and this carries over what
 * came of them. Components that use each other are taken to be the same together: nothing in either shows otherwise.
 */
export function settleUses(drafts: ReadonlyMap<Owner, Draft>): void {
  const row = (d: Draft, used: Owner, ok: boolean): void =>
    void d.sheet.check({ id: `uses/${used.name}`, about: isComponent(used) ? 'view' : 'hooks', what: `\`${used.name}\`, which it uses, is the same` }, () =>
      ok ? OK : open(`\`${used.name}\` is not shown to be the same; its own report says why.`),
    );
  const all = [...drafts.values()].flatMap((d) => [...d.uses].flatMap((used) => (drafts.has(used) && drafts.get(used) !== d ? [{ d, used, other: drafts.get(used)! }] : [])));
  for (let again = true; again; ) {
    again = false;
    for (const { d, used, other } of all) {
      if (other.sheet.holds || d.sheet.has(`uses/${used.name}`)) continue;
      row(d, used, false);
      again = true;
    }
  }
  for (const { d, used } of all) row(d, used, true);
}

/** Components and hooks that only one side has. */
export function aloneOn(project: Project, target: ProofReport['target']): ProofReport[] {
  const out: ProofReport[] = [];
  const pairs = [...project.components, ...project.hooks];
  const met = new Set<Owner>(pairs.flatMap((p) => [p.react.of, p.output.of]));
  const says = project.output.files[0]?.says ?? 'the output';
  const react = project.react.files[0]?.says ?? 'React';
  const all = (side: Side): Placed<Owner>[] => [...side.components(), ...side.hooks()];
  const one = (o: Owner, side: 'react' | 'output', verdict: 'differs' | 'open', reason: string): void => {
    const row: Obligation = { id: `${o.name}/exists`, about: 'module', what: `\`${o.name}\` is on both sides`, verdict, by: [], reason, react: side === 'react' ? o.at : null, output: side === 'output' ? o.at : null };
    out.push({ component: o.name, target, verdict, obligations: [row], outside: [] });
  };
  for (const { of } of all(project.react)) {
    // a private one is written in place wherever it is used, or shows up there as a difference
    if (!met.has(of) && of.exported) one(of, 'react', 'differs', `${react} exports \`${of.name}\`; ${says} has nothing of that name.`);
  }
  // one that something uses is read in place there, or shows up there as a difference; an import React has too is neither
  const used = new Set(all(project.output).flatMap((p) => [...usesOf(p, project.output)]));
  for (const p of all(project.output)) {
    const { of } = p;
    if (met.has(of)) continue;
    if (project.notHandedIn(p)) one(of, 'output', 'open', `the React file of \`${of.name}\` was not handed in, so it was not compared.`);
    else if (!used.has(of)) one(of, 'output', 'open', `${says} has \`${of.name}\`, which ${react} does not have, and nothing uses it.`);
  }
  return out;
}
