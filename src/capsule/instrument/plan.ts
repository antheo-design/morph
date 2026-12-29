import type { At, FormStep, FormUnit } from '../../form/types.js';
import { matchNames } from '../../proof/match.js';
import { type Owner, Project, isComponent } from '../../proof/project.js';
import { timersOf } from './resets.js';

/**
 * What holds state in a file, and the name each thing has in a capsule: the React component's own. Which state of a
 * converted file is which of React's is Proof's matching (src/proof/match.ts), so nobody writes a mapping by hand and a
 * hand-written twin of a component works as well as one that Morph wrote.
 */
export interface Spot {
  kind: 'cell' | 'reducer' | 'box';
  /** its name in this file */
  name: string;
  /** its name in a capsule */
  as: string;
  /** where this file declares it */
  at: At;
}

export interface SpotOwner {
  kind: 'component' | 'hook';
  name: string;
  as: string;
  at: At;
  spots: Spot[];
  /** state that stays behind: by its name, and why */
  staying: { name: string; why: string }[];
}

export interface InstrumentPlan {
  /** by file, as the forms name them */
  files: Map<string, SpotOwner[]>;
}

/** A plan for React's own files: every name is its own. */
export function planReact(units: readonly FormUnit[]): InstrumentPlan {
  const owners = units.flatMap((unit) => [...unit.components, ...unit.hooks].map((of): [string, SpotOwner] => [unit.file, ownerOf(of, of.name, (name) => name)]));
  return { files: byFile(owners) };
}

/** A plan for the files of another framework, by what they are in the React ones. */
export function planOutput(react: readonly FormUnit[], output: readonly FormUnit[]): InstrumentPlan {
  const project = new Project(react, output);
  const owners = [...project.components, ...project.hooks].map(({ react: a, output: b }): [string, SpotOwner] => {
    const { pairs } = matchNames(a.of, b.of);
    const back = new Map([...pairs].map(([mine, theirs]) => [theirs, mine]));
    const here = new Set(spotsOf(b.of, (name) => name).map((spot) => spot.name));
    const missing = spotsOf(a.of, (name) => name).filter((spot) => !here.has(pairs.get(spot.name) ?? '')).map(({ name }) => ({ name, why: 'this version has no such state' }));
    // state only this version has keeps its own name: it means nothing to another version, and everything to the next of this one
    return [b.file.unit.file, ownerOf(b.of, a.of.name, (name) => back.get(name) ?? name, missing)];
  });
  // a component that only this side has (a row split off so that its hooks have a place) keeps its state between edits too
  const known = new Set<Owner>([...project.components, ...project.hooks].map((p) => p.output.of));
  for (const { of, file } of [...project.output.components(), ...project.output.hooks()]) {
    if (!known.has(of)) owners.push([file.unit.file, ownerOf(of, of.name, (name) => name)]);
  }
  return { files: byFile(owners) };
}

function ownerOf(of: Owner, as: string, name: (own: string) => string, missing: SpotOwner['staying'] = []): SpotOwner {
  const timers = timersOf(of);
  const spots = spotsOf(of, name);
  const staying = [...missing, ...spots.filter((s) => timers.has(s.name)).map((s) => ({ name: s.as, why: 'it is the number of a running timer' }))];
  return { kind: isComponent(of) ? 'component' : 'hook', name: of.name, as, at: of.at, spots: spots.filter((s) => !timers.has(s.name)), staying };
}

function spotsOf(of: Owner, name: (own: string) => string): Spot[] {
  const spots: Spot[] = [];
  const add = (step: FormStep): void => {
    if (step.kind === 'cell' || step.kind === 'reducer' || step.kind === 'box') spots.push({ kind: step.kind, name: step.name, as: name(step.name), at: step.at });
  };
  of.steps.forEach(add);
  return spots;
}

function byFile(owners: readonly [string, SpotOwner][]): Map<string, SpotOwner[]> {
  const files = new Map<string, SpotOwner[]>();
  for (const [file, owner] of owners) files.set(file, [...(files.get(file) ?? []), owner]);
  return files;
}
